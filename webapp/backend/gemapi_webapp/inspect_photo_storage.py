"""Inventaire local en lecture seule des originaux publiés par la webapp."""

import argparse
import re
from pathlib import Path

import psycopg
from psycopg import sql

from .edit_media import MANAGED


def managed(key):
    # Le diagnostic couvre aussi les originaux déjà publiés dans photos/.
    if key.startswith("photos/"):
        return re.fullmatch(r"photos/[a-f0-9-]{36}-original-[a-f0-9]{64}\.(jpg|png|webp)", key)
    return key.startswith("medias/") and MANAGED.fullmatch(Path(key).name)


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
