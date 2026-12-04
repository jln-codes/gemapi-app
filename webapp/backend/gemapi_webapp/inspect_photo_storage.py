"""Inventaire local en lecture seule des originaux publiés par la webapp."""

import argparse
from pathlib import Path

import psycopg
from psycopg import sql

from .edit_media import MANAGED


def inventory(connection, schema, directory):
    query = sql.SQL(
        """
        SELECT storage_key FROM {0}.photos WHERE storage_key IS NOT NULL
        UNION SELECT photo_1 FROM {0}.prestations WHERE photo_1 IS NOT NULL
        UNION SELECT photo_2 FROM {0}.prestations WHERE photo_2 IS NOT NULL
    """
    ).format(sql.Identifier(schema))
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        references = {
            name
            for (name,) in connection.execute(query)
            if name.startswith("photos/") and MANAGED.fullmatch(name[7:])
        }
    folder = directory / "photos"
    if folder.is_symlink():
        raise ValueError("Le répertoire photos est un lien symbolique.")
    present = (
        {
            f"photos/{p.name}"
            for p in folder.iterdir()
            if MANAGED.fullmatch(p.name) and not p.is_symlink() and p.is_file()
        }
        if folder.exists()
        else set()
    )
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
