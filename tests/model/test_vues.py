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
        self.assertTrue(all(r["selectable"] for r in catalogue()["roots"]))
        self.assertTrue({"photos", "observations"} <= {r["id"] for r in catalogue()["roots"]})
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

    def test_portee_et_colonnes_initiales(self):
        q = payload("digues", ("digues", "designation"), ("prestations", "effectif"),
                    selected_ids=self.digues, filters=[{"table":"prestations", "field":"annee", "value":"2026"}])
        with self.login("lecture") as client:
            def query(spec):
                r = client.post("/api/data/view-query", json=spec)
                self.assertEqual(r.status_code, 200, r.text[:300])
                return r.json()
            self.assertEqual(query(q)["total"], 2)
            primary = {**q, "filter_scope":"primary"}
            rows = query(primary)["rows"]
            self.assertEqual([(r["id"], r["values"][-1]) for r in rows], [(self.digues[0], 4)])
            self.assertEqual(query({**primary, "filters":[*q["filters"], {"table":"prestations","field":"unite","value":"kg"}]})["total"], 0)
            # Un filtre peut restreindre le périmètre même sans colonne descendant.
            self.assertEqual(query({**primary, "fields":q["fields"][:1]})["total"], 1)
            grouped = {**primary, "selected_ids":[], "axes":["systemes"], "fields":[q["fields"][1]],
                       "filters":[*q["filters"], {"table":"digues","field":"designation","value":"Homonyme"}]}
            self.assertEqual(query(grouped)["rows"][0]["values"][-2:], [1,4])
            csv_response = client.post("/api/data/export-csv", json=primary)
            self.assertEqual(csv_response.status_code,200)
            csv_rows = list(csv.reader(io.StringIO(csv_response.content.decode("utf-8-sig")),delimiter=";"))
            self.assertEqual(csv_rows[1:], [[self.digues[0], "Homonyme", "4"]])
            gpkg = client.post("/api/data/export-gpkg", json=primary)
            self.assertEqual(gpkg.status_code,200)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "filtre.gpkg"
                path.write_bytes(gpkg.content)
                with sqlite3.connect(path) as db:
                    self.assertEqual(db.execute("SELECT count(*) FROM vue_resultats").fetchone()[0],1)
            for root in catalogue()["roots"]:
                result = query({"root":root["id"], "fields":root["default_fields"], "page_size":1})
                self.assertEqual(result["root"],root["id"])
                self.assertTrue(result["columns"])
            choices = client.get("/api/data/view-options/digues/digues/id",params={"q":"Homonyme"}).json()["items"]
            self.assertEqual({item["id"] for item in choices},set(self.digues))
            self.assertEqual(len({item["label"] for item in choices}),2)
            self.assertEqual(query({**q,"filters":[{"table":"digues","field":"id","value":choices[0]["id"]}]})["total"],1)
            choices = client.get("/api/data/view-options/digues/desordres/categorie_desordre")
            self.assertEqual(choices.status_code,200,choices.text[:200])
            self.assertTrue(choices.json()["items"])
            cat = choices.json()["items"][0]["id"]
            types = client.get("/api/data/view-options/digues/desordres/type_desordre",params={"categorie":cat})
            self.assertEqual(types.status_code,200,types.text[:200])
            self.assertEqual(client.get("/api/data/view-options/digues/geom/geom").status_code,422)
            client.post("/api/auth/logout")
            self.assertEqual(client.get("/api/data/view-options/digues/desordres/categorie_desordre").status_code,401)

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

    def test_format_export_couvre_toute_la_vue(self):
        with self.login("lecture") as client:
            q = payload("systemes", ("systemes","designation"), page_size=1)
            for offset in range(4):
                result = client.post("/api/data/view-query", json=q | {"offset":offset}).json()
                self.assertEqual(result["export_format"], "csv")
            spatial = [str(row[0]) for row in self.admin.execute("SELECT id FROM systemes WHERE geom IS NOT NULL")]
            result = client.post("/api/data/view-query", json=q | {"selected_ids":spatial}).json()
            self.assertEqual(result["export_format"], "gpkg")
            result = client.post("/api/data/view-query", json=payload("desordres", axes=["type_desordre"])).json()
            self.assertEqual(result["export_format"], "csv")
            digues = payload("digues", ("digues","designation"), page_size=1)
            result = client.post("/api/data/view-query", json=digues).json()
            self.assertEqual(result["export_format"], "gpkg")

    def test_export_borne_metrique_precise(self):
        precise = 20.1234567890123
        first, second = [row[0] for row in self.admin.execute("""
            INSERT INTO troncons_virtuels(digue_id,debut_m) VALUES (%s,0),(%s,%s) RETURNING id
            """, (self.digues[0],self.digues[0],precise))]
        for identifier in (first,second):
            self.addCleanup(self.admin.execute,"DELETE FROM troncons_virtuels WHERE id=%s",(identifier,))
        query = payload("troncons_virtuels", ("troncons_virtuels","debut_m"),
                        ("troncons_virtuels","fin_m"), selected_ids=[str(second)])
        with self.login("lecture") as client:
            view = client.post("/api/data/view-query",json=query)
            self.assertEqual(view.status_code,200,view.text)
            values = view.json()["rows"][0]["values"]
            self.assertEqual(values[0],precise)
            exported = client.post("/api/data/export-csv",json=query)
            self.assertEqual(exported.status_code,200,exported.text)
            lines = list(csv.reader(io.StringIO(exported.content.decode("utf-8-sig")),delimiter=";"))
            self.assertEqual(list(map(float,lines[1][1:])),values)
            exported = client.post("/api/data/export-gpkg",json=query)
            self.assertEqual(exported.status_code,200)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder)/"borne.gpkg"
                path.write_bytes(exported.content)
                with sqlite3.connect(path) as db:
                    self.assertEqual(list(map(float,db.execute("SELECT * FROM vue_resultats").fetchone()[5:7])),values)
                from osgeo import ogr
                dataset = ogr.Open(str(path))
                geometry = next(layer.GetNextFeature() for layer in dataset if layer.GetName() != "vue_resultats")
                expected = self.admin.execute("SELECT ST_AsBinary(geom,'NDR') FROM troncons_virtuels_carte WHERE id=%s",(second,)).fetchone()[0]
                self.assertEqual(bytes(geometry.GetGeometryRef().ExportToWkb(ogr.wkbNDR)),expected)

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

    def test_associations_captures_et_restitutions(self):
        from types import SimpleNamespace
        from uuid import uuid4
        from gemapi_webapp.map_reads import MapReader
        from gemapi_webapp.prestation_reports_data import ReportQuery, prepare
        from test_map_consultation import SCHEMA
        from gemapi.reports.prestation_pdf import render_report
        from pypdf import PdfReader
        import os

        digue, other = self.digues
        p, = self.admin.execute("SELECT id FROM prestations WHERE digue_id=%s ORDER BY id LIMIT 1", (digue,)).fetchone()
        p = str(p)
        networks = []
        for shape in ("POINT(700000 6600000)", "LINESTRING(700000 6600000,700003 6600004)", "POINT(700001 6600000)"):
            uid, = self.admin.execute("""INSERT INTO reseaux_equipements(digue_id,date_debut,designation,geometry)
                VALUES (%s,'2024-01-01','Même réseau',ST_GeomFromText(%s,2154)) RETURNING id""", (digue,shape)).fetchone()
            networks.append(str(uid))
        self.addCleanup(self.admin.execute,"DELETE FROM reseaux_equipements WHERE id=ANY(%s::uuid[])",(networks,))
        disorder, = self.admin.execute("""INSERT INTO desordres(digue_id,date_debut,designation,geometry)
            VALUES (%s,'2024-01-01','Surface associée',ST_GeomFromText('POLYGON((700000 6600000,700003 6600000,700003 6600004,700000 6600004,700000 6600000))',2154)) RETURNING id""", (digue,)).fetchone()
        self.addCleanup(self.admin.execute,"DELETE FROM ouvrages_particuliers WHERE id=%s",(disorder,))
        self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE id=%s",(disorder,))
        with self.admin.transaction():
            self.admin.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS',geom=NULL,origine_mesures=NULL,capture_le=NULL,quantite=17,unite='kg' WHERE id=%s",(p,))
            for i, uid in enumerate(networks):
                self.admin.execute("INSERT INTO prestations_objets(prestation_id,reseau_equipement_id,contribue_emprise) VALUES (%s,%s,%s)",(p,uid,i<2))
            link, = self.admin.execute("INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise) VALUES (%s,%s,true) RETURNING id",(p,disorder)).fetchone()
        def clear_pivot():
            with self.admin.transaction():
                self.admin.execute("DELETE FROM prestations_objets WHERE prestation_id=%s",(p,))
                self.admin.execute("UPDATE prestations SET mode_geometrique='PROPRE',origine_mesures='Prestation',geom=ST_GeomFromText('POINT(700000 6600000)',2154) WHERE id=%s",(p,))
        self.addCleanup(clear_pivot)
        photo, = self.admin.execute("INSERT INTO photos(prestation_id,designation) VALUES (%s,'Photo unique') RETURNING id",(p,)).fetchone()
        self.addCleanup(self.admin.execute,"DELETE FROM photos WHERE id=%s",(photo,))
        capture = self.admin.execute("SELECT ST_AsBinary(geom),capture_le,nombre_points,longueur_m,surface_m2 FROM prestations_effectives WHERE id=%s",(p,)).fetchone()
        self.assertEqual(capture[2:],(1,5,12))
        self.admin.execute("UPDATE reseaux_equipements SET geometry=ST_Translate(geometry,20,20),digue_id=%s WHERE id=%s",(other,networks[0]))
        capture = self.admin.execute("SELECT ST_AsBinary(geom),capture_le,nombre_points,longueur_m,surface_m2 FROM prestations_effectives WHERE id=%s",(p,)).fetchone()
        with self.login("patrimoine") as client:
            path = f"/api/edition/desordres/{disorder}/reclassement"
            qualification = {"type_id":self.admin.execute("SELECT id FROM types_ouvrage_particulier LIMIT 1").fetchone()[0],"date_debut":"2025-01-01"}
            cmd = {"destination":"ouvrages_particuliers","qualification":qualification,"conserver_details":True}
            preview = client.post(path+"?action=previsualiser",json=cmd)
            self.assertEqual(preview.status_code,200,preview.text)
            result = client.post(path+"?action=confirmer",json=cmd,headers={"If-Plan":preview.json()["plan"],"Operation-Id":str(uuid4())})
            self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(self.admin.execute("SELECT ouvrage_particulier_id FROM prestations_objets WHERE id=%s",(link,)).fetchone()[0],disorder)
        self.assertEqual(self.admin.execute("SELECT ST_AsBinary(geom),capture_le,nombre_points,longueur_m,surface_m2 FROM prestations_effectives WHERE id=%s",(p,)).fetchone(),capture)
        q = payload("prestations",("prestations","nombre_points"),("prestations","longueur_m"),("prestations","surface_m2"),
                    ("associes_reseaux_equipements","designation"),("associes_reseaux_equipements","effectif"),
                    ("associes_reseaux_equipements","role_association"),("associes_ouvrages_particuliers","effectif"),
                    ("associes_desordres","effectif"),("photos","effectif"),selected_ids=[p])
        for role in ("lecture","prestation","patrimoine"):
            with self.login(role) as client:
                def query(body):
                    response = client.post("/api/data/view-query",json=body)
                    self.assertEqual(response.status_code,200,response.text[:1200])
                    return response.json()
                row = query(q)["rows"][0]
                self.assertEqual(row["values"],[1,5,12,"Même réseau · Même réseau · Même réseau",3,"Contributive (2) · Informative (1)",1,0,1])
                self.assertEqual(len([e for e in row["entities"] if e.get("relation")=="associes_reseaux_equipements"]),3)
                filters=[{"table":"associes_reseaux_equipements","field":"role_association","value":"Informative"},
                         {"table":"associes_reseaux_equipements","field":"id","value":networks[0]}]
                self.assertEqual(query(q|{"filters":filters})["rows"][0]["values"][4],0)
                self.assertEqual(query(q|{"filters":filters,"filter_scope":"primary"})["total"],0)
                filters[1]["value"] = networks[2]
                self.assertEqual(query(q|{"filters":filters,"filter_scope":"primary"})["rows"][0]["values"][4],1)
                reverse = payload("digues",("prestations_associees","effectif"),("prestations_associees","quantite"),
                                  ("prestations_associees","surface_m2"),("prestations","effectif"),selected_ids=self.digues)
                results = {r["id"]:r["values"] for r in query(reverse)["rows"]}
                self.assertEqual(results[digue],[1,"17 kg",12,8])
                self.assertEqual(results[other],[1,"17 kg",12,0])
                # Une synthèse par système atteint deux branches mais compte une seule prestation associée.
                system, = self.admin.execute("SELECT systeme_endiguement_id FROM digues WHERE id=%s",(digue,)).fetchone()
                grouped = payload("digues",("prestations_associees","effectif"),("prestations_associees","quantite"),
                                  axes=["systemes"],patrimoine={"famille":"systemes","id":str(system)},
                                  filters=[{"table":"digues","field":"designation","value":"Homonyme"}])
                rows = query(grouped)["rows"]
                self.assertEqual(rows[0]["values"][-2:], [1,"17 kg"])
                restricted = query(grouped|{"filter_scope":"primary", "filters":[*grouped["filters"],
                    {"table":"prestations_associees", "field":"role_association", "value":"Contributive"}]})
                self.assertEqual(restricted["rows"][0]["values"][-3:], [1,1,"17 kg"])
                report = client.post("/api/base/rapports-prestations/compter",json={"filtres":{"objet":[p]}})
                self.assertEqual(report.json()["effectif"],1)
                stats = client.post("/api/base/statistiques",json={"patrimoine":{"famille":"digues","id":other}}).json()
                self.assertEqual(stats["effectifs"]["prestations"],0)
                self.assertIsNone(stats["mesures"]["prestations_surface_m2"])
                stats = client.post("/api/base/statistiques",json={"patrimoine":{"famille":"digues","id":digue}}).json()
                self.assertEqual(stats["effectifs"]["prestations"],8)
                self.assertEqual(stats["mesures"]["prestations_surface_m2"],12)
                for key in ("prestations.annee","prestations.type_prestation","prestations.statut"):
                    self.assertEqual(sum(r["effectif"] for r in stats["repartitions"][key]),8)
                if role != "lecture":
                    continue
                csv_response = client.post("/api/data/export-csv",json=q)
                self.assertEqual(csv_response.status_code,200)
                self.assertEqual(list(csv.reader(io.StringIO(csv_response.content.decode("utf-8-sig")),delimiter=";"))[1][0],p)
                gpkg = client.post("/api/data/export-gpkg",json=q)
                self.assertEqual(gpkg.status_code,200,gpkg.text[:300] if gpkg.status_code!=200 else "")
                if folder := os.getenv("GEMAPI_PG04_CAPTURES"):
                    Path(folder,"associations.csv").write_bytes(csv_response.content)
                    Path(folder,"capture-mixte.gpkg").write_bytes(gpkg.content)
                with tempfile.TemporaryDirectory() as folder:
                    from osgeo import ogr
                    path = Path(folder)/"capture.gpkg"; path.write_bytes(gpkg.content)
                    dataset = ogr.Open(str(path))
                    layer = dataset.GetLayerByName("prestations_autres_geometries")
                    self.assertEqual(layer.GetFeatureCount(),1)
                    self.assertEqual(layer.GetSpatialRef().GetAuthorityCode(None),"2154")
                    feature = layer.GetNextFeature()
                    self.assertEqual(bytes(feature.GetGeometryRef().ExportToWkb(ogr.wkbNDR)),bytes(capture[0]))
        reader = MapReader(SimpleNamespace(connection=self.admin,schema=SCHEMA))
        report = prepare(reader,ReportQuery(filtres={"objet":[p]}),detail=True)
        self.assertEqual(report["totals"]["quantites"],{"kg":"17"})
        self.assertEqual(report["totals"]["surface_m2"],12)
        global_totals = prepare(reader,ReportQuery(filtres={"digues":[digue]}),detail=True)["totals"]
        self.assertEqual(global_totals["count"],stats["effectifs"]["prestations"])
        for measure, metric in (("nombre_points","prestations_points"),("longueur_m","prestations_longueur_m"),("surface_m2","prestations_surface_m2")):
            self.assertEqual(global_totals[measure],stats["mesures"][metric])
        self.assertEqual(global_totals["quantites"],{q["unite"] or "Sans unité":q["total"] for q in stats["mesures"]["quantites_declarees"] if q["total"] is not None})
        self.assertEqual(len(report["rows"][0]["associations"]),4)
        pdf = render_report(report,kind="fiches")
        text = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(pdf)).pages)
        for term in ("Composants associés","Surface associée","Contributive","Informative"):
            self.assertIn(term,text)
        if folder := os.getenv("GEMAPI_PG04_CAPTURES"):
            Path(folder,"associations.pdf").write_bytes(pdf)
        with self.login("lecture") as client:
            self.admin.execute("REVOKE SELECT ON prestations_objets FROM milieux_consultation")
            try:
                self.assertEqual(client.post("/api/data/view-query",json=q).status_code,403)
            finally:
                self.admin.execute("GRANT SELECT ON prestations_objets TO milieux_consultation")

    def test_observations_exportent_uniquement_dessin_propre(self):
        from osgeo import ogr
        digue = self.digues[0]
        disorder, = self.admin.execute("SELECT id FROM desordres WHERE digue_id=%s LIMIT 1",(digue,)).fetchone()
        own, = self.admin.execute("""INSERT INTO observations(digue_id,date_observation,geometry) VALUES
             (%s,'2025-01-01',ST_GeomFromText('MULTIPOINT((700000 6600000))',2154)) RETURNING id""",(digue,)).fetchone()
        inherited, = self.admin.execute("INSERT INTO observations(digue_id,date_observation) VALUES (%s,'2025-01-01') RETURNING id",(digue,)).fetchone()
        indirect, = self.admin.execute("INSERT INTO observations(desordre_id,date_observation) VALUES (%s,'2025-01-01') RETURNING id",(disorder,)).fetchone()
        ids = [str(x) for x in (own,inherited,indirect)]
        self.addCleanup(self.admin.execute,"DELETE FROM observations WHERE id=ANY(%s::uuid[])",(ids,))
        query = payload("observations",("observations","localisation"),selected_ids=ids)
        with self.login("lecture") as client:
            rows = client.post("/api/data/view-query",json=query).json()["rows"]
            self.assertEqual({r["id"]:r["values"][0] for r in rows},dict(zip(ids,["Propre","Patrimoine","Désordre"])))
            response = client.post("/api/data/export-gpkg",json=query)
            self.assertEqual(response.status_code,200)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder)/"observations.gpkg"; path.write_bytes(response.content)
                ds = ogr.Open(str(path)); layer = ds.GetLayerByName("observations_points")
                self.assertEqual(layer.GetFeatureCount(),1)
                feature = layer.GetNextFeature()
                self.assertEqual(feature.GetField("id_objet"),str(own))
                self.assertEqual(feature.GetGeometryRef().GetGeometryName(),"MULTIPOINT")
                with sqlite3.connect(path) as db:
                    self.assertEqual(db.execute("SELECT count(*) FROM vue_resultats").fetchone()[0],3)
                    self.assertEqual(set(db.execute("SELECT origine_localisation FROM vue_resultats")),{("propre",),("rattachement",),("désordre",)})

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
