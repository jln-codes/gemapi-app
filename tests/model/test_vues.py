"""Contrat des Vues, catalogue fermé et vérification sur PostgreSQL jetable."""
import csv
import io
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path

from gemapi_webapp.base_reads import catalogue, compatible, aggregation, axes, compatible_axes
from test_base_consultation import payload
from test_map_consultation import DisposableDemo


class CatalogueTest(unittest.TestCase):
    def test_relations(self):
        self.assertEqual({r["id"] for r in catalogue()["roots"] if not r["selectable"]},
                         {"photos", "observations"})
        for pair in (("digues", "cours_eau"), ("ah", "cours_eau"), ("desordres", "prestations"),
                     ("prestations", "troncons_virtuels"), ("observations", "prestations")):
            self.assertFalse(compatible(*pair))
        for pair in (("cours_eau", "prestations"), ("photos", "systemes"), ("photos", "desordres")):
            self.assertTrue(compatible(*pair))
        self.assertFalse(compatible_axes("ah", "digues"))
        self.assertTrue(compatible_axes("systemes", "digues"))

    def test_semantique(self):
        self.assertTrue({"annee", "prestataire", "type_prestation", "systemes", "digues"} <= axes("prestations").keys())
        self.assertNotIn("prestations", axes("digues"))
        self.assertIsNone(aggregation("desordres", "date_debut"))
        self.assertIsNone(aggregation("prestations", "statut_id"))
        self.assertEqual(aggregation("prestations", "statut"), "distribution")
        self.assertEqual(aggregation("prestations", "quantite"), "units")


class ViewsTest(DisposableDemo, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.digues = [str(row[0]) for row in self.admin.execute("""
            INSERT INTO digues(date_debut,systeme_endiguement_id,designation,geom)
            SELECT '2024-01-01',d.systeme_endiguement_id,'Homonyme', d.geom
            FROM (SELECT * FROM digues LIMIT 1) d CROSS JOIN generate_series(1,2)
            RETURNING id""")]
        self.addCleanup(self.admin.execute,"DELETE FROM digues WHERE id=ANY(%s::uuid[])",(self.digues,))
        self.admin.execute("""
            INSERT INTO prestations(digue_id,designation,type_prestation_id,prestataire_id,statut_id,
                                    date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le,quantite,unite)
            SELECT %s,'Test '||n,type_prestation_id,prestataire_id,statut_id,
                   make_date(2025+n%%2,1,1),date '2026-02-01',
                   ST_GeomFromText('LINESTRING(700000 6600000,700003 6600004)',2154),
                   technicien_id,'Prestation',now(),2,CASE WHEN n%%2=1 THEN 'm' ELSE 'kg' END
            FROM (SELECT * FROM prestations LIMIT 1) p CROSS JOIN generate_series(1,8)n""",(self.digues[0],))
        self.addCleanup(self.admin.execute,"DELETE FROM prestations WHERE digue_id=%s",(self.digues[0],))
        self.admin.execute("""INSERT INTO desordres(date_debut,digue_id,designation,geometry)
                              SELECT '2024-01-01',id,'Témoin',ST_StartPoint(geom) FROM digues CROSS JOIN generate_series(1,5)
                              WHERE id=%s""",(self.digues[0],))
        self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE digue_id=%s",(self.digues[0],))

    def test_branches(self):
        q = payload("digues", ("prestations","effectif"), ("desordres","effectif"),
                    ("prestations","quantite"), ("prestations","longueur_m"),
                    ("prestations","type_prestation"), ("desordres","categorie_desordre"),
                    selected_ids=self.digues)
        with self.login("lecture") as client:
            def values(filters):
                r = client.post("/api/data/view-query",json={**q,"filters":filters})
                self.assertEqual(r.status_code,200,r.text[:300])
                self.assertEqual(r.json()["total"],2)
                rows = {row["id"]:row["values"] for row in r.json()["rows"]}
                self.assertEqual(rows[self.digues[1]], [0,0,None,None,None,None])
                return rows[self.digues[0]]
            row = values([])
            self.assertEqual(row[:4],[8,5,"8 kg · 8 m",40])
            self.assertTrue(row[4].endswith(" (8)"))
            self.assertEqual(row[5],"Non renseigné (5)")
            year = {"table":"prestations","field":"annee","value":"2026"}
            self.assertEqual(values([year])[:4],[4,5,"8 m",20])
            self.assertEqual(values([year,dict(year,field="unite",value="kg")])[:4],[0,5,None,None])

    def test_zero_et_inconnues(self):
        self.admin.execute("""UPDATE prestations SET quantite=CASE WHEN unite='m' THEN 0 END
                              WHERE digue_id=%s""",(self.digues[0],))
        with self.login("lecture") as client:
            q = payload("digues", ("prestations","quantite"),selected_ids=self.digues)
            response = client.post("/api/data/view-query",json=q)
            self.assertEqual(response.status_code,200)
            rows = {r["id"]:r["values"][0] for r in response.json()["rows"]}
            self.assertEqual(rows,{self.digues[0]:"Non renseigné kg · 0 m",self.digues[1]:None})
            for invalid in ({"axes":["annee"]}, {"filters":[{"table":"digues","field":"geom","value":"1"}]},
                            {"filters":[{"table":"digues","field":"designation","value":"A"}]*9}):
                self.assertEqual(client.post("/api/data/view-query",json=q|invalid).status_code,422)

    def test_groupes(self):
        with self.login("patrimoine") as client:
            def query(q, status=200):
                r = client.post("/api/data/view-query",json=q)
                self.assertEqual(r.status_code,status,r.text[:300])
                return r.json()

            q = payload("prestations",("prestations","longueur_m"),("digues","effectif"),
                        patrimoine={"famille":"digues","id":self.digues[0]})
            for levels in (["annee"],["annee","prestataire"],["annee","prestataire","type_prestation"],
                           ["systemes","digues","type_prestation"],["patrimoine"]):
                grouped = query(dict(q,axes=levels))
                self.assertEqual(grouped["total"],2 if "annee" in levels else 1)
                self.assertEqual(sum(r["values"][-3] for r in grouped["rows"]),8)
                self.assertEqual(sum(r["values"][-2] for r in grouped["rows"]),40)
                for row in grouped["rows"]:
                    self.assertEqual(row["values"][-1],1)
                    self.assertEqual(row["entities"],[])
                    self.assertIsNone(row["id"])
            for levels in (["annee"]*4,["systemes","systemes"],["digues","ah"],["desordres"],["inconnu"]):
                query(dict(q,axes=levels),422)
            page = dict(q,axes=["annee"],sort=0,descending=True,page_size=1)
            self.assertEqual([query(dict(page,offset=i))["rows"][0]["values"][0] for i in range(2)],
                             ["2026","2025"])
            query(payload("digues",("prestations","date_debut")),422)
            self.admin.execute("""INSERT INTO desordres(date_debut,digue_id,designation,geometry)
                                 SELECT '2024-01-01',id,'Témoin',ST_StartPoint(geom) FROM digues WHERE id=%s""",(self.digues[1],))
            self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE digue_id=%s",(self.digues[1],))
            same = query(payload("desordres",axes=["digues","categorie_desordre"],
                                 filters=[{"table":"digues","field":"designation","value":"Homonyme"}]))
            self.assertEqual(sorted(r["values"] for r in same["rows"]),
                             [["Homonyme","Non renseigné",1],["Homonyme","Non renseigné",5]])

    def test_exports(self):
        query = payload("prestations", ("prestations","quantite"), ("prestations","longueur_m"),
                        axes=["annee"],sort=0,descending=True,
                        patrimoine={"famille":"digues","id":self.digues[0]},
                        filters=[{"table":"prestations","field":"unite","value":"m"}])
        with self.login("prestation") as client:
            response = client.post("/api/data/export-csv",json=query)
            self.assertEqual(response.status_code,200)
            lines = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig")),delimiter=";"))
            self.assertEqual(lines[1:],[["2026","4","8 m","20.0"]])
            response = client.post("/api/data/export-gpkg",json=query)
            self.assertEqual(response.status_code,200)
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "groupe.gpkg"
                path.write_bytes(response.content)
                with sqlite3.connect(path) as db:
                    self.assertEqual(db.execute("SELECT table_name,data_type FROM gpkg_contents").fetchall(),
                                     [("vue_resultats","attributes")])
                    self.assertEqual(db.execute("SELECT * FROM vue_resultats").fetchone()[2:],
                                     ("prestations","group",*lines[1]))

    def test_suivi(self):
        direct = self.admin.execute("""INSERT INTO observations(digue_id,date_observation)
                                      VALUES (%s,CURRENT_DATE) RETURNING id""",(self.digues[0],)).fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM observations WHERE id=%s",(direct,))
        indirect = self.admin.execute("""INSERT INTO observations(desordre_id,date_observation)
            SELECT id,CURRENT_DATE FROM desordres WHERE digue_id=%s LIMIT 1 RETURNING id""",(self.digues[0],)).fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM observations WHERE id=%s",(indirect,))
        for column, identifier in (("observation_id",direct),("observation_id",indirect),
                                   ("prestation_id",self.admin.execute("SELECT id FROM prestations WHERE digue_id=%s LIMIT 1",
                                                                      (self.digues[0],)).fetchone()[0])):
            photo = self.admin.execute(f"INSERT INTO photos({column}) VALUES (%s) RETURNING id",(identifier,)).fetchone()[0]
            self.addCleanup(self.admin.execute,"DELETE FROM photos WHERE id=%s",(photo,))
        with self.login("lecture") as client:
            q = payload("digues", ("observations","origine_suivi"), ("photos","origine_suivi"),
                        ("photos","effectif"), selected_ids=self.digues[:1])
            row = client.post("/api/data/view-query",json=q).json()["rows"][0]
            self.assertEqual(row["values"],["Désordre (1) · Patrimoine (1)","Observation (2) · Prestation (1)",3])
            q["filters"] = [{"table":"observations","field":"origine_suivi","value":"Patrimoine"}]
            row = client.post("/api/data/view-query",json=q).json()["rows"][0]
            self.assertEqual(row["values"],["Patrimoine (1)","Observation (1) · Prestation (1)",2])

    def test_volume(self):
        with self.login("lecture") as client:
            def measure(n):
                query = payload("prestations", ("prestations","quantite"), ("prestations","longueur_m"),
                                ("photos","effectif"),axes=["systemes","digues","type_prestation"])
                times = []
                for _ in range(3):
                    start = time.perf_counter()
                    response = client.post("/api/data/view-query",json=query)
                    self.assertEqual(response.status_code,200,response.text[:300])
                    self.assertEqual(sum(r["values"][3] for r in response.json()["rows"]),n)
                    times.append(round(1000*(time.perf_counter()-start),1))
                print("Vues",n,"prestations, trois axes et photos, ms",times)
            measure(108)
            self.admin.execute("""INSERT INTO prestations(digue_id,designation,type_prestation_id,prestataire_id,
                statut_id,date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le,quantite,unite)
                SELECT p.digue_id,'Volume '||n,type_prestation_id,prestataire_id,statut_id,date_debut,date_fin,
                       geom,technicien_id,origine_mesures,capture_le,quantite,unite
                FROM (SELECT * FROM prestations WHERE digue_id=%s LIMIT 1)p CROSS JOIN generate_series(1,2000)n""",
                (self.digues[0],))
            measure(2108)
