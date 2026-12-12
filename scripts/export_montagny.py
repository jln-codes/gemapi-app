"""Transcrire les sept lots PostgreSQL de Montagny à partir des références métier figées."""
import argparse
from contextlib import contextmanager, closing
import hashlib
from pathlib import Path
import sqlite3

REFERENCE = "ef70da81ab670124fa30d461ba7ff4b2dbc719fdd026d2e99b283013b8fdd686"
MEDIA_906 = "8c71945c020ec8779ff89056b12c2a954eef7181ca1ee9c35c616134afa7164f"
MEDIA_SLOTS = ("photo_1", "photo_1_commentaire", "photo_2", "photo_2_commentaire")
SQLITE_FIELDS = {"controle_rattachement", "geom_points", "geom_lignes", "geom_polygones", "multi_explicite"}
BATCHES = {
    "03_communes": ("communes",),
    "06_contour_administratif": ("contour_administratif",),
    "07_bassin_hydrographique": ("bassin_hydrographique",),
    "11_cours_eau": ("cours_eau",),
    "14_patrimoine": (
        "techniciens", "prestataires", "systemes", "ah", "digues", "ah_sections", "ah_stockage",
        "ah_ouvrage", "sites_terrestres", "parties_physiques", "structures_constitutives",
        "troncons_virtuels", "ouvrages_hydrauliques", "ouvrages_particuliers",
        "equipements_mesure", "cheminements", "vegetation",
    ),
    "15_prestations": ("prestations",),
    "16_suivi": ("desordres", "observations", "photos"),
}
METRICS = ("nombre_points", "longueur_m", "surface_m2", "surface_ha",
           "type_geometrie", "type_geometrie_postgis")
BOOLEAN = {"direction", "valid", "actif"}


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, bytes):
        # Le SRID de la démo est contrôlé à la lecture de chaque géométrie.
        return f"ST_GeomFromWKB(decode('{value.hex()}','hex'),2154)"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    return repr(value)


def table_sql(db, name, slots):
    columns = []
    expressions = []
    for _, column, kind, _, _, _, generated in db.execute(f"PRAGMA table_xinfo({name})"):
        if column in SQLITE_FIELDS or (generated and column != "geometry") or (name == "prestations" and column in METRICS):
            continue
        columns.append(column)
        if kind == "BLOB":
            if db.execute(f"SELECT 1 FROM {name} WHERE ST_SRID({column}) IS NOT 2154 LIMIT 1").fetchone():
                raise ValueError(f"{name}.{column} doit être en Lambert-93")
            expressions.append(f"ST_AsBinary({column})")
        else:
            expressions.append(column)
    if name == "prestations":
        columns.extend(MEDIA_SLOTS)
    yield f"INSERT INTO gemapi.{name} ({', '.join(columns)}) VALUES"
    rows = db.execute(f"SELECT {', '.join(expressions)} FROM {name} ORDER BY id").fetchall()
    for i, row in enumerate(rows):
        values = []
        if name == "prestations":
            row += slots[row[columns.index("id")]]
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


def export(source, media_source, output, verify):
    with reference(source, REFERENCE, 908) as db, reference(media_source, MEDIA_906, 906) as media:
        slots = {key: tuple(values) for key, *values in media.execute(
            "SELECT id, " + ", ".join(MEDIA_SLOTS) + " FROM prestations")}
        if set(slots) != {row[0] for row in db.execute("SELECT id FROM prestations")}:
            raise ValueError("Identités des prestations de Montagny divergentes")
        for stem, tables in BATCHES.items():
            lines = ["-- Montagny PostgreSQL 903, gemapi-qgis c1615ae. Provenance et licences : demo/data/SOURCES.md.",
                     "-- À charger dans la transaction de demo/data/import_demo.py."]
            for table in tables:
                lines.extend(table_sql(media if table == "photos" else db, table, slots))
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
    cli.add_argument("sqlite", type=Path, help="montagny.sqlite livré dans le ZIP 0.9.18 de c1615ae")
    cli.add_argument("--medias-906", type=Path, required=True, help="montagny.sqlite du ZIP 0.9.15, cinq photos et quatre emplacements historiques")
    cli.add_argument("--output", type=Path, required=True, help="Répertoire des sept lots SQL")
    cli.add_argument("--verifier", action="store_true", help="Comparer les fichiers sans les écrire")
    args = cli.parse_args()
    export(args.sqlite, args.medias_906, args.output, args.verifier)
