#!/usr/bin/env python3
"""Vérifier le contenu de l’index Git ou d’une révision, sans lire les secrets locaux."""

import argparse
import hashlib
import io
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "scripts/ressources-publiables.sha256"
WORK_DIRS = {"audits", "dist", "build", "outputs", "recettes", "work-reports", "qualification-results"}
PRIVATE_DIRS = {
    "private", "real", "professional", "professionnel", "donnees_metier", "media", "medias",
    ".ssh", "secret", "secrets", ".gemapi-demo", ".gemapi-production",
}
PRIVATE_FILES = {
    ".env", ".envrc", ".pgpass", ".pg_service.conf", "pgpass.conf", "pg_service.conf",
    ".netrc", ".pypirc", ".git-credentials",
}
RESOURCE_SUFFIXES = set("""
    .zip .tar .gz .tgz .bz2 .xz .7z .rar .whl .deb .appimage .dump .backup .qgz .qgs .qgd
    .db .db3 .sqlite .sqlite3 .gpkg .gdb .duckdb .parquet .feather .csv .geojson
    .shp .shx .dbf .prj .sbn .sbx .cpg .gml .kml .kmz .gpx .las .laz .mbtiles .pmtiles
    .jpg .jpeg .png .gif .svg .webp .bmp .tif .tiff .ico .heic .heif .pdf
    .mp4 .mov .avi .mkv .webm .mp3 .wav .ogg .flac .m4a .aac
""".split())
SECRET = re.compile(
    rb"-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----"
    rb"|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,}"
    rb"|AKIA[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{32,})\b"
)
BASELINE_RULES = {"chemin ignoré", "ressource sans approbation"}


def git(*args, root=ROOT, **kwargs):
    return subprocess.check_output(["git", "-C", str(root), *args], **kwargs)


def snapshot(revision):
    if revision:
        tree = git("rev-parse", "--verify", "--end-of-options", revision + "^{tree}").strip().decode()
        entries = git("ls-tree", "-r", "-z", tree)
    else:
        entries = git("ls-files", "--stage", "-z")
    result = {}
    for entry in filter(None, entries.split(b"\0")):
        metadata, raw_name = entry.split(b"\t", 1)
        name = os.fsdecode(raw_name)
        mode, second, third = metadata.decode("ascii").split()
        if not revision and third != "0":
            raise ValueError(f"{name!r} · conflit non résolu dans l’index")
        result[name] = (mode, third if revision else second)
    return result


def read_blobs(entries):
    oids = sorted({oid for mode, oid in entries.values() if mode in {"100644", "100755"}})
    if not oids:
        return {}
    raw = io.BytesIO(git("cat-file", "--batch", input=("\n".join(oids) + "\n").encode()))
    result = {}
    for oid in oids:
        header = raw.readline().decode().split()
        if len(header) != 3 or header[:2] != [oid, "blob"]:
            raise ValueError(f"Objet Git illisible {oid}")
        size = int(header[2])
        result[oid] = raw.read(size)
        if len(result[oid]) != size or raw.read(1) != b"\n":
            raise ValueError(f"Objet Git incomplet {oid}")
    return result


def path_rules(name):
    parts = PurePosixPath(name.casefold()).parts
    leaf = parts[-1]
    if set(parts) & WORK_DIRS:
        return "répertoire de travail ou de distribution"
    if (set(parts[:-1]) & PRIVATE_DIRS or leaf in PRIVATE_FILES
            or (leaf.startswith(".env.") and name != ".env.example")
            or leaf.endswith((".env", ".key", ".pem", ".pfx", ".p12", ".ppk", ".jks"))
            or any(marker in leaf for marker in (".local.", ".private.", ".real."))):
        return "chemin privé ou sensible"
    return None


def read_manifest(content):
    result = {}
    reason = ""
    for line in content.decode("utf-8").splitlines():
        if line.startswith("# "):
            reason = line[2:].strip()
        elif line:
            digest, sep, name = line.partition("  ")
            path = PurePosixPath(name)
            if (not sep or not re.fullmatch(r"[a-f0-9]{64}", digest) or not reason
                    or name in result or path.is_absolute() or path.as_posix() != name
                    or ".." in path.parts or re.search(r"[\\!*?\[\]\s]", name)
                    or path_rules(name) or path.suffix.casefold() not in RESOURCE_SUFFIXES):
                raise ValueError(f"{MANIFEST} · entrée non nominative, non justifiée ou invalide")
            result[name] = digest
    return result


def ignored_paths(names, ignore_files):
    # Interpréter les seules règles de la révision contrôlée, avec le moteur de Git.
    # Les règles locales, globales et les modifications non indexées sont hors analyse.
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    with tempfile.TemporaryDirectory(prefix="gemapi-content-") as work:
        root = Path(work)
        git("init", "--quiet", "--template=", root=root, env=env)
        for name, content in ignore_files.items():
            dest = root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(content)
        command = ["git", "-C", work, "check-ignore", "--no-index", "--stdin", "-z"]
        payload = b"".join(os.fsencode(name) + b"\0" for name in names)
        completed = subprocess.run(command, input=payload, stdout=subprocess.PIPE, env=env)
        if completed.returncode not in (0, 1):
            completed.check_returncode()
        return {os.fsdecode(name) for name in completed.stdout.split(b"\0") if name}


def binary(data):
    if (b"\0" in data or data.startswith((b"PK\x03\x04", b"PK\x05\x06", b"%PDF-"))
            or data[257:262] == b"ustar"):
        return True
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return True
    return False


def check(entries):
    blobs = read_blobs(entries)
    files = {path: blobs[oid] for path, (mode, oid) in entries.items() if mode in {"100644", "100755"}}
    approved = read_manifest(files.get(MANIFEST, b""))
    ignore_files = {name: data for name, data in files.items() if PurePosixPath(name).name == ".gitignore"}
    allowed_negations = {"!/" + name for name in approved}
    allowed_negations.update({"!/.env.example", "!/plugin/gemapi_app/assets/"})
    issues = set()
    if ".gitignore" not in ignore_files:
        issues.add((".gitignore", "règles d’exclusion absentes"))
    for name, data in ignore_files.items():
        for number, line in enumerate(data.decode("utf-8").splitlines(), 1):
            if line.startswith("!") and (name != ".gitignore" or line not in allowed_negations):
                issues.add((name, f"exception de versionnement non approuvée à la ligne {number}"))

    # Ne pas matérialiser de règles provenant d’un répertoire privé ou interdit.
    public_ignores = {name: data for name, data in ignore_files.items() if not path_rules(name)}
    for name in ignored_paths(entries, public_ignores):
        issues.add((name, "chemin ignoré"))
    for name in entries:
        forbidden = path_rules(name)
        if forbidden:
            issues.add((name, forbidden))
        if name not in files:
            issues.add((name, "entrée Git non ordinaire"))
            continue
        data = files[name]
        if name in approved:
            if hashlib.sha256(data).hexdigest() != approved[name]:
                issues.add((name, "empreinte de ressource approuvée différente"))
        elif PurePosixPath(name).suffix.casefold() in RESOURCE_SUFFIXES or binary(data):
            issues.add((name, "ressource sans approbation"))
        if SECRET.search(data):
            issues.add((name, "signature de secret dans le contenu"))
    for name in approved.keys() - files.keys():
        issues.add((name, "ressource approuvée absente"))
    return issues


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--revision", help="révision Git à vérifier à la place de l’index")
    parser.add_argument("--baseline", help="révision antérieure de référence pour la dette préexistante")
    args = parser.parse_args()
    try:
        entries = snapshot(args.revision)
        issues = check(entries)
        baseline = snapshot(args.baseline) if args.baseline else {}
        inherited = {(path, rule) for path, rule in issues
                     if rule in BASELINE_RULES and (path, "ressource sans approbation") in issues
                     and path in entries and entries[path] == baseline.get(path)}
        for path, rule in sorted(inherited):
            print(f"Écart préexistant · {path!r} · {rule}")
        for path, rule in sorted(issues - inherited):
            print(f"Interdit · {path!r} · {rule}", file=sys.stderr)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Contrôle impossible · {error}", file=sys.stderr)
        return 2
    if issues - inherited:
        return 1
    print(f"Contenu publiable · {len(entries)} entrées contrôlées, {len({path for path, _ in inherited})} écart(s) préexistant(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
