"""Contrat du kit produit à partir des fichiers suivis de GEMAPI."""
import hashlib
import json
from pathlib import Path
import re

MANIFEST = "gemapi-distribution.json"
MODEL = "0.8.0"
MODEL_SQL = (
    "model/schema_v0.8.0.sql", "model/roles.sql", "model/territoires.sql",
    "model/territoires_roles.sql",
)
DATA_SQL = tuple(f"demo/sql/{name}.sql" for name in (
    "03_communes", "06_contour_administratif", "07_bassin_hydrographique", "11_cours_eau",
    "14_patrimoine", "15_prestations", "16_suivi",
))
PUBLIC_FILES = {"docker/compose.demo-public.yaml", "docker/caddy/Caddyfile.public"}
QGIS_FILES = {"qgis/gemapi-app.zip", "qgis/prestations_demo.qgz", "scripts/prepare_qgis_demo.py"}
HYDRO_FILES = {"TODO.md", "demo/data/cours_eau_identites.csv", "demo/data/supports_montagny.csv",
               "demo/data/prestataires_montagny.csv", "demo/data/extension_montagny.csv"}
FILES = frozenset((
    ".env.example", "LICENSE", "NOTICE", "compose.yaml", "demo/data/SOURCES.md",
    "demo/data/import_demo.py", "docs/GEMAPI-DISTRIBUTION.md", "model/install.py",
    "docker/caddy/Caddyfile", "docker/compose.demo-ca.yaml", "docker/compose.demo-gateway.yaml", "docker/compose.demo-tls-existing.yaml",
    "docker/compose.demo-socket.yaml", "docker/compose.ghcr.yaml",
    "gemapi/__init__.py", "gemapi/crs.py",
    "scripts/install-demo.sh", "scripts/install_demo.py", "scripts/local_postgres.py",
    "scripts/release_02.py", "scripts/demo_env.py", "scripts/demo_runtime.py", "scripts/demo_reset.py",
    "scripts/demo_images.py", "scripts/demo_distribution.py", "scripts/demo_update.py",
    "webapp/backend/gemapi_webapp/basemaps.toml",
    "webapp/backend/gemapi_webapp/cartographic_caches.json",
    *MODEL_SQL, *DATA_SQL, *PUBLIC_FILES, *QGIS_FILES, *HYDRO_FILES,
))
# Les kits locaux antérieurs à DEPLOY-PUBLIC-01 restent actualisables.
OPTIONAL_FILES = {"docs/GEMAPI-DISTRIBUTION.md", "scripts/release_02.py"} | PUBLIC_FILES | HYDRO_FILES
PHOTO = re.compile(r"demo/photos/[A-Za-z0-9_-]+\.jpg")


def file_digest(path):
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"Fichier de distribution absent ou lien inattendu : {path.name}.")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_manifest(manifest, registry):
    if (manifest.get("format") not in (1, 2) or manifest.get("sql_model") != MODEL
            or not re.fullmatch(r"[a-f0-9]{40}", manifest.get("revision", ""))):
        raise ValueError("Format, modèle SQL ou révision du kit incompatible.")
    images = manifest["images"]
    if set(images) != {"app", "basemap"} or any(
        not re.fullmatch(re.escape(f"{registry}/gemapi-{service}@sha256:") + r"[0-9a-f]{64}", image)
        for service, image in images.items()
    ):
        raise ValueError("Références d’images du kit incompatibles.")
    files = manifest["files"]
    required = FILES - OPTIONAL_FILES
    if manifest["format"] == 1:
        required = required - QGIS_FILES
    if not required <= files.keys() or not any(PHOTO.fullmatch(p) for p in files):
        raise ValueError("Inventaire du kit incomplet.")
    if any((path not in FILES and not PHOTO.fullmatch(path))
           or not re.fullmatch(r"[0-9a-f]{64}", digest) for path, digest in files.items()):
        raise ValueError("Inventaire ou empreinte de fichier invalide.")
    return manifest


def load(root, registry, *, verify_files=True):
    path = root / MANIFEST
    file_digest(path)
    try:
        manifest = validate_manifest(json.loads(path.read_text()), registry)
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError("Structure du manifeste de distribution invalide.") from error
    if verify_files:
        for name, digest in manifest["files"].items():
            if file_digest(root / name) != digest:
                raise ValueError(f"Empreinte invalide dans le kit : {name}.")
        photos = {str(p.relative_to(root)) for p in (root / "demo/photos").iterdir()}
        if photos != {p for p in manifest["files"] if PHOTO.fullmatch(p)}:
            raise ValueError("Le dossier des photos diffère de l’inventaire du kit.")
    return manifest


def data_fingerprint(manifest):
    return {name: digest for name, digest in manifest["files"].items()
            if name in (*MODEL_SQL, *DATA_SQL, "model/install.py", "demo/data/import_demo.py")
            or PHOTO.fullmatch(name)}
