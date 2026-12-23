"""Qualification of the private routes against a disposable Montagny and real cache owner."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch
from uuid import uuid4

from test_map_consultation import DisposableDemo, ROOT
from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE


class Diagnostic(DisposableDemo, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        tmp = tempfile.TemporaryDirectory(prefix='gemapi-diagnostic-')
        cls.addClassCleanup(tmp.cleanup)
        cls.cache = Path(tmp.name)/'cache'
        cls.cache.mkdir()
        cls.token = 'qualification-lidar-interne-' + str(uuid4())
        port = cls.start_renderer()
        cls.enterClassContext(patch.dict(os.environ, {'BASEMAP_RASTER_URL':f'http://127.0.0.1:{port}',
            'BASEMAP_ADMIN_TOKEN':cls.token,'LIDAR_INTERNAL_TOKEN':cls.token,'ENVIRONMENT_CACHE_ROOT':str(Path(tmp.name)/'environment'),
            'GEMAPI_DIAGNOSTIC_READERS':'["lecture","patrimoine"]','GEMAPI_LIDAR_OPERATORS':'["patrimoine"]',
            'GEMAPI_LIDAR_CONTROLLERS':'["patrimoine"]'}))

    @classmethod
    def start_renderer(cls):
        process = subprocess.Popen(['node', str(ROOT/'tests/fixtures/lidar-preload-server.mjs'),str(cls.cache),cls.token],
                                   cwd=ROOT,stdout=subprocess.PIPE,text=True)
        cls.addClassCleanup(process.wait, 15)
        cls.addClassCleanup(process.terminate)
        cls.addClassCleanup(process.stdout.close)
        cls.renderer = process
        return int(process.stdout.readline())

    def count(self):
        p=self.cache/'fixture-requests.log'
        return len(p.read_text().splitlines()) if p.exists() else 0

    def wait_task(self, client, predicate):
        deadline=time.monotonic()+80
        while time.monotonic()<deadline:
            task=client.get('/api/diagnostic/lidar/task').json()
            if predicate(task): return task
            time.sleep(.15)
        self.fail(f'Tâche non terminée: {task}')

    def test_diagnostic_and_native_preload(self):
        from gemapi_webapp import diagnostic_external
        with self.login('prestation') as denied:
            self.assertEqual(denied.get('/api/diagnostic/capabilities').json(),dict(read=False,preload=False,control=False))
            for path in ('','/lidar/coverage','/lidar/task'):
                self.assertEqual(denied.get('/api/diagnostic'+path).status_code,403)
            self.assertEqual(denied.post('/api/diagnostic/lidar/estimate',json={}).status_code,403)
        with self.login('lecture') as reader:
            with patch.object(diagnostic_external,'probe',side_effect=AssertionError('Opening must not probe')):
                res=reader.get('/api/diagnostic');self.assertEqual(res.status_code,200,res.text)
            info=res.json(); self.assertEqual(info['application']['signature'],MODEL_SIGNATURE)
            self.assertEqual(info['application']['srid'],2154)
            self.assertEqual(res.headers['Cache-Control'],'private, no-store')
            self.assertEqual(info['storage']['media']['referenced_present'],123)
            self.assertEqual(info['storage']['media']['referenced_missing'],20)
            self.assertNotIn(str(self.cache),res.text)
            self.assertEqual(reader.post('/api/diagnostic/lidar/estimate',json={}).status_code,403)
            self.assertEqual(reader.post('/api/diagnostic/lidar/stop',json={}).status_code,403)
            self.assertEqual(reader.post('/api/diagnostic/services',json={},headers={'X-Gemapi-CSRF':'0'}).status_code,403)
            with patch.object(diagnostic_external,'probe',return_value={'status':'ok','check':'Témoin simulé'}) as probe:
                self.assertEqual(reader.post('/api/diagnostic/services',json={}).status_code,200)
                self.assertEqual(reader.post('/api/diagnostic/services',json={}).status_code,200)
                self.assertEqual(probe.call_count,10)
            self.assertEqual(self.count(),0)
        # Montage complet : diagnostic non acquis, puis scénario borné de recouvrement.
        with self.login('patrimoine') as client:
            model=client.get('/api/diagnostic/lidar/coverage');self.assertEqual(model.status_code,200,model.text)
            self.assertEqual(model.json()['roots'],{'SE':{'admissible':3,'sans_emprise':1},'AH':{'admissible':4,'sans_emprise':1}})
            self.assertEqual(self.count(),0)
            print('Montagny:',model.json())
            # Réduire uniquement le jeu jetable pour exercer reprise, NoData et couverture commune.
            self.admin.execute('UPDATE systemes SET geom=NULL; UPDATE ah SET geom=NULL')
            se=self.admin.execute("UPDATE systemes SET geom=ST_Multi(ST_MakeEnvelope(800000,6500000,801600,6500010,2154)) WHERE id=(SELECT id FROM systemes LIMIT 1) RETURNING id").fetchone()[0]
            self.admin.execute("UPDATE ah SET geom=ST_Multi(ST_Collect(ST_MakeEnvelope(800010,6500000,800100,6500010,2154),ST_MakeEnvelope(801700,6500000,801710,6500010,2154))) WHERE id=(SELECT id FROM ah LIMIT 1)")
            estimate=client.post('/api/diagnostic/lidar/estimate',json={});self.assertEqual(estimate.status_code,200,estimate.text)
            first=estimate.json(); self.assertEqual(first['area_m2'],16100)
            self.assertEqual(first['missing'],first['blocks']);self.assertEqual(self.count(),0)
            (self.cache/'budget-insufficient').touch()
            denied=client.post('/api/diagnostic/lidar/start',json={'estimation':first['estimation']});self.assertEqual(denied.status_code,409)
            (self.cache/'budget-insufficient').unlink()
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':first['estimation']}).status_code,200)
            self.wait_task(client,lambda job:job['processed']>=1)
            self.assertEqual(client.post('/api/diagnostic/lidar/stop').status_code,200)
            paused=self.wait_task(client,lambda job:job['state']=='paused')
            print('Interruption:',paused)
            again=client.post('/api/diagnostic/lidar/estimate',json={}).json();self.assertLess(again['missing'],first['missing'])
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':again['estimation']}).status_code,200)
            done=self.wait_task(client,lambda job:job['state'] in ('completed','paused'))
            self.assertEqual(done['state'],'completed',done);print('Reprise:',done)
            final=client.get('/api/diagnostic/lidar/coverage').json();self.assertEqual(final['missing'],0)
            self.assertEqual(final['blocks'],final['data']+final['no_data']+final['no_coverage']);print('Bilan final:',final)
            self.assertNotEqual(final['surface_in_data_blocks_percent'],final['block_coverage_percent'])
            external_before=self.count()
            body={'ensembles':[{'type':'SE','id':str(se)}],'vue':{'crs':'EPSG:2154','bbox':[800000,6500000,800100,6500020],'level':1},'policy_version':2}
            # The normal interactive route can derive its window from the preloaded native tile.
            planned=client.post('/api/lidar/blocks/v1/plan',json=body);self.assertEqual(planned.status_code,200,planned.text)
            for block in planned.json()['blocks']:
                result=client.post('/api/lidar/blocks/v1/read',json={**body,'bloc':{k:block[k] for k in ('id','ix','iy')}})
                self.assertEqual(result.status_code,200,result.text[:100] if result.status_code!=200 else '')
                self.assertIn(result.headers['X-Cache'],('HIT','DERIVED'))
            self.assertEqual(self.count(),external_before)
            self.assertEqual(self.admin.execute(MODEL_STRUCTURE,('Carte d\'essai',)).fetchone()[0],MODEL_SIGNATURE)
            # A stale estimation cannot authorize acquisition of an old perimeter.
            stale=client.post('/api/diagnostic/lidar/estimate',json={}).json()
            self.admin.execute('UPDATE systemes SET geom=ST_Multi(ST_MakeEnvelope(801800,6500000,803600,6500010,2154)) WHERE id=%s',(se,))
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':stale['estimation']}).status_code,409)
            changed=client.post('/api/diagnostic/lidar/estimate',json={}).json()
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':changed['estimation']}).status_code,200)
            with patch.dict(os.environ,{'GEMAPI_LIDAR_OPERATORS':'[]'}):
                # The administrator's read/control grant stays valid, but the job cannot acquire.
                paused=self.wait_task(client,lambda job:job['state']=='paused')
                self.assertIn('habilit',paused['message'].lower())
            resumed=client.post('/api/diagnostic/lidar/estimate',json={}).json()
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':resumed['estimation']}).status_code,200)
            self.wait_task(client,lambda job:job['processed']>=1)
            # Closing the application cancels the subscriber and preserves the restart marker.
        before_restart=self.count()
        self.renderer.terminate();self.renderer.wait(timeout=15)
        port=self.start_renderer()
        with patch.dict(os.environ,{'BASEMAP_RASTER_URL':f'http://127.0.0.1:{port}'}), self.login('patrimoine') as client:
            job=client.get('/api/diagnostic/lidar/task').json();self.assertEqual(job['state'],'paused',job)
            resumed=client.post('/api/diagnostic/lidar/estimate',json={}).json()
            self.assertEqual(self.count(),before_restart)
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':resumed['estimation']}).status_code,200)
            # A fresh geometry change invalidates the authorized mask during the task.
            self.admin.execute('UPDATE systemes SET geom=NULL WHERE id=%s',(se,))
            job=self.wait_task(client,lambda job:job['state']=='paused')
            self.assertIn('modifiés',job['message'])
            # Retained files are still present but no longer count for the removed SE.
            last=client.get('/api/diagnostic/lidar/coverage').json()
            self.assertEqual(last['roots']['SE']['admissible'],0)
            self.assertGreaterEqual(last['valid_cached'],1)
