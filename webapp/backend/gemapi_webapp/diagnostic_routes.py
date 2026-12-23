"""Private application diagnostics and voluntary server LiDAR operations."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import time
from urllib.parse import urlsplit
from uuid import UUID

import httpx
import psycopg
from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from gemapi.compatibility import MODEL_RELEASE, MODEL_SIGNATURE, MODEL_STRUCTURE, MODEL_VERSION
from . import diagnostic_external as external, lidar_preload, lidar_distribution, lidar_policy, map_reads
from .inspect_photo_storage import bounded_storage
from .rain_cache import RainCache

ROOT = '/api/diagnostic'
PRIVATE = {'Cache-Control': 'private, no-store'}
PROVIDERS = ('ign', 'ign_lidar', 'hubeau', 'infoclimat', 'arome', 'arpege', 'vigicrues', 'topage', 'mistral', 'https_business')
PERMISSIONS = {'read': 'GEMAPI_DIAGNOSTIC_READERS', 'preload': 'GEMAPI_LIDAR_OPERATORS',
               'control': 'GEMAPI_LIDAR_CONTROLLERS'}


def fail(status, message):
    raise HTTPException(status, message, headers=PRIVATE)


def grants(login):
    result = {}
    for key, name in PERMISSIONS.items():
        try:
            entries = json.loads(os.getenv(name, '[]'))
            result[key] = isinstance(entries, list) and all(isinstance(item,str) for item in entries) and login in entries
        except (ValueError, TypeError):
            result[key] = False
    # The public demo account may never grant access to administrative operations.
    if os.getenv('AUTH_DEPLOYMENT') == 'demo' and login == os.getenv('AUTH_DEMO_LOGIN'):
        return dict.fromkeys(PERMISSIONS, False)
    return result


def response(value):
    return JSONResponse(value, headers=PRIVATE)


def sql_info(db, app_version, build_id):
    start = time.monotonic()
    db.db.execute('SELECT 1').fetchone()
    latency = round((time.monotonic()-start)*1000, 2)
    signature, readable = db.db.execute(MODEL_STRUCTURE, (db.schema_name,)).fetchone()
    if signature != MODEL_SIGNATURE or not readable:
        fail(503, 'Modèle PostgreSQL incompatible ou consultation non autorisée.')
    crs = db.crs.srid
    tables, indexes = db.db.execute('''SELECT coalesce(sum(pg_table_size(c.oid)),0)::bigint,
                coalesce(sum(pg_indexes_size(c.oid)),0)::bigint FROM pg_class c
                JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=%s AND c.relkind IN ('r','m','p')''',
                (db.schema_name,)).fetchone()
    refs = {row[0] for row in db.db.execute(f'SELECT storage_key FROM {db.schema}.photos WHERE storage_key IS NOT NULL LIMIT 10001')}
    return {'version': app_version, 'build_id': build_id, 'model': MODEL_VERSION, 'model_release': MODEL_RELEASE,
            'signature': signature, 'compatible': True, 'srid': crs, 'postgresql': 'available',
            'sql_ms': latency}, tables, indexes, refs


async def cache_storage(client, context):
    base = (os.getenv('BASEMAP_ADMIN_URL') or os.getenv('BASEMAP_RASTER_URL','')).rstrip('/')
    token = os.getenv('BASEMAP_ADMIN_TOKEN','')
    try:
        parsed = urlsplit(base)
        if (len(token) < 32 or parsed.scheme not in {'http','https'} or not parsed.hostname or
                parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment):
            return {}
        async with client.stream('GET', base+'/internal/cache-admin/storage', timeout=5,
                headers={'Authorization': 'Bearer '+token, 'X-Admin-Actor': context}) as reply:
            if reply.status_code != 200:
                return {}
            chunks = bytearray()
            async for chunk in reply.aiter_bytes():
                chunks.extend(chunk)
                if len(chunks) > 65536:
                    return {}
        data = json.loads(chunks)
        if data.get('contract_version') != 1:
            return {}
        # Allowlist fields from the owner's JSON; never return paths or raw errors.
        scopes = []
        for entry in data.get('scopes',[]):
            if entry.get('product') not in {'ign-epure','ign-plan','ign-ortho','ign-lidar-hd-mnt'}:
                continue
            categories = entry.get('categories',{})
            values = [category.get('logical_bytes') for category in categories.values()]
            complete = bool(values) and all(type(value) is int and value >= 0 for value in values)
            scopes.append({'product':entry['product'], 'bytes':sum(v for v in values if type(v) is int and v >= 0),
                           'status':'measured' if complete else 'partial'})
        result = {'scopes':scopes, 'observed_at':data.get('observed_at'), 'complete': data.get('complete') is True}
        for key in ('available_bytes','capacity_bytes','reserve_bytes'):
            val = data.get(key)
            result[key] = val if type(val) is int and val >= 0 else None
        return result
    except (ValueError, TypeError, KeyError, httpx.HTTPError):
        return {}


def storage_inventory(tables, indexes, refs, caches):
    media_root = os.getenv('MEDIA_ROOT') if os.getenv('MEDIA_BACKEND') == 'filesystem' else None
    media = bounded_storage(media_root, refs)
    if len(refs) > 10000:
        media.update(status='partial', referenced_missing=None, managed_unmatched=None)
    environment_root = RainCache().root
    # A misconfigured overlapping tree must not inflate the sum.
    overlap = media_root and (Path(media_root).absolute().is_relative_to(environment_root.absolute()) or
                              environment_root.absolute().is_relative_to(Path(media_root).absolute()))
    environment = {'status':'unavailable','bytes':None} if overlap else bounded_storage(environment_root)
    def cache_category(lidar):
        selected = [s for s in caches.get('scopes',[]) if (s['product']=='ign-lidar-hd-mnt') == lidar]
        if not selected:
            return {'status':'unavailable', 'bytes':None}
        return {'bytes':sum(s['bytes'] for s in selected),
                'status':'measured' if all(s['status']=='measured' for s in selected) else 'partial'}
    parts = {'tables': {'status':'measured','bytes':tables}, 'indexes':{'status':'measured','bytes':indexes},
             'media':media, 'cartography':cache_category(False), 'lidar':cache_category(True), 'environment':environment}
    parts['total'] = {'bytes':sum(part['bytes'] for part in parts.values() if part['status']=='measured'),
                      'status':'measured' if all(part['status']=='measured' for part in parts.values()) else 'partial'}
    return parts


class Probes:
    def __init__(self):
        self.results = {}
        self.checked = 0
        self.task = None

    def current(self):
        env_keys = {'arome':'AROME_API_KEY','arpege':'ARPEGE_API_KEY','infoclimat':'INFOCLIMAT_API_KEY',
                    'mistral':'MISTRAL_API_KEY','https_business':'GEMAPI_PUBLIC_ORIGIN'}
        result = {name:{'status':'not_verified'} for name in PROVIDERS}
        for name,key in env_keys.items():
            if not os.getenv(key,'').strip():
                result[name] = {'status':'not_configured', 'check':'Configuration absente.'}
        result.update(self.results)
        return result

    async def run(self):
        if time.monotonic()-self.checked < external.CACHE_SECONDS and self.results:
            return self.results
        if self.task and not self.task.done():
            return await asyncio.shield(self.task)
        async def batch():
            slots = asyncio.Semaphore(3)
            async def one(name):
                async with slots:
                    return await run_in_threadpool(external.probe, name)
            tasks = {name:asyncio.create_task(one(name)) for name in PROVIDERS}
            done, pending = await asyncio.wait(tasks.values(), timeout=15)
            self.results = {name: task.result() if task in done and not task.exception() else
                {'status':'not_verified','check':'Durée globale de vérification atteinte.'}
                for name,task in tasks.items()}
            for task in pending:
                task.cancel()
            self.checked = time.monotonic()
            return self.results
        self.task = asyncio.create_task(batch())
        return await asyncio.shield(self.task)


class Confirmation(BaseModel):
    model_config = ConfigDict(extra='forbid')
    estimation: UUID


class BufferSetting(BaseModel):
    model_config = ConfigDict(extra="forbid")
    buffer_m: float = Field(strict=True, ge=0, le=100, allow_inf_nan=False)


def register_diagnostic(app, auth, app_version, build_id, preload):
    probes = Probes()

    def access(request, permission, operation=lambda db: None):
        token, context = auth.token(request), request.headers.get('X-Gemapi-Context','')
        return access_session(token, context, permission, operation)

    def access_session(token, context, permission, operation):
        try:
            with auth.sessions.transaction(token, expected=context, readonly=True) as session:
                rights = grants(session.login)
                if permission and not any(rights[key] for key in permission):
                    fail(403, 'Habilitation au diagnostic ou au préchargement requise.')
                session.connection.execute("SET LOCAL statement_timeout = '5000ms'")
                return rights, operation(map_reads.MapReader(session))
        except psycopg.Error:
            fail(503, 'Mesure PostgreSQL indisponible.')

    def context(request):
        return request.headers.get('X-Gemapi-Context','')

    def client(request):
        return request.app.state.lidar_http_client

    async def storage(request):
        return await cache_storage(client(request), context(request))

    @app.get(ROOT+'/capabilities')
    def capabilities(request: Request):
        rights, _ = access(request, ())
        return response(rights)

    @app.get(ROOT)
    async def diagnostic(request: Request):
        _, (info, tables, indexes, refs) = await run_in_threadpool(access, request, ('read',),
            lambda db: sql_info(db,app_version,build_id))
        cache = await storage(request)
        parts = await run_in_threadpool(storage_inventory, tables, indexes, refs, cache)
        await run_in_threadpool(access, request, ('read',))
        return response({'application':info, 'storage':parts, 'checked_at':lidar_preload.timestamp(),
                         'services':probes.current()})

    @app.post(ROOT+'/services')
    async def services(request: Request):
        auth.same_origin(request)
        await run_in_threadpool(access, request, ('read',))
        results = await probes.run()
        await run_in_threadpool(access, request, ('read',))
        return response(results)

    async def coverage(request, estimate):
        permission = ('preload',) if estimate else ('read','preload','control')
        await run_in_threadpool(access, request, permission)
        try:
            result = await preload.inventory(client(request), context(request),
                lambda: access(request, permission, lidar_preload.snapshot)[1],
                lambda: access(request, permission, lambda db: lidar_preload.scope_key(db)[0])[1],
                lambda: storage(request))
        except HTTPException as error:
            fail(error.status_code, error.detail)
        await run_in_threadpool(access, request, permission)
        return response({**result.summary, **({'estimation':preload.remember(result)} if estimate else {})})

    @app.get(ROOT+'/lidar/coverage')
    async def coverage_read(request: Request):
        return await coverage(request, False)

    @app.post(ROOT+'/lidar/estimate')
    async def estimate(request: Request):
        auth.same_origin(request)
        return await coverage(request, True)

    @app.post(ROOT+'/lidar/policy')
    async def change_policy(request: Request):
        auth.same_origin(request)
        change = await lidar_distribution.read_lidar_distribution_request(request, BufferSetting)
        rights, _ = await run_in_threadpool(access, request, ('preload', 'control'))
        if not (rights['preload'] and rights['control']):
            fail(403, 'Habilitations de préchargement et de contrôle requises.')
        result = await run_in_threadpool(lidar_policy.set_buffer, change.buffer_m)
        return response(result)

    @app.get(ROOT+'/lidar/task')
    async def task(request: Request):
        await run_in_threadpool(access, request, ('preload','control'))
        preload.restore()
        return response(dict(preload.job))

    @app.post(ROOT+'/lidar/start')
    async def start(request: Request):
        auth.same_origin(request)
        # Resume is explicit: a fresh estimate after pause or restart, and control permission.
        permission = ('preload',)
        rights, stamp = await run_in_threadpool(access, request, permission, lambda db: lidar_preload.scope_key(db)[0])
        preload.restore()
        resuming = preload.job['state'] == 'paused'
        if resuming and not rights['control']:
            fail(403, 'Habilitation de reprise requise.')
        try:
            confirmation = await lidar_distribution.read_lidar_distribution_request(request, Confirmation)
        except HTTPException as error:
            fail(error.status_code,error.detail)
        key = str(confirmation.estimation)
        estimate = preload.estimates.get(key)
        if not estimate or stamp != estimate.stamp or estimate.context != context(request):
            fail(409, 'Le patrimoine ou la session a changé. Recalculer le bilan.')
        cache = await storage(request)
        remaining = estimate.summary['estimated_transfer_bytes']
        if remaining and (cache.get('available_bytes') is None or remaining > cache['available_bytes']):
            fail(409, 'Budget disponible insuffisant. Recalculer le bilan.')
        token, owner = auth.token(request), context(request)
        def check():
            live_rights, current = access_session(token,owner,permission,lambda db: lidar_preload.scope_key(db)[0])
            if resuming and not live_rights['control']:
                fail(403, 'Habilitation de reprise retirée.')
            return current
        try:
            return response(preload.start(key,owner,client(request),check))
        except HTTPException as error:
            fail(error.status_code,error.detail)

    @app.post(ROOT+'/lidar/stop')
    async def stop(request: Request):
        auth.same_origin(request)
        await run_in_threadpool(access, request, ('control',))
        if preload.task and not preload.task.done():
            preload.cancel.set()
            preload.job['state'] = 'stopping'
        return response(dict(preload.job))
