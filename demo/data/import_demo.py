"""Reconstruire la démo fictive dans une base locale vide, en une transaction."""
import argparse
import hashlib
import json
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
    "03_communes.sql": "e23835cf1f9064e0bc3e70c88461688969d79bd2e5253fdddcc742c36ba6552c",
    "06_contour_administratif.sql": "51927b7d9f9c68a60573f1dacf42a6182f4c144246d8b51ad21dfb0aa3ce813c",
    "07_bassin_hydrographique.sql": "6c52369d4c83a8aa6c48500de2e4c9655b6b106884f024e7b8b370143f3c3129",
    "11_cours_eau.sql": "b1771e893cb45ee1bb6913db4a7d2508c8e4755a19754c06884652d985de21ce",
    "14_patrimoine.sql": "8506981aefa753df659179c75d40724c7dc946d142a549e949f21bc42f4e3653",
    "15_prestations.sql": "c1f9e1077490efd1638b2d3ada047ab2a98912f3a727c9370899fb6338617159",
    "16_suivi.sql": "8683f49f6f916f104c56681366ce15f92a8337fe10442de9899d0fe137229f34",
}
ENRICHMENT = DIRECTORY / "montagny-02.json"
ENRICHMENT_SHA256 = "c3bfb8dde018f91439e6803f7e16cb7804620b1d28870b1becb22a379a5df703"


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
    if len(plan) != 143 or sum(source is not None for source in plan.values()) != 123:
        raise ValueError("Inventaire photographique de Montagny incomplet")
    return f"SELECT set_config('gemapi_demo.photos', ARRAY[{declared}]::text[]::text, true);\n" + render("""
DO $medias$
BEGIN
    IF (SELECT array_agg(storage_key ORDER BY storage_key COLLATE "C") FROM gemapi.photos)
        IS DISTINCT FROM current_setting('gemapi_demo.photos')::text[] OR
       (SELECT count(prestation_id) FROM gemapi.photos) <> 113 OR
       (SELECT count(observation_id) FROM gemapi.photos) <> 30
    THEN RAISE EXCEPTION 'Inventaire photographique de Montagny incohérent'; END IF;
END $medias$;
""", schema)


def enrichment_sql(schema):
    source = ENRICHMENT.read_bytes()
    if hashlib.sha256(source).hexdigest() != ENRICHMENT_SHA256:
        raise ValueError("Enrichissement commun de Montagny altéré")
    data = json.loads(source)
    target = identifier(schema)
    statements = []
    for row in data["renommages"]:
        statements.append(
            f"UPDATE {target}.parties_physiques SET designation={literal(row['nouvelle'])}"
            f" WHERE id={literal(row['id'])} AND type_partie_id={literal(row['type_partie_id'])}"
            f" AND designation={literal(row['ancienne'])};"
        )
    for table in ("desordres", "observations"):
        for row in data[table]:
            columns = ", ".join(identifier(key) for key in row)
            values = ", ".join(str(bool(value)).upper() if key == "valid" else
                               str(value) if type(value) is int else
                               "NULL" if value is None else literal(value)
                               for key, value in row.items())
            statements.append(f"INSERT INTO {target}.{table} ({columns}) VALUES ({values});")
    for row in data["sans_designation"]:
        if row["famille"] not in {"observations", "prestations"}:
            raise ValueError("Famille inattendue pour le témoin sans désignation")
        statements.append(
            f"UPDATE {target}.{identifier(row['famille'])} SET designation=NULL"
            f" WHERE id={literal(row['id'])} AND designation={literal(row['ancienne'])};"
        )
    return "\n".join(statements)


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
          AND (tr.tgname IN ('tr_stamp','tr_version') OR (tab.relname IN ('prestations','prestations_objets') AND tr.tgname='tr_capture'))
          AND NOT tr.tgisinternal
        ORDER BY tab.relname, tr.tgname
    LOOP
        EXECUTE format('ALTER TABLE %I.%I {command} TRIGGER %I',
                       current_setting('gemapi_install.destination'), t.relname, t.tgname);
    END LOOP;
END $restauration$;
"""
    return "\n".join([triggers(False), *statements, enrichment_sql(schema),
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
