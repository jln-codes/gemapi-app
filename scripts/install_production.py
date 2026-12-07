"""Installer, vérifier et démarrer une instance de production explicitement préparée par le DBA."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from uuid import UUID
from zipfile import ZipFile, ZipInfo

from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from production import ROOT, Target, run, verify_hba
from model.install import install, permissions, trusted_path
from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE


def bundle(target, postgis_schema, directory):
    """Construire le kit de l’instance pour la recette locale du couple QGZ/extension."""
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    from plugin.tools.build_plugin import validate_archive, validate_plugin, write_archive
    from plugin.tools.projet_qgis import installed_project

    alias = "gemapi_" + UUID(target.instance).hex
    project = installed_project(alias, production_srid=target.srid, schema=target.schema,
                                postgis_schema=postgis_schema)
    directory.mkdir(parents=True, exist_ok=True)
    name = f"{target.instance}-{target.srid}.zip"
    with tempfile.TemporaryDirectory(dir=directory) as work:
        staging = Path(work)
        extension = write_archive(validate_plugin(), staging / "gemapi-app.zip")
        validate_archive(extension)
        members = {"gemapi-app.zip": extension.read_bytes(), "gemapi.qgz": project,
                   "LISEZ-MOI.md": (ROOT / "plugin/README.md").read_bytes(),
                   "NOTICE": (ROOT / "NOTICE").read_bytes(),
                   "LICENSE": (ROOT / "LICENSE").read_bytes()}
        manifest = {"modele": 901, "signature": MODEL_SIGNATURE, "instance": target.instance,
                    "schema": target.schema, "srid": target.srid, "postgis": postgis_schema,
                    "service": alias, "sha256": {k: hashlib.sha256(v).hexdigest() for k,v in members.items()}}
        members["manifest.json"] = json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2).encode()
        with ZipFile(staging / name, "w") as archive:
            for filename, content in members.items():
                archive.writestr(ZipInfo(filename), content)
        digest = hashlib.sha256((staging / name).read_bytes()).hexdigest()
        os.replace(staging / name, directory / name)
    print("GEMAPI_QGIS_SHA256=" + digest)
    print("Service QGIS à configurer sur le poste :", alias)


def compose_start(args, target):
    base = ["docker", "compose", "--project-name", "gemapi-prod-" + UUID(target.instance).hex,
            "--env-file", str(args.env_file.resolve()), "-f", str(ROOT / "compose.yaml")]
    for override in args.override:
        base += ["-f", str(override.resolve())]
    config = subprocess.run([*base, "config", "--format", "json"], capture_output=True, check=True)
    services = json.loads(config.stdout)["services"]
    app = services["app"]
    env = app["environment"]
    if (env.get("AUTH_DEPLOYMENT") != "production" or env.get("AUTH_DEMO_PREFILL") != "0"
            or any(env.get(k) for k in ("AUTH_DEMO_LOGIN", "AUTH_DEMO_PASSWORD"))
            or env.get("FIELD_INSTANCE_ID") != target.instance
            or str(UUID(env["FIELD_DATA_EPOCH"])) != env["FIELD_DATA_EPOCH"]
            or env.get("DATABASE_SCHEMA") != target.schema or env.get("AUTH_READER_GROUP") != target.groups[0]):
        raise ValueError("Identité, profils ou configuration Compose de production incompatibles.")
    dsn = conninfo_to_dict(env["DATABASE_URL"])
    if (dsn.get("dbname") != target.database or dsn.get("host") != (target.web_host or target.host)
            or int(dsn.get("port","5432")) != (target.web_port or target.port)
            or set(dsn) - {"host","port","dbname","sslmode","sslrootcert","connect_timeout"}
            or not dsn["host"].startswith("/") and dsn.get("sslmode") != "verify-full"):
        raise ValueError("Destination web incompatible. Vérifier la base et TLS sans identifiants.")
    if any("gemapi-demo" in str(m) or ".env.demo" in str(m) for svc in services.values()
           for m in svc.get("volumes", [])):
        raise ValueError("Montage de démonstration interdit.")
    subprocess.run([*base, "up", "-d", "--no-build"], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True, type=Path)
    ops = parser.add_subparsers(dest="action", required=True)
    ops.add_parser("install")
    ops.add_parser("check")
    pack = ops.add_parser("qgis")
    pack.add_argument("directory", type=Path)
    start = ops.add_parser("start")
    start.add_argument("--env-file", type=Path, required=True)
    start.add_argument("--override", type=Path, action="append", default=[])
    args = parser.parse_args()
    target = Target.load(args.target)
    with target.connect() as db:
        target.verify(db, installing=args.action == "install")
        if args.action in ("install", "start", "check"):
            verify_hba(db, target)
        if args.action == "install":
            db.execute(sql.SQL("SET LOCAL ROLE {}").format(sql.Identifier(target.owner)))
            db.execute(install(target.schema, target.srid))
            db.execute(permissions(target.schema, target.groups))
            db.execute("SET LOCAL search_path=pg_catalog,pg_temp")
            db.execute(sql.SQL("COMMENT ON SCHEMA {} IS {}").format(
                sql.Identifier(target.schema), sql.Literal(target.marker + ":" + target.acl_seal(db))))
        target.verify(db)
        db.execute(trusted_path(target.schema))
        digest, _ = db.execute(MODEL_STRUCTURE, (target.schema,)).fetchone()
        if digest != MODEL_SIGNATURE:
            raise ValueError("Le schéma de production est incompatible avec le modèle 901.")
        from gemapi.crs import SCHEMA_SRIDS
        srids = db.execute(SCHEMA_SRIDS, (target.schema,)).fetchall()
        if srids != [(target.srid,)]:
            raise ValueError("Le SCR installé diffère de la fiche de production.")
        if args.action == "qgis":
            postgis_schema = db.execute("""SELECT n.nspname FROM pg_catalog.pg_extension e
                JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='postgis'""").fetchone()[0]
    if args.action == "qgis":
        bundle(target, postgis_schema, args.directory)
    if args.action == "start":
        compose_start(args, target)
    print("Production", args.action, "OK")


if __name__ == "__main__":
    run(main)
