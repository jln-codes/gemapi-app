"""Recette sur deux bases jetables. L'argument désigne le dossier des trois GeoPackage."""

import argparse
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import psycopg
from psycopg import sql
from osgeo import ogr, osr

from qualify_crs import Fixture, SCHEMA, GROUPS
from model.install import install, permissions, transaction
from gemapi_webapp.territoire import fetch_contour
from gemapi_webapp.weather import fetch_territory_bbox

FILES = {"communes": "communes", "administratif": "territoire_administratif", "bassin": "bassin_versant"}


def synthetic(path):
    driver = ogr.GetDriverByName("GPKG")
    ds = driver.CreateDataSource(str(path))
    crs = osr.SpatialReference()
    crs.ImportFromEPSG(4326)
    layer = ds.CreateLayer("multiparties", crs, ogr.wkbMultiPolygon)
    feature = ogr.Feature(layer.GetLayerDefn())
    geom = ogr.CreateGeometryFromWkt(
        "MULTIPOLYGON(((4 45,4.1 45,4.1 45.1,4 45.1,4 45),"
        "(4.02 45.02,4.02 45.03,4.03 45.03,4.03 45.02,4.02 45.02)),"
        "((5 46,5.1 46,5.1 46.1,5 46.1,5 46)))"
    )
    feature.SetGeometry(geom)
    assert layer.CreateFeature(feature) == 0
    ds = None
    return path.read_bytes()


def exercise(folder, srid, multi):
    name = f"territoire_{srid}"
    Fixture.admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    with patch.dict(
        os.environ,
        PGDATABASE=name,
        DATABASE_SCHEMA=SCHEMA,
        DATABASE_URL=f"host={os.environ['PGHOST']} dbname={name} user=postgres",
    ), psycopg.connect(dbname=name, autocommit=True) as db:
        db.execute(
            "CREATE SCHEMA ext; CREATE EXTENSION postgis SCHEMA ext; GRANT USAGE ON SCHEMA ext TO milieux_consultation"
        )
        db.execute(transaction(install(SCHEMA, srid) + permissions(SCHEMA, GROUPS)))
        db.execute(sql.SQL("SET search_path=pg_catalog,ext,{}").format(sql.Identifier(SCHEMA)))
        if srid == 3950:
            # Restaurer sur cette base jetable l'état précédant le complément.
            db.execute("DROP TABLE contour_administratif, bassin_hydrographique")
            db.execute(
                sql.SQL("REVOKE INSERT, UPDATE, DELETE ON communes FROM {}").format(
                    sql.Identifier(GROUPS[2])
                )
            )
            command = [
                sys.executable,
                "model/install.py",
                "territoires",
                "--database",
                name,
                "--schema",
                SCHEMA,
                "--groups",
                *GROUPS,
            ]
            subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
            repeat = subprocess.run(command, capture_output=True, text=True)
            assert repeat.returncode and "contour_administratif" in repeat.stderr
        for user in ("lecture", "prestation", "patrimoine"):
            for table in ("communes", "contour_administratif", "bassin_hydrographique"):
                allowed = {"SELECT"}
                if user == "patrimoine":
                    allowed.update(("INSERT", "UPDATE"))
                    if table == "communes":
                        allowed.add("DELETE")
                rows = db.execute(
                    "SELECT p, has_table_privilege(%s,%s,p) FROM unnest(%s::text[]) p",
                    (user, table, ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]),
                )
                assert {priv for priv, granted in rows if granted} == allowed
        heritage = db.execute("INSERT INTO ah(date_debut,designation) VALUES ('2024-01-01','Témoin') RETURNING id,xmin::text").fetchone()
        with Fixture().login("patrimoine") as api:

            def status(key):
                response = api.get("/api/territoires/" + key)
                assert response.status_code == 200, response.text
                return response.json()

            def upload(key, data, rev=None):
                return api.post(
                    "/api/territoires/" + key,
                    params={"fichier": "essai.gpkg"},
                    content=data,
                    headers={
                        "Content-Type": "application/octet-stream",
                        "If-Match": rev or status(key)["revision"],
                    },
                )

            previous = {}
            for key, file in FILES.items():
                data = (folder / (file + ".gpkg")).read_bytes()
                response = upload(key, data)
                assert response.status_code == 200, response.text
                assert response.json()["effectif"] == (64 if key == "communes" else 1)
                for other, old in previous.items():
                    assert status(other) == old
                previous[key] = status(key)
            ids = db.execute("SELECT id,insee FROM communes ORDER BY insee").fetchall()
            assert upload("communes", (folder / "communes.gpkg").read_bytes()).status_code == 200
            assert db.execute("SELECT id,insee FROM communes ORDER BY insee").fetchall() == ids
            assert upload("bassin", multi).status_code == 200
            assert upload("bassin", multi, previous["bassin"]["revision"]).status_code == 409
            assert status("administratif") == previous["administratif"]
            assert db.execute(
                "SELECT ST_SRID(geom),ST_NumGeometries(geom),ST_NumInteriorRings(ST_GeometryN(geom,1)) FROM bassin_hydrographique"
            ).fetchone() == (srid, 2, 1)
            admin = fetch_contour(db, "administratif")
            basin = fetch_contour(db, "bassin")
            assert admin["features"][0]["geometry"] != basin["features"][0]["geometry"]
            assert db.execute(
                "SELECT ST_Disjoint(a.geom,b.geom) FROM contour_administratif a,bassin_hydrographique b"
            ).fetchone() == (True,)
            assert fetch_territory_bbox(db) != fetch_territory_bbox(db, "bassin")
            before = status("bassin")
            assert upload("bassin", b"invalide").status_code == 422 and status("bassin") == before
            assert (
                len(
                    api.get("/api/territoires/bassin?geometrie=true").json()["features"][0]["geometry"][
                        "coordinates"
                    ]
                )
                == 2
            )
            # Échec SQL après l'upsert de la nouvelle sélection, lors du retrait des communes absentes.
            db.execute(
                """INSERT INTO communes(insee,nom,geom) SELECT '99999','Témoin',geom FROM communes LIMIT 1;
                CREATE FUNCTION ext.bloque_retrait() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'interruption synthétique'; END; $$;
                CREATE TRIGGER bloque BEFORE DELETE ON communes FOR EACH ROW EXECUTE FUNCTION bloque_retrait()"""
            )
            db.execute("CREATE TABLE ext.temoin_fk (commune uuid REFERENCES communes(id) ON DELETE CASCADE)")
            db.execute("INSERT INTO temoin_fk SELECT id FROM communes WHERE insee='99999'")
            stable = status("communes")
            assert upload("communes", (folder / "communes.gpkg").read_bytes()).status_code == 409
            assert db.execute("SELECT count(*) FROM temoin_fk").fetchone() == (1,)
            db.execute("DROP TABLE temoin_fk")
            assert upload("communes", (folder / "communes.gpkg").read_bytes()).status_code == 422
            assert status("communes") == stable
            assert db.execute("SELECT id,xmin::text FROM ah").fetchone() == heritage
        for user in ("lecture", "prestation"):
            with Fixture().login(user) as api:
                for key in FILES:
                    r = api.get("/api/territoires/" + key).json()
                    assert not r["modifiable"]
                    response = api.post(
                        "/api/territoires/" + key + "?fichier=test.gpkg",
                        content=multi,
                        headers={"Content-Type": "application/octet-stream", "If-Match": r["revision"]},
                    )
                    assert response.status_code == 403
        print(f"EPSG:{srid} OK", flush=True)


if __name__ == "__main__":
    import tempfile

    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("dossier", type=Path)
    folder = args.parse_args().dossier
    try:
        Fixture.setUpClass()
        with tempfile.TemporaryDirectory() as tmp:
            multi = synthetic(Path(tmp) / "multiparties.gpkg")
            for srid in (2154, 3950):
                exercise(folder, srid, multi)
    finally:
        Fixture.doClassCleanups()
