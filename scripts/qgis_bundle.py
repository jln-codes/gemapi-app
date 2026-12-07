"""Préparer sur le poste SIG le kit QGIS de l’instance GEMAPI 901."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from uuid import UUID
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from gemapi.compatibility import MODEL_SIGNATURE


def bundle(instance, schema, srid, postgis_schema, directory):
    """Assembler le projet de l’instance avec l’extension et leurs empreintes."""
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    from plugin.tools.build_plugin import validate_archive, validate_plugin, write_archive
    from plugin.tools.projet_qgis import REFERENCE, installed_project

    instance = str(UUID(instance))
    alias = "gemapi_" + UUID(instance).hex
    project = installed_project(alias, production_srid=srid, schema=schema,
                                postgis_schema=postgis_schema)
    directory.mkdir(parents=True, exist_ok=True)
    name = f"{instance}-{srid}.zip"
    with tempfile.TemporaryDirectory(dir=directory) as work:
        staging = Path(work)
        extension = write_archive(validate_plugin(), staging / "gemapi-app.zip")
        validate_archive(extension)
        members = {"gemapi-app.zip": extension.read_bytes(), "gemapi.qgz": project,
                   "LISEZ-MOI.md": (ROOT / "plugin/README.md").read_bytes(),
                   "NOTICE": (ROOT / "NOTICE").read_bytes(),
                   "LICENSE": (ROOT / "LICENSE").read_bytes()}
        manifest = {"modele": 901, "signature": MODEL_SIGNATURE, "instance": instance,
                    "schema": schema, "srid": srid, "postgis": postgis_schema,
                    "service": alias,
                    "projet_reference_sha256": hashlib.sha256(REFERENCE.read_bytes()).hexdigest(),
                    "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in members.items()}}
        members["manifest.json"] = json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2).encode()
        with ZipFile(staging / name, "w") as archive:
            for filename, content in members.items():
                archive.writestr(ZipInfo(filename), content)
        digest = hashlib.sha256((staging / name).read_bytes()).hexdigest()
        os.replace(staging / name, directory / name)
    print("GEMAPI_QGIS_SHA256=" + digest)
    print("Service QGIS à configurer sur le poste :", alias)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description="Assembler le kit de Montagny 901 depuis les sources de la livraison.")
    cli.add_argument("--montagny", required=True, type=UUID, metavar="INSTANCE",
                     help="UUID FIELD_INSTANCE_ID de la démonstration installée.")
    cli.add_argument("directory", type=Path, help="Répertoire de destination.")
    args = cli.parse_args()
    bundle(str(args.montagny), "gemapi", 2154, "public", args.directory)
