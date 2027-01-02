"""Inventaire local en lecture seule des originaux publiés par la webapp."""

import argparse
import re
import os
import time
from pathlib import Path

import psycopg
from psycopg import sql

from .edit_media import MANAGED


def managed(key):
    # Le diagnostic couvre aussi les originaux déjà publiés dans photos/.
    if key.startswith("photos/"):
        return re.fullmatch(r"photos/[a-f0-9-]{36}-original-[a-f0-9]{64}\.(jpg|png|webp)", key)
    return key.startswith("medias/") and MANAGED.fullmatch(Path(key).name)


def bounded_storage(directory, references=None, *, limit=10000, seconds=2, inodes=None, only=None):
    """Aggregate a private tree without following links or retaining filenames.

    References supplied by the authorized SQL transaction are bounded separately.
    Hard links are counted once for the logical storage total.
    """
    if not directory:
        return {"status": "unavailable", "bytes": None}
    root = Path(directory).absolute()
    if any(part.is_symlink() for part in (root, *root.parents)) or not root.is_dir():
        return {"status": "unavailable", "bytes": None}
    deadline = time.monotonic() + seconds
    found = set()
    if inodes is None:
        inodes = set()
    count = size = visited = 0
    complete = True

    def scan(folder):
        nonlocal count, size, visited, complete
        with os.scandir(folder) as entries:
            for entry in entries:
                visited += 1
                if visited > limit or time.monotonic() >= deadline:
                    complete = False
                    return
                if only is not None and entry.name not in only:
                    continue
                if entry.is_dir(follow_symlinks=False):
                    if only is None:
                        scan(entry.path)
                    if not complete:
                        return
                elif entry.is_file(follow_symlinks=False):
                    info = entry.stat(follow_symlinks=False)
                    count += 1
                    inode = (info.st_dev, info.st_ino)
                    if inode not in inodes:
                        size += info.st_size
                        inodes.add(inode)
                    if references is not None:
                        key = Path(entry.path).relative_to(root).as_posix()
                        if key in references or managed(key):
                            found.add(key)
    try:
        scan(root)
    except (OSError, RecursionError):
        complete = False
    result = {"status": "measured" if complete else "partial", "bytes": size, "files": count}
    if references is not None:
        result.update(referenced_present=len(found & references),
                      referenced_missing=len(references - found) if complete else None,
                      managed_unmatched=sum(bool(managed(key)) for key in found - references) if complete else None)
    return result


def inventory(connection, schema, directory):
    query = sql.SQL("SELECT storage_key FROM {}.photos WHERE storage_key IS NOT NULL").format(sql.Identifier(schema))
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        references = {
            name
            for (name,) in connection.execute(query)
            if managed(name)
        }
    present = set()
    for prefix in ("medias", "photos"):
        folder = directory / prefix
        if folder.is_symlink():
            raise ValueError("Répertoire de médias non autorisé.")
        for path in folder.rglob("*"):
            if not path.is_symlink() and path.is_file():
                key = path.relative_to(directory).as_posix()
                if managed(key):
                    present.add(key)
    for name in sorted(references | present):
        yield (
            "référencé"
            if name in references and name in present
            else "fichier absent" if name in references else "à rapprocher"
        ), name


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--schema", required=True)
    parser.add_argument("--medias", type=Path, required=True)
    args = parser.parse_args()
    # libpq reçoit la destination dans son environnement privé ou un service DBA.
    with psycopg.connect(autocommit=True) as connection:
        for status, name in inventory(connection, args.schema, args.medias):
            print(status, name, sep="\t")


if __name__ == "__main__":
    main()
