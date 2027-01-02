"""Private application diagnostics and voluntary server LiDAR operations."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import re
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
from .base_reads import archive_predicate
from .inspect_photo_storage import bounded_storage
from .rain_cache import RainCache
from .hydrometeo import diagnostics

ROOT = '/api/diagnostic'
PRIVATE = {'Cache-Control': 'private, no-store'}
PERMISSIONS = {'read': 'GEMAPI_DIAGNOSTIC_READERS', 'preload': 'GEMAPI_LIDAR_OPERATORS',
               'control': 'GEMAPI_LIDAR_CONTROLLERS'}


def fail(status, message):
    raise HTTPException(status, message, headers=PRIVATE)


def grants(login, demo_login):
    if login == demo_login:
        return {'read': True, 'preload': False, 'control': False, 'limited': True}
    result = {}
    for key, name in PERMISSIONS.items():
        try:
            entries = json.loads(os.getenv(name, '[]'))
            result[key] = isinstance(entries, list) and all(isinstance(item,str) for item in entries) and login in entries
        except (ValueError, TypeError):
            result[key] = False
    return {**result, 'limited': False}


def response(value):
    return JSONResponse(value, headers=PRIVATE)


def family_inventory(db, sizes):
    # Static model families only. The session's own PostgreSQL rights still apply.
    queries = []
    for family in map_reads.FAMILIES:
        counts = 'NULL::bigint, NULL::bigint'
        if family == 'desordres':
            counts = ', '.join(f'count(*) FILTER (WHERE {archive_predicate(state)})'
                               for state in ('actifs', 'archives'))
        queries.append(f"SELECT '{family}', count(*), {counts} FROM {db.schema}.{family} t")
    return [{'family': family, 'label': map_reads.FAMILIES[family].title, 'count': count,
             'active': active, 'archived': archived,
             'table_bytes': sizes.get(family, (None, None))[0], 'index_bytes': sizes.get(family, (None, None))[1]}
            for family, count, active, archived in db.db.execute(' UNION ALL '.join(queries))]


def sql_info(db, app_version, build_id):
    start = time.monotonic()
    db.db.execute('SELECT 1').fetchone()
    latency = round((time.monotonic()-start)*1000, 2)
    signature, readable = db.db.execute(MODEL_STRUCTURE, (db.schema_name,)).fetchone()
    compatible = signature == MODEL_SIGNATURE and readable
    version, postgis = db.db.execute("""SELECT current_setting('server_version_num')::integer,
                (SELECT extversion FROM pg_extension WHERE extname='postgis')""").fetchone()
    sizes = {name: (tables, indexes) for name, tables, indexes in db.db.execute(
        '''SELECT c.relname, pg_table_size(c.oid), pg_indexes_size(c.oid) FROM pg_class c
                JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=%s AND c.relkind IN ('r','m','p')''',
        (db.schema_name,))}
    tables = sum(tables for tables, indexes in sizes.values())
    indexes = sum(indexes for tables, indexes in sizes.values())
    refs = {row[0] for row in db.db.execute(
        f'SELECT DISTINCT storage_key FROM {db.schema}.photos WHERE storage_key IS NOT NULL LIMIT 10001'
    )} if compatible else None
    revision = os.getenv('GEMAPI_BUILD_REVISION', '')
    info = {'version': app_version, 'build_id': build_id, 'model': MODEL_VERSION if compatible else None,
            'model_release': MODEL_RELEASE if compatible else None,
            'revision': revision if re.fullmatch(r'[0-9a-f]{7,40}', revision) else None,
            'signature': signature, 'compatible': compatible,
            'srid': db.crs.srid if compatible else None, 'postgresql': 'available',
            'postgresql_version': f'{version // 10000}.{version % 10000}', 'postgis_version': postgis,
            'sql_ms': latency, 'families': family_inventory(db, sizes) if compatible else []}
    return info, tables, indexes, refs


def internal_origin(value):
    base = value.rstrip('/')
    try:
        parsed = urlsplit(base)
        if (parsed.scheme in {'http', 'https'} and parsed.hostname and not parsed.username
                and not parsed.password and not parsed.path and not parsed.query and not parsed.fragment):
            return base
    except ValueError:
        pass
    return None


async def renderer_health(client):
    base = internal_origin(os.getenv('BASEMAP_RASTER_URL', ''))
    if not base:
        return {'status': 'unavailable'}
    try:
        async with client.stream('GET', base+'/health', timeout=2) as reply:
            if reply.status_code != 200:
                return {'status': 'error'}
            body = bytearray()
            async for chunk in reply.aiter_bytes(16):
                body.extend(chunk)
                if len(body) > 16:
                    return {'status': 'error'}
            return {'status': 'ok' if body == b'ok\n' else 'error'}
    except httpx.HTTPError:
        return {'status': 'error'}


async def cache_storage(client, context):
    base = internal_origin(os.getenv('BASEMAP_ADMIN_URL') or os.getenv('BASEMAP_RASTER_URL',''))
    token = os.getenv('BASEMAP_ADMIN_TOKEN','')
    try:
        if len(token) < 32 or not base:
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
        if not isinstance(data, dict) or data.get('contract_version') != 1 or not isinstance(data.get('scopes'), list):
            return {}
        # Allowlist fields from the owner's JSON; never return paths or raw errors.
        scopes = []
        seen = set()
        for entry in data.get('scopes',[]):
            if not isinstance(entry, dict):
                return {}
            product = entry.get('product')
            if product not in ('ign-epure','ign-plan','ign-ortho','ign-lidar-hd-mnt'):
                continue
            categories = entry.get('categories',{})
            if product in seen or not isinstance(categories, dict):
                return {}
            seen.add(product)
            values = [categories[name].get('logical_bytes') if isinstance(categories[name], dict) else None
                      for name in ('tiles', 'resources') if name in categories]
            complete = bool(values) and all(type(value) is int and value >= 0 for value in values)
            scopes.append({'product':product, 'bytes':sum(v for v in values if type(v) is int and v >= 0),
                           'status':'measured' if complete else 'partial'})
        result = {'scopes':scopes, 'observed_at':data.get('observed_at'), 'complete': data.get('complete') is True}
        for key in ('available_bytes','capacity_bytes','reserve_bytes'):
            val = data.get(key)
            result[key] = val if type(val) is int and val >= 0 else None
        return result
    except (ValueError, TypeError, KeyError, httpx.HTTPError):
        return {}


def storage_inventory(tables, indexes, refs, caches, limited):
    media_root = os.getenv('MEDIA_ROOT') if os.getenv('MEDIA_BACKEND') == 'filesystem' else None
    inodes = set()
    media = bounded_storage(media_root, refs, inodes=inodes)
    if refs is not None and len(refs) > 10000:
        media.update(status='partial', referenced_missing=None, managed_unmatched=None)
    environment_root = RainCache().root
    # A misconfigured overlapping tree must not inflate the sum.
    overlap = media_root and (Path(media_root).absolute().is_relative_to(environment_root.absolute()) or
                              environment_root.absolute().is_relative_to(Path(media_root).absolute()))
    environment = {'status':'unavailable','bytes':None} if limited or overlap else bounded_storage(environment_root, inodes=inodes)
    if limited:
        media.pop('managed_unmatched', None)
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

    def current(self, limited=False):
        names = external.PUBLIC_PROVIDERS if limited else external.PROVIDERS
        return {name: self.results.get(name) or external.configuration(name) for name in names}

    async def run(self, coordinated=()):
        if time.monotonic()-self.checked < external.CACHE_SECONDS and self.results:
            return self.results
        if self.task and not self.task.done():
            return await asyncio.shield(self.task)
        async def batch():
            slots = asyncio.Semaphore(3)
            async def one(name):
                if name in coordinated:
                    return {**external.configuration(name),'check':'Voir la collecte hydrométéorologique.'}
                async with slots:
                    return await run_in_threadpool(external.probe, name)
            tasks = {name:asyncio.create_task(one(name)) for name in external.PROVIDERS}
            done, pending = await asyncio.wait(tasks.values(), timeout=15)
            for name, task in tasks.items():
                previous = self.results.get(name, {})
                if task in done and not task.cancelled() and not task.exception():
                    result = task.result()
                else:
                    result = {'status': 'timeout' if task in pending else 'error',
                              'check': 'La sonde n’a pas rendu de résultat.',
                              'checked_at': lidar_preload.timestamp()}
                succeeded = result['status'] == 'ok'
                failed = result['status'] not in {'ok', 'not_configured', 'not_verified'}
                self.results[name] = {**result,
                    'last_success_at': result.get('checked_at') if succeeded else previous.get('last_success_at'),
                    'last_failure': {key: result.get(key) for key in ('status', 'check', 'checked_at')}
                                    if failed else previous.get('last_failure')}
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
    started = time.monotonic()

    def access(request, permission, operation=lambda db: None, *, private=False):
        token, context = auth.token(request), request.headers.get('X-Gemapi-Context','')
        return access_session(token, context, permission, operation, private=private)

    def access_session(token, context, permission, operation, *, private=False):
        try:
            with auth.sessions.transaction(token, expected=context, readonly=True) as session:
                rights = grants(session.login, auth.demo_login)
                if (private and rights['limited']) or (permission and not any(rights[key] for key in permission)):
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
        rights, (info, tables, indexes, refs) = await run_in_threadpool(access, request, ('read',),
            lambda db: sql_info(db,app_version,build_id))
        limited = rights['limited']
        cache, renderer = ({}, {'status': 'unavailable'}) if limited else await asyncio.gather(
            storage(request), renderer_health(client(request)))
        parts = await run_in_threadpool(storage_inventory, tables, indexes, refs, cache, limited)
        if limited:
            for key in ('signature', 'postgresql_version', 'postgis_version', 'sql_ms'):
                info.pop(key, None)
            for family in info['families']:
                family.pop('table_bytes')
                family.pop('index_bytes')
        else:
            info['uptime_seconds'] = int(time.monotonic() - started)
        await run_in_threadpool(access, request, ('read',))
        monitoring = None
        if not limited:
            try:
                monitoring = await run_in_threadpool(diagnostics.summary,app.state.hydrometeo)
            except Exception:
                monitoring = {"error":"indisponible","sources":{}}
        return response({'application':info, 'hydrometeo':monitoring, 'storage':parts, 'checked_at':lidar_preload.timestamp(),
                         'services':probes.current(limited), 'limited':limited,
                         'infrastructure':{'renderer':renderer, 'backup':{'status':'unavailable'},
                             'cache_capacity':{key:cache.get(key) for key in ('available_bytes','capacity_bytes','reserve_bytes')}}})

    @app.post(ROOT+'/services')
    async def services(request: Request):
        auth.same_origin(request)
        await run_in_threadpool(access, request, ('read',), private=True)
        results = await probes.run(app.state.hydrometeo.sources)
        await run_in_threadpool(access, request, ('read',), private=True)
        return response(results)

    async def coverage(request, estimate):
        permission = ('preload',) if estimate else ('read','preload','control')
        await run_in_threadpool(access, request, permission, private=True)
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
