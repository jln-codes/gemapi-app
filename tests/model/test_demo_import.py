"""Comparer les sources PostgreSQL de Montagny avec le témoin métier figé de Montagny."""
from contextlib import closing
from datetime import date, datetime, timezone
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sqlite3

from psycopg2 import sql

from test_demo_topologie import ROOT, territories
from montagny_witnesses import check_witnesses

ORACLE = ROOT / "tests/fixtures/montagny-907.json"
SOURCE_HASH = "3a7955acfa380ea666542b0715a0eb5c4a01d9a1c33ff63e592ff90b8c6108d9"
TECHNICAL = {"_compositions", "_reclassement", "_verrous_traces", "_verrous_chronologie", "web_revisions", "web_recus", "web_imports"}
SQLITE_FIELDS = {"controle_rattachement", "geom_points", "geom_lignes", "geom_polygones", "multi_explicite"}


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
        assert len(names) == 49
        for (table,) in names:
            types = {row[1]: row[2] for row in db.execute(f'PRAGMA table_xinfo("{table}")')
                     if row[1] not in SQLITE_FIELDS}
            if table == "troncons_virtuels":
                assert not db.execute("SELECT 1 FROM troncons_virtuels WHERE date_debut IS NOT NULL OR date_fin IS NOT NULL").fetchone()
                del types["date_debut"], types["date_fin"]
            if table == "techniciens":
                types["login"] = "TEXT"
            columns = sorted(types)
            geometry = [name for name, kind in types.items() if kind == "BLOB"]
            for column in geometry:
                assert not db.execute(f'SELECT 1 FROM "{table}" WHERE "{column}" IS NOT NULL AND ST_SRID("{column}") IS NOT 2154 LIMIT 1').fetchone()
            fields = ", ".join(f'ST_AsBinary("{col}")' if col in geometry else "NULL" if col == "login" else f'"{col}"' for col in columns)
            records[table] = normalized(db.execute(f'SELECT {fields} FROM "{table}" ORDER BY id'), columns)
            tables[table] = dict(columns=columns, geometry=sorted(geometry), count=len(records[table]),
                                 sha256=fingerprint(records[table]))
    return tables, records


def check_database(cursor, schema, reference=None):
    """Le schéma métier et celui de PostGIS sont présents dans le search_path de test."""
    from import_demo import ENRICHMENT

    enrichment = json.loads(ENRICHMENT.read_text())
    renames = {row["id"]: row for row in enrichment["renommages"]}
    unnamed = {(row["famille"], row["id"]): row["ancienne"] for row in enrichment["sans_designation"]}
    oracle = json.loads(ORACLE.read_text())
    actual = {}
    if reference:
        evidence, source_rows = sqlite_reference(reference)
        assert {k:v for k,v in evidence.items() if k != "photos"} == {k:v for k,v in oracle.items() if k != "photos"}, "Les empreintes diffèrent de la référence SQLite figée"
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
        added = {"prestations": {"mode_geometrique"}, "digues": {"longueur_m"},
                 "systemes": {"geom"}, "ah": {"geom"}}.get(name, set())
        assert set(row[0] for row in cursor) == set(columns) | added, f"Colonnes : {name}"
        if name == "prestations":
            cursor.execute(sql.SQL("SELECT count(*) FROM {} WHERE mode_geometrique<>'PROPRE'").format(table))
            assert cursor.fetchone()[0] == 0
        if name == "digues":
            cursor.execute(sql.SQL("SELECT count(*) FROM {} WHERE longueur_m IS DISTINCT FROM ST_Length(geom)").format(table))
            assert cursor.fetchone()[0] == 0
        fields = []
        for column in columns:
            field = sql.Identifier(column)
            if column in expected["geometry"]:
                cursor.execute(sql.SQL("SELECT id FROM {} WHERE {} IS NOT NULL AND ST_SRID({}) IS DISTINCT FROM 2154").format(table, field, field))
                assert not cursor.fetchall(), f"SCR inattendu : {name}.{column}"
                field = sql.SQL("ST_AsBinary({}, 'NDR')").format(field)
            fields.append(field)
        cursor.execute(sql.SQL("SELECT {} FROM {} ORDER BY id").format(sql.SQL(",").join(fields), table))
        rows = normalized(cursor.fetchall(), columns)
        actual[name] = fingerprint(rows)
        id_index = columns.index("id")
        additions = {row["id"]: row for row in enrichment.get(name, [])}
        found = set()
        original_rows = []
        for row in rows:
            uid = row[id_index]
            if uid in additions:
                record = dict(zip(columns, row, strict=True))
                for key, value in additions[uid].items():
                    assert record[key] == canonical_value(key, value), (name, uid, key)
                found.add(uid)
                continue
            if name == "parties_physiques" and uid in renames:
                index = columns.index("designation")
                rename = renames[uid]
                assert row[index] == rename["nouvelle"], uid
                assert row[columns.index("type_partie_id")] == rename["type_partie_id"], uid
                row = (*row[:index], rename["ancienne"], *row[index + 1:])
            if (name, uid) in unnamed:
                index = columns.index("designation")
                assert row[index] is None, (name, uid)
                row = (*row[:index], unnamed.pop((name, uid)), *row[index + 1:])
            original_rows.append(row)
        assert found == additions.keys(), (name, "Objets ajoutés manquants")
        rows = original_rows
        if reference:
            if name == "photos":
                # La source 920 contient les 110 fiches historiques. Les nouvelles
                # fiches sont contrôlées par le témoin enrichi du scénario qualifié.
                old_ids = {row[columns.index("id")] for row in source_rows[name]}
                assert [row for row in rows if row[columns.index("id")] in old_ids] == source_rows[name], name
            else:
                assert rows == source_rows[name], name
        assert (len(rows), fingerprint(rows)) == (expected["count"], expected["sha256"]), name
    assert not unnamed, unnamed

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
    from demo_runtime import photo_plan
    cursor.execute(check_media_sql(schema, photo_plan(ROOT / "demo/photos")))
    check_witnesses(cursor)
    return actual


if __name__ == "__main__":
    from test_demo_local import main
    main()
