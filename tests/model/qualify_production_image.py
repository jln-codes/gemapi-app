"""Contrôler les couches de l'image locale avec une sentinelle synthétique connue au build."""
import argparse
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile


def find_marker(stream, marker):
    previous = b""
    while data := stream.read(1024 * 1024):
        if marker in previous + data:
            raise ValueError("Sentinelle de remise trouvée dans une couche.")
        previous = data[-len(marker):]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image")
    parser.add_argument("sentinel_file", type=Path)
    args = parser.parse_args()
    marker = args.sentinel_file.read_bytes().strip()
    if len(marker) < 16:
        parser.error("Sentinelle synthétique trop courte.")
    names = {".pgpass", "pg_service.conf", ".pg_service.conf", "pgpass.conf", "production.env", ".env.production"}
    with tempfile.TemporaryDirectory() as work:
        path = Path(work)/"image.tar"
        subprocess.run(["docker","image","save","-o",path,args.image],check=True)
        with tarfile.open(path) as image:
            manifest, = json.load(image.extractfile("manifest.json"))
            find_marker(image.extractfile(manifest["Config"]),marker)
            for layer in manifest["Layers"]:
                with tarfile.open(fileobj=image.extractfile(layer),mode="r|*") as archive:
                    for member in archive:
                        parts = Path(member.name).parts
                        if parts and (parts[-1] in names or ".gemapi-production" in parts or ".gemapi-demo" in parts):
                            raise ValueError("Fichier privé présent dans une couche OCI.")
                        if member.isfile():
                            find_marker(archive.extractfile(member),marker)
    print(len(manifest["Layers"]), "couches OCI et configuration vérifiées.")


if __name__ == "__main__":
    main()
