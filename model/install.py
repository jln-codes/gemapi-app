"""Maintenance explicite de la livraison 911. Python standard et psql 16+."""
import argparse
from pathlib import Path
import re
import subprocess
import sys

MODEL = Path(__file__).resolve().parent
sys.path.insert(0, str(MODEL.parent))
from gemapi.crs import qualified_business_crs
from gemapi.compatibility import MODEL_RELEASE, MODEL_SIGNATURE, MODEL_STRUCTURE

DDL = MODEL / f"schema_v{MODEL_RELEASE}.sql"
PROFILES = ("milieux_consultation", "milieux_prestations", "milieux_patrimoine")
# Lexèmes de la livraison figée. Les corps de fonctions sont parcourus séparément.
TOKEN = re.compile(r"""--[^\n]*|/\*.*?\*/|'(?:''|[^'])*'|"(?:""|[^"])*"|(?P<tag>\$(?:[A-Za-z_]\w*)?\$)(?P<body>.*?)(?P=tag)|[A-Za-z_]\w*""", re.S)


def identifier(name):
    if not name or len(name.encode()) > 63 or any(ord(c) < 32 or ord(c) == 127 for c in name):
        raise ValueError("Identifiant PostgreSQL vide, trop long ou contenant un caractère de contrôle")
    return '"' + name.replace('"', '""') + '"'


def literal(value):
    # La commande fixe standard_conforming_strings avant l'analyse de ces instructions.
    return "'" + value.replace("'", "''") + "'"


def render(source, schema, roles=()):
    names = {"gemapi": identifier(schema), **dict(zip(PROFILES, map(identifier, roles)))}

    def replace(match):
        word = match[0]
        if match["tag"]:
            body = render(match["body"], schema, roles)
            tag = match["tag"]
            while tag in body:
                tag = tag[:-1] + "_$"
            return tag + body + tag
        if word in names:
            return names[word]
        return word

    return TOKEN.sub(replace, source)


def trusted_path(schema):
    if schema.startswith("pg_") or schema in {"information_schema", "$user"}:
        raise ValueError("Schéma système réservé")
    return f"""
SET LOCAL search_path = pg_catalog, pg_temp;
SELECT set_config('gemapi_install.destination', {literal(schema)}, true);
DO $guard$
DECLARE dest text := current_setting('gemapi_install.destination'); ext text;
BEGIN
  SELECT n.nspname INTO ext FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
   WHERE e.extname='postgis';
  IF ext IS NULL THEN RAISE EXCEPTION 'PostGIS absent, installation réservée au DBA'; END IF;
  IF ext='$user' THEN RAISE EXCEPTION 'Schéma PostGIS incompatible avec search_path'; END IF;
  IF dest=ext THEN RAISE EXCEPTION 'Les schémas métier et PostGIS doivent être distincts'; END IF;
  IF EXISTS (SELECT FROM pg_namespace n, LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
             WHERE n.nspname IN (ext,dest) AND a.privilege_type='CREATE' AND a.grantee<>n.nspowner)
  THEN RAISE EXCEPTION 'CREATE accordé à un tiers dans le chemin des fonctions'; END IF;
  PERFORM set_config('search_path',format('pg_catalog,%I,%I,pg_temp',ext,dest),true);
END $guard$;
"""


def references(schema):
    # Nomenclatures livrées par l'installateur, sans attribution historique.
    source = (MODEL / "references.sql").read_text()
    tables = ("types_prestations", "statuts_prestations", "prestataires")
    before = [f"ALTER TABLE gemapi.{name} DISABLE TRIGGER tr_stamp;" for name in tables]
    after = [f"ALTER TABLE gemapi.{name} ENABLE TRIGGER tr_stamp;" for name in tables]
    return render("\n".join([*before, source, *after]), schema)


def install(schema, srid=2154):
    srid = qualified_business_crs(srid).srid
    body = DDL.read_text().replace("__STORAGE_SRID__", str(srid))
    path = trusted_path(schema)
    identifier(schema)
    return f"""
SET LOCAL search_path = pg_catalog, pg_temp;
SELECT set_config('gemapi_install.destination', {literal(schema)}, true);
SELECT pg_advisory_xact_lock(hashtextextended(current_setting('gemapi_install.destination'),0));
DO $guard$
DECLARE dest text := current_setting('gemapi_install.destination');
BEGIN
  IF NOT EXISTS (SELECT FROM pg_namespace WHERE nspname=dest) THEN
    EXECUTE format('CREATE SCHEMA %I',dest);
  END IF;
END $guard$;
""" + path + """
DO $guard$
DECLARE dest text := current_setting('gemapi_install.destination');
BEGIN
  IF EXISTS (SELECT FROM pg_depend d JOIN pg_namespace n ON n.oid=d.refobjid
             WHERE d.refclassid='pg_namespace'::regclass AND n.nspname=dest)
  THEN RAISE EXCEPTION 'Installation neuve requise : schéma occupé'; END IF;
END $guard$;
""" + render(body, schema) + references(schema) + render((MODEL / "web_sync.sql").read_text(), schema)


def upgrade_910(schema):
    """Ajouter les deux emprises au catalogue 910 exact dans une transaction DBA."""
    structure = MODEL_STRUCTURE.replace("%s", "current_setting('gemapi_install.destination')")
    return trusted_path(schema) + f"""
SELECT pg_advisory_xact_lock(hashtextextended(current_setting('gemapi_install.destination'),0));
LOCK TABLE {identifier(schema)}.systemes, {identifier(schema)}.ah IN ACCESS EXCLUSIVE MODE;
DO $upgrade$
DECLARE dest text := current_setting('gemapi_install.destination'); srid integer; family text;
BEGIN
  IF (SELECT signature FROM ({structure}) AS catalogue(signature, lisible))
     IS DISTINCT FROM '4906ad468f52de01d45688fc1c51a5b1' THEN
    RAISE EXCEPTION 'Schéma GEMAPI 910 exact requis';
  END IF;
  SELECT postgis_typmod_srid(a.atttypmod) INTO srid
    FROM pg_attribute a WHERE a.attrelid=to_regclass(format('%I.digues',dest)) AND a.attname='geom';
  IF srid NOT IN (2154,3942,3943,3944,3945,3946,3947,3948,3949,3950) OR srid IS NULL THEN
    RAISE EXCEPTION 'SCR métier non qualifié';
  END IF;
  FOREACH family IN ARRAY ARRAY['systemes','ah'] LOOP
    EXECUTE format('ALTER TABLE %I.%I ADD COLUMN geom geometry(MultiPolygon,%s), ADD CONSTRAINT %I CHECK (geom IS NULL OR (NOT ST_IsEmpty(geom) AND ST_IsValid(geom)))',
                   dest,family,srid,family||'_emprise_911');
    EXECUTE format('CREATE INDEX ON %I.%I USING gist(geom) WHERE geom IS NOT NULL',dest,family);
  END LOOP;
  IF (SELECT signature FROM ({structure}) AS catalogue(signature, lisible))
     IS DISTINCT FROM '{MODEL_SIGNATURE}' THEN
    RAISE EXCEPTION 'Catalogue final GEMAPI 911 incohérent';
  END IF;
END $upgrade$;
"""


def permissions(schema, roles):
    if len(roles) != 3 or len(set(roles)) != 3:
        raise ValueError("Fournir trois groupes DBA distincts")
    source = (MODEL / "roles.sql").read_text()
    source = source[source.index("-- Droit de lecture commun"):source.index("COMMIT;")]
    territory_grants = (MODEL / "territoires_roles.sql").read_text()
    source += territory_grants + (MODEL / "web_sync_roles.sql").read_text()
    reader = identifier(roles[0])
    structure = MODEL_STRUCTURE.replace("%s", "current_setting('gemapi_install.destination')")
    # Le propriétaire des objets peut appliquer les GRANT sans CREATEROLE.
    return trusted_path(schema) + f"""
SELECT set_config('gemapi_install.profiles', ARRAY[{','.join(map(literal, roles))}]::text,true);
DO $guard$
DECLARE groups text[] := current_setting('gemapi_install.profiles')::text[];
BEGIN
  IF (SELECT signature FROM ({structure}) AS catalogue(signature, lisible))
     IS DISTINCT FROM '{MODEL_SIGNATURE}' THEN
    RAISE EXCEPTION 'Schéma GEMAPI {MODEL_RELEASE} requis pour appliquer les permissions';
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname=ANY(groups) AND NOT
      (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) <> 3
  THEN RAISE EXCEPTION 'Groupes DBA absents ou privilégiés'; END IF;
  IF NOT pg_has_role(groups[2],groups[1],'USAGE') OR NOT pg_has_role(groups[3],groups[2],'USAGE')
  THEN RAISE EXCEPTION 'Hiérarchie Consultation / Prestations / Patrimoine absente'; END IF;
  IF NOT has_schema_privilege(groups[1],(SELECT extnamespace FROM pg_extension WHERE extname='postgis'),'USAGE')
  THEN RAISE EXCEPTION 'USAGE PostGIS à accorder par le DBA'; END IF;
END $guard$;
GRANT USAGE ON SCHEMA {identifier(schema)} TO {reader};
""" + render(source, schema, roles)


def transaction(body):
    return "BEGIN;\nSET LOCAL standard_conforming_strings = on;\n" + body + "\nCOMMIT;\n"


def execute(database, body, env=None):
    # libpq accepte un DSN dans -d. Le nom fourni ici désigne uniquement une base.
    if not database or '=' in database or '://' in database:
        raise ValueError("Fournir un nom de base, configurer la connexion avec libpq")
    subprocess.run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "--dbname", database],
                   input=transaction(body), text=True, check=True, env=env)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("operation", choices=("install", "permissions", "upgrade-910"))
    cli.add_argument("--database", required=True)
    cli.add_argument("--schema", required=True)
    cli.add_argument("--groups", nargs=3, metavar=("LECTURE", "PRESTATIONS", "PATRIMOINE"))
    cli.add_argument("--srid", help="EPSG du schéma neuf (défaut 2154, ou 3942 à 3950)")
    args = cli.parse_args()
    if args.operation != "install" and args.srid is not None:
        cli.error("--srid concerne uniquement une installation neuve")
    if args.operation == "permissions" and not args.groups:
        cli.error("permissions exige --groups avec les groupes approuvés par le DBA")
    if args.operation == "install":
        body = install(args.schema, args.srid or 2154)
    elif args.operation == "upgrade-910":
        body = upgrade_910(args.schema)
    else:
        body = permissions(args.schema, args.groups)
    execute(args.database, body)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
