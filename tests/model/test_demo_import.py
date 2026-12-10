"""Comparer les sources PostgreSQL de Montagny avec le témoin et les évolutions 902."""
from contextlib import closing
from datetime import date, datetime, timezone
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sqlite3

from psycopg2 import sql

from test_demo_topologie import ROOT, territories

ORACLE = ROOT / "tests/fixtures/montagny-901.json"
LOT_A = ROOT / "tests/fixtures/montagny-902.json"
SOURCE_HASH = "38dfc28030dab2d40b125271ac21fa592b8e34d2e754554764a54c60be8ff0c9"
TECHNICAL = {"_verrous_traces", "web_revisions", "web_recus"}
TERRITORIES = {"contour_administratif", "bassin_hydrographique"}


def canonical_value(name, value):
    if value is None:
        return None
    if isinstance(value, (bytes, memoryview)):
        return bytes(value).hex()
    if name in {"date_modification", "date_validation", "capture_le", "cree_le"}:
        stamp = datetime.fromisoformat(value) if isinstance(value, str) else value
        return stamp.astimezone(timezone.utc).isoformat(timespec="microseconds")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, bool):
        return int(value)
    if name in {"quantite", "surface_ha"}:
        return str(Decimal(str(value)).normalize())
    return value


def normalized(rows, columns):
    return [tuple(canonical_value(name, value) for name, value in zip(columns, row, strict=True))
            for row in rows]


def fingerprint(rows):
    encoded = json.dumps(rows, separators=(",", ":"), ensure_ascii=False).encode()
    return hashlib.sha256(encoded).hexdigest()


def sqlite_reference(path):
    with path.open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == SOURCE_HASH
    tables, records = {}, {}
    with closing(sqlite3.connect(path.resolve().as_uri() + "?immutable=1&mode=ro", uri=True)) as db:
        db.enable_load_extension(True)
        db.load_extension("mod_spatialite")
        db.enable_load_extension(False)
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        names = db.execute("""SELECT name FROM pragma_table_list WHERE schema='main' AND strict=1
                              AND name NOT IN ('_ecriture','_qgis_types') ORDER BY name""").fetchall()
        assert len(names) == 46
        for (table,) in names:
            columns = sorted(row[1] for row in db.execute(f'PRAGMA table_xinfo("{table}")')
                             if row[1] != "controle_rattachement")
            geometry = dict(db.execute(
                "SELECT f_geometry_column,srid FROM geometry_columns WHERE f_table_name=?", (table,)))
            assert all(srid == 2154 for srid in geometry.values())
            fields = ", ".join(f'ST_AsBinary("{col}")' if col in geometry else f'"{col}"' for col in columns)
            records[table] = normalized(db.execute(f'SELECT {fields} FROM "{table}" ORDER BY id'), columns)
            tables[table] = dict(columns=columns, geometry=sorted(geometry), count=len(records[table]),
                                 sha256=fingerprint(records[table]))
    return tables, records


def check_database(cursor, schema, reference=None):
    """Le schéma métier et celui de PostGIS sont présents dans le search_path de test."""
    original = json.loads(ORACLE.read_text())
    oracle = original | json.loads(LOT_A.read_text())
    actual = {}
    if reference:
        evidence, source_rows = sqlite_reference(reference)
        assert evidence == original, "L'oracle 901 diffère de la base SQLite figée"
        original_stockages = [dict(zip(original["ah_stockage"]["columns"], row, strict=True))
                              for row in source_rows["ah_stockage"]]
        categories = {row["ah_id"]: row["categorie"] for row in original_stockages}
        for name in ("ah", "ah_stockage", "observations"):
            source = [dict(zip(original[name]["columns"], row, strict=True)) for row in source_rows[name]]
            if name == "ah":
                for row in source:
                    row["categorie"] = categories[row["id"]]
            if name == "observations":
                for row in source:
                    if row["urgence_id"] is None:
                        row["urgence_id"] = "RefUrgence:99"
            source_rows[name] = [tuple(row[col] for col in oracle[name]["columns"]) for row in source]
    cursor.execute("SELECT relname FROM pg_class WHERE relnamespace=%s::regnamespace AND relkind='r'",
                   (sql.Identifier(schema).as_string(cursor),))
    names = {row[0] for row in cursor} - TECHNICAL
    assert names == set(oracle), (names - set(oracle), set(oracle) - names)

    for name, expected in oracle.items():
        table = sql.Identifier(schema, name)
        columns = expected["columns"]
        cursor.execute("""SELECT column_name FROM information_schema.columns
                          WHERE table_schema=%s AND table_name=%s ORDER BY column_name COLLATE "C" """,
                       (schema, name))
        extra_columns = []
        if name in TERRITORIES:
            extra_columns = ["nom", "surface_km2"]
        if name == "ah_stockage":
            extra_columns = ["surface_m2", "surface_ha", "surface_km2"]
        assert [row[0] for row in cursor] == sorted(columns + extra_columns), f"Colonnes : {name}"
        if name in TERRITORIES:
            cursor.execute(sql.SQL("SELECT id FROM {} WHERE nom IS NOT NULL").format(table))
            assert not cursor.fetchall(), f"Nom territorial de démonstration non NULL : {name}"
        divisors = {"surface_km2": 1_000_000.0}
        if name == "ah_stockage":
            divisors |= {"surface_ha": 10_000.0, "surface_m2": 1.0}
        for column in divisors.keys() & set(extra_columns):
            cursor.execute(sql.SQL("SELECT id FROM {} WHERE {} IS DISTINCT FROM ST_Area(geom) / %s").format(
                table, sql.Identifier(column)), (divisors[column],))
            assert not cursor.fetchall(), f"Mesure géométrique divergente : {name}.{column}"
        fields = []
        for column in columns:
            field = sql.Identifier(column)
            if column in expected["geometry"]:
                cursor.execute(sql.SQL("SELECT id FROM {} WHERE ST_SRID({}) IS DISTINCT FROM 2154").format(table, field))
                assert not cursor.fetchall(), f"SCR inattendu : {name}.{column}"
                field = sql.SQL("ST_AsBinary({}, 'NDR')").format(field)
            fields.append(field)
        cursor.execute(sql.SQL("SELECT {} FROM {} ORDER BY id").format(sql.SQL(",").join(fields), table))
        rows = normalized(cursor.fetchall(), columns)
        if reference and rows != source_rows[name]:
            keys = columns.index("id")
            source = {r[keys]: r for r in source_rows[name]}
            target = {r[keys]: r for r in rows}
            assert target.keys() == source.keys(), f"Identités divergentes dans {name}"
            for uid, row in source.items():
                changed = [key for key, x, y in zip(columns, row, target[uid], strict=True) if x != y]
                assert not changed, f"Divergence {name}.{uid} : {', '.join(changed)}"
        actual[name] = fingerprint(rows)
        assert (len(rows), actual[name]) == (expected["count"], expected["sha256"]), name

    # Les sources territoriales redistribuées conservent les mêmes WKB.
    for name, expected in territories():
        keys = sql.SQL("insee,nom") if name == "communes" else sql.SQL("id")
        cursor.execute(sql.SQL("SELECT {}, ST_AsBinary(geom,'NDR') FROM {}").format(keys, sql.Identifier(schema, name)))
        assert {tuple(row[:-1]): bytes(row[-1]) for row in cursor} == expected, name

    # Joindre chaque FK installée aux deux relations par leur OID et leur nom
    # de colonne. Les rapprochements comprennent les nomenclatures et les parents.
    cursor.execute("""
        SELECT s.relname, a.attname, t.relname, b.attname
        FROM pg_constraint k JOIN pg_class s ON s.oid=k.conrelid JOIN pg_class t ON t.oid=k.confrelid
        JOIN pg_attribute a ON a.attrelid=s.oid AND a.attnum=k.conkey[1]
        JOIN pg_attribute b ON b.attrelid=t.oid AND b.attnum=k.confkey[1]
        WHERE k.contype='f' AND s.relnamespace=%s::regnamespace AND cardinality(k.conkey)=1
        """, (sql.Identifier(schema).as_string(cursor),))
    for src, fk, dst, pk in cursor.fetchall():
        cursor.execute(sql.SQL("SELECT 1 FROM {} s LEFT JOIN {} t ON t.{}=s.{} "
                               "WHERE s.{} IS NOT NULL AND t.{} IS NULL LIMIT 1").format(
            sql.Identifier(schema, src), sql.Identifier(schema, dst),
            sql.Identifier(pk), sql.Identifier(fk), sql.Identifier(fk), sql.Identifier(pk)))
        assert not cursor.fetchall(), f"Référence orpheline : {src}.{fk}"

    from import_demo import check_media_sql
    cursor.execute(check_media_sql(schema, [p.name for p in (ROOT / "demo/photos").iterdir()]))
    return actual


if __name__ == "__main__":
    from test_demo_local import main
    main()
