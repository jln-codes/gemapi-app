"""Contrats des services avancés sur une reconstruction privée du jeu de données de démonstration."""
import unittest
from unittest.mock import patch
from psycopg import sql
from fastapi.testclient import TestClient
from gemapi_webapp.app import create_app
from gemapi_webapp import weather
from test_map_consultation import DisposableDemo, GROUPS, ORIGIN


class ServicesTest(DisposableDemo, unittest.TestCase):
    def test_weather_uses_authenticated_basin_and_rechecks_after_provider(self):
        self.admin.execute(sql.SQL("CREATE ROLE meteo_test LOGIN PASSWORD {} IN ROLE {}").format(
            sql.Literal(self.password), sql.Identifier(GROUPS[0])))
        path = "/api/meteo/precipitations/echances"
        with patch.object(weather, "fetch_precipitation_forecast_steps", return_value={"forecast_steps": []}) as fetch:
            with TestClient(create_app(), base_url=ORIGIN) as client:
                self.assertEqual(client.get(path).status_code, 401)
            fetch.assert_not_called()
            with self.login("meteo_test") as client:
                cloud = client.get(path, params={"bbox":"0,0,1,1"})
                self.assertEqual(cloud.status_code, 200, cloud.text)
                self.assertIn("no-store", cloud.headers["cache-control"])
                bbox = fetch.call_args.kwargs["bbox"].as_tuple()
                expected = self.admin.execute("""SELECT ST_XMin(g),ST_YMin(g),ST_XMax(g),ST_YMax(g)
                  FROM (SELECT ST_Transform(geom,4326) g FROM bassin_hydrographique) source""").fetchone()
                for actual, value in zip(bbox, expected):
                    self.assertAlmostEqual(actual, value, places=7)
                def revoke(**kwargs):
                    self.admin.execute("ALTER ROLE meteo_test NOLOGIN")
                    return {"private_response":"à ne pas restituer"}
                fetch.side_effect = revoke
                refused = client.get(path)
                self.assertIn(refused.status_code,(401,403))
                self.assertNotIn("private_response",refused.text)

    def test_lidar_uses_individual_rights_and_declared_extents(self):
        for user in ("lecture", "prestation", "patrimoine"):
            with self.login(user) as client:
                response = client.get("/api/lidar/emprises")
                self.assertEqual(response.status_code, 200, response.text)
                rows = response.json()
                self.assertEqual({r["type"] for r in rows}, {"SE", "AH"})
                selection = [{"type": r["type"], "id": r["id"]} for r in rows]
                response = client.post("/api/lidar/masks/v1", json={"ensembles": selection})
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result["crs"], "EPSG:2154")
                self.assertEqual(result["radius_m"], client.get("/api/lidar/policy").json()["buffer_m"])
                kinds = {c["resource"] for m in result["masks"] for c in m["contributors"]}
                self.assertEqual(kinds, {"SE", "AH"})
                self.assertTrue(all(m["status"] == "READY" for m in result["masks"]))
                self.assertIn("no-store", response.headers["cache-control"])
                self.assertEqual(client.post("/api/lidar/masks/v1", json={"ensembles":selection},
                                  headers={"X-Gemapi-CSRF":""}).status_code, 403)

    def test_renderer_call_and_revocation_before_delivery(self):
        import os
        import secrets
        from gemapi_webapp import lidar_distribution
        from gemapi_webapp.lidar_masks import _project_source
        for srid in (2154, 3950):
            geometry = self.admin.execute("SELECT ST_AsEWKB(ST_Transform(ST_Multi(ST_MakeEnvelope(4.7,45.6,4.71,45.61,4326)),%s))",
                                          (srid,)).fetchone()[0]
            actual, projected, error = _project_source(self.admin, geometry)
            self.assertEqual((actual, error), (srid, None))
            self.assertTrue(projected)
        self.admin.execute(sql.SQL("CREATE ROLE relief_test LOGIN PASSWORD {} IN ROLE {}").format(
                           sql.Literal(self.password),sql.Identifier(GROUPS[0])))
        with self.login("relief_test") as client, patch.dict(os.environ,{
                "BASEMAP_RASTER_URL":"http://renderer.test", "LIDAR_INTERNAL_TOKEN":secrets.token_urlsafe(36)}):
            row = client.get("/api/lidar/emprises").json()[0]
            body = {"ensembles":[{"type":row["type"],"id":row["id"]}],"policy_version":client.get("/api/lidar/policy").json()["policy_version"],
                    "vue":{"bbox":row["bbox"],"crs":"EPSG:2154","level":0}}
            async def renderer(request, path, request_body, **kw):
                self.assertEqual(request_body["masks"]["masks"][0]["status"], "READY")
                if path.endswith("/block"):
                    self.admin.execute("ALTER ROLE relief_test NOLOGIN")
                    return 200, {"content-type":"image/geotiff","x-lidar-status":"DATA"}, b"terrain-prive"
                return 200, {}, b'{"blocks":[]}'
            with patch.object(lidar_distribution, "_call_while_connected", renderer):
                plan = client.post("/api/lidar/blocks/v1/plan",json=body)
                self.assertEqual(plan.status_code,200,plan.text)
                result = client.post("/api/lidar/blocks/v1/read",json=body | {"bloc":{"ix":0,"iy":0,"id":"0"*64}})
                self.assertIn(result.status_code,(401,403))
                self.assertNotIn(b"terrain-prive",result.content)

    def test_assistant_private_projection_and_readonly(self):
        import json
        import os
        from types import SimpleNamespace
        from gemapi_webapp import ai, assistant_routes
        from gemapi_webapp.assistant_consultation import TABLES, consultation
        from gemapi_webapp.map_reads import MapReader
        from test_map_consultation import SCHEMA
        self.admin.execute("CREATE SCHEMA voisin; CREATE TABLE voisin.prive(nom text)")
        self.admin.execute("UPDATE observations SET designation='TemoinPriveBeta'")
        one = str(self.admin.execute("SELECT id FROM observations LIMIT 1").fetchone()[0])
        self.admin.execute("UPDATE techniciens SET prenom='TemoinPriveTechnicien'")
        person_id = str(self.admin.execute("SELECT id FROM techniciens ORDER BY id LIMIT 1").fetchone()[0])
        schema_tables = {r[0] for r in self.admin.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname=%s", (SCHEMA,))}
        self.assertTrue(schema_tables - {"techniciens", "_reclassement", "_compositions", "_verrous_traces", "_verrous_chronologie", "web_revisions", "web_recus", "web_imports"} <= TABLES)
        def capture(messages, **options):
            outbound = json.dumps(messages,ensure_ascii=False)
            for marker in ("TemoinPrive",one,person_id,SCHEMA,"voisin.prive"):
                self.assertNotIn(marker,outbound)
            self.assertIsNone(options["tools"])
            return {"role":"assistant","content":"Réponse synthétique"}
        with patch.dict(os.environ,{"MISTRAL_API_KEY":"synthetique"}), patch.object(ai,"_completion",side_effect=capture) as provider:
            for user in ("lecture","prestation","patrimoine"):
                with self.login(user) as client:
                    path = "/api/ai/chat"
                    def checked(db, *args, **kwargs):
                        identity = db.rows("SELECT session_user AS login,current_setting('transaction_read_only') AS ro")[0]
                        self.assertEqual(identity,{"login":user,"ro":"on"})
                        return consultation(db,*args,**kwargs)
                    with patch.object(assistant_routes,"consultation",side_effect=checked):
                        good = client.post(path,json={"message":"Observations TemoinPriveDuNavigateur",
                                                     "selection":{"family":"observations","id":one}})

                    self.assertEqual(good.status_code,200,good.text)
                    self.assertIn("no-store",good.headers["cache-control"])
                    self.assertTrue(good.json()["executed_queries"])
                    sent = json.loads(provider.call_args.args[0][-1]["content"])
                    self.assertEqual(sent["themes_precedents"], [])
                    observation = sent["resultats"]["observations"]
                    self.assertEqual(observation["effectif"], 1)
                    self.assertEqual(len(observation["exemples"]), 1)
                    self.assertEqual(len(observation["exemples"][0]["rattachements"]), 1)
                    followup = client.post(path, json={"message":"Et maintenant ?"})
                    self.assertEqual(followup.status_code, 200, followup.text)
                    sent = json.loads(provider.call_args.args[0][-1]["content"])
                    self.assertEqual(sent["themes_precedents"], [{"familles":["observations"],"services":[]}])
                    self.assertIn("observations", sent["resultats"])
                    count = client.post(path, json={"message":"Combien de digues ?"})
                    self.assertEqual(count.status_code, 200, count.text)
                    sent = json.loads(provider.call_args.args[0][-1]["content"])
                    self.assertIn("effectifs demandés", sent["operation"])
                    self.assertEqual(sent["resultats"]["digues"]["effectif"], 5)
                    before = provider.call_count
                    for invalid in ({"message":"nom du technicien"}, {"message":"SQL du schéma voisin"},
                                    {"message":"observations","selection":{"family":"voisin.prive","id":one}},
                                    {"message":"observations","sql":"autre opération"}):
                        self.assertEqual(client.post(path,json=invalid).status_code,422)
                    self.assertEqual(provider.call_count,before)
                    client.headers["X-Gemapi-Context"]="autre"
                    self.assertEqual(client.post(path,json={"message":"prestations"}).status_code,409)
            with self.login("lecture") as client:
                self.admin.execute(sql.SQL("REVOKE SELECT ON photos FROM {}").format(sql.Identifier(GROUPS[0])))
                try:
                    before = provider.call_count
                    denied = client.post("/api/ai/chat",json={"message":"Photographies"})
                    self.assertEqual(denied.status_code,403,denied.text)
                    self.assertEqual(provider.call_count,before)
                finally:
                    self.admin.execute(sql.SQL("GRANT SELECT ON photos TO {}").format(sql.Identifier(GROUPS[0])))
            self.admin.execute(sql.SQL("CREATE ROLE ia_test LOGIN PASSWORD {} IN ROLE {}").format(
                               sql.Literal(self.password),sql.Identifier(GROUPS[0])))
            def revoke(*args, **kwargs):
                self.admin.execute("ALTER ROLE ia_test NOLOGIN")
                return {"content":"reponse-tardive"}
            provider.side_effect = revoke
            with self.login("ia_test") as client:
                denied = client.post("/api/ai/chat",json={"message":"photos"})
                self.assertIn(denied.status_code,(401,403))
                self.assertNotIn("reponse-tardive",denied.text)
        with self.admin.transaction():
            self.admin.execute("SET TRANSACTION READ ONLY")
            db = MapReader(SimpleNamespace(connection=self.admin,schema=SCHEMA))
            facts,_ = consultation(db, sorted(TABLES), examples=True)
            self.assertEqual(set(facts), TABLES)
            self.assertEqual(len(facts["prestations"]["exemples"]), 20)
            self.assertTrue(facts["prestations"]["exemples_tronques"])
            self.assertTrue(all(isinstance(value["effectif"],int) for value in facts.values()))
