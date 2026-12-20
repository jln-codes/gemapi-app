"""Matrice CRS-01, bases jetables sur le socket privé de la recette SCRAM.

PYTHONPATH=.:webapp/backend python tests/model/qualify_crs.py [--browser] [--qgis]
"""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.request import urlopen
from uuid import uuid4

import psycopg
from psycopg import sql
from osgeo import ogr
from gemapi.crs import QUALIFIED_BUSINESS_CRS
from gemapi_webapp.database import BusinessCRSMetadataError, MODEL_SIGNATURE, read_business_crs
from gemapi_webapp.editing import path as mutation_path
from test_map_consultation import DisposableDemo, GROUPS, ROOT

SCHEMA = "Secteur d'essai"


class Fixture(DisposableDemo, unittest.TestCase):
    pass


def browser(env, folder, suites, pattern):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
        env = dict(env, AUTH_ORIGIN=origin, GEMAPI_E2E_URL=origin, GEMAPI_TEST_PASSWORD=Fixture.password)
        server = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "gemapi_webapp.app:app",
                "--fd",
                str(listener.fileno()),
                "--no-access-log",
            ],
            env=env,
            pass_fds=(listener.fileno(),),
            cwd=ROOT,
        )
        try:
            for _ in range(100):
                try:
                    with urlopen(origin + "/api/health", timeout=1):
                        break
                except OSError:
                    time.sleep(0.2)
            subprocess.run(
                [
                    str(ROOT / "node_modules/.bin/playwright"),
                    "test",
                    "--workers=1",
                    "--grep",
                    pattern,
                    "--output",
                    str(folder / "browser"),
                    *suites,
                ],
                env=env,
                cwd=ROOT,
                check=True,
            )
        finally:
            server.terminate()
            server.wait(timeout=30)


def verify_http(db, srid, controls, folder):
    fixture = Fixture()
    with fixture.login("patrimoine") as api, fixture.login("lecture") as reader:
        assert api.get("/api/base-summary").json()["crs"]["srid"] == srid
        owner = api.get("/api/terrain/identite").json()
        assert owner["srid"] == srid
        parent = str(db.execute(
            """WITH site AS (
                INSERT INTO milieux_naturels(date_debut,designation,geom)
                VALUES ('2024-01-01','Site de recette', ST_Multi(ST_Transform(ST_MakeEnvelope(2.99,46.99,3.01,47.01,4326),%s)))
                RETURNING id)
            INSERT INTO ouvrages_particuliers(date_debut,designation,geometry,milieu_naturel_id)
            SELECT '2024-01-01','Parent de recette',ST_Transform(ST_GeomFromText('POINT(3 47)',4326),%s),id
            FROM site RETURNING id""", (srid, srid),
        ).fetchone()[0])
        expected_xy = {}
        for control in controls:
            lon, lat = control["lonlat"]
            x, y = control["xy"]
            body = {
                "champs": {
                    "designation": "Contrôle analytique", "date_debut":"2024-01-01", "ouvrage_particulier_id": parent,
                    "geometry": {"type": "Point", "coordinates": [lon, lat]},
                }
            }
            assert reader.post("/api/desordres", json=body).status_code == 403
            made = api.post("/api/desordres", json=body)
            assert made.status_code == 201, made.text
            uid = made.json()["id"]
            expected_xy[uid] = (x, y)
            point = db.execute(
                "SELECT ST_X(geometry), ST_Y(geometry), ST_SRID(geometry) FROM desordres WHERE id=%s",
                (uid,),
            ).fetchone()
            assert point[2] == srid and math.dist(point[:2], (x, y)) < 0.001
            reverse = db.execute(
                "SELECT ST_X(p),ST_Y(p) FROM (SELECT ST_Transform("
                "ST_SetSRID(ST_MakePoint(%s,%s),%s),4326) p) t",
                (x, y, srid),
            ).fetchone()
            assert max(abs(a - b) for a, b in zip(reverse, (lon, lat))) < 1e-8
            box = ",".join(map(str, [lon - 0.01, lat - 0.01, lon + 0.01, lat + 0.01]))
            result = reader.get("/api/desordres", params={"bbox": box}).json()
            feature = next(f for f in result["features"] if f["id"] == uid)
            assert math.dist(feature["geometry"]["coordinates"], (lon, lat)) < 1e-8
        geometry_bytes = "SELECT ST_AsEWKB(geometry) FROM desordres WHERE id=%s"
        before = db.execute(geometry_bytes, (uid,)).fetchone()[0]
        updated = api.put("/api/desordres/" + uid, json={"champs": {"commentaire": "Attribut seul"}},
                          headers={"If-Match": '"' + made.json()["revision"] + '"'})
        assert updated.status_code == 200, updated.text
        assert db.execute(geometry_bytes, (uid,)).fetchone()[0] == before
        result = reader.post(
            "/api/data/export-gpkg",
            json={"root": "desordres", "fields": [{"table": "desordres", "field": "designation"}]},
        )
        assert result.status_code == 200, result.text[:200]
        path = folder / "controle.gpkg"
        path.write_bytes(result.content)
        with sqlite3.connect(path) as gpkg:
            assert gpkg.execute("SELECT DISTINCT srs_id FROM gpkg_geometry_columns").fetchall() == [(srid,)]
        dataset = ogr.Open(str(path))
        exported = {}
        for layer in dataset:
            if layer.GetName() != "vue_resultats":
                for feature in layer:
                    geometry = feature.GetGeometryRef()
                    exported[feature.GetField("id_objet")] = (geometry.GetX(), geometry.GetY())
        assert exported.keys() == expected_xy.keys()
        assert all(math.dist(xy, expected_xy[uid]) < 0.001 for uid, xy in exported.items())

        # Même compte, OID de base et de schéma, modèle et génération. Seul le CRS varie.
        base, schema, role = db.execute(
            "SELECT d.oid,n.oid,r.oid FROM pg_database d,pg_namespace n,pg_roles r "
            "WHERE d.datname=current_database() AND n.nspname=%s "
            "AND r.rolname='patrimoine'",
            (SCHEMA,),
        ).fetchone()
        components = [owner["instance"], owner["generation"], base, schema, role, MODEL_SIGNATURE,
                      3950 if srid == 2154 else 2154]
        incompatible = hashlib.sha256(json.dumps(components).encode()).hexdigest()
        body = {"creation_id": str(uuid4()), "champs": {"designation": "Replay", "date_debut":"2024-01-01", "ouvrage_particulier_id": parent,
                "geometry": {"type": "Point", "coordinates": controls[0]["lonlat"]}}}
        parent_revision = api.get("/api/edition/ouvrages_particuliers/formulaire", params={"id": parent}).json()["objet"]["revision"]
        body["references"] = {"ouvrage_particulier_id": {parent: parent_revision}}
        refused = api.post("/api/desordres", json=body, headers={"X-Gemapi-Terrain": incompatible})
        assert refused.status_code == 409
        assert (
            api.post(
                "/api/desordres", json=body, headers={"X-Gemapi-Terrain": owner["proprietaire"], "Operation-Id": str(uuid4())}
            ).status_code
            == 201
        )

        # La restitution d'une capture mixte reste dans le SCR de stockage.
        site, = db.execute("SELECT milieu_naturel_id FROM ouvrages_particuliers WHERE id=%s",(parent,)).fetchone()
        x,y = controls[0]["xy"]
        shapes = (f"POINT({x} {y})", f"LINESTRING({x} {y},{x+3} {y+4})",
                  f"POLYGON(({x} {y},{x+3} {y},{x+3} {y+4},{x} {y+4},{x} {y}))")
        component, = db.execute("""INSERT INTO reseaux_equipements(milieu_naturel_id,date_debut,geometry)
            VALUES (%s,'2024-01-01',ST_GeomFromText(%s,%s)) RETURNING id""",(site,shapes[1],srid)).fetchone()
        disorder, = db.execute("""INSERT INTO desordres(milieu_naturel_id,date_debut,geometry)
            VALUES (%s,'2024-01-01',ST_GeomFromText(%s,%s)) RETURNING id""",(site,shapes[2],srid)).fetchone()
        with db.transaction():
            prestation, = db.execute("""WITH agent AS (INSERT INTO techniciens(nom) VALUES ('Recette restitution') RETURNING id),
                prestataire AS (INSERT INTO prestataires(nom) VALUES ('Recette restitution') RETURNING id)
                INSERT INTO prestations(milieu_naturel_id,type_prestation_id,prestataire_id,technicien_id,statut_id,
                    date_debut,date_fin,geom,origine_mesures)
                SELECT %s,(SELECT id FROM types_prestations LIMIT 1),prestataire.id,agent.id,
                    (SELECT id FROM statuts_prestations LIMIT 1),'2026-01-01','2026-01-02',
                    ST_GeomFromText(%s,%s),'Prestation' FROM agent,prestataire RETURNING id""",(site,shapes[0],srid)).fetchone()
            db.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s",(prestation,))
            for fk, target in (("ouvrage_particulier_id",parent),("reseau_equipement_id",component),("desordre_id",disorder)):
                db.execute(sql.SQL("INSERT INTO prestations_objets(prestation_id,{},contribue_emprise) VALUES (%s,%s,true)").format(sql.Identifier(fk)),(prestation,target))
        q = {"root":"prestations","selected_ids":[str(prestation)],"fields":[
            {"table":"prestations","field":key} for key in ("nombre_points","longueur_m","surface_m2")]}
        view = reader.post("/api/data/view-query",json=q)
        assert view.status_code == 200 and view.json()["rows"][0]["values"] == [1,5,12],view.text
        stats = reader.post("/api/base/statistiques",json={"patrimoine":{"famille":"milieux_naturels","id":str(site)}})
        assert stats.status_code == 200,stats.text
        actual = stats.json()["mesures"]
        assert [actual[k] for k in ("prestations_points","prestations_longueur_m","prestations_surface_m2")] == [1,5,12]
        ref = db.execute("SELECT ST_AsBinary(geom,'NDR') FROM prestations_effectives WHERE id=%s",(prestation,)).fetchone()[0]
        result = reader.post("/api/data/export-gpkg",json=q)
        assert result.status_code == 200,result.text[:300] if result.status_code != 200 else ""
        path = folder / "capture-mixte.gpkg"
        path.write_bytes(result.content)
        ds = ogr.Open(str(path))
        layer = ds.GetLayerByName("prestations_autres_geometries")
        feature = layer.GetNextFeature()
        assert layer.GetSpatialRef().GetAuthorityCode(None) == str(srid)
        assert bytes(feature.GetGeometryRef().ExportToWkb(ogr.wkbNDR)) == bytes(ref)
        print(f"EPSG:{srid} restitution mixte (1 point, 5 m, 12 m²), Vues, statistiques et GeoPackage concordants",flush=True)


def verify_initial_extent(db, srid):
    # Géométries disjointes construites en longitude/latitude puis projetées dans le schéma testé.
    route = "/api/consultation/emprise-initiale"
    contours = {
        "contour_administratif": (2.2, 48.7, 2.4, 48.9),
        "bassin_hydrographique": (4.6, 45.5, 4.8, 45.7),
    }

    def add_contour(table):
        db.execute(
            sql.SQL("INSERT INTO {} (id,geom) VALUES (1,ST_Multi(ST_Transform("
                    "ST_MakeEnvelope(%s,%s,%s,%s,4326),%s)))").format(sql.Identifier(table)),
            (*contours[table], srid),
        )

    with Fixture().login("lecture") as api:
        def assert_extent(source, expected=None):
            response = api.get(route)
            assert response.status_code == 200, response.text
            assert response.headers["cache-control"] == "private, no-store"
            result = response.json()
            assert result["source"] == source
            if expected is None:
                assert result["bbox"] is None
            else:
                for actual, coordinate in zip(result["bbox"], expected, strict=True):
                    assert abs(actual - coordinate) < 1e-7

        assert_extent(None)
        add_contour("contour_administratif")
        assert_extent("administratif", contours["contour_administratif"])
        add_contour("bassin_hydrographique")
        assert_extent("administratif", contours["contour_administratif"])
        db.execute("DELETE FROM contour_administratif")
        assert_extent("bassin", contours["bassin_hydrographique"])
        river = db.execute(
            "INSERT INTO cours_eau(designation,source,direction,geom) VALUES "
            "('Cadrage','Synthétique',true,ST_Transform(ST_GeomFromText("
            "'MULTILINESTRING((-1 47,-0.98 47.01))',4326),%s)) RETURNING id",
            (srid,),
        ).fetchone()[0]
        assert_extent("bassin", contours["bassin_hydrographique"])
        db.execute("DELETE FROM bassin_hydrographique")
        payload = api.get(route).json()
        assert payload["source"] == "patrimoine"
        west, south, east, north = payload["bbox"]
        assert -1.01 < west <= -1 + 1e-8 and -0.98 - 1e-8 <= east < -0.97
        assert 46.99 < south <= 47 + 1e-8 and 47.01 - 1e-8 <= north < 47.02
        db.execute("DELETE FROM cours_eau WHERE id=%s", (river,))
        assert_extent(None)
    print(f"EPSG:{srid} cadrage vide, administratif, bassin et patrimoine", flush=True)


def verify_sql(db, srid):
    river = db.execute(
        """INSERT INTO cours_eau(designation,source,direction,geom)
        VALUES ('Essai','Synthétique',true,ST_GeomFromText('MULTILINESTRING((0 0,300 400))',%s))
        RETURNING id""",
        (srid,),
    ).fetchone()[0]
    ah = db.execute("INSERT INTO ah(date_debut,designation,cours_eau_id) VALUES ('2024-01-01','Essai',%s) RETURNING id",(river,)).fetchone()[0]
    section, stored, length = db.execute("""
        INSERT INTO ah_sections(date_debut,ah_id,geom_reference,valid,designation)
        VALUES ('2024-01-01',%s,ST_GeomFromText('LINESTRING(20 30,260 350)',%s),true,'Essai')
        RETURNING id, ST_SRID(geom_reference), ST_Length(geom_reference)""",(ah,srid)).fetchone()
    assert (stored,length) == (srid,400)
    before = db.execute("SELECT ST_AsEWKB(geom_reference),version FROM ah_sections WHERE id=%s",(section,)).fetchone()
    db.execute("UPDATE cours_eau SET geom=ST_Reverse(geom) WHERE id=%s",(river,))
    assert db.execute("SELECT ST_AsEWKB(geom_reference),version FROM ah_sections WHERE id=%s",(section,)).fetchone() == before
    for wkt, area in [
        ("POLYGON((0 0,6 0,0 4,0 0))", 12),
        ("MULTIPOLYGON(((0 0,6 0,0 4,0 0)))", 12),
        ("MULTIPOINT((1 2),(3 4))", 0),
    ]:
        assert (
            db.execute(
                "INSERT INTO desordres(date_debut,geometry,ah_section_id) SELECT '2024-01-01',ST_GeomFromText(%s,%s),id FROM ah_sections LIMIT 1 "
                "RETURNING ST_Area(geometry)",
                (wkt, srid),
            ).fetchone()[0]
            == area
        )
    try:
        db.execute("INSERT INTO desordres(date_debut,geometry,ah_section_id) SELECT '2024-01-01','SRID=4326;POINT(3 47)',id FROM ah_sections LIMIT 1")
    except psycopg.DataError:
        pass
    except psycopg.InternalError as exc:
        assert "SRID" in str(exc)
    else:
        raise AssertionError("SRID incompatible accepté")


QGIS_SCHEMA = "qualification_sig_901"


def seed_shared_schema(db, control):
    lon, lat = control["lonlat"]
    with patch.dict(os.environ, DATABASE_SCHEMA=QGIS_SCHEMA), Fixture().login("patrimoine") as api:
        body = {
            "champs": {
                "nom": "Web vers QGIS",
                "source": "Synthétique",
                "direction": True,
                "geom": {"type": "MultiLineString", "coordinates": [[[lon, lat], [lon + 0.01, lat]]]},
            }
        }
        answer = api.post(mutation_path("cours_eau"), json=body)
        assert answer.status_code == 201, answer.text
        river = answer.json()["id"]
        west, south, east, north = api.get("/api/consultation/emprise-initiale").json()["bbox"]
        # Une enveloppe native reprojetée peut légèrement dépasser la ligne géographique.
        assert west <= lon + 1e-8 and east >= lon + 0.01 - 1e-8
        assert south <= lat + 1e-8 and north >= lat - 1e-8
        assert east - west < 0.02 and north - south < 0.01
    db.execute(sql.SQL("SET search_path=pg_catalog,extensions,{}").format(sql.Identifier(QGIS_SCHEMA)))
    prestation_id = db.execute(
        """WITH fournisseur AS (INSERT INTO prestataires(nom) VALUES ('Essai') RETURNING id),
                  agent AS (INSERT INTO techniciens(nom) VALUES ('Essai') RETURNING id)
                  INSERT INTO prestations(intitule,type_prestation_id,prestataire_id,technicien_id,statut_id,
                      cours_eau_id,date_debut,date_fin,geom,origine_mesures,capture_le)
                  SELECT 'Rapport CRS',(SELECT id FROM types_prestations LIMIT 1),f.id,a.id,
                         (SELECT id FROM statuts_prestations LIMIT 1),r.id,current_date,current_date,
                         ST_StartPoint(ST_GeometryN(r.geom,1)),'Prestation',statement_timestamp()
                  FROM fournisseur f, agent a, cours_eau r WHERE r.id=%s RETURNING id::text""",
        (river,),
    ).fetchone()[0]
    with patch.dict(os.environ, DATABASE_SCHEMA=QGIS_SCHEMA), Fixture().login("patrimoine") as api:
        form = api.get("/api/edition/prestations/formulaire", params={"id": prestation_id})
        assert form.status_code == 200, form.text
        edited = api.put("/api/prestations/" + prestation_id, json={"champs": {"description": "Saisie Web croisée"}},
                         headers={"If-Match": '"' + form.json()["objet"]["revision"] + '"'})
        assert edited.status_code == 200, edited.text
        return prestation_id, edited.json()["revision"]


def qualify(srid, options, folder):
    name = f"crs_{srid}"
    Fixture.admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    env = dict(
        os.environ,
        PGDATABASE=name,
        DATABASE_URL=f"host={os.environ['PGHOST']} dbname={name} user=postgres",
        DATABASE_SCHEMA=SCHEMA,
        MEDIA_ROOT=str(folder / "medias"),
    )
    with patch.dict(os.environ, env), psycopg.connect(dbname=name, autocommit=True) as db:
        db.execute(
            "CREATE SCHEMA extensions; CREATE EXTENSION postgis SCHEMA extensions; "
            "GRANT USAGE ON SCHEMA extensions TO milieux_consultation"
        )
        schemas = [] if options.qgis_only else [SCHEMA]
        if options.qgis:
            schemas.append(QGIS_SCHEMA)
        for schema in schemas:
            destination = ["--database", name, "--schema", schema]
            selection = [] if srid == 2154 else ["--srid", f"EPSG:{srid}"]
            for operation, arguments in (("install", selection), ("permissions", ["--groups", *GROUPS])):
                subprocess.run(
                    [sys.executable, ROOT / "model/install.py", operation, *destination, *arguments],
                    env=env,
                    check=True,
                    stdout=subprocess.DEVNULL,
                )
        controls = json.loads((ROOT / "tests/fixtures/metropolitan-crs-controls.json").read_text())[
            "controls"
        ]
        selected = [c for c in controls if c["srid"] == srid]
        if not options.qgis_only:
            db.execute(sql.SQL("SET search_path=pg_catalog,extensions,{}").format(sql.Identifier(SCHEMA)))
            assert read_business_crs(db, SCHEMA).srid == srid  # Tables métier encore vides.
            if srid in (2154, 3950):
                verify_initial_extent(db, srid)
            verify_http(db, srid, selected, folder)
            for other in (4326, 3950 if srid == 2154 else 2154):
                with db.transaction(force_rollback=True):
                    db.execute(
                        sql.SQL("CREATE TABLE {}.temoin_incompatible(geom geometry(Point,{}))").format(
                            sql.Identifier(SCHEMA), sql.Literal(other)
                        )
                    )
                    with Fixture().assertRaises(BusinessCRSMetadataError):
                        read_business_crs(db, SCHEMA)
            verify_sql(db, srid)
        if options.qgis:
            prestation_id, web_revision = seed_shared_schema(db, selected[0])
            service = folder / "services.conf"
            service.touch(mode=0o600)
            service.write_text(
                f"[qualification]\nhost={env['PGHOST']}\ndbname={name}\nuser=prestation\n"
                f"password={Fixture.password}\n"
                "options=-c search_path=pg_catalog,extensions -c default_transaction_read_only=on\n"
            )
            qenv = dict(
                env,
                PGSERVICEFILE=str(service),
                QT_QPA_PLATFORM="offscreen",
                QGIS_CUSTOM_CONFIG_PATH=str(folder),
            )
            out = folder / "qualification.qgz"
            subprocess.run(
                ["/usr/bin/python3", str(ROOT / "plugin/tests/open_crs_project.py"),
                 str(out), str(srid), "--generate", QGIS_SCHEMA, "--shared"],
                env=qenv, check=True, timeout=420,
            )
            with patch.dict(os.environ, DATABASE_SCHEMA=QGIS_SCHEMA), Fixture().login("lecture") as api:
                features = api.get("/api/prestations").json()["features"]
                uid = db.execute(
                    sql.SQL("SELECT id::text FROM {}.prestations WHERE intitule='QGIS vers web'").format(sql.Identifier(QGIS_SCHEMA))
                ).fetchone()[0]
                created = next(f for f in features if f["id"] == uid)
                assert uid == prestation_id
                assert created["geometry"]["type"] == "MultiPoint"
                for actual, control in zip(created["geometry"]["coordinates"], selected[1:], strict=True):
                    assert math.dist(actual, control["lonlat"]) < 1e-8
            with patch.dict(os.environ, DATABASE_SCHEMA=QGIS_SCHEMA), Fixture().login("patrimoine") as api:
                refused = api.put("/api/prestations/" + prestation_id, json={"champs": {"intitule": "Périmée Web"}},
                                  headers={"If-Match": '"' + web_revision + '"'})
                assert refused.status_code == 409, refused.text
            print(f"EPSG:{srid} QGZ 66 couches, prestation native attributs et géométrie, Web ↔ QGIS et refus périmé", flush=True)
        if options.browser:
            browser(env, folder, ["gemapi-editing.spec.js", "gemapi-field.spec.js"], "GPS")
        if options.coordinates:
            browser(dict(env, GEMAPI_TEST_COORDINATE_SRID=str(srid)), folder, ["gemapi-coordonnees.spec.js"], "Point X/Y")
    print(f"EPSG:{srid} OK", flush=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--browser", action="store_true")
    cli.add_argument("--qgis", action="store_true")
    cli.add_argument("--qgis-only", action="store_true", help="Exécuter le parcours croisé Web–QGIS sur chaque SCR.")
    cli.add_argument("--coordinates", action="store_true", help="Qualifier la saisie numérique dans le schéma installé.")
    cli.add_argument("--srid", nargs="+", type=int, choices=QUALIFIED_BUSINESS_CRS)
    options = cli.parse_args()
    if options.qgis_only:
        if options.browser or options.coordinates:
            cli.error("--qgis-only concerne le fournisseur et les lectures et écritures croisées.")
        options.qgis = True
    try:
        Fixture.setUpClass()
        for user, group in zip(("lecteur", "gestion"), (GROUPS[0], GROUPS[2])):
            Fixture.admin.execute(
                sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} IN ROLE {}").format(
                    sql.Identifier(user), sql.Literal(Fixture.password), sql.Identifier(group)
                )
            )
        failures = []
        for srid in options.srid or QUALIFIED_BUSINESS_CRS:
            try:
                with tempfile.TemporaryDirectory(prefix=f"gemapi-crs-{srid}-") as folder:
                    qualify(srid, options, Path(folder))
            except Exception as error:
                error.add_note(f"EPSG:{srid}")
                print(f"EPSG:{srid} échec {type(error).__name__} {error}", flush=True)
                failures.append(error)
        if failures:
            raise ExceptionGroup("Échecs de la recette CRS par projection", failures)
    finally:
        Fixture.doClassCleanups()
        if Fixture.tearDown_exceptions:
            raise ExceptionGroup("Fermeture de la recette PostgreSQL", [error for _, error, _ in Fixture.tearDown_exceptions])
    print("Cluster et répertoires de recette fermés", flush=True)


if __name__ == "__main__":
    main()
