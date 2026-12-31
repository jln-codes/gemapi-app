"""Qualification des restitutions HTTP de Base sur une installation 901 jetable."""
import csv
import io
import json
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
from psycopg import sql
from montagny_witnesses import check_witnesses
from test_disorder_reports import DisorderReportClient, REPORT

from gemapi_webapp.app import create_app
from test_map_consultation import DisposableDemo, ORIGIN, ROOT, SCHEMA


def payload(root, *columns, **options):
    return {"root": root, "fields": [{"table": t, "field": f} for t, f in columns], **options}


class BaseConsultationTest(DisorderReportClient, DisposableDemo, unittest.TestCase):
    def test_montagny_enriched_followup(self):
        with self.admin.cursor() as cursor:
            check_witnesses(cursor, schema=SCHEMA)
        scenario = json.loads((ROOT / "demo/data/montagny-02.json").read_text())
        disorder = scenario["observations"][0]["desordre_id"]
        bare_disorder = scenario["desordres"][0]["id"]
        bank = scenario["desordres"][0]["partie_physique_id"]
        with self.login("lecture") as client:
            def relations(family, uid):
                response = client.get(f"/api/consultation/{family}/{uid}/relations?chronologie=true")
                self.assertEqual(response.status_code, 200)
                return response.json()["items"]

            visits = [row for row in relations("desordres", disorder) if row["famille"] == "observations"]
            self.assertEqual(len(visits), 7)
            self.assertEqual([row["id"] for row in visits[:5]], [row["id"] for row in reversed(scenario["observations"])])
            self.assertFalse(any(row["famille"] == "observations" for row in relations("desordres", bare_disorder)))

            catalogue = client.get("/api/consultation/catalogue-carte").json()
            paths = {row["famille"]: row["fiche"] for row in catalogue}
            witnesses = json.loads((ROOT / "demo/data/temoins_montagny.json").read_text())
            unnamed = [row for row in witnesses if row["designation"] is None]
            self.assertEqual(len(unnamed), 3)
            for witness in unnamed:
                family, uid = witness["famille"], witness["id"]
                response = client.get(paths[family] + uid)
                self.assertEqual(response.status_code, 200)
                detail = response.json()
                self.assertIsNone(detail["champs"]["designation"])
                self.assertTrue(detail["libelle"])
                date = "date_observation" if family == "observations" else "date_debut"
                self.assertEqual(detail["champs"][date], witness["date_reference"])
                if family == "observations":
                    self.assertEqual(len(detail["photos"]), witness["attendus"]["directs"].get("photos", 0))

            photos = client.get(f"/api/base/suivi/parties_physiques/{bank}?galerie=desordres").json()
            self.assertEqual(photos["total"], 3)
            for photo in photos["items"]:
                album = client.get(f"/api/base/suivi/observations/{photo['observation_id']}?photographies=true").json()
                self.assertIn(photo["id"], {row["id"] for row in album["items"]})
                response = client.get(f"/api/photos/{photo['id']}/content")
                self.assertEqual(response.status_code, 200)
                self.assertTrue(response.content.startswith(b"\xff\xd8"))

    def test_photo_carousel_uses_each_direct_observation_parent(self):
        # Déduire les parents du DDL installé, indépendamment du registre HTTP.
        parents = self.admin.execute("""SELECT parent.relname, col.attname
            FROM pg_constraint c JOIN pg_class parent ON parent.oid=c.confrelid
            JOIN pg_attribute col ON col.attrelid=c.conrelid AND col.attnum=c.conkey[1]
            WHERE c.conrelid='observations'::regclass AND c.contype='f' AND col.atttypid='uuid'::regtype
            ORDER BY parent.relname""").fetchall()
        self.assertEqual(len(parents), 14)
        with self.login("lecture") as c:
            self.assertEqual(c.get("/api/data/view-catalog").json()["observation_parents"], dict(parents))
            for family, fk in parents:
                with self.subTest(family=family):
                    obj = self.admin.execute(sql.SQL("SELECT id FROM {} ORDER BY id LIMIT 1").format(
                        sql.Identifier(family))).fetchone()[0]
                    obs, photo = uuid4(), uuid4()
                    self.admin.execute(sql.SQL("INSERT INTO observations(id,{},date_observation) VALUES (%s,%s,'2099-01-01')")
                                       .format(sql.Identifier(fk)), (obs, obj))
                    try:
                        self.admin.execute("INSERT INTO photos(id,observation_id) VALUES (%s,%s)", (photo, obs))
                        path = f"/api/base/suivi/{family}/{obj}?photographies=true"
                        response = c.get(path)
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual(response.headers["cache-control"], "private, no-store")
                        result = response.json()
                        row = result["items"][0]
                        self.assertEqual((row["id"],row["observation_id"],row["date_photo"],row["date_observation"]),
                                         (str(photo),str(obs),None,"2099-01-01"))
                        self.assertNotIn("storage_key", row)
                        local = c.get(f"/api/base/suivi/observations/{obs}?photographies=true")
                        self.assertEqual(local.status_code, 200)
                        self.assertEqual(local.headers["cache-control"], "private, no-store")
                        self.assertEqual(local.json()["total"], 1)
                        self.assertEqual([(r["id"], r["observation_id"]) for r in local.json()["items"]],
                                         [(str(photo), str(obs))])
                        self.assertEqual(c.get(path+"&offset=100000").json(), {"items":[], "total":result["total"]})
                    finally:
                        self.admin.execute("DELETE FROM photos WHERE id=%s", (photo,))
                        self.admin.execute("DELETE FROM observations WHERE id=%s", (obs,))
            self.assertEqual(c.get(f"/api/base/suivi/prestations/{uuid4()}?photographies=true").json()["items"], [])

    def test_patrimonial_photo_galleries(self):
        component, digue = self.admin.execute(
            "SELECT id,digue_id FROM parties_physiques WHERE digue_id IS NOT NULL ORDER BY id LIMIT 1"
        ).fetchone()
        disorder, direct_obs, disorder_obs, direct_service, linked_service = [uuid4() for _ in range(5)]
        self.admin.execute("""INSERT INTO desordres(id,partie_physique_id,date_debut)
            VALUES (%s,%s,'2024-01-01')""",(disorder,component))
        self.admin.execute("""INSERT INTO observations(id,partie_physique_id,date_observation)
            VALUES (%s,%s,'2024-12-01')""",(direct_obs,component))
        self.admin.execute("""INSERT INTO observations(id,desordre_id,date_observation)
            VALUES (%s,%s,'2024-12-02')""",(disorder_obs,disorder))
        for fk, parent, service in (("partie_physique_id",component,direct_service),("digue_id",digue,linked_service)):
            self.admin.execute(sql.SQL("""INSERT INTO prestations(id,{},designation,type_prestation_id,
                prestataire_id,technicien_id,statut_id,date_debut,date_fin,geom,origine_mesures)
                SELECT %s,%s,'Galerie témoin',type_prestation_id,prestataire_id,technicien_id,statut_id,
                date_debut,date_fin,ST_PointOnSurface(geom),'Prestation' FROM prestations
                WHERE geom IS NOT NULL ORDER BY id LIMIT 1""").format(sql.Identifier(fk)),(service,parent))
        self.admin.execute("""INSERT INTO prestations_objets(prestation_id,partie_physique_id,contribue_emprise)
            VALUES (%s,%s,false)""",(linked_service,component))
        self.admin.execute("""INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise)
            VALUES (%s,%s,true)""",(linked_service,disorder))
        expected = {}
        for category, fk, parents in (("desordres","observation_id",[disorder_obs]),
                                      ("observations","observation_id",[direct_obs]),
                                      ("prestations","prestation_id",[direct_service,linked_service])):
            ids = [uuid4() for _ in parents]
            expected[category] = set(map(str,ids))
            for parent, photo in zip(parents,ids):
                self.admin.execute(sql.SQL("INSERT INTO photos(id,{},date_photo) VALUES (%s,%s,'2099-12-31')")
                    .format(sql.Identifier(fk)),(photo,parent))
        try:
            for user in ("lecture","prestation","patrimoine"):
                with self.login(user) as client:
                    seen = set()
                    for category, ids in expected.items():
                        path = f"/api/base/suivi/parties_physiques/{component}?galerie={category}"
                        response = client.get(path)
                        self.assertEqual(response.status_code,200,response.text)
                        rows = response.json()["items"]
                        actual = {r["id"] for r in rows}
                        self.assertEqual(len(actual),len(rows))
                        self.assertTrue(ids <= actual)
                        self.assertFalse(actual & seen)
                        self.assertFalse(any("storage_key" in r for r in rows))
                        seen.update(actual)
                        ancestor = client.get(f"/api/base/suivi/digues/{digue}?galerie={category}").json()
                        ancestor_ids = {r["id"] for r in ancestor["items"]}
                        if category == "prestations":
                            direct = {r["id"] for r in rows if r["prestation_id"] == str(direct_service)}
                            # 03D conserve les photos des prestations portées par un descendant réel.
                            self.assertEqual(len(direct), 1)
                            self.assertTrue(ids <= ancestor_ids)
                            inherited, = [r for r in ancestor["items"] if r["id"] in direct]
                            self.assertEqual(inherited["contexte"]["principal"]["id"], str(component))
                        else:
                            self.assertFalse(ids & ancestor_ids)
                    local = client.get(f"/api/base/suivi/desordres/{disorder}?photographies=true").json()
                    self.assertEqual({r["id"] for r in local["items"]},expected["desordres"])
                    self.assertEqual(local["items"][0]["desordre_id"],str(disorder))
                    self.assertEqual(client.get(f"/api/base/suivi/parties_physiques/{component}?galerie=prestations&offset=100000").json()["items"],[])
            with self.login("lecture") as client:
                self.admin.execute("REVOKE SELECT ON photos FROM milieux_consultation")
                try:
                    denied = client.get(f"/api/base/suivi/parties_physiques/{component}?galerie=prestations")
                    self.assertIn(denied.status_code,(401,403))
                finally:
                    self.admin.execute("GRANT SELECT ON photos TO milieux_consultation")
        finally:
            self.admin.execute("DELETE FROM photos WHERE observation_id=ANY(%s) OR prestation_id=ANY(%s)",
                               ([direct_obs,disorder_obs],[direct_service,linked_service]))
            self.admin.execute("DELETE FROM prestations_objets WHERE prestation_id=%s",(linked_service,))
            self.admin.execute("DELETE FROM prestations WHERE id=ANY(%s)",([direct_service,linked_service],))
            self.admin.execute("DELETE FROM observations WHERE id=ANY(%s)",([direct_obs,disorder_obs],))
            self.admin.execute("DELETE FROM desordres WHERE id=%s",(disorder,))

    def test_photo_variants_keep_the_original_and_bound_the_preview(self):
        from PIL import Image
        with self.login("lecture") as client:
            photo = self.admin.execute("SELECT id FROM photos WHERE observation_id IS NOT NULL AND storage_key IS NOT NULL ORDER BY id LIMIT 1").fetchone()[0]
            path = f"/api/photos/{photo}/content"
            def dimensions(query):
                response = client.get(path + query)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["cache-control"], "private, no-store")
                with Image.open(io.BytesIO(response.content)) as image:
                    return image.size
            original = dimensions("")
            for query, limit in (("?miniature=true", 256), ("?variant=preview", 960)):
                width, height = dimensions(query)
                self.assertEqual(max(width, height), min(limit, max(original)))
                self.assertAlmostEqual(width / height, original[0] / original[1], places=2)
            self.assertEqual(client.get(path + "?variant=inconnue").status_code, 422)

    def test_catalogue_dependances_parcours_901(self):
        with self.login("lecture") as client:
            response = client.get("/api/data/view-catalog")
            self.assertEqual(response.status_code, 200)
            cat = response.json()
            roots = {item["id"] for item in cat["roots"]}
            self.assertEqual(set(cat["dependances_vue"]), roots)
            self.assertEqual(set(cat["dependances_selection"]), roots)
            self.assertIn("prestations", cat["dependances_arbre"])  # Un lien explicite peut faire apparaître un cours d'eau.
            self.assertIn("structures_constitutives", cat["dependances_arbre"])
            self.assertNotIn("photos", cat["dependances_arbre"])
            links = cat["dependances_vue"]
            self.assertIn("digues", links["troncons_virtuels"]["troncons_virtuels"])
            self.assertNotIn("photos", links["digues"]["digues"])
            self.assertIn("cheminements", links["milieux_naturels"]["prestations"])
            self.assertIn("ah_sections", links["ah"]["prestations"])
            self.assertIn("types_structure", links["structures_constitutives"]["structures_constitutives"])
            self.assertIn("observations", cat["dependances_selection"]["photos"]["digues"])
            self.assertIn("desordres", cat["dependances_selection"]["photos"]["digues"])
            self.assertIn("photos", cat["dependances_fiche"]["observations"])
            self.assertIn("desordres", cat["dependances_fiche"]["photos"])

    def test_roots_profiles_aggregation_and_pages(self):
        for user in ("lecture", "prestation", "patrimoine"):
            with self.login(user) as c:
                cat = c.get("/api/data/view-catalog").json()
                stats = c.get("/api/base-summary").json()["effectifs"]
                self.assertEqual((len(cat["roots"]), cat["default_root"]), (21, "desordres"))
                self.assertEqual((stats["desordres_actifs"], stats["desordres_archives"]), (26, 75))
                root_ids = {r["id"] for r in cat["roots"]}
                for t in cat["tables"]:
                    root = t["id"]
                    if root not in root_ids:
                        # Une relation d'association n'est pas une nouvelle famille principale.
                        self.assertEqual(c.post("/api/data/view-query",json=payload(root,(root,"designation"))).status_code,422)
                        self.assertTrue(t["compatible_roots"])
                        continue
                    with self.subTest(user=user, root=root):
                        fields = [(root, f["id"]) for f in t["fields"]]
                        fields += [(k["id"], k["fields"][0]["id"]) for k in cat["tables"]
                                   if k != t and root in k["compatible_roots"]]
                        result = c.post("/api/data/view-query", json=payload(root, *fields, page_size=500))
                        self.assertEqual(result.status_code, 200, result.text[:300])
                        rows = result.json()["rows"]
                        self.assertEqual(len(rows), stats[root])
                        self.assertEqual(len({r["id"] for r in rows}), len(rows))
                req = payload("prestations", ("prestations","statut"), ("prestations","designation"), page_size=5, sort=0)
                first = c.post("/api/data/view-query", json=req).json()
                other = c.post("/api/data/view-query", json={**req,"offset":5}).json()
                self.assertTrue(first["has_next"])
                self.assertFalse({r["id"] for r in first["rows"]} & {r["id"] for r in other["rows"]})
                self.assertEqual(first["total"],100)
                self.assertEqual(c.post("/api/data/view-query",json={**req,"offset":200}).json()["total"],100)

    def test_heritage_scope_for_each_family_and_associated_activities(self):
        from gemapi_webapp.map_reads import FAMILIES, TREE_FAMILIES

        with self.login("lecture") as client:
            initial = client.get("/api/base-summary").json()["effectifs"]
            for family in sorted(TREE_FAMILIES):
                with self.subTest(family=family):
                    definition = payload(family, (family, "id"))
                    rows = client.post("/api/data/view-query", json=definition).json()["rows"]
                    identifier = rows[0]["id"]
                    if FAMILIES[family].geom:
                        original = client.post("/api/consultation/couches/" + family, json={})
                        self.assertEqual(original.status_code, 200, original.text[:300])
                        identifier = original.json()["features"][0]["id"]
                    scope = {"heritage_exclusions": {family: [identifier]}}
                    filtered = client.post("/api/data/view-query", json={**definition, **scope})
                    self.assertEqual(filtered.status_code, 200, filtered.text[:300])
                    self.assertNotIn(identifier, [row["id"] for row in filtered.json()["rows"]])
                    stats = client.post("/api/base-summary", json=scope)
                    self.assertEqual(stats.status_code, 200, stats.text[:300])
                    self.assertEqual(stats.json()["effectifs"][family], filtered.json()["total"])
                    self.assertLess(filtered.json()["total"], initial[family])
                    csv_data = client.post("/api/data/export-csv", json={**definition, **scope})
                    exported = list(csv.reader(io.StringIO(csv_data.content.decode("utf-8-sig")), delimiter=";"))
                    self.assertEqual(len(exported) - 1, filtered.json()["total"])
                    self.assertNotIn(identifier, [row[0] for row in exported[1:]])
                    if FAMILIES[family].geom:
                        layer = client.post("/api/consultation/couches/" + family, json=scope)
                        self.assertEqual(layer.status_code, 200, layer.text[:300])
                        self.assertNotIn(identifier, [feature["id"] for feature in layer.json()["features"]])

            digue, trunk = self.admin.execute("SELECT digue_id,id FROM parties_physiques WHERE digue_id IS NOT NULL LIMIT 1").fetchone()
            joined = payload("digues", ("digues", "id"), ("parties_physiques", "id"), selected_ids=[str(digue)])
            before = client.post("/api/data/view-query", json=joined).json()["rows"][0]
            self.assertIn(str(trunk), before["values"][1])
            joined["heritage_exclusions"] = {"parties_physiques": [str(trunk)]}
            after = client.post("/api/data/view-query", json=joined).json()["rows"][0]
            self.assertEqual(after["id"], str(digue))
            self.assertNotIn(str(trunk), after["values"][1] or "")
            # La relation directe atteint aussi les observations et photos.
            source, disorder, observation, photo = self.admin.execute("""
                SELECT d.partie_physique_id, d.id, o.id, p.id FROM desordres d JOIN observations o ON o.desordre_id=d.id
                JOIN photos p ON p.observation_id=o.id WHERE d.partie_physique_id IS NOT NULL LIMIT 1""").fetchone()
            scope = {"heritage_exclusions": {"parties_physiques": [str(source)]}}
            for key, identifier in (("desordres", disorder), ("observations", observation), ("photos", photo)):
                definition = payload(key, (key, "id"), selected_ids=[str(identifier)])
                self.assertEqual(client.post("/api/data/view-query", json=definition).json()["total"], 1)
                self.assertEqual(client.post("/api/data/view-query", json=definition | scope).json()["total"], 0)
            layer = client.post("/api/consultation/couches/desordres?archives=true", json=scope)
            self.assertNotIn(str(disorder), [f["id"] for f in layer.json()["features"]])
            stats = client.post("/api/base-summary", json=scope).json()["effectifs"]
            self.assertEqual(stats["desordres_actifs"] + stats["desordres_archives"], stats["desordres"])
            self.assertLess(stats["photos"], initial["photos"])
            definition = payload("photos", ("photos", "id"))
            gpkg = client.post("/api/data/export-gpkg", json=definition | scope)
            self.assertEqual(gpkg.status_code, 200)
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "selection.gpkg"
                path.write_bytes(gpkg.content)
                with sqlite3.connect(path) as db:
                    self.assertEqual(db.execute("SELECT count(*) FROM vue_resultats").fetchone()[0], stats["photos"])

    def test_exports_selection_geometry_and_media(self):
        with self.login("lecture") as c:
            req = payload("prestations",("prestations","designation"),("prestations","statut"),sort=0,descending=True)
            rows = c.post("/api/data/view-query",json=req).json()["rows"]
            status = rows[0]["values"][1]
            req.update(filters=[{"table":"prestations","field":"statut","value":status}], selected_ids=[r["id"] for r in rows[:12]])
            wanted = [r for r in rows[:12] if r["values"][1] == status]
            res = c.post("/api/data/export-csv",json=req)
            self.assertEqual(res.headers["Cache-Control"],"private, no-store")
            csvrows = list(csv.reader(io.StringIO(res.content.decode("utf-8-sig")), delimiter=";"))
            self.assertEqual(csvrows[1:], [[r["id"],*r["values"]] for r in wanted])
            photo_query = payload("photos", ("photos", "designation"))
            for root, definition, count, spatial in [
                    ("prestations", req, len(wanted), True), ("photos", photo_query, 143, True),
                    ("systemes", payload("systemes", ("systemes","designation")), 4, True),
                    ("ah", payload("ah", ("ah","designation")), 5, True)]:
                res = c.post("/api/data/export-gpkg",json=definition)
                self.assertEqual(res.status_code,200)
                with tempfile.TemporaryDirectory() as folder:
                    path = Path(folder)/"export.gpkg"
                    path.write_bytes(res.content)
                    with sqlite3.connect(path) as db:
                        self.assertEqual(db.execute("SELECT count(*) FROM vue_resultats").fetchone()[0], count)
                        srids = db.execute("SELECT DISTINCT srs_id FROM gpkg_geometry_columns").fetchall()
                        self.assertEqual(srids, [(2154,)] if spatial else [])
                        if not spatial:
                            self.assertEqual(db.execute("SELECT DISTINCT origine_localisation FROM vue_resultats").fetchall(),[("aucune",)])
                        if root in ("prestations", "systemes", "ah"):
                            if root == "prestations":
                                import json
                                self.assertEqual([json.loads(r[0])[0] for r in db.execute("SELECT prestations_ids FROM vue_resultats ORDER BY ligne")],
                                                 [r["id"] for r in wanted])
                            from osgeo import ogr
                            dataset = ogr.Open(str(path))
                            exported = {}
                            for layer in dataset:
                                if layer.GetName() != "vue_resultats":
                                    for feature in layer:
                                        exported[feature.GetField("id_objet")] = bytes(feature.GetGeometryRef().ExportToWkb(ogr.wkbNDR))
                            if root == "prestations":
                                expected = self.admin.execute("SELECT id::text, ST_AsBinary(geom,'NDR') FROM prestations WHERE id=ANY(%s::uuid[])",
                                                              ([r["id"] for r in wanted],)).fetchall()
                            else:
                                expected = self.admin.execute(sql.SQL("SELECT id::text, ST_AsBinary(geom,'NDR') FROM {} WHERE geom IS NOT NULL").format(sql.Identifier(root))).fetchall()
                            self.assertEqual(exported, dict(expected))

    def test_invalid_view_filters_never_widen_queries_or_exports(self):
        field = {"table": "prestations", "field": "designation", "value": "Témoin"}
        body = payload("prestations", ("prestations", "designation"), filters=[field])
        with self.login("lecture") as client:
            for operation in ("view-query", "export-csv", "export-gpkg"):
                url = "/api/data/" + operation
                for extra in ({"filter_column": 0}, {"filter_value": "x"}, {"invalid": True},
                              {"filters": [field | {"operator": "like"}]}, {"filters": [field | {"value": ""}]},
                              {"filters": [field | {"field": "geom"}]}, {"filters": [field | {"table":"desordres"}]},
                              {"filters": [field | {"field": "id;--"}]}, {"patrimoine": {"id": str(uuid4())}}):
                    with self.subTest(operation=operation, extra=extra):
                        self.assertEqual(client.post(url, json=body | extra).status_code, 422)
                self.assertEqual(client.post(url + "?unknown=1", json=body).status_code, 422)
            body["filters"][0]["value"] = "' OR true --"
            self.assertEqual(client.post("/api/data/view-query", json=body).json()["rows"], [])

    def test_reports_scopes_and_individual(self):
        with self.login("lecture") as c:
            entry = self.admin.execute("SELECT id FROM desordres ORDER BY id LIMIT 1").fetchone()[0]
            query = {"filtres": {"objet": [str(entry)], "etat": []}}
            from unittest.mock import patch
            from gemapi_webapp import prestation_reports_routes as routes
            render = routes.render_disorder_report
            from threading import Event
            started = Event()
            states = []

            def observe(snapshot, **settings):
                states.extend(self.admin.execute("SELECT state FROM pg_stat_activity WHERE usename='prestation'"))
                started.set()
                return render(snapshot, **settings)

            # Lancer le rendu avant toute interrogation de progression par le client.
            with patch.object(routes, "render_disorder_report", observe), self.login("prestation") as other:
                job = self.generate(other, query, "fiches")
                self.assertTrue(started.wait(10))
                task = REPORT + "/taches/" + job["id"]
                self.assertEqual(c.get(task + "/pdf").status_code, 404)
                pdf = self.document(other, job, filename="fiche-desordre.pdf")
                text = pdf.pages[0].extract_text()
                self.assertIn("Fiches de désordres", text)
                self.assertIn("HISTORIQUE DES OBSERVATIONS", text)
            self.assertEqual(states, [("idle",)])
            for family in ("systemes", "digues", "ah", "parties_physiques"):
                for (ident,) in self.admin.execute(sql.SQL("SELECT id FROM {}").format(sql.Identifier(family))):
                    with self.subTest(family=family, id=ident):
                        query = {"filtres": {family: [str(ident)], "etat": []}}
                        response = c.post(REPORT + "/catalogue", json=query)
                        self.assertEqual(response.status_code, 200, response.text)
                        result = response.json()
                        self.assertEqual(result["patrimoine"]["id"], str(ident))
                        self.assertEqual(len({r["id"] for r in result["objets"]}), result["effectif"])
                        self.assertEqual(self.count(c, query), {k:result[k] for k in ("revision","effectif")})
                        if result["objets"]:
                            job = self.generate(c, query, "fiches", revision=result["revision"])
                            reader = self.document(c, job, filename="catalogue-desordres.pdf")
                            content = " ".join(" ".join(page.extract_text() for page in reader.pages).split())
                            for item in result["objets"]:
                                self.assertIn(" ".join(item["designation"].split()), content)
                                self.assertIn(item["lien_perimetre"], content)
                        else:
                            self.generate(c, query, "fiches", 422)
            absent = {"filtres": {"parties_physiques": [str(uuid4())]}}
            self.assertEqual(c.post(REPORT + "/catalogue", json=absent).status_code, 404)
            self.assertEqual(c.post(REPORT + "/catalogue", json={}).status_code, 422)
            unknown = {"filtres": {"objet": [str(uuid4())], "etat": []}}
            self.assertEqual(self.count(c, unknown)["effectif"], 0)
            self.generate(c, unknown, "fiches", 422)

    def test_relations_multiples_filtre_et_catalogue_sans_rapprochement_spatial(self):
        system, digues = self.admin.execute("""
            SELECT systeme_endiguement_id,array_agg(id ORDER BY id) FROM digues
            GROUP BY systeme_endiguement_id HAVING count(*)>1 LIMIT 1""").fetchone()
        unrelated = uuid4()
        self.admin.execute("""
            INSERT INTO desordres(date_debut,id,milieu_naturel_id,designation,geometry)
            SELECT '2024-01-01',%s,(SELECT id FROM milieux_naturels LIMIT 1),'Intersection sans relation',ST_PointOnSurface(geom)
            FROM digues WHERE id=ANY(%s) LIMIT 1""", (unrelated,digues))
        self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE id=%s",(unrelated,))
        self.assertTrue(self.admin.execute("SELECT geometry IS NOT NULL FROM desordres WHERE id=%s",(unrelated,)).fetchone()[0])
        with self.login("lecture") as c:
            code, = self.admin.execute("SELECT insee FROM communes ORDER BY insee LIMIT 1").fetchone()
            expected = self.admin.execute("SELECT p.id::text FROM prestations p JOIN communes c ON ST_Intersects(p.geom,c.geom) WHERE c.insee=%s ORDER BY p.id",(code,)).fetchall()
            result = c.post("/api/data/view-query",json=payload("prestations",("prestations","designation"),commune=code)).json()
            self.assertEqual([r["id"] for r in result["rows"]],[r[0] for r in expected])
            req = payload("systemes",("digues","id"),("digues","designation"),
                          filters=[{"table":"digues","field":"id","value":str(digues[0])}])
            rows=c.post("/api/data/view-query",json=req).json()["rows"]
            self.assertEqual(len(rows), self.admin.execute("SELECT count(*) FROM systemes").fetchone()[0])
            self.assertEqual([(r["id"],r["values"][0]) for r in rows if r["values"][0]],
                             [(str(system),str(digues[0]))])
            self.assertEqual([o["id"] for r in rows for o in r["entities"] if o["class"]=="digues"],[str(digues[0])])
            unfiltered = c.post("/api/data/view-query",json={**req,"filters":[]}).json()["rows"]
            parent = next(r for r in unfiltered if r["id"] == str(system))
            self.assertEqual(parent["values"][0].split(" · "), list(map(str,digues)))
            self.assertEqual({r["id"] for r in parent["entities"] if r["class"]=="digues"},set(map(str,digues)))
            catalogue = c.post(REPORT + "/catalogue", json={"filtres": {"systemes":[str(system)], "etat":[]}}).json()["objets"]
            self.assertNotIn(str(unrelated),{r["id"] for r in catalogue})
            query=payload("desordres",("systemes","id"),
                          filters=[{"table":"systemes","field":"id","value":str(system)}])
            rows=c.post("/api/data/view-query",json=query).json()["rows"]
            self.assertEqual({r["id"] for r in rows},{r["id"] for r in catalogue})

    def test_mesures_historiques_et_bornes_communes(self):
        digue = self.admin.execute("""INSERT INTO digues(date_debut,designation,systeme_endiguement_id,geom)
            SELECT '2024-01-01','Bilan de recette',id,ST_GeomFromText('LINESTRING(0 0,10 0)',2154)
            FROM systemes LIMIT 1 RETURNING id""").fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM digues WHERE id=%s",(digue,))
        self.addCleanup(self.admin.execute,"DELETE FROM prestations WHERE digue_id=%s",(digue,))
        self.addCleanup(self.admin.execute,"DELETE FROM troncons_virtuels WHERE digue_id=%s",(digue,))
        for shape, quantity in (("MULTILINESTRING((0 0,7 0),(3 0,10 0))",7),
                                ("LINESTRING(0 0,10 0)",11), ("MULTIPOINT(5 0,10 0)",2)):
            self.admin.execute("""INSERT INTO prestations(digue_id,type_prestation_id,prestataire_id,technicien_id,
                statut_id,date_debut,date_fin,geom,origine_mesures,capture_le,quantite,unite)
                SELECT %s,type_prestation_id,prestataire_id,technicien_id,statut_id,date_debut,date_fin,
                ST_GeomFromText(%s,2154),'Prestation',now(),%s,'u' FROM prestations LIMIT 1""",(digue,shape,quantity))
        with self.login("lecture") as client:
            def decoupe(intervals):
                with self.admin.transaction():
                    self.admin.execute("DELETE FROM troncons_virtuels WHERE digue_id=%s",(digue,))
                    for first,last in intervals:
                        self.admin.execute("INSERT INTO troncons_virtuels(digue_id,debut_m) VALUES (%s,%s)",
                                           (digue,first))
                result = client.get(f"/api/base/digues/{digue}/bilan-troncons-virtuels")
                self.assertEqual(result.status_code,200,result.text)
                totals = result.json()
                sectors = totals.pop("secteurs")
                return totals,sectors
            baseline,sectors = decoupe([(0,5),(5,10)])
            self.assertEqual([baseline[k] for k in ("count","parties","points","longueur","quantites")],
                             [3,5,2,24,{"u":"20"}])
            self.assertEqual([(s["count"],s["points"],s["longueur"]) for s in sectors],[(2,0,10),(3,2,10)])
            other,sectors = decoupe([(0,3),(3,7),(7,10)])
            self.assertEqual(other,baseline)
            self.assertEqual(sum(s["longueur"] for s in sectors),20)
            self.assertEqual(sum(s["points"] for s in sectors),2)
            other,sectors = decoupe([(0,10)])
            self.assertEqual(other,baseline)
            self.assertEqual(sectors[0]["points"],2)

    def test_frontiere_et_revocation(self):
        with TestClient(create_app(),base_url=ORIGIN) as anonymous:
            self.assertEqual(anonymous.get("/api/base-summary").status_code,401)
        with self.login("lecture") as c:
            req = payload("observations",("observations","designation"))
            for key in ("schema","table","sql"):
                self.assertEqual(c.post("/api/data/view-query",json={**req,key:"autre"}).status_code,422)
            self.assertEqual(c.post("/api/data/view-query",json=payload("photos",("photos","storage_key"))).status_code,422)
            self.assertEqual(c.post("/api/data/view-query",json=req,headers={"Origin":"https://invalid.test"}).status_code,403)
            self.assertEqual(c.post("/api/data/export-csv",json=req,headers={"X-Gemapi-Context":"autre"}).status_code,409)
            self.admin.execute("REVOKE SELECT ON photos FROM milieux_consultation")
            try:
                self.assertEqual(c.post("/api/data/view-query",json=req).status_code,403)
                self.assertEqual(c.get("/api/base-summary").status_code,401)
            finally:
                self.admin.execute("GRANT SELECT ON photos TO milieux_consultation")

    def test_volume_et_performances(self):
        with self.login("lecture") as c:
            q = payload("milieux_naturels", ("milieux_naturels","designation"),("vegetation","designation"),page_size=100)
            obj = self.admin.execute("SELECT id FROM milieux_naturels ORDER BY id LIMIT 1").fetchone()[0]
            calls = {"statistiques": lambda:c.get("/api/base-summary"),
                     "vue": lambda:c.post("/api/data/view-query",json=q),
                     "fiche": lambda:c.get(f"/api/consultation/milieux_naturels/{obj}"),
                     "relations": lambda:c.get(f"/api/consultation/milieux_naturels/{obj}/relations"),
                     "csv": lambda:c.post("/api/data/export-csv",json=q),
                     "gpkg": lambda:c.post("/api/data/export-gpkg",json=q)}
            for op, run in calls.items():
                durations = []
                for _ in range(5):
                    start=time.perf_counter()
                    self.assertEqual(run().status_code,200)
                    durations.append((time.perf_counter()-start)*1000)
                print("Base",op,"médiane ms",round(sorted(durations)[2],1))
            self.admin.execute("INSERT INTO milieux_naturels(date_debut,designation,geom) SELECT '2024-01-01','volume-07c-'||n,s.geom FROM generate_series(1,4000)n CROSS JOIN (SELECT geom FROM milieux_naturels LIMIT 1)s")
            try:
                start=time.perf_counter()
                page = c.post("/api/data/view-query",json={**q,"offset":3900,"sort":0}).json()
                self.assertEqual((page["total"],len(page["rows"])),(4005,100))
                print("Base 4005 sites, page 40 avec végétation, ms",round((time.perf_counter()-start)*1000,1))
            finally:
                self.admin.execute("DELETE FROM milieux_naturels WHERE designation LIKE 'volume-07c-%'")
