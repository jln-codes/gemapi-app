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
    "03_communes.sql": "93801ca99c8968dde809748ab4227bee52e7fc393f0146c4c02318c04fde33de",
    "06_contour_administratif.sql": "79c473e2878c427095d11e95dcbfa1747c73f0603922fd02369b5fc7d3037ae3",
    "07_bassin_hydrographique.sql": "d018cd7c92591d60886e29a6da6a5f9f78988388d9cf4839885946d73468c16f",
    "11_cours_eau.sql": "36394bf76dd9c61a071c46fd3c77703eea29244e1163712a4980f2ec787dbe55",
    "14_patrimoine.sql": "ae1a016f7e88578fdf0733a6e9f48df4e31512d642eeb9a63ad1e2a5abc2aef3",
    "15_prestations.sql": "44063a4f76c7805b60e1363fa166cc4ae90f8bd101aed3a232e852a4b4318370",
    "16_suivi.sql": "57150293eb4fc0960976a339bbff9ec15e1b2bff0db53834897728f243863a72",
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
    THEN RAISE EXCEPTION 'Inventaire photographique de Montagny 901 incohérent'; END IF;
END $medias$;
""", schema)


def dataset(schema):
    """Restaurer exclusivement les exports 901 attestés dans la transaction de maintenance."""
    statements = []
    for filename, digest in FILES.items():
        data = (SQL / filename).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Lot de démonstration 901 altéré : {filename}")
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
