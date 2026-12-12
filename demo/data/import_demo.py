"""Reconstruire la démo fictive dans une base locale vide, en une transaction."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys

DIRECTORY = Path(__file__).resolve().parent
sys.path.insert(0, str(DIRECTORY.parents[1] / "model"))
from install import execute, identifier, install, literal, render

SQL = DIRECTORY.parent / "sql"
# Chaque lot est figé avant tout traitement de restauration propriétaire.
FILES = {
    "03_communes.sql": "f5da3a0f568425c5429a9adf0b1d86f27c891d2a2e4dbfd3d1c244bc0b94f7ad",
    "06_contour_administratif.sql": "aca25e6bb561bf2d6a22a4beda08853e3c151cdd2039d1d5b056efe34044c9d0",
    "07_bassin_hydrographique.sql": "fa13d9b754a89d3687d87c99d90f4ab65040c78f9772d2cbe409d792914f5f5d",
    "11_cours_eau.sql": "043d3d61763052ee2e75e368a9944a19432db81aee953cea00801a7e64089dae",
    "14_patrimoine.sql": "d35341ef4e0b0b998c47972771092b6cb33bb0d3ddf4a6ccfb4782736770a150",
    "15_prestations.sql": "64cab6581bb1007b88f75c4c8538f1e75bea2ca7f42fc37d1bb0f058bc80f443",
    "16_suivi.sql": "6b46a67dac8afa267a11174916ee88f0bbb7999621ec26e82f5aa5abd8d9a165",
}


def demo(database, schema, *, installation_marker=None):
    if not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", database) or database in {"postgres", "template0", "template1"}:
        raise ValueError("Nom explicite d’une base dédiée requis")
    if installation_marker is None:
        destination = "inet_server_addr() IS NOT NULL"
        failure = "Base locale vide requise"
    else:
        destination = (
            "(SELECT shobj_description(oid, 'pg_database') FROM pg_database "
            "WHERE datname=current_database()) IS DISTINCT FROM " + literal(installation_marker)
        )
        failure = "Base réservée à cette installation et vide requise"
    guard = f"""
SET LOCAL search_path = pg_catalog, pg_temp;
SELECT pg_advisory_xact_lock(hashtextextended('gemapi.demo.reconstruction', 0));
DO $guard$
BEGIN
    IF {destination} OR EXISTS (
        SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND c.relkind IN ('r','p','v','m','S','f')
          AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass
                          AND d.objid=c.oid AND d.deptype='e')
    ) THEN RAISE EXCEPTION '{failure}'; END IF;
END $guard$;
"""
    # Défense côté serveur également si le SQL est exécuté par un banc de test.
    check = "DO $$ BEGIN IF current_database() <> " + literal(database) + (
        " THEN RAISE EXCEPTION 'Destination inattendue'; END IF; END $$;\n")
    return "\n".join((guard, check, install(schema, 2154), dataset(schema)))


def check_media_sql(schema, photo_names):
    """Vérifier ensemble les fichiers distribués et les emplacements du scénario."""
    expected = ", ".join(literal("photos/" + name) for name in sorted(photo_names))
    return f"SELECT set_config('gemapi_demo.photos', ARRAY[{expected}]::text[]::text, true);\n" + render("""
DO $medias$
DECLARE presents text[] := current_setting('gemapi_demo.photos')::text[];
BEGIN
    IF cardinality(presents) <> 5 OR
       (SELECT array_agg(storage_key ORDER BY storage_key COLLATE "C") FROM gemapi.photos)
         IS DISTINCT FROM presents OR EXISTS (
        SELECT FROM (
            SELECT p.id, slot, path FROM gemapi.prestations p,
                LATERAL (VALUES (1, p.photo_1), (2, p.photo_2)) AS photo(slot, path)
            WHERE path IS NOT NULL
        ) AS media
        HAVING count(*) FILTER (WHERE path=ANY(presents)) <> 85
            OR count(*) FILTER (WHERE path='photos/absente-test-pdf-' || id || '-' || slot || '.jpg') <> 20
            OR count(*) <> 105)
    THEN RAISE EXCEPTION 'Inventaire photographique de Montagny incohérent'; END IF;
END $medias$;
""", schema)


def dataset(schema):
    """Restaurer exclusivement les exports PostgreSQL attestés dans la transaction de maintenance."""
    statements = []
    for filename, digest in FILES.items():
        data = (SQL / filename).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Lot de démonstration altéré : {filename}")
        statements.append(render(data.decode(), schema))
    # Les écritures usuelles calculent la provenance et la traçabilité.
    # Le propriétaire restaure les valeurs déjà publiées. Toutes les contraintes
    # et les déclencheurs d'intégrité (notamment ceux des tronçons) restent actifs.
    def triggers(enable):
        command = "ENABLE" if enable else "DISABLE"
        return f"""
DO $restauration$
DECLARE t record;
BEGIN
    FOR t IN SELECT tab.relname, tr.tgname FROM pg_trigger tr
        JOIN pg_class tab ON tab.oid=tr.tgrelid
        WHERE tab.relnamespace=to_regnamespace(format('%I',current_setting('gemapi_install.destination')))
          AND (tr.tgname IN ('tr_stamp','tr_version') OR (tab.relname='prestations' AND tr.tgname='tr_capture'))
          AND NOT tr.tgisinternal
        ORDER BY tab.relname, tr.tgname
    LOOP
        EXECUTE format('ALTER TABLE %I.%I {command} TRIGGER %I',
                       current_setting('gemapi_install.destination'), t.relname, t.tgname);
    END LOOP;
END $restauration$;
"""
    # Ces deux référentiels sont installés avec la signature du propriétaire.
    # Les treize lignes du produit SQLite ont des métadonnées d'édition NULL.
    initial_references = [
        f"UPDATE {identifier(schema)}.{name} SET modifie_par=NULL, date_modification=NULL;"
        for name in ("types_prestations", "statuts_prestations")
    ]
    return "\n".join([triggers(False), *initial_references, *statements,
                      "SET CONSTRAINTS ALL IMMEDIATE;", triggers(True)])


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("database")
    cli.add_argument("--schema", default="gemapi")
    args = cli.parse_args()
    env = os.environ.copy()
    socket = env.get("PGHOST", "/var/run/postgresql")
    if not Path(socket).is_absolute() or "," in socket or not Path(socket).is_dir():
        cli.error("PGHOST doit être un répertoire de socket local")
    env["PGHOST"] = socket
    for key in ("PGHOSTADDR", "PGSERVICE"):
        env.pop(key, None)
    execute(args.database, demo(args.database, args.schema), env)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
