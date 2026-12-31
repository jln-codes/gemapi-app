"""Comparer Montagny PostgreSQL reconstruit avec une démonstration GEMAPI SQLite courante."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess

import psycopg2
from psycopg2 import sql

from test_demo_import import ORACLE, check_database, normalized
from test_demo_local import private_server
from montagny_witnesses import check_witnesses
from import_demo import demo, execute


def read_sqlite(path, oracle):
    records = {}
    uri = path.resolve().as_uri() + "?immutable=1&mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.enable_load_extension(True)
        db.load_extension("mod_spatialite")
        db.enable_load_extension(False)
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        check_witnesses(db.cursor(), sqlite=True)
        for table, spec in oracle.items():
            columns = spec["columns"]
            fields = ", ".join(f'ST_AsBinary("{col}")' if col in spec["geometry"]
                               else "NULL" if col == "login" else f'"{col}"' for col in columns)
            records[table] = normalized(db.execute(f'SELECT {fields} FROM "{table}" ORDER BY id'), columns)
    return records


def compare(cursor, records, oracle):
    differences = {}
    for table, spec in oracle.items():
        fields = [sql.SQL("ST_AsBinary({}, 'NDR')").format(sql.Identifier(col))
                  if col in spec["geometry"] else sql.Identifier(col) for col in spec["columns"]]
        cursor.execute(sql.SQL("SELECT {} FROM {} ORDER BY id")
                       .format(sql.SQL(",").join(fields), sql.Identifier(table)))
        postgres = normalized(cursor.fetchall(), spec["columns"])
        sqlite = records[table]
        index = spec["columns"].index("id")
        if [row[index] for row in postgres] != [row[index] for row in sqlite]:
            differences[table] = ["identités"]
        else:
            columns = {col for left, right in zip(postgres, sqlite, strict=True)
                       for col, a, b in zip(spec["columns"], left, right, strict=True) if a != b}
            if columns:
                differences[table] = sorted(columns)
    return differences


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlite", type=Path, help="Fichier montagny.sqlite de qualification, édition GEMAPI")
    args = parser.parse_args()
    oracle = json.loads(ORACLE.read_text())
    # Les emprises 911 ne figuraient pas dans le témoin de transcription 907.
    for table in ("systemes", "ah"):
        oracle[table]["columns"] = sorted([*oracle[table]["columns"], "geom"])
        oracle[table]["geometry"].append("geom")
    records = read_sqlite(args.sqlite, oracle)
    with private_server() as (socket, port, user):
        env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
        env.update(PGHOST=socket, PGPORT=str(port), PGUSER=user, PGCLIENTENCODING="UTF8")
        subprocess.run(["createdb", "--template=template0", "montagny_convergence"], env=env, check=True)
        execute("montagny_convergence", "CREATE EXTENSION postgis;", env)
        execute("montagny_convergence", demo("montagny_convergence", "gemapi"), env)
        with closing(psycopg2.connect(host=socket, port=port, user=user, dbname="montagny_convergence")) as db:
            with db, db.cursor() as cursor:
                cursor.execute("SET search_path TO gemapi, public, pg_catalog")
                check_database(cursor, "gemapi")
                differences = compare(cursor, records, oracle)
    print(json.dumps(differences, ensure_ascii=False))
    if differences:
        raise SystemExit(1)
    print(f"{len(oracle)} tables comparées par identité, valeurs et WKB communs.")


if __name__ == "__main__":
    main()
