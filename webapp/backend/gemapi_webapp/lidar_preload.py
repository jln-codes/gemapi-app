"""Voluntary native server coverage, using the existing authorized mask and tile service."""
from __future__ import annotations

import asyncio
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
from uuid import uuid4

from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool

from . import field_scope, lidar_distribution, lidar_routes
from .lidar_masks_http import LidarEnsemble
from .rain_cache import RainCache

MAX_BLOCKS = 8192
MAX_BATCHES = 512
ESTIMATE_SECONDS = 90
TTL = 300
TILE = 256
FLOAT_BYTES = 512 * 512 * 4
# Indicative, uncompressed Float32 plus a margin for TIFF metadata/compression.
ESTIMATED_BYTES = math.ceil(FLOAT_BYTES * 1.1) + 4096


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def scope_key(db):
    """The snapshot includes NULL roots, new roots and modified declared shapes."""
    identity = field_scope.identity(db)
    rows = db.rows(f"""SELECT kind,id,md5(ST_AsEWKB(geom)) AS shape,
                       ST_NPoints(geom) AS vertices
                       FROM (SELECT 'SE' AS kind,id,geom FROM {db.schema}.systemes
                       UNION ALL SELECT 'AH',id,geom FROM {db.schema}.ah) roots
                       ORDER BY kind,id LIMIT 1025""")
    if len(rows) > 1024 or sum(row['vertices'] or 0 for row in rows) > 200000:
        raise HTTPException(413, 'Patrimoine trop étendu pour un bilan exhaustif borné.')
    stamp = hashlib.sha256(json.dumps([identity, rows, lidar_routes.policy()], default=str, sort_keys=True).encode()).hexdigest()
    return stamp, rows


def snapshot(db):
    policy = lidar_routes.policy()
    stamp, rows = scope_key(db)
    counts = {kind: {"admissible": sum(row['kind'] == kind and row['shape'] is not None for row in rows),
                     "sans_emprise": sum(row['kind'] == kind and row['shape'] is None for row in rows)}
              for kind in ('SE', 'AH')}
    selection = [LidarEnsemble(type=row['kind'], id=row['id']) for row in rows if row['shape'] is not None]
    coverage = {"version": "LIDAR_MASK_V1", "crs": "EPSG:2154", "masks": [{"status": "EMPTY", "geometry": None}]}
    area = 0
    if selection:
        try:
            masks, coverage = lidar_distribution.authorized_masks(db, SimpleNamespace(ensembles=selection),
                policy['buffer_m'],deadline_ns=time.perf_counter_ns()+20_000_000_000)
        except TimeoutError:
            raise HTTPException(413,'Limite de calcul des emprises atteinte.') from None
        if any(mask['status'] != 'READY' for mask in masks['masks']):
            raise HTTPException(409, 'Une emprise déclarée ne permet pas un calcul LiDAR valide.')
        geometry = coverage['masks'][0]['geometry']
        area = db.db.execute('SELECT ST_Area(ST_SetSRID(ST_GeomFromGeoJSON(%s),2154))',
                             (json.dumps(geometry),)).fetchone()[0]
    if policy != lidar_routes.policy():
        raise HTTPException(409, "Tampon LiDAR modifié pendant le bilan.")
    return stamp, coverage, counts, area, policy


def view(bounds):
    return {'crs': 'EPSG:2154', 'bbox': bounds, 'level': 0}


def polygon_boxes(coverage):
    geometry = coverage['masks'][0]['geometry']
    if geometry:
        for polygon in geometry['coordinates']:
            outer = polygon[0]
            yield [math.floor(min(p[0] for p in outer)/TILE)*TILE,
                   math.floor(min(p[1] for p in outer)/TILE)*TILE,
                   math.ceil(max(p[0] for p in outer)/TILE)*TILE,
                   math.ceil(max(p[1] for p in outer)/TILE)*TILE]


def split(box):
    axis = 0 if box[2]-box[0] >= box[3]-box[1] else 1
    pivot = math.floor((box[axis]+box[axis+2])/(2*TILE))*TILE
    if not box[axis] < pivot < box[axis+2]:
        raise HTTPException(413, 'Un bloc natif dépasse les limites de planification.')
    first, last = box.copy(), box.copy()
    first[axis+2] = last[axis] = pivot
    return first, last


@dataclass
class Estimate:
    context: str
    stamp: str
    coverage: dict
    blocks: dict
    summary: dict
    generation: str | None
    created: float


class Preload:
    """One server task, with a small restart marker and the cache as recovery record."""
    def __init__(self):
        self.estimates = {}
        self.job = {'state': 'idle'}
        self.task = None
        self.estimating = False
        self.cancel = None
        self.loaded = False

    def state_path(self):
        root = RainCache().root.absolute()
        if any(part.is_symlink() for part in (root, *root.parents)):
            raise OSError('Unsafe state directory')
        return root/'lidar-preload-state.json'

    def installation(self):
        return [os.getenv('FIELD_INSTANCE_ID'), os.getenv('FIELD_DATA_EPOCH')]

    def restore(self):
        if self.loaded:
            return
        self.loaded = True
        try:
            path = self.state_path()
            if path.is_symlink():
                raise OSError('Unsafe state file')
            with path.open('rb') as stream:
                saved = json.loads(stream.read(4096))
            if saved['installation'] != self.installation():
                return
            previous = saved['job']
            state = previous['state']
            if state not in ('running','stopping','paused','completed'):
                raise ValueError('Invalid state')
            counts = {key:value for key,value in previous.items() if key in
                      ('total','processed','present','acquired','no_coverage','no_data','errors','requests','transferred_bytes','duration_ms')
                      and type(value) is int and value >= 0}
            self.job = {'state':'completed' if state=='completed' else 'paused', **counts,
                        'message':'Dernier état avant redémarrage. Recalculer le bilan du cache.'}
        except FileNotFoundError:
            return
        except (OSError,ValueError,TypeError,KeyError,AttributeError):
            self.job = {'state':'paused','message':'État de préchargement indisponible. Recalculer le bilan.'}

    def persist(self, job=None):
        path = self.state_path()
        path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        if path.is_symlink():
            raise OSError('Unsafe state file')
        fd, temporary = tempfile.mkstemp(prefix='.lidar-state-', dir=path.parent)
        try:
            with os.fdopen(fd,'w') as stream:
                json.dump({'installation':self.installation(),'job':dict(self.job if job is None else job)},stream)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary,path)
        finally:
            Path(temporary).unlink(missing_ok=True)

    async def inventory(self, client, context, read_snapshot, read_stamp, cache_storage):
        if self.estimating or (self.task and not self.task.done()):
            raise HTTPException(409, 'Un bilan ou un préchargement LiDAR est déjà en cours.')
        self.estimating = True
        start = time.monotonic()
        try:
            stamp, coverage, counts, area, policy = await run_in_threadpool(read_snapshot)
            blocks, generation, attempts = {}, None, 0
            pending = list(polygon_boxes(coverage))
            while pending:
                if attempts >= MAX_BATCHES or len(blocks) > MAX_BLOCKS or time.monotonic()-start > ESTIMATE_SECONDS:
                    raise HTTPException(413, 'Limites du bilan exhaustif atteintes. Aucun préchargement lancé.')
                attempts += 1
                bounds = pending.pop()
                try:
                    code, _, raw = await asyncio.wait_for(lidar_distribution._internal_call('/internal/lidar/v1/native-inventory',
                        {'masks': coverage, 'view': view(bounds)}, max_bytes=256*1024, client=client),
                        timeout=max(.1,ESTIMATE_SECONDS-(time.monotonic()-start)))
                except TimeoutError:
                    raise HTTPException(413,'Durée maximale du bilan atteinte.') from None
                if code == 413:
                    pending.extend(split(bounds))
                    continue
                if code != 200:
                    raise HTTPException(503, 'Inventaire du cache LiDAR indisponible.')
                result = json.loads(raw)
                if result['level'] != 0 or result['resolution_m'] != .5:
                    raise HTTPException(503, 'Plan natif à 50 cm indisponible.')
                if generation is not None and generation != result['generation']:
                    raise HTTPException(409, 'Génération LiDAR modifiée pendant le bilan.')
                generation = result['generation']
                for block in result['blocks']:
                    if block['status'] not in {'data','no_data','no_coverage','missing','invalid'}:
                        raise HTTPException(503, 'Inventaire LiDAR illisible.')
                    blocks[block['id']] = block
            if len(blocks) > MAX_BLOCKS:
                raise HTTPException(413, 'Limite de blocs du bilan exhaustif atteinte.')
            planned_area = sum(block['useful_area_m2'] for block in blocks.values())
            if not math.isclose(planned_area, area, rel_tol=1e-8, abs_tol=0.01):
                raise HTTPException(409, 'La couverture planifiée ne restitue pas toute la surface déclarée.')
            # Recheck the entire scope, independently of any retained inventory.
            new_stamp = await run_in_threadpool(read_stamp)
            if new_stamp != stamp:
                raise HTTPException(409, 'Les emprises ont changé pendant le bilan.')
            storage = await cache_storage()
            available = storage.get('available_bytes') if storage else None
            states = Counter(block['status'] for block in blocks.values())
            remaining = states['missing'] + states['invalid']
            useful_in_data = sum(block['useful_area_m2'] for block in blocks.values() if block['status'] == 'data')
            # Surface of the declared mask inside data-bearing blocks, not a
            # count of valid samples within that mask. Useful tiles are disjoint.
            summary = {'checked_at': timestamp(), 'roots': counts, 'area_m2': area, 'buffer_m': policy['buffer_m'], 'blocks': len(blocks),
                'data': states['data'], 'no_data': states['no_data'], 'no_coverage': states['no_coverage'],
                'missing': states['missing'], 'invalid': states['invalid'],
                'valid_cached': states['data']+states['no_data'],
                'float32_bytes': len(blocks)*FLOAT_BYTES, 'stored_bytes': sum(b.get('bytes',0) for b in blocks.values()),
                'estimated_transfer_bytes': remaining*ESTIMATED_BYTES, 'available_bytes': available,
                'fits': remaining == 0 or isinstance(available, int) and remaining*ESTIMATED_BYTES <= available,
                'duration_ms': round((time.monotonic()-start)*1000), 'batches': attempts,
                'block_coverage_percent': round(100*states['data']/len(blocks),1) if blocks else None,
                'partial_data': sum(block['status']=='data' and block['valid_pixels'] < 512*512 for block in blocks.values()),
                'surface_in_data_blocks_m2': useful_in_data,
                'surface_in_data_blocks_percent': round(100*min(useful_in_data,area)/area,1) if area else None}
            return Estimate(context, stamp, coverage, blocks, summary, generation, time.monotonic())
        finally:
            self.estimating = False

    def remember(self, estimate):
        now = time.monotonic()
        self.estimates = {key: value for key, value in self.estimates.items()
                          if now-value.created < TTL and value.context != estimate.context}
        if len(self.estimates) >= 20:
            self.estimates.pop(min(self.estimates,key=lambda key:self.estimates[key].created))
        key = str(uuid4())
        self.estimates[key] = estimate
        return key

    def start(self, key, context, client, check):
        if self.task and not self.task.done():
            raise HTTPException(409, 'Un préchargement est déjà en cours.')
        estimate = self.estimates.get(key)
        if not estimate or estimate.context != context or time.monotonic()-estimate.created >= TTL:
            raise HTTPException(409, 'Recalculer et confirmer une estimation récente.')
        if not estimate.summary['fits']:
            raise HTTPException(409, 'Budget du cache insuffisant ou indisponible.')
        self.estimates.pop(key)
        self.cancel = asyncio.Event()
        self.job = {'state': 'running', 'started_at': timestamp(), 'total': len(estimate.blocks), 'processed': 0,
                    'present': 0, 'acquired': 0, 'no_coverage': 0, 'no_data': 0, 'errors': 0,
                    'requests': 0, 'transferred_bytes': 0}
        try:
            self.persist()
        except OSError:
            self.job = {'state':'paused','message':'État technique du préchargement indisponible.'}
            raise HTTPException(503,self.job['message']) from None
        self.task = asyncio.create_task(self.run(estimate, client, check))
        return dict(self.job)

    async def run(self, estimate, client, check):
        started = time.monotonic()
        outcome = {"state":"paused", "message":"Préchargement interrompu. Recalculer le bilan."}
        async def verify():
            if self.cancel.is_set():
                raise asyncio.CancelledError
            if await run_in_threadpool(check) != estimate.stamp:
                raise HTTPException(409, 'Patrimoine, identité ou autorisation modifiés. Recalculer le bilan.')
        try:
            for block in estimate.blocks.values():
                await verify()
                bounds = block['bbox']
                body = {'masks': estimate.coverage, 'view': view(bounds),
                        'block': {k:block[k] for k in ('id','ix','iy')}}
                # During network work the SQL transaction is closed. Revalidate
                # frequently and cancel the internal subscriber if access is lost.
                work = asyncio.create_task(lidar_distribution._internal_call('/internal/lidar/v1/native-acquire',
                    body, max_bytes=4096, client=client))
                try:
                    while not work.done():
                        await asyncio.wait({work}, timeout=1)
                        await verify()
                    code, _, raw = await work
                finally:
                    if not work.done():
                        work.cancel()
                        await asyncio.gather(work, return_exceptions=True)
                if code != 200:
                    self.job['errors'] += 1
                    try:
                        failed = json.loads(raw)
                        self.job['requests'] += int(failed.get('requests',0))
                        self.job['transferred_bytes'] += int(failed.get('downloaded_bytes',0))
                    except (ValueError,TypeError,AttributeError):
                        pass
                    raise HTTPException(503, 'Acquisition interrompue (fournisseur, capacité ou cache). Recalculer le bilan.')
                value = json.loads(raw)
                if value['status'] == 'NO_COVERAGE':
                    self.job['no_coverage'] += 1
                elif value['status'] == 'NO_DATA':
                    self.job['no_data'] += 1
                elif value['status'] != 'DATA':
                    raise HTTPException(503, 'Résultat LiDAR invalide.')
                if value['cache'] == 'CREATED':
                    self.job['acquired'] += 1
                elif value['status'] != 'NO_COVERAGE':
                    self.job['present'] += 1
                self.job['requests'] += value['requests']
                self.job['transferred_bytes'] += value['downloaded_bytes']
                self.job['processed'] += 1
                await run_in_threadpool(self.persist)
                await asyncio.sleep(.2)  # low priority, at most one preload subscriber
            await verify()
            # A completed acquisition is not a permanent guarantee against LRU.
            outcome = {'state':'completed', 'message':'Acquisitions traitées. Actualiser le bilan du cache pour vérifier la couverture.'}
        except asyncio.CancelledError:
            outcome = {'state':'paused', 'message':'Acquisition interrompue. Recalculer le bilan pour reprendre.'}
        except HTTPException as error:
            outcome = {'state':'paused', 'message':error.detail}
        except Exception:
            outcome = {'state':'paused', 'message':'Session ou service indisponible. Recalculer le bilan pour reprendre.'}
        finally:
            # Publier l'état terminal après sa sauvegarde. Une estimation
            # immédiate doit pouvoir reprendre la tâche effectivement arrêtée.
            final = {**self.job, **outcome, 'finished_at':timestamp(),
                     'duration_ms':round((time.monotonic()-started)*1000)}
            try:
                await run_in_threadpool(self.persist, final)
            except OSError:
                final.update(state='paused',message='État technique indisponible. Recalculer le bilan.')
            self.job = final

    async def close(self):
        if self.task and not self.task.done():
            self.cancel.set()
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
