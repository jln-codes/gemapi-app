"""Emprises autonomes SE/AH, avec fixtures locales réservées à la qualification."""
import unittest

import psycopg
from psycopg import sql

from gemapi_webapp.editing import path
from test_map_consultation import DisposableDemo

SHAPE = {"type": "MultiPolygon", "coordinates": [
    [[[4.70, 45.70], [4.71, 45.70], [4.71, 45.71], [4.70, 45.70]]],
    [[[4.74, 45.74], [4.75, 45.74], [4.75, 45.75], [4.74, 45.74]]],
]}


class Emprises(DisposableDemo, unittest.TestCase):
    def test_domaines_et_mutations(self):
        for family in ("systemes", "ah"):
            with self.subTest(family=family), self.login("patrimoine") as client:
                created = client.post(path(family), json={"contexte": "terrain", "champs": {
                    "designation": "Emprise témoin", "date_debut": "2026-01-01"}})
                self.assertEqual(created.status_code, 201, created.text)
                item = created.json()
                uid = item["id"]
                self.addCleanup(self.admin.execute, sql.SQL("DELETE FROM {} WHERE id=%s").format(sql.Identifier(family)), (uid,))
                self.assertIsNone(item["champs"]["geom"])
                url = path(family) + "/" + uid
                response = client.put(url, headers={"If-Match": '"'+item["revision"]+'"'},
                                      json={"contexte": "terrain", "champs": {"geom": SHAPE}})
                self.assertEqual(response.status_code, 200, response.text)
                updated = response.json()
                self.assertNotEqual(updated["revision"], item["revision"])
                self.assertEqual(updated["champs"]["geom"]["type"], "MultiPolygon")
                self.assertEqual(len(updated["champs"]["geom"]["coordinates"]), 2)
                query = sql.SQL("SELECT ST_NumGeometries(geom),modifie_par FROM {} WHERE id=%s").format(sql.Identifier(family))
                self.assertEqual(self.admin.execute(query, (uid,)).fetchone(), (2, "patrimoine"))
                for invalid in ("MULTIPOLYGON EMPTY", "POINT(2 2)", "MULTIPOLYGON(((0 0,1 1,1 0,0 1,0 0)))"):
                    with self.assertRaises(psycopg.Error), self.admin.transaction():
                        self.admin.execute(sql.SQL("UPDATE {} SET geom=ST_GeomFromText(%s,2154) WHERE id=%s").format(sql.Identifier(family)), (invalid,uid))
                with self.assertRaises(psycopg.Error), self.admin.transaction():
                    self.admin.execute(sql.SQL("UPDATE {} SET geom=ST_Multi(ST_MakeEnvelope(0,0,1,1,3947)) WHERE id=%s").format(sql.Identifier(family)), (uid,))
                with self.login("lecture") as reader:
                    self.assertEqual(reader.put(url, headers={"If-Match": '"'+updated["revision"]+'"'},
                                                json={"contexte":"terrain","champs":{"geom":None}}).status_code,403)
                self.assertEqual(client.put(url, headers={"If-Match": '"'+item["revision"]+'"'},
                                            json={"contexte":"terrain","champs":{"geom":None}}).status_code,409)
                cleared = client.put(url, headers={"If-Match": '"'+updated["revision"]+'"'},
                                     json={"contexte":"terrain","champs":{"geom":None}})
                self.assertEqual(cleared.status_code,200,cleared.text)
                self.assertIsNone(cleared.json()["champs"]["geom"])

    def test_proximite_geometries_et_rattachements(self):
        se, = self.admin.execute(
            "INSERT INTO systemes(designation,date_debut) VALUES ('Proximité SE témoin','2026-01-01') RETURNING id"
        ).fetchone()
        self.addCleanup(self.admin.execute, "DELETE FROM systemes WHERE id=%s", (se,))
        dike, = self.admin.execute(
            """INSERT INTO digues(designation,date_debut,systeme_endiguement_id,geom)
            VALUES ('Proximité digue témoin','2026-01-01',%s,
                ST_Transform(ST_GeomFromText('LINESTRING(4.7 45.7,4.9 45.7)',4326),2154)) RETURNING id""", (se,)
        ).fetchone()
        self.addCleanup(self.admin.execute, "DELETE FROM digues WHERE id=%s", (dike,))
        area, = self.admin.execute(
            """INSERT INTO ah(designation,date_debut,geom) VALUES ('Proximité AH témoin','2026-01-01',
               ST_Multi(ST_Transform(ST_MakeEnvelope(4.69,45.69,4.71,45.71,4326),2154))) RETURNING id"""
        ).fetchone()
        self.addCleanup(self.admin.execute, "DELETE FROM ah WHERE id=%s", (area,))
        params = dict(q="Proximité", longitude=4.7, latitude=45.7, rayon_m=500)
        with self.login("lecture") as reader:
            route = "/api/consultation/recherche"
            response = reader.get(route, params=params)
            self.assertEqual(response.status_code, 200, response.text)
            rows = {item["id"]: item["distance_m"] for item in response.json()["items"]}
            self.assertEqual(set(rows), {str(se),str(dike),str(area)})
            self.assertTrue(all(abs(value) < 0.1 for value in rows.values()))
            self.assertEqual(reader.get(route, params={**params, "longitude": 5}).json()["items"], [])
            self.assertEqual(reader.get(route, params={"longitude": 4.7}).status_code, 422)
        with self.login("patrimoine") as editor:
            response = editor.get("/api/edition/desordres/options/digue_id", params=params)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual([item["id"] for item in response.json()["items"]], [str(dike)])

    def test_lidar_et_localisation_independantes(self):
        roots = {}
        for family in ("systemes", "ah"):
            uid = self.admin.execute(sql.SQL("INSERT INTO {} (date_debut,designation) VALUES ('2026-01-01','Témoin LiDAR') RETURNING id").format(sql.Identifier(family))).fetchone()[0]
            roots[family] = uid
            self.addCleanup(self.admin.execute, sql.SQL("DELETE FROM {} WHERE id=%s").format(sql.Identifier(family)), (uid,))
        digue = self.admin.execute("""INSERT INTO digues (date_debut,designation,systeme_endiguement_id,geom)
            VALUES ('2026-01-01','Descendant indépendant',%s,ST_GeomFromText('LINESTRING(800000 6500000,800100 6500000)',2154)) RETURNING id""",(roots['systemes'],)).fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM digues WHERE id=%s",(digue,))
        selection = [{"type":"SE","id":str(roots['systemes'])},{"type":"AH","id":str(roots['ah'])}]
        with self.login("lecture") as client:
            hierarchy = client.get('/api/systemes-endiguement').json()
            self.assertIn('systemes',hierarchy)
            self.assertIn('amenagements_hydrauliques',hierarchy)
            catalogue = {item['famille']:item for item in client.get('/api/consultation/catalogue-carte').json()}
            for family,uid in roots.items():
                self.assertEqual(catalogue[family]['couche'],f'/api/consultation/couches/{family}')
                self.assertNotIn(str(uid), {r['id'] for r in client.get('/api/lidar/emprises').json()})
            no_emprise = client.post('/api/lidar/masks/v1',json={'ensembles':selection}).json()
            self.assertEqual([m['status'] for m in no_emprise['masks']],['EMPTY','EMPTY'])
            bbox = client.get(f"/api/consultation/systemes/{roots['systemes']}/emprise").json()['bbox']
            self.assertIsNotNone(bbox)
            self.admin.execute("UPDATE systemes SET geom=ST_Multi(ST_MakeEnvelope(810000,6510000,810020,6510030,2154)) WHERE id=%s",(roots['systemes'],))
            mixed = client.post('/api/lidar/masks/v1',json={'ensembles':selection}).json()
            masks = {m['type']:m for m in mixed['masks']}
            radius = mixed["radius_m"]
            expected = self.admin.execute("SELECT ST_Area(ST_Buffer(geom,%s,'quad_segs=8')),ST_Area(geom) FROM systemes WHERE id=%s",(radius,roots['systemes'])).fetchone()
            self.assertAlmostEqual(masks['SE']['area_m2'],expected[0],places=5)
            self.assertEqual(expected[1],600)
            self.assertEqual(masks['SE']['bbox'],[810000-radius,6510000-radius,810020+radius,6510030+radius])
            self.assertEqual(masks['AH']['status'],'EMPTY')
            self.admin.execute("UPDATE ah SET geom=ST_Multi(ST_Collect(ST_MakeEnvelope(810000,6510000,810020,6510030,2154),ST_MakeEnvelope(815000,6510000,815020,6510030,2154))) WHERE id=%s", (roots['ah'],))
            updated = {m['type']:m for m in client.post('/api/lidar/masks/v1',json={'ensembles':selection}).json()['masks']}
            expected = self.admin.execute("SELECT ST_Area(ST_Buffer(geom,%s,'quad_segs=8')),ST_Area(geom) FROM ah WHERE id=%s",(radius,roots['ah'])).fetchone()
            self.assertAlmostEqual(updated['AH']['area_m2'],expected[0],places=5)
            self.assertEqual(expected[1],1200)
            self.assertEqual(len(updated['AH']['geometry']['coordinates']),2)
            self.admin.execute("UPDATE systemes SET geom=NULL WHERE id=%s",(roots['systemes'],))
            result = {m['type']:m for m in client.post('/api/lidar/masks/v1',json={'ensembles':selection}).json()['masks']}
            self.assertEqual(result['SE']['status'],'EMPTY')
            self.assertEqual(client.get(f"/api/consultation/systemes/{roots['systemes']}/emprise").json()['bbox'],bbox)
            choice = [{'famille':'ah','id':str(roots['ah'])}]
            for history in (True,False):
                manifest = client.post('/api/terrain/perimetre',json={'choix':choice,'historique':history}).json()
                self.assertEqual(manifest['identite']['version_modele'],911)
                page = client.post('/api/terrain/perimetre',json={'choix':choice,'historique':history,'famille':'ah','empreinte':manifest['empreinte']}).json()
                self.assertEqual(len(page['items'][0]['champs']['geom']['coordinates']),2)
