"""Reconstruire et comparer Montagny sur deux bases neuves et un reset jetable."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from uuid import uuid4

import psycopg2
from psycopg2 import sql

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "demo/data"), str(ROOT / "scripts")]
from import_demo import DIRECTORY
from test_demo_import import check_database


@contextmanager
def private_server():
    bindir = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
    with tempfile.TemporaryDirectory(prefix="gemapi-montagny-907-") as directory:
        folder = Path(directory)
        data = folder / "data"
        subprocess.run([bindir / "initdb", "-D", data, "-U", "postgres", "-A", "trust",
                        "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
        pg_ctl = [bindir / "pg_ctl", "-D", data]
        subprocess.run([*pg_ctl, "-l", folder / "postgres.log", "-o",
                        f"-c listen_addresses='' -k '{folder}'", "-w", "start"], check=True)
        try:
            yield directory, 5432, "postgres"
        finally:
            subprocess.run([*pg_ctl, "-m", "fast", "-w", "stop"], check=True)


def backup_restore(db, env, reference, expected_media):
    """Exercer une sauvegarde SQL et fichiers coordonnée sur un jeu au repos."""
    from demo_runtime import install_photos

    restored_db = "montagny_restaure_" + uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix="gemapi-sauvegarde-907-") as directory:
        folder = Path(directory)
        snapshot, restored = folder / "media-original", folder / "media-restaure"
        snapshot.mkdir()
        restored.mkdir()
        install_photos(ROOT / "demo/photos", snapshot / "photos", seed=True)
        subprocess.run(["pg_dump", "-Fc", "-f", folder / "base.dump", db], env=env, check=True)
        with tarfile.open(folder / "media.tar", "w") as archive:
            archive.add(snapshot / "photos", arcname="photos")
        subprocess.run(["createdb", "--template=template0", restored_db], env=env, check=True)
        try:
            subprocess.run(["pg_restore", "--exit-on-error", "--single-transaction", "-d", restored_db,
                            folder / "base.dump"], env=env, check=True)
            with tarfile.open(folder / "media.tar") as archive:
                archive.extractall(restored, filter="data")
            install_photos(ROOT / "demo/photos", restored / "photos", seed=False)
            paths = [item for item in (restored / "photos").iterdir()]
            assert {str(item.relative_to(restored)): hashlib.sha256(item.read_bytes()).hexdigest()
                    for item in paths} == expected_media
            assert len({item.stat().st_ino for item in paths}) == 123
            conn = psycopg2.connect(host=env["PGHOST"], port=env["PGPORT"], user=env["PGUSER"], dbname=restored_db)
            try:
                with conn, conn.cursor() as cur:
                    cur.execute("SET search_path TO gemapi, public, pg_catalog")
                    return check_database(cur, "gemapi", reference)
            finally:
                conn.close()
        finally:
            subprocess.run(["dropdb", restored_db], env=env, check=True)


def qualify(socket, port, user, reference, output):
    from demo_reset import reset_body
    from demo_runtime import install_photos, photo_plan, verified_photos

    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    env.update(PGHOST=str(socket), PGPORT=str(port), PGUSER=user, PGCLIENTENCODING="UTF8")
    photos = verified_photos(ROOT / "demo/photos")
    assert len(photos) == 36 and sum(p.stat().st_size for p in photos) == 6_067_448
    media_proofs = []
    for _ in range(2):
        with tempfile.TemporaryDirectory(prefix="gemapi-medias-907-") as directory:
            media = Path(directory)
            plan = photo_plan(ROOT / "demo/photos")
            install_photos(ROOT / "demo/photos", media / "photos", seed=True)
            install_photos(ROOT / "demo/photos", media / "photos", seed=False)
            actual = {str(item.relative_to(media)): item for item in (media / "photos").iterdir()}
            assert actual.keys() == {key for key, source in plan.items() if source}
            assert len({item.stat().st_ino for item in actual.values()}) == 123
            media_proofs.append({key: hashlib.sha256(path.read_bytes()).hexdigest() for key, path in sorted(actual.items())})
    assert media_proofs[0] == media_proofs[1]
    proofs = {}
    for schema, extension in (("gemapi", "public"), ("Territoire d'essai", "extensions")):
        db = "montagny907_" + uuid4().hex[:12]
        subprocess.run(["createdb", "--template=template0", db], env=env, check=True)
        try:
            conn = psycopg2.connect(host=str(socket), port=port, user=user, dbname=db)
            try:
                with conn, conn.cursor() as cur:
                    if extension != "public":
                        cur.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(extension)))
                    cur.execute(sql.SQL("CREATE EXTENSION postgis SCHEMA {}").format(sql.Identifier(extension)))
                cmd = ["bash", DIRECTORY / "importer_base_neuve.sh", db, "--schema", schema]
                subprocess.run(cmd, env=env, check=True, stdout=subprocess.DEVNULL)
                rejected = subprocess.run(cmd, env=env, text=True, capture_output=True)
                assert rejected.returncode and "Base locale vide requise" in rejected.stderr
                with conn, conn.cursor() as cur:
                    cur.execute(sql.SQL("SET search_path TO {}, {}, pg_catalog").format(
                        sql.Identifier(schema), sql.Identifier(extension)))
                    proofs[schema] = check_database(cur, schema, reference)
                if schema == "gemapi":
                    proofs["restauration_pg_dump_et_medias"] = backup_restore(db, env, reference, media_proofs[0])
                    with conn, conn.cursor() as cur:
                        # Une modification commise de chaque côté (patrimoine et nomenclature).
                        cur.execute("UPDATE systemes SET commentaire='modifié pour le test'")
                        cur.execute("UPDATE types_prestations SET libelle=libelle || ' modifié'")
                    with conn, conn.cursor() as cur:
                        cur.execute(reset_body())
                    with conn, conn.cursor() as cur:
                        proofs["apres_reset"] = check_database(cur, schema, reference)
                        from demo_checks import check_captures
                        check_captures(cur)
                        conn.rollback()
            finally:
                conn.close()
        finally:
            # Ce nom aléatoire n'est enregistré qu'après un createdb réussi.
            subprocess.run(["dropdb", db], env=env, check=True)
    assert all(value == proofs["gemapi"] for value in proofs.values())
    result = {"source_comparee": str(reference) if reference else "empreintes par identité du scénario métier PostgreSQL 907",
              "tables": len(proofs["gemapi"]), "photos": [p.name for p in photos],
              "comparaisons": proofs, "orphelins": 0, "fichiers_reconstruits": media_proofs[0],
              "cles_absentes": sorted(key for key, source in plan.items() if source is None)}
    if output:
        output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    print("Deux reconstructions, un reset et une restauration identiques par ID sur les 49 tables. 36 sources et 123 copies vérifiées.")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--sqlite", type=Path, help="montagny.sqlite de référence 920 figé pour une comparaison directe")
    cli.add_argument("--rapport", type=Path, help="Détail des empreintes par table")
    cli.add_argument("--socket-jetable", type=Path, help="Socket privé d'une recette en cours")
    cli.add_argument("--port", type=int, default=5432)
    cli.add_argument("--user", default="postgres")
    args = cli.parse_args()
    if args.socket_jetable:
        if not args.socket_jetable.is_absolute() or not args.socket_jetable.is_dir():
            cli.error("Répertoire absolu d'un socket jetable attendu")
        qualify(args.socket_jetable, args.port, args.user, args.sqlite, args.rapport)
    else:
        with private_server() as (socket, port, user):
            qualify(socket, port, user, args.sqlite, args.rapport)


if __name__ == "__main__":
    main()
