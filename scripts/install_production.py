"""Installer, vérifier et démarrer une instance de production explicitement préparée par le DBA."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import UUID
from zipfile import ZipFile, ZipInfo

from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from production import ROOT, Target, run, verify_hba
from model.install import install, permissions, trusted_path


def bundle(target, directory):
    # Le générateur part uniquement du QGZ et des sources du plugin suivis.
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    sys.path.insert(0, str(ROOT / "plugin/tools"))
    from projet_qgis import installed_project
    from build_plugin import validate_plugin, write_archive, validate_archive
    alias = "gemapi_" + UUID(target.instance).hex
    project = installed_project(alias, production_srid=target.srid)
    directory.mkdir(parents=True, exist_ok=True)
    name = f"{target.instance}-{target.srid}.zip"
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        extension = write_archive(validate_plugin(), Path(staging) / "gemapi-app.zip")
        validate_archive(extension)
        output = Path(staging) / name
        with ZipFile(output, "w") as archive:
            archive.writestr(ZipInfo(extension.name), extension.read_bytes())
            archive.writestr(ZipInfo("gemapi.qgz"), project)
        output.chmod(0o644)
        os.replace(output, directory / name)
    print("GEMAPI_QGIS_SHA256=" + hashlib.sha256((directory / name).read_bytes()).hexdigest())
    print("Service QGIS à configurer sur le poste :", alias)


def compose_start(args, target):
    base = ["docker", "compose", "--project-name", "gemapi-prod-" + UUID(target.instance).hex,
            "--env-file", str(args.env_file.resolve()), "-f", str(ROOT / "compose.yaml")]
    if target.schema == "gemapi":
        base.extend(["-f", str(ROOT / "docker/compose.production.yaml")])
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
    if target.schema == "gemapi":
        folder = next((Path(m["source"]) for m in app["volumes"] if m["target"] == "/run/gemapi-qgis"
                       and m.get("read_only") and m["type"] == "bind"), None)
        if folder is None or not (folder / f"{target.instance}-{target.srid}.zip").is_file():
            raise ValueError("Archive QGIS de cette production absente.")
        archive = folder / f"{target.instance}-{target.srid}.zip"
        if hashlib.sha256(archive.read_bytes()).hexdigest() != env.get("GEMAPI_QGIS_SHA256"):
            raise ValueError("Empreinte de la distribution QGIS incompatible.")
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
        from gemapi.crs import SCHEMA_SRIDS
        srids = db.execute(SCHEMA_SRIDS, (target.schema,)).fetchall()
        if srids != [(target.srid,)]:
            raise ValueError("Le SCR installé diffère de la fiche de production.")
    if args.action == "qgis":
        if target.schema != "gemapi":
            raise ValueError("Distribution QGIS qualifiée uniquement pour le schéma gemapi.")
        bundle(target, args.directory)
    if args.action == "start":
        compose_start(args, target)
    print("Production", args.action, "OK")


if __name__ == "__main__":
    run(main)
