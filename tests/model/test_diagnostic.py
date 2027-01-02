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

from test_map_consultation import DisposableDemo, ROOT, SCHEMA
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
            'BASEMAP_ADMIN_URL':f'http://127.0.0.1:{port}',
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
            self.assertEqual(info['application']['postgresql_version'].split('.')[0], '16')
            self.assertTrue(info['application']['postgis_version'])
            self.assertGreaterEqual(info['application']['uptime_seconds'], 0)
            self.assertNotIn('families', info['application'])
            storage=info['storage']
            tables, indexes = self.admin.execute("""SELECT sum(pg_table_size(c.oid)), sum(pg_indexes_size(c.oid))
                FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE n.nspname=%s AND c.relkind IN ('r','m','p')""",(SCHEMA,)).fetchone()
            self.assertEqual((storage['tables']['bytes'],storage['indexes']['bytes']),(tables,indexes))
            self.assertEqual(storage['total']['bytes'],sum(part['bytes'] for key,part in storage.items()
                if key!='total' and part['status']=='measured'))
            self.assertEqual(res.headers['Cache-Control'],'private, no-store')
            self.assertEqual(info['storage']['media']['referenced_present'],123)
            self.assertEqual(info['storage']['media']['referenced_missing'],20)
            self.assertNotIn(str(self.cache),res.text)
            self.assertEqual(reader.post('/api/diagnostic/lidar/estimate',json={}).status_code,403)
            self.assertEqual(reader.post('/api/diagnostic/lidar/stop',json={}).status_code,403)
            self.assertEqual(reader.post('/api/diagnostic/lidar/policy',json={'buffer_m':0}).status_code,403)
            self.assertEqual(reader.post('/api/diagnostic/services',json={},headers={'X-Gemapi-CSRF':'0'}).status_code,403)
            with patch.object(diagnostic_external,'probe',return_value={'status':'ok','check':'Témoin simulé',
                    'checked_at':'2027-01-01T10:00:00Z'}) as probe:
                self.assertEqual(reader.post('/api/diagnostic/services',json={}).status_code,200)
                cached=reader.post('/api/diagnostic/services',json={})
                self.assertEqual(cached.status_code,200)
                self.assertEqual(cached.json()['ign']['last_success_at'],'2027-01-01T10:00:00Z')
                self.assertEqual(probe.call_count,len(diagnostic_external.PROVIDERS))
            self.assertEqual(self.count(),0)
        # Montage complet : diagnostic non acquis, puis scénario borné de recouvrement.
        with self.login('patrimoine') as client:
            model=client.get('/api/diagnostic/lidar/coverage');self.assertEqual(model.status_code,200,model.text)
            self.assertEqual(model.json()['roots'],{'SE':{'admissible':3,'sans_emprise':1},'AH':{'admissible':4,'sans_emprise':1}})
            self.assertEqual(self.count(),0)
            self.assertEqual(model.json()['buffer_m'],25)
            print('Montagny:',model.json())
            default_policy=client.get('/api/lidar/policy').json()
            self.assertEqual(default_policy['buffer_m'],25)
            for invalid in (-1,101,'25',None,True):
                self.assertEqual(client.post('/api/diagnostic/lidar/policy',json={'buffer_m':invalid}).status_code,422)
            choices = [{"type": kind, "id": str(identifier)} for kind, identifier in
                       self.admin.execute("SELECT 'SE',id FROM systemes UNION ALL SELECT 'AH',id FROM ah")]
            original = self.admin.execute("SELECT md5(string_agg(coalesce(encode(ST_AsEWKB(geom),'hex'),'NULL'),',' ORDER BY id)) FROM systemes").fetchone()[0]
            for radius in (25,100,0):
                changed=client.post('/api/diagnostic/lidar/policy',json={'buffer_m':radius})
                self.assertEqual(changed.status_code,200,changed.text)
                self.assertEqual(changed.json()['buffer_m'],radius)
                reply=client.post('/api/lidar/masks/v1',json={'ensembles':choices})
                self.assertEqual(reply.status_code,200,reply.text)
                self.assertEqual(reply.json()['radius_m'],radius)
                for mask in reply.json()['masks']:
                    table = 'systemes' if mask['type']=='SE' else 'ah'
                    expected=self.admin.execute(
                        f"SELECT ST_Area(CASE WHEN %s=0 THEN ST_Transform(geom,2154) ELSE ST_Buffer(ST_Transform(geom,2154),%s,'quad_segs=8') END) FROM {table} WHERE id=%s",
                        (radius,radius,mask['id'])).fetchone()[0]
                    if expected is None:
                        self.assertEqual(mask['status'],'EMPTY')
                        self.assertIsNone(mask['geometry'])
                    else:
                        self.assertEqual(mask['status'],'READY')
                        self.assertAlmostEqual(mask['area_m2'], expected, places=5)
                self.assertEqual(self.count(),0)
            self.assertEqual(self.admin.execute("SELECT md5(string_agg(coalesce(encode(ST_AsEWKB(geom),'hex'),'NULL'),',' ORDER BY id)) FROM systemes").fetchone()[0],original)
            self.assertGreater(client.get('/api/lidar/policy').json()['policy_version'],default_policy['policy_version'])
            policy=client.get('/api/lidar/policy').json()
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
            immediate=client.post('/api/diagnostic/lidar/estimate',json={})
            self.assertEqual(immediate.status_code,200,immediate.text)
            again=immediate.json();self.assertLess(again['missing'],first['missing'])
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':again['estimation']}).status_code,200)
            done=self.wait_task(client,lambda job:job['state'] in ('completed','paused'))
            self.assertEqual(done['state'],'completed',done);print('Reprise:',done)
            final=client.get('/api/diagnostic/lidar/coverage').json();self.assertEqual(final['missing'],0)
            self.assertEqual(final['blocks'],final['data']+final['no_data']+final['no_coverage']);print('Bilan final:',final)
            self.assertNotEqual(final['surface_in_data_blocks_percent'],final['block_coverage_percent'])
            external_before=self.count()
            body={'ensembles':[{'type':'SE','id':str(se)}],'vue':{'crs':'EPSG:2154','bbox':[800000,6500000,800100,6500020],'level':1},'policy_version':policy['policy_version']}
            # The normal interactive route can derive its window from the preloaded native tile.
            planned=client.post('/api/lidar/blocks/v1/plan',json=body);self.assertEqual(planned.status_code,200,planned.text)
            for block in planned.json()['blocks']:
                result=client.post('/api/lidar/blocks/v1/read',json={**body,'bloc':{k:block[k] for k in ('id','ix','iy')}})
                self.assertEqual(result.status_code,200,result.text[:100] if result.status_code!=200 else '')
                self.assertIn(result.headers['X-Cache'],('HIT','DERIVED'))
            self.assertEqual(self.count(),external_before)
            old_buffer_estimate=client.post('/api/diagnostic/lidar/estimate',json={})
            self.assertEqual(old_buffer_estimate.status_code,200,old_buffer_estimate.text)
            changed_buffer=client.post('/api/diagnostic/lidar/policy',json={'buffer_m':25})
            self.assertEqual(changed_buffer.status_code,200,changed_buffer.text)
            self.assertEqual(client.post('/api/diagnostic/lidar/start',json={'estimation':old_buffer_estimate.json()['estimation']}).status_code,409)
            expanded=client.get('/api/diagnostic/lidar/coverage')
            self.assertEqual(expanded.status_code,200,expanded.text)
            self.assertGreater(expanded.json()['area_m2'],final['area_m2'])
            self.assertGreaterEqual(expanded.json()['valid_cached'],final['valid_cached'])
            self.assertEqual(self.count(),external_before)
            self.assertEqual(client.post('/api/diagnostic/lidar/policy',json={'buffer_m':0}).status_code,200)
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
        # Le nouveau moteur reste le propriétaire du cache jusqu’à la fin de la suite.
        os.environ.update(BASEMAP_RASTER_URL=f'http://127.0.0.1:{port}',BASEMAP_ADMIN_URL=f'http://127.0.0.1:{port}')
        with self.login('patrimoine') as client:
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

    def test_acquisitions_instance(self):
        url = '/api/diagnostic/acquisitions'
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {
            'HYDROMETEO_ROOT':root, 'AUTH_DEMO_LOGIN':'lecture',
            'GEMAPI_LIDAR_OPERATORS':'["lecture","patrimoine","prestation"]',
            'GEMAPI_LIDAR_CONTROLLERS':'["lecture","patrimoine"]',
            'RADAR_API_KEY':'private-sentinel'
        }), patch('gemapi_webapp.hydrometeo.runtime.Runtime.execute') as collect:
            with self.login('patrimoine') as admin:
                data = admin.get(url).json()
                self.assertTrue(data['editable'])
                self.assertEqual(data['enabled'], [])
                self.assertEqual(data['seconds'], dict(arome=3600, arpege=3600, radar=120,
                    infoclimat=3600, hubeau=900, vigicrues=900))
                body = dict(revision=data['revision'], hubeau=300, vigicrues=1800)
                self.assertEqual(admin.post(url,json=body,headers={'X-Gemapi-CSRF':'0'}).status_code,403)
                for change in (dict(radar=300), dict(hubeau=True), dict(hubeau='300'),
                               dict(vigicrues=0), dict(vigicrues=300.0), dict(hubeau=600)):
                    self.assertEqual(admin.post(url,json=body|change).status_code,422)
                self.assertEqual(admin.post(url,json=body).status_code,200)
                self.assertEqual(admin.post(url,json=body).status_code,409)
            for login in ('lecture','prestation'):
                with self.login(login) as reader:
                    response = reader.get(url)
                    self.assertNotIn('private-sentinel',response.text)
                    self.assertEqual(response.headers['Cache-Control'],'private, no-store')
                    data = response.json()
                    self.assertFalse(data['editable'])
                    self.assertEqual(data['seconds']['hubeau'],300)
                    self.assertEqual(data['seconds']['vigicrues'],1800)
                    self.assertEqual(reader.post(url,json=body|dict(revision=data['revision'])).status_code,403)
            collect.assert_not_called()

    def test_public_diagnostic_and_explicit_exclusion_from_management(self):
        from gemapi_webapp import diagnostic_external
        environment = {'AUTH_DEMO_LOGIN':'lecture', 'GEMAPI_DIAGNOSTIC_READERS':'[]',
                       'GEMAPI_LIDAR_OPERATORS':'["lecture"]', 'GEMAPI_LIDAR_CONTROLLERS':'["lecture"]',
                       'MISTRAL_API_KEY':'private-sentinel'}
        with patch.dict(os.environ,environment), self.login('lecture') as demo:
            self.assertEqual(demo.get('/api/diagnostic/capabilities').json(),
                             dict(read=True,preload=False,control=False))
            with patch.object(diagnostic_external,'probe') as probe:
                response=demo.get('/api/diagnostic')
                self.assertEqual(response.status_code,200,response.text)
                probe.assert_not_called()
            with patch.object(diagnostic_external,'probe',side_effect=lambda name:
                              {'status':'auth_refused' if name=='mistral' else 'ok',
                               'checked_at':'2027-01-01T10:00:00Z'}) as probe:
                self.assertEqual(demo.post('/api/diagnostic/services',json={},
                                           headers={'X-Gemapi-CSRF':'0'}).status_code,403)
                result=demo.post('/api/diagnostic/services',json={})
                self.assertEqual(result.status_code,200,result.text)
                self.assertEqual(result.json()['mistral']['status'],'auth_refused')
                self.assertEqual(set(result.json()),set(diagnostic_external.PROVIDERS))
                self.assertEqual(probe.call_count,len(diagnostic_external.PROVIDERS))
                self.assertNotIn('private-sentinel',result.text)
            self.assertNotIn('private-sentinel',response.text)
            self.assertNotIn(str(self.cache),response.text)
            self.assertNotIn('MISTRAL_API_KEY',response.text)
            data=response.json()
            self.assertEqual(data['services']['mistral']['status'],'not_verified')
            self.assertEqual(data['application']['model'],911)
            self.assertTrue(data['application']['compatible'])
            self.assertEqual(data['application']['srid'],2154)
            for key in ('version','build_id','uptime_seconds','sql_ms','postgresql_version','postgis_version'):
                self.assertIsNotNone(data['application'][key])
            self.assertNotIn('families',data['application'])
            for key in ('tables','indexes','media','cartography','lidar'):
                self.assertEqual(data['storage'][key]['status'],'measured',(key,data['storage'],data['infrastructure']))
            self.assertEqual(data['infrastructure']['renderer']['status'],'ok')
            self.assertGreater(data['infrastructure']['cache_capacity']['available_bytes'],0)
            before=self.count()
            coverage=demo.get('/api/diagnostic/lidar/coverage')
            self.assertEqual(coverage.status_code,200,coverage.text)
            self.assertNotIn('estimation',coverage.json())
            self.assertEqual(coverage.json(),demo.get('/api/diagnostic/lidar/coverage').json())
            self.assertEqual(self.count(),before)
            self.assertEqual(demo.get('/api/diagnostic/lidar/task').status_code,403)
            for path,body in (('/lidar/estimate',{}),('/lidar/start',{}),
                              ('/lidar/stop',{}),('/lidar/policy',{'buffer_m':0})):
                self.assertEqual(demo.post('/api/diagnostic'+path,json=body).status_code,403)

    def test_collection_opt_in_reads_without_click_acquisitions(self):
        from gemapi_webapp.hydrometeo.runtime import Runtime
        from gemapi_webapp.rain_schedule import service_territory
        from gemapi_webapp.environment_routes import provider_territory
        from gemapi_webapp.hydrometeo.archive import scope
        from gemapi_webapp.hydrometeo.grids import grid, store_field
        import numpy as np
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {
            'AUTH_DEMO_LOGIN':'lecture', 'AUTH_DEMO_PASSWORD':self.password,
            'HYDROMETEO_ROOT':tmp, 'HYDROMETEO_SOURCES':'arome,arpege,radar',
            'HYDROMETEO_RESERVE_MB':'100', 'AROME_API_KEY':'', 'ARPEGE_API_KEY':'',
            'RADAR_API_KEY':'',
        }), patch('gemapi_webapp.hydrometeo.transport.requests.Session.get',
                  side_effect=AssertionError('Connexion interdite')) as network:
            runtime = Runtime()
            territory = service_territory(provider_territory)
            runtime.tick(lambda:territory)
            store = runtime.store
            area = scope(territory)
            run = int(time.time())//3600*3600
            with store.connection(True) as db:
                for h in (24,48,72,96):
                    end = run+h*3600
                    mask = np.array([[True]])
                    values = np.array([[float(h)]],'<f8')
                    field = (dict(grid=grid('EPSG:4326',4.7,45.7,.1,(1,1)),unit='mm',start=end-86400),
                             values.tobytes()+mask.tobytes(),mask)
                    store_field(store,db,area,'arpege','P1D',end,field,run=run)
            for login in ('lecture','patrimoine'):
                with self.login(login) as client:
                    url='/api/meteo/precipitations'
                    for _ in range(50):
                        forecast=client.get(url+'/echances')
                        if forecast.status_code != 503 or forecast.json()['detail']['code'] != 'initialisation':
                            break
                        time.sleep(.1)
                    self.assertEqual(forecast.status_code,200,forecast.text)
                    self.assertEqual(len(forecast.json()['forecast_steps']),4)
                    self.assertEqual(client.get(url).json()['cells'][0]['value_mm'],24)
                    catalog = client.get('/api/hydrometeo/catalogue').json()
                    self.assertEqual(catalog['area'], area)
                    params = dict(area=area, source='arpege', start=run, end=run+86400,
                                  hours=24, at=catalog['at'], run=run, support='basin')
                    series = '/api/hydrometeo/serie'
                    if catalog['basin']:
                        self.assertEqual(client.get(series,params=params).json()['totals'][0]['origin'],'P1D')
                    self.assertEqual(client.get(series,params=dict(params,area='autre')).status_code,422)
                    self.assertNotIn('png',client.get('/api/hydrometeo/radar').json())
                    diagnostic=client.get('/api/diagnostic').json()
                    self.assertNotIn(tmp,json.dumps(diagnostic))
                    self.assertEqual(diagnostic['hydrometeo']['sources']['arpege']['present'],4)
                    self.assertEqual(diagnostic['storage']['hydrometeo']['status'],'measured')
                    self.assertGreater(diagnostic['storage']['hydrometeo']['bytes'],0)
            network.assert_not_called()
