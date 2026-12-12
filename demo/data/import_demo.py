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
    "03_communes.sql": "972e39a416a9e3fec70d0c504e5ee35120c9a2e6473afb0f123411c8bcd71858",
    "06_contour_administratif.sql": "8bfc140ba588fb11f86edfebfa51147243e23f52801256c673c3ae4988d378db",
    "07_bassin_hydrographique.sql": "35240f5328abae8485fcd93e7ade9ad6f354d173cfd2a569209af74515996923",
    "11_cours_eau.sql": "17c0143c0d4394a90ddaf4d774a56cc93c281fefa21e8b4d5f21b0df1d609e64",
    "14_patrimoine.sql": "cd16ba7cb6b4a6cd4035da2c4ec117e5cdceb1caf59f4cb5df9b67cf48704eea",
    "15_prestations.sql": "b1d5a6032cbda2549d4a16366b735918fb4e3b92b6dfde9337fbaf4c62b5c46b",
    "16_suivi.sql": "2dddfe2263477092ed9931b6eb192ed74bf58eff9f83ed3fbcc769dc61db58e3",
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


def check_media_sql(schema, plan):
    """Confronter chaque clé photographique aux associations du scénario livré."""
    declared = ", ".join(literal(key) for key in sorted(plan))
    if len(plan) != 110 or sum(source is not None for source in plan.values()) != 90:
        raise ValueError("Inventaire photographique de Montagny incomplet")
    return f"SELECT set_config('gemapi_demo.photos', ARRAY[{declared}]::text[]::text, true);\n" + render("""
DO $medias$
BEGIN
    IF (SELECT array_agg(storage_key ORDER BY storage_key COLLATE "C") FROM gemapi.photos)
        IS DISTINCT FROM current_setting('gemapi_demo.photos')::text[] OR
       (SELECT count(prestation_id) FROM gemapi.photos) <> 105 OR
       (SELECT count(observation_id) FROM gemapi.photos) <> 5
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
