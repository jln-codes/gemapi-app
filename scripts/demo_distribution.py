"""Contrat du kit produit à partir des fichiers suivis de GEMAPI."""
import hashlib
import json
from pathlib import Path
import re

from demo_runtime import PHOTO_COUNT, photo_plan

MANIFEST = "gemapi-distribution.json"
MODEL = "0.9.11"
MODEL_SQL = (
    f"model/schema_v{MODEL}.sql", "model/roles.sql", "model/references.sql",
    "model/web_sync.sql", "model/web_sync_roles.sql",
    "model/territoires_roles.sql",
)
DATA_SQL = tuple(f"demo/sql/{name}.sql" for name in (
    "03_communes", "06_contour_administratif", "07_bassin_hydrographique", "11_cours_eau",
    "14_patrimoine", "15_prestations", "16_suivi",
))
PUBLIC_FILES = {"docker/compose.demo-public.yaml", "docker/caddy/Caddyfile.public"}
PROXY_FILES = {"scripts/proxy.py", "docker/compose.proxy.yaml", "docker/caddy/Caddyfile.proxy"}
MONTAGNY_PHOTOS = "demo/data/photos_montagny.json"
MONTAGNY_COMPLEMENT = "demo/data/montagny-02.json"
DEMO_IMPORTER = "demo/data/import_demo.py"
DATA_FILES = {"demo/data/reconstruction-901.json", MONTAGNY_PHOTOS, MONTAGNY_COMPLEMENT}
# Le kit format 2 publié avant Montagny 02 a un inventaire distinct. Seul
# l'importeur historique identifié permet l'absence du complément.
LEGACY_IMPORTER_SHA256 = "42ff3738a133c7f589f0a0a154804f9d86744da47f67939942465d05849f7414"
FILES = frozenset((
    ".env.example", "LICENSE", "NOTICE", "compose.yaml", "demo/data/SOURCES.md",
    DEMO_IMPORTER, "docs/GEMAPI-DISTRIBUTION.md", "model/install.py",
    "docker/caddy/Caddyfile", "docker/compose.demo-ca.yaml", "docker/compose.demo-gateway.yaml", "docker/compose.demo-tls-existing.yaml",
    "docker/compose.demo-socket.yaml", "docker/compose.demo-qgis.yaml", "docker/compose.ghcr.yaml",
    "gemapi/__init__.py", "gemapi/crs.py", "gemapi/compatibility.py",
    "scripts/install-demo.sh", "scripts/install_demo.py", "scripts/local_postgres.py", "scripts/prepare_qgis_demo.py",
    "scripts/demo_env.py", "scripts/demo_runtime.py", "scripts/demo_reset.py",
    "scripts/demo_images.py", "scripts/demo_distribution.py", "scripts/demo_update.py",
    "webapp/backend/gemapi_webapp/basemaps.toml",
    "webapp/backend/gemapi_webapp/cartographic_caches.json",
    *DATA_FILES, *MODEL_SQL, *DATA_SQL, *PUBLIC_FILES,
))
PHOTO = re.compile(r"demo/photos/[A-Za-z0-9_-]+\.jpg")


def file_digest(path):
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"Fichier de distribution absent ou lien inattendu : {path.name}.")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_manifest(manifest, registry):
    if (manifest.get("format") != 2 or manifest.get("sql_model") != MODEL
            or not re.fullmatch(r"[a-f0-9]{40}", manifest.get("revision", ""))):
        raise ValueError("Format, modèle SQL ou révision du kit incompatible.")
    images = manifest["images"]
    if set(images) != {"app", "basemap"} or any(
        not re.fullmatch(re.escape(f"{registry}/gemapi-{service}@sha256:") + r"[0-9a-f]{64}", image)
        for service, image in images.items()
    ):
        raise ValueError("Références d’images du kit incompatibles.")
    files = manifest["files"]
    required = FILES
    if files.get(DEMO_IMPORTER) == LEGACY_IMPORTER_SHA256:
        if MONTAGNY_COMPLEMENT in files:
            raise ValueError("Le complément Montagny ne correspond pas à l’importeur historique.")
        required = FILES - {MONTAGNY_COMPLEMENT}
    if not required <= files.keys() or sum(bool(PHOTO.fullmatch(p)) for p in files) != PHOTO_COUNT:
        raise ValueError("Inventaire du kit incomplet.")
    if PROXY_FILES.intersection(files) and not PROXY_FILES.issubset(files):
        raise ValueError("Support du proxy externe incomplet.")
    if any((path not in FILES and path not in PROXY_FILES and not PHOTO.fullmatch(path))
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
        photo_plan(root / "demo/photos")
    return manifest


def model_files(manifest):
    return {name: manifest["files"][name] for name in (*MODEL_SQL, "model/install.py")}


def media_fixture(manifest):
    return {name: digest for name, digest in manifest["files"].items()
            if name == MONTAGNY_PHOTOS or PHOTO.fullmatch(name)}
