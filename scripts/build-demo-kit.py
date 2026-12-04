#!/usr/bin/env python3
"""Créer l'archive de distribution à partir des seuls fichiers Git autorisés."""
import argparse
import gzip
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

import demo_distribution as distribution
import demo_images


def build(root, revision, images, output):
    subprocess.run(["git", "rev-parse", "--verify", revision + "^{commit}"],
                   cwd=root, stdout=subprocess.DEVNULL, check=True)
    photos = subprocess.check_output(["git", "ls-tree", "-r", "--name-only", revision, "demo/photos"],
                                     cwd=root, text=True).splitlines()
    optional = subprocess.check_output(
        ["git", "ls-tree", "-r", "--name-only", revision, *sorted(distribution.OPTIONAL_FILES)],
        cwd=root, text=True,
    ).splitlines()
    generated = {"qgis/gemapi-app.zip", "qgis/prestations_demo.qgz"}
    names = sorted((distribution.FILES - distribution.OPTIONAL_FILES) | set(optional) | set(photos))
    manifest = {"format": 2, "revision": revision, "sql_model": distribution.MODEL,
                "images": images, "files": dict.fromkeys(names, "0" * 64)}
    distribution.validate_manifest(manifest, demo_images.REGISTRY)
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as work:
        kit = Path(work).resolve()
        with tempfile.TemporaryFile() as archive:
            subprocess.run(["git", "archive", revision, *sorted(set(names) - generated)], cwd=root, stdout=archive, check=True)
            archive.seek(0)
            with tarfile.open(fileobj=archive) as source:
                entries = {item.name for item in source if item.isfile()}
                if entries != set(names) - generated or any(not item.isdir() and not item.isfile() for item in source):
                    raise ValueError("L’archive Git ne correspond pas à la liste de distribution.")
                source.extractall(kit, filter="data")
        # Construire avec les sources ET le manifeste GPL du commit demandé.
        with tempfile.TemporaryDirectory() as worktree, tempfile.TemporaryFile() as plugin_archive:
            subprocess.run(["git", "archive", revision, "plugin/gemapi_app", "plugin/tools/build_plugin.py",
                            "demo/prestations_demo.qgz"], cwd=root, stdout=plugin_archive, check=True)
            plugin_archive.seek(0)
            with tarfile.open(fileobj=plugin_archive) as source:
                source.extractall(worktree, filter="data")
            subprocess.run([sys.executable, "plugin/tools/build_plugin.py", "--distribution", kit / "qgis"],
                           cwd=worktree, check=True)
        manifest["files"] = {name: distribution.file_digest(kit / name) for name in names}
        (kit / distribution.MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n")
        distribution.load(kit, demo_images.REGISTRY)
        prefix = f"gemapi-demo-{revision}"
        result = output / f"{prefix}.tar.gz"
        with result.open("wb") as stream, gzip.GzipFile(filename="", fileobj=stream, mode="wb", mtime=0) as zipped:
            with tarfile.open(fileobj=zipped, mode="w") as archive:
                for name in [*names, distribution.MANIFEST]:
                    info = archive.gettarinfo(str(kit / name), f"{prefix}/{name}")
                    info.uid = info.gid = info.mtime = 0
                    info.uname = info.gname = "root"
                    info.mode = 0o644
                    with (kit / name).open("rb") as source:
                        archive.addfile(info, source)
        result.with_suffix(".gz.sha256").write_text(f"{distribution.file_digest(result)}  {result.name}\n")
        print(result.name, result.stat().st_size, "octets", len(names) + 1, "fichiers")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision")
    parser.add_argument("app")
    parser.add_argument("basemap")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(Path(__file__).resolve().parents[1], args.revision,
          {"app": args.app, "basemap": args.basemap}, args.output.resolve())


if __name__ == "__main__":
    main()
