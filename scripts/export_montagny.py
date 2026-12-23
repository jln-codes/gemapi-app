"""Transcrire les sept lots PostgreSQL de Montagny à partir des références métier figées."""
import argparse
import csv
from contextlib import contextmanager, closing
import hashlib
from pathlib import Path
import sqlite3

REFERENCE = "3a7955acfa380ea666542b0715a0eb5c4a01d9a1c33ff63e592ff90b8c6108d9"
EMPRISES_924 = "b9fd93824aa12a9f64ab9da947cc6a1570ac8596e74edae9f1bd61f2a54fc6f0"
REFERENCE_923 = "a198acab05c1a3c29dfcc09dc970a730ea93fe36c87fb6a13aa990ae555969b1"
SQLITE_FIELDS = {"controle_rattachement", "geom_points", "geom_lignes", "geom_polygones", "multi_explicite"}
BATCHES = {
    "03_communes": ("communes",),
    "06_contour_administratif": ("contour_administratif",),
    "07_bassin_hydrographique": ("bassin_hydrographique",),
    "11_cours_eau": ("cours_eau",),
    "14_patrimoine": (
        "techniciens", "prestataires", "systemes", "ah", "digues", "ah_sections", "ah_stockage",
        "ah_ouvrage", "milieux_naturels", "parties_physiques", "structures_constitutives",
        "troncons_virtuels", "ouvrages_hydrauliques", "ouvrages_particuliers",
        "equipements_mesure", "reseaux_equipements", "cheminements", "vegetation",
    ),
    "15_prestations": ("prestations",),
    "16_suivi": ("desordres", "observations", "photos", "prestations_objets"),
}
METRICS = ("nombre_points", "longueur_m", "surface_m2", "surface_ha",
           "type_geometrie", "type_geometrie_postgis")
BOOLEAN = {"direction", "valid", "actif", "invasive", "contribue_emprise"}


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, bytes):
        # Le SRID de la démo est contrôlé à la lecture de chaque géométrie.
        return f"ST_GeomFromWKB(decode('{value.hex()}','hex'),2154)"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    return repr(value)


def table_sql(db, name, emprises=None):
    columns = []
    expressions = []
    for _, column, kind, _, _, _, generated in db.execute(f"PRAGMA table_xinfo({name})"):
        if column in SQLITE_FIELDS or (generated and column != "geometry") or (name == "prestations" and column in METRICS):
            continue
        columns.append(column)
        if kind == "BLOB":
            if db.execute(f"SELECT 1 FROM {name} WHERE {column} IS NOT NULL AND ST_SRID({column}) IS NOT 2154 LIMIT 1").fetchone():
                raise ValueError(f"{name}.{column} doit être en Lambert-93")
            expressions.append(f"ST_AsBinary({column})")
        else:
            expressions.append(column)
    if name == "prestations":
        columns.append("mode_geometrique")
        expressions.append("'PROPRE'")
    if emprises is not None:
        columns.append("geom")
    yield f"INSERT INTO gemapi.{name} ({', '.join(columns)}) VALUES"
    rows = db.execute(f"SELECT {', '.join(expressions)} FROM {name} ORDER BY id").fetchall()
    if emprises is not None:
        identifiers = {row[columns.index("id")] for row in rows}
        if identifiers != emprises.keys():
            raise ValueError(f"Identités des emprises {name} divergentes")
        rows = [(*row, emprises[row[columns.index("id")]]) for row in rows]
    if name == "prestataires":
        # Indéfini est déjà livré sur toute installation neuve.
        rows = [r for r in rows if r[columns.index("id")] != "aebba0c1-bc1e-54f1-96e6-04fdb65983e0"]
    for i, row in enumerate(rows):
        values = []
        for column, value in zip(columns, row, strict=True):
            if column in BOOLEAN and value is not None:
                if value not in (0, 1):
                    raise ValueError(f"Booléen invalide : {name}.{column}")
                values.append("TRUE" if value else "FALSE")
            else:
                values.append(literal(value))
        yield "(" + ", ".join(values) + (");" if i + 1 == len(rows) else "),")


def measurement_check(db):
    # Comparer les six mesures générées, y compris les NULL propres à la dimension.
    yield "DO $mesures$ BEGIN IF EXISTS (SELECT FROM (VALUES"
    rows = db.execute("SELECT id, " + ", ".join(METRICS) + " FROM prestations ORDER BY id").fetchall()
    for i, row in enumerate(rows):
        values = [literal(value) for value in row]
        yield "(" + ", ".join(values) + (")" if i + 1 == len(rows) else "),")
    yield ") AS s(id, " + ", ".join(METRICS) + ")"
    yield "LEFT JOIN gemapi.prestations AS p ON p.id=s.id::uuid WHERE p.id IS NULL"
    for column in METRICS:
        pg_type = "double precision" if column in ("longueur_m", "surface_m2", "surface_ha") else (
            "integer" if column == "nombre_points" else "text")
        yield f"OR p.{column} IS DISTINCT FROM s.{column}::{pg_type}"
    yield ") THEN RAISE EXCEPTION 'Mesures historiques de Montagny divergentes'; END IF; END $mesures$;"


@contextmanager
def reference(path, digest, version):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError(f"Empreinte de la référence Montagny {version} inattendue")
    with closing(sqlite3.connect(path.resolve().as_uri() + "?immutable=1&mode=ro", uri=True)) as db:
        db.enable_load_extension(True)
        db.load_extension("mod_spatialite")
        db.enable_load_extension(False)
        if db.execute("PRAGMA user_version").fetchone() != (version,) or db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("Version ou intégrité référentielle inattendue")
        yield db


def read_emprises(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != EMPRISES_924:
        raise ValueError("Empreinte de la transmission des emprises 924 inattendue")
    result = {"systemes": {}, "ah": {}}
    with path.open(newline="", encoding="utf-8") as stream:
        for row in csv.DictReader(stream):
            family = row["famille"]
            if family not in result or row["srid"] != "2154" or row["id"] in result[family]:
                raise ValueError("Transmission des emprises incohérente")
            result[family][row["id"]] = bytes.fromhex(row["wkb_hex"]) if row["wkb_hex"] else None
    return result


def export(source, source923, source924, output, verify):
    emprises = read_emprises(source924)
    with reference(source, REFERENCE, 920) as db, reference(source923, REFERENCE_923, 923) as current:
        for stem, tables in BATCHES.items():
            lines = ["-- Montagny PostgreSQL 907, gemapi-qgis 5db49bd. Provenance et licences : demo/data/SOURCES.md.",
                     "-- À charger dans la transaction de demo/data/import_demo.py."]
            for table in tables:
                lines.extend(table_sql(current if table in ("photos", "troncons_virtuels") else db, table, emprises.get(table)))
            if stem == "15_prestations":
                lines.extend(measurement_check(db))
            path = output / (stem + ".sql")
            content = ("\n".join(lines) + "\n").encode()
            if verify:
                if content != path.read_bytes():
                    raise ValueError(f"Transcription divergente : {path}")
            else:
                path.write_bytes(content)
            print(hashlib.sha256(content).hexdigest(), path.name)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("sqlite", type=Path, help="montagny.sqlite GEMAPI complet généré depuis les sources de 5db49bd")
    cli.add_argument("--sqlite-923", type=Path, required=True, help="montagny.sqlite qualifié GEMAPI 923 (tronçons et scénario photographique 4dcd4c3)")
    cli.add_argument("--emprises-924", type=Path, required=True, help="CSV WKB officiel GEMAPI 924 transmis par GEMAPI-QGIS")
    cli.add_argument("--output", type=Path, required=True, help="Répertoire des sept lots SQL")
    cli.add_argument("--verifier", action="store_true", help="Comparer les fichiers sans les écrire")
    args = cli.parse_args()
    export(args.sqlite, args.sqlite_923, args.emprises_924, args.output, args.verifier)
