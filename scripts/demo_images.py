"""Sélectionner ensemble deux images qualifiées pour la révision du clone."""
import json
import re
import subprocess

import demo_distribution as distribution
from demo_env import read_private, replace_private

REGISTRY = "ghcr.io/jln-codes"
SOURCE = "https://github.com/jln-codes/gemapi-app"
OVERRIDE = "docker/compose.ghcr.yaml"
SERVICES = ("app", "basemap")


def select(root, private, requested):
    record = private / "images.json"
    if (root / distribution.MANIFEST).exists():
        manifest = distribution.load(root, REGISTRY)
        original = read_private(record)
        previous = json.loads(original) if original is not None else {}
        revision = manifest["revision"]
        if previous.get("revision") == revision and any(
            previous.get(service) != ref for service, ref in manifest["images"].items()
        ):
            raise ValueError("Les digests du kit diffèrent de la paire enregistrée pour cette révision.")
        pins = resolve(revision, manifest["images"])
        return persist_pair(record, private, original, previous, revision, pins) | {
            "GEMAPI_DISTRIBUTION_REVISION": revision,
        }
    if not requested and not record.exists():
        if (root / "compose.yaml").is_file() and not (root / "Dockerfile").is_file():
            raise ValueError("Manifeste du kit absent.")
        return {}
    original = read_private(record)
    previous = json.loads(original) if original is not None else {}
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    if not requested and revision != previous.get("revision"):
        raise ValueError("Le clone a changé de révision. Sélectionner la paire correspondante avec --ghcr.")
    # Les catalogues et Caddy sont montés depuis ce clone. Les scripts SQL,
    # les photos et le jeu de référence sont également consommés sur l’hôte.
    status = subprocess.check_output([
        "git", "status", "--porcelain", "--untracked-files=all", "--",
        "compose.yaml", "docker", "model", "demo", "scripts", "gemapi", "plugin/gemapi_app",
        "plugin/tools/build_plugin.py",
        "webapp/backend", ".env.example",
    ], cwd=root)
    if status:
        raise ValueError("Les fichiers de déploiement doivent correspondre à la révision Git sélectionnée.")
    refs = previous if previous.get("revision") == revision else {}
    return persist_pair(record, private, original, previous, revision, resolve(revision, refs))


def resolve(revision, refs):
    pins = {}
    for service in SERVICES:
        repo = f"{REGISTRY}/gemapi-{service}"
        locked = refs.get(service)
        if locked and not re.fullmatch(re.escape(repo) + r"@sha256:[0-9a-f]{64}", locked):
            raise ValueError("Référence d’image enregistrée invalide.")
        ref = locked or f"{repo}:sha-{revision}"
        inspect = ["docker", "image", "inspect", ref]
        if not locked or subprocess.run(inspect, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
            if subprocess.run(["docker", "pull", "--platform=linux/amd64", ref]).returncode:
                raise ValueError(f"Image indisponible : {ref}. Vérifier la publication de la paire et son accès.")
        info, = json.loads(subprocess.check_output(inspect))
        labels = info["Config"].get("Labels") or {}
        if (labels.get("org.opencontainers.image.revision") != revision
                or labels.get("org.opencontainers.image.source") != SOURCE
                or (info["Os"], info["Architecture"]) != ("linux", "amd64")):
            raise ValueError(f"Provenance, révision ou plateforme incompatible : {ref}.")
        digests = [d for d in info["RepoDigests"] if re.fullmatch(re.escape(repo) + r"@sha256:[0-9a-f]{64}", d)]
        if locked:
            if locked not in digests:
                raise ValueError(f"Empreinte inattendue pour {ref}.")
            pins[service] = locked
        elif len(digests) == 1:
            pins[service] = digests[0]
        else:
            raise ValueError(f"Empreinte de registre ambiguë pour {ref}.")
    return pins


def persist_pair(record, private, original, previous, revision, pins):
    pair = {"revision": revision, **pins}
    if pair != previous:
        replace_private(record, original, json.dumps(pair), staging=private)
    return {f"GEMAPI_{service.upper()}_IMAGE": ref for service, ref in pins.items()}
