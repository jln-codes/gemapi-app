"""Reproduire les exports du patrimoine fictif depuis les dessins Lambert-93."""
import argparse
import json
import sqlite3
from contextlib import closing

from osgeo import ogr
from generer_territoires import DEMO, SEARCH_PATH, literal


def value(column, item):
    if item is None:
        return "NULL"
    if column in ("geom", "geometry", "geometry_reperage"):
        shape = ogr.CreateGeometryFromWkt(item)
        if shape.IsEmpty() or not shape.IsValid():
            raise ValueError(f"Géométrie invalide dans {column}")
        return f"ST_GeomFromWKB(decode('{shape.ExportToWkb(ogr.wkbNDR).hex()}','hex'),2154)"
    if column in ("valid", "actif"):
        return "true" if item == 1 else "false"
    return str(item) if isinstance(item, (int, float)) else literal(item)


def section_fractions(rows):
    """Chaque section de cette démo correspond à l'intersection du stockage du même AH."""
    stocks = {}
    for table, record in rows:
        if table == "ah_stockage":
            stocks.setdefault(record["ah_id"], []).append(record["geom"])
    source = ogr.Open(str(DEMO / "gpkg/cours_eau.gpkg"), 0)
    rivers = {f["id"]: bytes(f.GetGeometryRef().ExportToWkb()) for f in source.GetLayer(0)}
    with closing(sqlite3.connect(":memory:")) as db:
        db.enable_load_extension(True)
        db.load_extension("mod_spatialite")
        db.enable_load_extension(False)
        for table, record in rows:
            if table != "ah_sections":
                continue
            storage = stocks.get(record["ah_id"], [])
            if len(storage) != 1:
                raise ValueError(f"Association au stockage à examiner pour {record['id']}")
            kind, start, end = db.execute("""
                WITH input AS (SELECT ST_GeometryN(GeomFromWKB(?,2154),1) AS axis, GeomFromText(?,2154) AS basin),
                part AS (SELECT axis, ST_LineMerge(ST_CollectionExtract(ST_Intersection(axis,basin),2)) AS g FROM input)
                SELECT GeometryType(g), ST_Line_Locate_Point(axis,ST_StartPoint(g)),
                       ST_Line_Locate_Point(axis,ST_EndPoint(g)) FROM part
            """, (rivers[record["cours_eau_id"]], storage[0])).fetchone()
            if kind != "LINESTRING" or start is None or end is None or start == end:
                raise ValueError(f"Intersection {kind} pour {record['id']} : examiner chaque portion linéaire")
            record["debut_fraction"], record["fin_fraction"] = sorted((start, end))


def insert(table, record):
    fields = {key: value(key, item) for key, item in record.items()}
    return f"INSERT INTO gemapi.{table} ({','.join(fields)}) VALUES ({','.join(fields.values())});"


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--verifier", action="store_true")
    args = cli.parse_args()
    for name in ("14_patrimoine", "15_prestations", "16_suivi"):
        rows = json.loads((DEMO / "data" / (name + ".json")).read_text())
        if name == "14_patrimoine":
            section_fractions(rows)
        data = "\n".join(["-- Patrimoine fictif de Montagny. EPSG:2154.", "BEGIN;", SEARCH_PATH,
                          *(insert(table, record) for table, record in rows), "COMMIT;", ""]).encode()
        target = DEMO / "sql" / (name + ".sql")
        if args.verifier:
            if target.read_bytes() != data:
                cli.exit(1, f"Export à régénérer : {target.name}\n")
        else:
            target.write_bytes(data)
