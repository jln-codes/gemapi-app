"""Recette HTTP de Carte sur son propre cluster SCRAM, fermé à TCP."""

from collections import Counter
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg
from psycopg import sql
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from gemapi_webapp.app import create_app
from gemapi_webapp.assistant_routes import OPEN_ASSISTANT
from gemapi_webapp.lidar_routes import OPEN_LIDAR
from gemapi_webapp.environment_routes import OPEN_ENVIRONMENT
from gemapi_webapp.edit_routes import OPEN_WRITES
from gemapi_webapp.base_routes import OPEN_BASE
from gemapi_webapp.map_routes import OPEN_HISTORICAL
from gemapi_webapp.map_reads import MapReader
from gemapi_webapp.protected_routes import PROTECTED_ROUTES

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from demo_runtime import install_photos

SCHEMA = "Carte d'essai"
GROUPS = ["milieux_consultation", "milieux_prestations", "milieux_patrimoine"]
ORIGIN = "http://127.0.0.1:8080"


class DisposableDemo:
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix="gemapi-carte-")
        cls.addClassCleanup(tmp.cleanup)
        folder = Path(tmp.name)
        pg = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
        db = folder / "database"
        env = {k: v for k, v in os.environ.items() if not k.startswith(("PG", "DATABASE_", "AUTH_"))}
        env.update(PGHOST=str(folder), PGPORT="5432", PGUSER="postgres", PGDATABASE="demo_carte")

        def run(*args):
            subprocess.run(args, cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)

        run(pg / "initdb", "-D", db, "-U", "postgres", "-A", "trust", "--no-locale", "--encoding=UTF8")
        (db / "pg_hba.conf").write_text("local all postgres trust\nlocal all all scram-sha-256\n")
        run(
            pg / "pg_ctl",
            "-D",
            db,
            "-l",
            folder / "pg.log",
            "-o",
            f"-c listen_addresses='' -k '{folder}'",
            "-w",
            "start",
        )
        cls.addClassCleanup(run, pg / "pg_ctl", "-D", db, "-m", "fast", "-w", "stop")
        run(pg / "createdb", "demo_carte")
        run(
            pg / "psql",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            "CREATE SCHEMA extensions; CREATE EXTENSION postgis SCHEMA extensions",
        )
        if getattr(cls, "empty_model", False):
            run("python3", "model/install.py", "install", "--database", "demo_carte", "--schema", SCHEMA, "--srid", "3950")
        else:
            run("bash", "demo/data/importer_base_neuve.sh", "demo_carte", "--schema", SCHEMA)
        cls.password = secrets.token_urlsafe(32)
        cls.admin = psycopg.connect(host=str(folder), dbname="demo_carte", user="postgres", autocommit=True)
        cls.addClassCleanup(cls.admin.close)
        cls.admin.execute(
            "CREATE ROLE milieux_consultation; CREATE ROLE milieux_prestations IN ROLE milieux_consultation; "
            "CREATE ROLE milieux_patrimoine IN ROLE milieux_prestations; GRANT USAGE ON SCHEMA extensions TO milieux_consultation"
        )
        for user, group in zip(("lecture", "prestation", "patrimoine"), GROUPS):
            cls.admin.execute(
                sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} IN ROLE {}").format(
                    sql.Identifier(user), sql.Literal(cls.password), sql.Identifier(group)
                )
            )
        run(
            "python3",
            "model/install.py",
            "permissions",
            "--database",
            "demo_carte",
            "--schema",
            SCHEMA,
            "--groups",
            *GROUPS,
        )
        cls.admin.execute(
            sql.SQL("SET search_path = pg_catalog, extensions, {}").format(sql.Identifier(SCHEMA))
        )
        media = folder / "media"
        media.mkdir()
        install_photos(ROOT / "demo/photos", media / "photos", seed=True)
        cls.media = media
        config = patch.dict(
            os.environ,
            env
            | {
                "DATABASE_URL": f"host={folder} dbname=demo_carte user=postgres",
                "DATABASE_SCHEMA": SCHEMA,
                "AUTH_ORIGIN": ORIGIN, "AUTH_DEPLOYMENT": "demo",
                "MEDIA_ROOT": str(media),
                "MEDIA_BACKEND": "filesystem",
                "FIELD_INSTANCE_ID": str(uuid4()), "FIELD_DATA_EPOCH": str(uuid4()),
            },
            clear=True,
        )
        config.start()
        cls.addClassCleanup(config.stop)

    @contextmanager
    def login(self, user):
        with TestClient(create_app(), base_url=ORIGIN, raise_server_exceptions=True) as client:
            hdr = {"Origin": ORIGIN, "X-Gemapi-CSRF": "1"}
            res = client.post(
                "/api/auth/login", json={"login": user, "password": self.password}, headers=hdr
            )
            self.assertEqual(res.status_code, 200, res.text)
            client.headers.update(hdr | {"X-Gemapi-Context": res.json()["context"]})
            try:
                yield client
            finally:
                client.post("/api/auth/logout")


class ConsultationTest(DisposableDemo, unittest.TestCase):
    def test_chronologie_prestations_et_photos(self):
        matrix = json.loads((ROOT / "demo/data/temoins_montagny.json").read_text())
        with self.login("lecture") as client:
            for witness in matrix:
                family = witness["famille"]
                if family not in ("systemes", "ah", "digues", "ah_stockage", "parties_physiques"):
                    continue
                key = family + "/" + witness["id"]
                with self.subTest(key=key):
                    def pages(path, offset=0):
                        result = []
                        while offset is not None:
                            response = client.get(path + f"&offset={offset}")
                            self.assertEqual(response.status_code, 200, response.text)
                            page = response.json()
                            result.extend(page["items"])
                            offset = page.get("suite")
                            if len(result) < page.get("total", 0):
                                offset = len(result)
                        return result

                    jobs = [r for r in pages(f"/api/consultation/{key}/relations?chronologie=true&limite=7")
                            if r["famille"] == "prestations"]
                    scope = {r["id"]: r["suivi"]["contexte"] for r in jobs}
                    self.assertEqual(len(scope), len(jobs))
                    self.assertEqual(len(jobs), witness["attendus"]["descendants"]["prestations"])
                    dates = [r["suivi"]["date_debut"] or "" for r in jobs]
                    self.assertEqual(dates, sorted(dates, reverse=True))
                    photos = pages(f"/api/base/suivi/{key}?galerie=prestations")
                    for photo in photos:
                        self.assertEqual(scope[photo["prestation_id"]], photo["contexte"])
                    if family == "ah_stockage":
                        self.assertGreaterEqual(len(photos), witness["attendus"]["prestations_directes_avec_photo"])
                        self.assertTrue(any(c["principal"] for c in scope.values()))

    def test_octets_des_collections_geojson(self):
        # Le témoin reçoit les lignes de la transaction du vrai lecteur, avant
        # encodage, puis compare toute la réponse à la sérialisation FastAPI.
        original = MapReader.features
        previous_encoding = []

        def capture(reader, *args, **kwargs):
            page = original(reader, *args, **kwargs)
            previous_encoding.append(JSONResponse(jsonable_encoder(page)).body)
            return page

        with self.login("lecture") as client, patch.object(MapReader, "features", capture):
            def compare(response):
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["cache-control"], "private, no-store")
                self.assertEqual(response.headers["content-type"], "application/json")
                self.assertEqual(response.content, previous_encoding.pop())
                return response.json()

            first = compare(client.get("/api/prestations", params={"limite": 2}))
            self.assertEqual(len(first["features"]), 2)
            second = compare(client.get("/api/prestations", params={"limite": 2, "curseur": first["suite"]}))
            self.assertNotEqual(first["features"][0]["id"], second["features"][0]["id"])
            compare(client.get("/api/consultation/couches/cours_eau", params={"limite": 3}))
            compare(client.post("/api/consultation/couches/prestations", params={"limite": 2},
                                json={"heritage_exclusions": {}}))
            empty = compare(client.get("/api/prestations", params={"bbox": "-5,40,-4,41"}))
            self.assertEqual(empty["features"], [])

    def test_only_rivers_with_actual_references_are_in_the_tree(self):
        db = self.admin
        rivers = [uuid4() for _ in range(24)]
        prestations = [uuid4() for _ in range(12)]
        digue, previous = db.execute("SELECT id,cours_eau_id FROM digues ORDER BY id LIMIT 1").fetchone()
        ah, old = db.execute("SELECT id,cours_eau_id FROM ah ORDER BY id LIMIT 1").fetchone()
        before = db.execute("SELECT ST_AsBinary(geom) FROM digues WHERE id=%s", (digue,)).fetchone()
        for river in rivers:
            db.execute("""INSERT INTO cours_eau(id,designation,source,direction,geom)
                SELECT %s,'Cours témoin','Synthétique',true,geom FROM cours_eau ORDER BY id LIMIT 1""", (river,))
        try:
            with self.login("lecture") as client:
                def in_tree(*expected):
                    result = client.get("/api/systemes-endiguement")
                    self.assertEqual(result.status_code, 200)
                    items = [row["id"] for row in result.json()["cours_eau"] if row["id"] in set(map(str,rivers))]
                    self.assertCountEqual(items, map(str, expected))
                in_tree()
                features = client.get("/api/consultation/couches/cours_eau",params={"limite":2000}).json()["features"]
                self.assertTrue(set(map(str,rivers)).issubset(feature["id"] for feature in features))
                filtered = client.post("/api/consultation/couches/cours_eau",params={"limite":2000},
                                       json={"heritage_exclusions":{"cours_eau":list(map(str,rivers))}})
                self.assertEqual(filtered.status_code,200)
                self.assertCountEqual([f["id"] for f in features],[f["id"] for f in filtered.json()["features"]])
                self.assertEqual(client.get("/api/edition/prestations/options/cours_eau_id", params={"id": rivers[0]})
                                 .json()["items"][0]["id"], str(rivers[0]))
                data = client.post("/api/data/view-query", json={"root":"cours_eau", "search":"Cours témoin",
                                   "fields":[{"table":"cours_eau","field":"designation"}]})
                self.assertCountEqual([row["id"] for row in data.json()["rows"]], map(str,rivers))
                db.execute("UPDATE digues SET cours_eau_id=%s WHERE id=%s", (rivers[0], digue))
                in_tree(rivers[0])
                db.execute("UPDATE ah SET cours_eau_id=%s WHERE id=%s", (rivers[1], ah))
                in_tree(*rivers[:2])
                db.execute("UPDATE ah SET cours_eau_id=%s WHERE id=%s", (old, ah))
                in_tree(rivers[0])
                for prestation, river in zip(prestations,rivers[2:14]):
                    db.execute("""INSERT INTO prestations(id,cours_eau_id,designation,type_prestation_id,
                                prestataire_id,statut_id,date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le)
                                SELECT %s,%s,'Prestation hydrographique témoin',type_prestation_id,
                                prestataire_id,statut_id,date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le
                                FROM prestations WHERE mode_geometrique='PROPRE' ORDER BY id LIMIT 1""",(prestation,river))
                in_tree(rivers[0],*rivers[2:14])
                followed = client.get("/api/systemes-endiguement").json()["cours_eau"]
                self.assertTrue(all("prestations_directes" not in row for row in followed))
                scope = {"heritage_exclusions":{"cours_eau":list(map(str,rivers[2:14]))}}
                filtered_prestations = client.post("/api/consultation/couches/prestations",json=scope).json()["features"]
                self.assertFalse(set(map(str,prestations)).intersection(f["id"] for f in filtered_prestations))
                db.execute("UPDATE cours_eau SET geom=ST_Translate(geom,100,100) WHERE id=%s", (rivers[0],))
                self.assertEqual(before, db.execute("SELECT ST_AsBinary(geom) FROM digues WHERE id=%s",(digue,)).fetchone())
        finally:
            db.execute("UPDATE digues SET cours_eau_id=%s WHERE id=%s", (previous, digue))
            db.execute("UPDATE ah SET cours_eau_id=%s WHERE id=%s", (old, ah))
            db.execute("DELETE FROM prestations WHERE id=ANY(%s)", (prestations,))
            db.execute("DELETE FROM cours_eau WHERE id=ANY(%s)", (rivers,))

    def test_profiles_catalogue_layers_and_details(self):
        for user in ("lecture", "prestation", "patrimoine"):
            with self.subTest(user=user), self.login(user) as c:
                catalogue = c.get("/api/consultation/catalogue-carte").json()
                self.assertEqual(len(catalogue), 22)
                self.assertEqual(sum(bool(f["couche"]) for f in catalogue), 21)
                self.assertEqual(
                    {f["famille"] for f in catalogue if f["initial"]},
                    {f["famille"] for f in catalogue if f["couche"]} - {"communes", "prestations"},
                )
                for family in catalogue:
                    key = family["famille"]
                    with self.subTest(key=key):
                        row = c.get(
                            "/api/consultation/recherche", params={"famille": key, "limite": 1}
                        ).json()["items"][0]
                        obj = c.get(family["fiche"] + row["id"]).json()
                        self.assertEqual(obj["id"], row["id"])
                        links = c.get(f"/api/consultation/{key}/{row['id']}/relations")
                        self.assertEqual(links.status_code, 200)
                        if family["couche"]:
                            res = c.get(family["couche"])
                            self.assertEqual(res.headers["cache-control"], "private, no-store")
                            self.assertEqual(res.json()["type"], "FeatureCollection")
                self.assertEqual(
                    c.get(
                        "/api/consultation/catalogue-carte",
                        headers={"X-Gemapi-Context": "périmé".encode().hex()},
                    ).status_code,
                    409,
                )

    def test_cartographie_patrimoniale_complete(self):
        from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE
        from gemapi_webapp.heritage import MANAGEMENT_PARENTS
        from gemapi_webapp.map_reads import LAYERS, FAMILIES

        signature, readable = self.admin.execute(MODEL_STRUCTURE, (SCHEMA,)).fetchone()
        self.assertEqual(signature, MODEL_SIGNATURE)
        self.assertEqual(signature, "78417fb6d342d616acd9513bd9f630dd")
        self.assertTrue(readable)
        # Reconstituer la filiation indépendamment des CTE de l'API.
        def expected(root, identifier):
            ids = {root:{identifier}}
            expected = {(root,str(identifier))} if self.admin.execute(sql.SQL(
                "SELECT geom IS NOT NULL AND date_fin IS NULL FROM {} WHERE id=%s").format(sql.Identifier(root)),
                (identifier,)).fetchone()[0] else set()
            excluded = {"troncons_virtuels","prestations","observations","photos"}
            for family, parents in MANAGEMENT_PARENTS.items():
                if family == root or family in excluded:
                    continue
                members = set()
                for fk, parent in parents.items():
                    if ids.get(parent):
                        members.update(row[0] for row in self.admin.execute(
                            sql.SQL("SELECT id FROM {} WHERE {}=ANY(%s)").format(
                                sql.Identifier(family),sql.Identifier(fk)), (list(ids[parent]),)))
                if not members:
                    continue
                ids[family] = members
                if family in LAYERS:
                    source = "desordres_effectifs" if family == "desordres" else family
                    rows = self.admin.execute(sql.SQL("SELECT id FROM {} WHERE id=ANY(%s) AND date_fin IS NULL "
                        "AND {} IS NOT NULL AND NOT ST_IsEmpty({})").format(sql.Identifier(source),
                        sql.Identifier(FAMILIES[family].geom),sql.Identifier(FAMILIES[family].geom)), (list(members),))
                    expected.update((family,str(row[0])) for row in rows)
            return expected

        root, digue = self.admin.execute("SELECT systeme_endiguement_id,id FROM digues ORDER BY id LIMIT 1").fetchone()
        inherited = self.admin.execute("""INSERT INTO desordres(digue_id,date_debut,designation)
            VALUES (%s,'2025-01-01','Témoin héritage cartographique') RETURNING id""",(digue,)).fetchone()[0]
        archived = self.admin.execute("""INSERT INTO desordres(digue_id,date_debut,date_fin,designation)
            VALUES (%s,'2024-01-01','2024-12-31','Témoin archive cartographique') RETURNING id""",(digue,)).fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE id=ANY(%s)",([inherited,archived],))
        archived_component = self.admin.execute("""INSERT INTO cheminements(digue_id,date_debut,date_fin,
            designation,geometry,type_cheminement_id)
            SELECT id,'2024-01-01','2024-12-31','Composant archivé',geom,
                (SELECT id FROM types_cheminement ORDER BY id LIMIT 1) FROM digues WHERE id=%s RETURNING id""",
            (digue,)).fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM cheminements WHERE id=%s",(archived_component,))
        empty = self.admin.execute("INSERT INTO systemes(date_debut,designation) VALUES ('2024-01-01','SE sans carte') RETURNING id").fetchone()[0]
        self.addCleanup(self.admin.execute,"DELETE FROM systemes WHERE id=%s",(empty,))
        url = "/api/consultation/cartographie"
        with self.login("lecture") as client:
            for family, identifier in (("systemes",root),("ah",self.admin.execute(
                    "SELECT ah_id FROM ah_ouvrage ORDER BY id LIMIT 1").fetchone()[0])):
                with self.subTest(family=family):
                    response = client.get(f"{url}/{family}/{identifier}")
                    self.assertEqual(response.status_code,200,response.text[:500])
                    self.assertEqual(response.headers["cache-control"],"private, no-store")
                    features = response.json()["features"]
                    actual = {(feature["properties"]["famille"],feature["id"]) for feature in features}
                    self.assertEqual(len(actual),len(features))
                    self.assertEqual(actual,expected(family,identifier))
                    self.assertNotIn(("desordres",str(archived)),actual)
                    self.assertNotIn(("cheminements",str(archived_component)),actual)
                    if family == "systemes":
                        witness = next(f for f in features if f["id"] == str(inherited))
                        self.assertEqual(witness["properties"]["origine"],"rattachement")
                        original = self.admin.execute("SELECT ST_AsGeoJSON(ST_Transform(geometry,4326))::json "
                            "FROM desordres_effectifs WHERE id=%s",(inherited,)).fetchone()[0]
                        self.assertEqual(witness["geometry"],original)
            self.assertEqual(client.get(f"{url}/systemes/{empty}").status_code,422)
            self.admin.execute("UPDATE systemes SET date_fin='2025-01-01' WHERE id=%s",(empty,))
            self.assertEqual(client.get(f"{url}/systemes/{empty}").status_code,404)
            self.assertEqual(client.get(f"{url}/digues/{digue}").status_code,404)
            self.assertEqual(client.get(f"{url}/systemes/{root}",headers={"X-Gemapi-Context":"invalide"}).status_code,409)
        # Refus explicite d'une sélection trop volumineuse.
        with self.login("lecture") as client, patch("gemapi_webapp.map_reads.MAX_PRINT_FEATURES",1):
            self.assertEqual(client.get(f"{url}/systemes/{root}").status_code,413)
        with self.login("lecture") as client:
            self.admin.execute("REVOKE SELECT ON vegetation FROM milieux_consultation")
            try:
                self.assertEqual(client.get(f"{url}/systemes/{root}").status_code,403)
            finally:
                self.admin.execute("GRANT SELECT ON vegetation TO milieux_consultation")
        with TestClient(create_app(),base_url=ORIGIN) as client:
            self.assertEqual(client.get(f"{url}/systemes/{root}").status_code,401)

    def test_closed_inventory(self):
        self.assertEqual(len(PROTECTED_ROUTES), 90)
        self.assertFalse(OPEN_HISTORICAL & OPEN_BASE)
        closed = PROTECTED_ROUTES.keys() - OPEN_HISTORICAL - OPEN_BASE - OPEN_WRITES - OPEN_ENVIRONMENT - OPEN_LIDAR - OPEN_ASSISTANT
        self.assertEqual(len(closed), 26)
        self.assertTrue({("GET", "/api/admin/diagnostics"), ("GET", "/api/admin/basemap-caches"),
                         ("GET", "/api/desordres/{desordre_id}/objets-associes")} <= closed)
        # Ces familles et outils n’ont plus de gestionnaire, même sous session valide.
        removed = {
            ('GET', '/api/data/desordres'),
            ('GET', '/api/elements-morphologiques-lit'),
            ('GET', '/api/elements-morphologiques-lit/{element_id}'),
            ('GET', '/api/geometry-capabilities/{resource}'),
            ('GET', '/api/mobilier'),
            ('GET', '/api/mobilier/{mobilier_id}'),
            ('GET', '/api/mobilier/{mobilier_id}/observations'),
            ('GET', '/api/offline-scope'),
            ('GET', '/api/offline-scope/pinned/{resource}/{identifier}'),
            ('GET', '/api/photo-uploads/{photo_id}/{sha256}'),
            ('GET', '/api/reseaux-techniques'),
            ('GET', '/api/reseaux-techniques/{identifier}'),
            ('GET', '/api/reseaux-techniques/{identifier}/observations'),
            ('GET', '/api/resource-events'),
            ('GET', '/api/resource-events/head'),
            ('GET', '/api/resource-events/stream'),
            ('GET', '/api/sql/presets'),
            ('GET', '/api/troncons'),
            ('GET', '/api/troncons-lit'),
            ('GET', '/api/troncons-lit/options'),
            ('GET', '/api/troncons-lit/{troncon_lit_id}'),
            ('GET', '/api/troncons/options'),
            ('GET', '/api/troncons/{troncon_id}'),
            ('GET', '/api/troncons/{troncon_id}/geometrie-bornage'),
            ('GET', '/api/troncons/{troncon_id}/observations'),
            ('GET', '/api/troncons/{troncon_id}/position-reperage'),
            ('GET', '/api/troncons/{troncon_id}/reperage'),
            ('GET', '/api/troncons/{troncon_id}/reperage-options'),
            ('POST', '/api/data/desordres/query'),
            ('POST', '/api/elements-morphologiques-lit'),
            ('POST', '/api/mobilier'),
            ('POST', '/api/reseaux-techniques'),
            ('POST', '/api/sql/query'),
            ('POST', '/api/territoire-administratif/import'),
            ('POST', '/api/troncons'),
            ('POST', '/api/troncons-lit'),
            ('POST', '/api/troncons-lit/{troncon_lit_id}/caracteristiques/{famille}'),
            ('POST', '/api/troncons/{troncon_id}/reperage/calcul'),
            ('PUT', '/api/elements-morphologiques-lit/{element_id}'),
            ('PUT', '/api/mobilier/{mobilier_id}'),
            ('PUT', '/api/photo-uploads/{photo_id}/{sha256}'),
            ('PUT', '/api/reseaux-techniques/{identifier}'),
            ('PUT', '/api/troncons-lit/{troncon_lit_id}'),
            ('PUT', '/api/troncons-lit/{troncon_lit_id}/caracteristiques/{famille}/{component_id}'),
            ('PUT', '/api/troncons/{troncon_id}'),
            ('PUT', '/api/troncons/{troncon_id}/reperage'),
        }
        with self.login("lecture") as c:
            registered = {(method, route.path) for route in c.app.routes
                          for method in getattr(route, "methods", ())}
            self.assertFalse(removed & registered)
            for method, template in removed:
                path = re.sub(r"\{[^}]+\}", str(uuid4()), template)
                self.assertEqual(c.request(method, path).status_code, 404, (method, path))
            for method, template in closed:
                path = re.sub(r"\{[^}]+\}", str(uuid4()), template)
                self.assertEqual(c.request(method, path).status_code, 403, (method, path))
            for path in (
                "/api/consultation/couches/pg_roles",
                "/api/consultation/recherche?famille=pg_catalog",
            ):
                self.assertEqual(c.get(path).status_code, 404)
            self.assertEqual(c.get("/api/prestations?bbox=NaN,0,2,4").status_code, 422)

    def test_geometries_pagination_territoire_et_relations(self):
        with self.login("lecture") as c:
            features = c.get("/api/prestations").json()["features"]
            self.assertEqual(
                Counter(f["properties"]["origine"] for f in features), {"propre": 100}
            )
            self.assertEqual(
                {f["geometry"]["type"].removeprefix("Multi") for f in features},
                {"Point", "LineString", "Polygon", "GeometryCollection"},
            )
            page = c.get("/api/prestations?limite=3").json()
            next_page = c.get("/api/prestations", params={"curseur": page["suite"], "limite": 3}).json()
            self.assertEqual(page["features"] + next_page["features"], features[:6])
            self.assertEqual(c.get("/api/prestations?bbox=-5,40,-4,41").json()["features"], [])
            codes = self.admin.execute(
                "SELECT c.insee FROM communes c JOIN prestations p ON ST_Intersects(c.geom,p.geom) GROUP BY c.insee ORDER BY count(*) DESC LIMIT 2"
            ).fetchall()
            values = [row[0] for row in codes]
            result = c.get("/api/prestations", params={"commune": values + values}).json()["features"]
            truth = self.admin.execute(
                "SELECT DISTINCT p.id::text FROM prestations p JOIN communes c ON ST_Intersects(c.geom,p.geom) WHERE c.insee=ANY(%s)",
                (values,),
            ).fetchall()
            self.assertCountEqual([f["id"] for f in result], [row[0] for row in truth])
            self.assertTrue(result)
            matches = c.get("/api/consultation/recherche", params={
                "famille": "prestations", "commune": values, "limite": 100,
            }).json()["items"]
            self.assertCountEqual([row["id"] for row in matches], [row[0] for row in truth])
            self.assertEqual({f["geometry"]["type"].removeprefix("Multi") for f in result},
                             {r[0].removeprefix("ST_").removeprefix("Multi") for r in self.admin.execute(
                                "SELECT DISTINCT ST_GeometryType(geom) FROM prestations WHERE id=ANY(%s::uuid[])",
                                ([f["id"] for f in result],)).fetchall()})
            self.assertIn("propre", {f["properties"]["origine"] for f in result})
            parent, code = self.admin.execute(
                "SELECT s.id,c.insee FROM milieux_naturels s JOIN communes c ON ST_Intersects(s.geom,c.geom) LIMIT 1"
            ).fetchone()
            witness = uuid4()
            self.admin.execute("INSERT INTO desordres(date_debut,id,designation,milieu_naturel_id,geometry) SELECT '2024-01-01',%s,'Témoin',id,geom FROM milieux_naturels WHERE id=%s",
                               (witness, parent))
            self.addCleanup(self.admin.execute, "DELETE FROM desordres WHERE id=%s", (witness,))
            for commune, expected in ((code, 1), ("00000", 0)):
                page = c.get("/api/consultation/recherche", params={
                    "famille": "desordres", "q": str(witness), "commune": commune,
                }).json()
                self.assertEqual(len(page["items"]), expected)
            tree = c.get("/api/systemes-endiguement").json()
            self.assertEqual(sorted(len(s["digues"]) for s in tree["systemes"]), [1, 1, 1, 2])
            for s in tree["systemes"]:
                declared = self.admin.execute("SELECT ST_AsGeoJSON(ST_Transform(geom,4326),15,0)::jsonb FROM systemes WHERE id=%s",
                                              (s["id"],)).fetchone()[0]
                self.assertEqual(c.get("/api/systemes-endiguement/" + s["id"]).json()["geometry"], declared)
                children = c.get("/api/consultation/systemes/" + s["id"] + "/descendants").json()[
                    "features"
                ]
                expected = {d["id"] for d in s["digues"]}
                self.assertEqual({f["id"] for f in children}, expected)
                self.assertEqual(
                    len(c.get("/api/consultation/systemes/" + s["id"] + "/emprise").json()["bbox"]), 4
                )
            active = c.get("/api/desordres").json()["features"]
            truth = self.admin.execute("SELECT id::text FROM desordres_effectifs WHERE geometry IS NOT NULL AND date_fin IS NULL").fetchall()
            self.assertCountEqual([f["id"] for f in active], [r[0] for r in truth])
            ds = c.get("/api/desordres/search?archives=true&limit=100").json()["items"]
            self.assertEqual(len(ds), 100)
            missing = str(uuid4())
            requested = [ds[1]["id"], missing, ds[0]["id"], ds[1]["id"]]
            selection = c.get("/api/desordres/selection", params={"ids": requested}).json()
            self.assertEqual([row["id"] for row in selection["items"]], [requested[0], requested[2]])
            self.assertEqual(selection["missing_ids"], [missing])
            self.assertEqual(self.admin.execute(
                "SELECT count(*) FROM desordres_effectifs WHERE geometry_propre IS NULL AND geometry IS NOT NULL"
            ).fetchone()[0], 1)
            photo_id, observation = self.admin.execute("SELECT id, observation_id FROM photos WHERE observation_id IS NOT NULL ORDER BY id LIMIT 1").fetchone()
            self.assertEqual(c.get(f"/api/photos/{photo_id}/content").content[:2], b"\xff\xd8")
            absent = self.admin.execute("INSERT INTO photos(observation_id, storage_key) VALUES (%s,'photos/temoin-absent.jpg') RETURNING id", (observation,)).fetchone()[0]
            self.addCleanup(self.admin.execute, "DELETE FROM photos WHERE id=%s", (absent,))
            self.assertEqual(c.get(f"/api/photos/{absent}/content").status_code, 404)

    def test_localisation_arbre_fiche_et_emprise(self):
        keys = {
            "systemes": "systemes", "digues": "digues", "parties_physiques": "parties_physiques", "troncons_virtuels": "troncons_virtuels",
            "amenagements_hydrauliques": "ah", "ouvrages": "ah_ouvrage", "zones_stockage": "ah_stockage",
            "sections": "ah_sections", "cours_eau": "cours_eau", "milieux_naturels": "milieux_naturels",
            "vegetation": "vegetation", "structures_constitutives": "structures_constitutives", "cheminements": "cheminements",
        }
        # Un regroupement vide reste sélectionnable dans le même arbre.
        empty = self.admin.execute("INSERT INTO systemes (date_debut,designation) VALUES ('2024-01-01','Groupe vide') RETURNING id").fetchone()[0]
        self.addCleanup(self.admin.execute, "DELETE FROM systemes WHERE id=%s", (empty,))
        checked = set()
        with self.login("lecture") as client:
            details = {row["famille"]: row["fiche"] for row in client.get("/api/consultation/catalogue-carte").json()}
            def visit(node):
                for slot, family in keys.items():
                    for item in node.get(slot, []):
                        flag = item["localisable"]
                        if (family, flag) not in checked:
                            checked.add((family, flag))
                            identifier = item["id"]
                            detail = client.get(details[family] + identifier).json()
                            self.assertIs(detail["localisable"], flag)
                            extent = client.get(f"/api/consultation/{family}/{identifier}/emprise").json()
                            self.assertEqual(extent["bbox"] is not None, flag)
                        visit(item)
            visit(client.get("/api/systemes-endiguement").json())
        self.assertEqual({family for family, _ in checked}, set(keys.values()))
        self.assertIn(("systemes", False), checked)
        self.assertIn(("systemes", True), checked)

    def test_elements_patrimoniaux_ont_exactement_un_des_cinq_parents(self):
        families = {
            "vegetation": ("famille_vegetation", "familles_vegetation"),
            "cheminements": ("type_cheminement_id", "types_cheminement"),
        }
        parents = {
            "milieu_naturel_id": "milieux_naturels",
            "digue_id": "digues",
            "ah_ouvrage_id": "ah_ouvrage",
            "ah_stockage_id": "ah_stockage",
            "ah_section_id": "ah_sections",
        }
        parent_ids = {
            family: self.admin.execute(
                sql.SQL("SELECT id FROM {} ORDER BY id LIMIT 1").format(sql.Identifier(family))
            ).fetchone()[0]
            for family in parents.values()
        }

        def insert(family, fks, identifier):
            type_column, reference = families[family]
            columns = ("date_debut", "id", "designation", type_column, "geometry", *fks)
            statement = sql.SQL(
                "INSERT INTO {} ({}) VALUES ('2024-01-01',%s,%s,(SELECT id FROM {} ORDER BY id LIMIT 1),"
                "ST_GeomFromText('LINESTRING(834000 6507000,834010 6507010)',2154){})"
            ).format(
                sql.Identifier(family), sql.SQL(",").join(map(sql.Identifier, columns)),
                sql.Identifier(reference), sql.SQL(",%s" * len(fks)),
            )
            self.admin.execute(statement, (identifier, "Témoin du rattachement", *fks.values()))

        def nodes(item):
            if isinstance(item, dict):
                yield item
                for value in item.values():
                    yield from nodes(value)
            elif isinstance(item, list):
                for value in item:
                    yield from nodes(value)

        examples = {}
        for family in families:
            examples[family] = {}
            for fk, parent in parents.items():
                identifier = uuid4()
                insert(family, {fk: parent_ids[parent]}, identifier)
                examples[family][parent] = str(identifier)
                self.addCleanup(
                    self.admin.execute,
                    sql.SQL("DELETE FROM {} WHERE id=%s").format(sql.Identifier(family)),
                    (identifier,),
                )
            two_parents = {fk: parent_ids[parent] for fk, parent in list(parents.items())[:2]}
            for invalid in ({}, two_parents):
                with self.assertRaises(psycopg.errors.CheckViolation) as error:
                    insert(family, invalid, uuid4())
                self.assertEqual(error.exception.sqlstate, "23514")
        with self.login("lecture") as client:
            tree = list(nodes(client.get("/api/systemes-endiguement").json()))
            for family, children in examples.items():
                features = client.get("/api/" + family).json()["features"]
                self.assertLessEqual(set(children.values()), {feature["id"] for feature in features})
                for parent, child in children.items():
                    with self.subTest(family=family, parent=parent):
                        detail = client.get(f"/api/{family}/{child}").json()
                        expected_parent = str(parent_ids[parent])
                        self.assertEqual(detail["parent"]["famille"], parent)
                        self.assertEqual(detail["parent"]["id"], expected_parent)
                        linked = client.get(f"/api/consultation/{family}/{child}/relations").json()["items"]
                        self.assertEqual([(row["famille"],row["id"]) for row in linked if "Parent direct" in row["liens"]],[(parent,expected_parent)])
                        result = client.post("/api/data/view-query", json={
                            "root": family, "fields": [{"table":parent,"field":"id"}], "selected_ids":[child],
                        }).json()
                        self.assertEqual([(r["id"],r["values"]) for r in result["rows"]],[(child,[expected_parent])])
                        self.assertTrue(detail["parent"]["libelle"])
                        self.assertEqual(
                            {node["id"] for node in tree if any(el["id"] == child for el in node.get(family, []))},
                            {expected_parent},
                        )

    def test_observation_photo_et_media_de_prestation(self):
        with self.login("lecture") as c:
            for located in (True,):
                observation, photo = self.admin.execute(
                    "SELECT o.id, p.id FROM observations o JOIN desordres d ON o.desordre_id=d.id "
                    "JOIN photos p ON p.observation_id=o.id WHERE (d.geometry IS NOT NULL)=%s LIMIT 1", (located,)
                ).fetchone()
                for family, uid in (("observations", observation), ("photos", photo)):
                    obj = c.get(f"/api/{family}/{uid}").json()
                    self.assertEqual(obj["origine"], "rattachement" if located else "aucune")
                    self.assertEqual(obj["geometry"] is not None, located)
            code = self.admin.execute("SELECT insee FROM communes ORDER BY insee LIMIT 1").fetchone()[0]
            self.assertEqual(c.get("/api/consultation/recherche", params={"commune": code}).status_code, 200)
            photo, pid, key = next((photo, parent, key) for photo, parent, key in self.admin.execute(
                "SELECT id,prestation_id,storage_key FROM photos WHERE prestation_id IS NOT NULL ORDER BY date_photo DESC NULLS LAST,id")
                if (self.media / key).is_file())
            record = c.get("/api/prestations/" + str(pid)).json()
            self.assertTrue(next(p["reference_fichier"] for p in record["photos"] if p["id"] == str(photo)))
            own = c.get(f"/api/photos/{photo}")
            self.assertEqual(own.status_code, 200, own.text)
            self.assertEqual(own.json()["geometry"], record["geometry"])
            self.assertEqual(c.get(f"/api/photos/{photo}/content").content, (self.media / key).read_bytes())
            self.assertEqual(c.get(f"/api/consultation/prestations/{pid}/photos/1").status_code, 404)

    def test_recent_urgency_and_archives(self):
        id = uuid4()
        self.admin.execute(
            "INSERT INTO desordres(date_debut,id,digue_id,designation,geometry,date_fin) VALUES ('2024-01-01',%s,(SELECT id FROM digues LIMIT 1),'Témoin',ST_SetSRID(ST_MakePoint(810000,6400000),2154),current_date)",
            (id,),
        )
        try:
            with self.login("lecture") as c:
                uri = "/api/desordres/" + str(id)
                self.assertIsNone(c.get(uri).json()["champs"]["derniere_observation_id"])
                for number, day, level in [
                    (1, "2025-01-01", 4),
                    (2, "2025-01-02", 3),
                    (3, "2025-01-02", 99),
                ]:
                    self.admin.execute(
                        "INSERT INTO observations(id,desordre_id,date_observation,urgence_id) VALUES (%s,%s,%s,%s)",
                        (f"00000000-0000-0000-0000-{number:012d}", id, day, f"RefUrgence:{level}"),
                    )
                recent = c.get(uri).json()["champs"]
                self.assertEqual(recent["dernier_niveau_urgence_id"], "RefUrgence:3")
                self.assertTrue(recent["derniere_observation_id"].endswith("002"))
                self.assertNotIn(str(id), {f["id"] for f in c.get("/api/desordres").json()["features"]})
                self.assertIn(str(id), {f["id"] for f in c.get("/api/desordres?archives=true").json()["features"]})

                def layer_properties():
                    return next(f["properties"] for f in c.get("/api/desordres?archives=true").json()["features"]
                                if f["id"] == str(id))

                with self.assertRaises(psycopg.errors.NotNullViolation):
                    self.admin.execute("UPDATE observations SET urgence_id=NULL WHERE id=%s",
                                       (recent["derniere_observation_id"],))
                self.assertEqual(layer_properties()["urgence_recente"], "Intermédiaire")
                self.admin.execute("DELETE FROM observations WHERE id=%s", (recent["derniere_observation_id"],))
                self.assertEqual(layer_properties()["dernier_niveau_urgence_id"], "RefUrgence:99")
                self.admin.execute("DELETE FROM observations WHERE desordre_id=%s", (id,))
                self.assertEqual(layer_properties()["urgence_recente"], "Sans observation")
        finally:
            self.admin.execute("DELETE FROM observations WHERE desordre_id=%s", (id,))
            self.admin.execute("DELETE FROM desordres WHERE id=%s", (id,))

    def test_revocation_during_navigation(self):
        with self.login("lecture") as c:
            self.assertEqual(c.get("/api/parties-physiques").status_code, 200)
            self.admin.execute("REVOKE SELECT ON cours_eau FROM milieux_consultation")
            try:
                denied = c.get("/api/parties-physiques")
                self.assertEqual(denied.status_code, 403)
                self.assertNotIn("features", denied.json())
                self.assertEqual(c.get("/api/parties-physiques").status_code, 401)
            finally:
                self.admin.execute("GRANT SELECT ON cours_eau TO milieux_consultation")

    def test_mesures_demo_et_volume(self):
        with self.login("lecture") as c:
            for path in [
                "/api/prestations",
                "/api/systemes-endiguement",
                "/api/consultation/recherche?q=site",
            ]:
                times = []
                for _ in range(7):
                    start = time.perf_counter()
                    self.assertEqual(c.get(path).status_code, 200)
                    times.append(round((time.perf_counter() - start) * 1000, 1))
                print(path, "médiane ms", sorted(times)[3], "max", max(times))
            # Les données synthétiques vivent uniquement dans ce cluster privé.
            self.admin.execute(
                "INSERT INTO milieux_naturels(date_debut,designation,geom) SELECT '2024-01-01','volume-07b-'||n,s.geom FROM generate_series(1,4000) n CROSS JOIN (SELECT geom FROM milieux_naturels LIMIT 1)s"
            )
            try:
                start = time.perf_counter()
                first = c.get("/api/consultation/couches/milieux_naturels?limite=500").json()
                self.assertEqual(len(first["features"]), 500)
                second = c.get(
                    "/api/consultation/couches/milieux_naturels",
                    params={"curseur": first["suite"], "limite": 500},
                ).json()
                self.assertFalse(
                    {f["id"] for f in first["features"]} & {f["id"] for f in second["features"]}
                )
                print("4003 sites, deux pages de 500, ms", round((time.perf_counter() - start) * 1000, 1))
            finally:
                self.admin.execute("DELETE FROM milieux_naturels WHERE designation LIKE 'volume-07b-%'")
