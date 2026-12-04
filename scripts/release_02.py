"""Bascule explicite de la démonstration publique b2c9146 vers le modèle 0.8.0."""
import argparse
from contextlib import contextmanager
import fcntl
import json
from pathlib import Path
import shutil
import subprocess
import sys
from uuid import uuid4

import install_demo as installer
from demo_distribution import MANIFEST, file_digest, load
from demo_env import configuration, read_private, rendered, replace_private
from import_demo import dataset
from install import identifier, install, literal, permissions, transaction

OLD_MANIFEST = "b571f06e75d70eafcd8fed73e4a52f1c79a32ff39265a3b9df2e17e5472ebfab"
OLD_SCHEMA = "release02_demo_v070"
NEW_SCHEMA = "release02_demo_v080"
PRIVATE = ".gemapi-demo"


def previous(root):
    path = root / MANIFEST
    if file_digest(path) != OLD_MANIFEST:
        raise ValueError("Le manifeste ne correspond pas au kit public b2c9146.")
    manifest = json.loads(path.read_text())
    for name, digest in manifest["files"].items():
        if file_digest(root / name) != digest:
            raise ValueError(f"Fichier distribué modifié dans la démonstration précédente : {name}")
    return manifest


@contextmanager
def locked(private):
    if private.is_symlink() or private.stat().st_mode & 0o077:
        raise ValueError("Répertoire privé de démonstration incompatible.")
    with (private / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def records(root):
    private = root / PRIVATE
    if not (private / "installed").is_file() or any((private / name).exists() for name in
            ("kit-update.json", "reset.json", "rolled-back")):
        raise ValueError("Une démonstration installée, hors maintenance, est requise.")
    settings, local = (json.loads(read_private(private / name)) for name in ("installation.json", "local.json"))
    db = settings["database"]
    if (settings.get("public_origin") != "https://gemapi.dev" or settings["env_file"] != ".env"
            or settings.get("maintenance_db") != "postgres"):
        raise ValueError("Seule la démonstration HTTPS de gemapi.dev est concernée.")
    installer.check_public_cluster(local, db)
    return settings, local


def sql_identity(root, settings, local):
    db = settings["database"]
    marker = installer.installation_marker(settings)
    cluster = (root / PRIVATE / "database-requested").read_text()
    guard = f"""
    DO $$ BEGIN
      IF current_database() <> {literal(db)}
        OR (SELECT system_identifier::text FROM pg_control_system()) <> {literal(cluster)}
        OR shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database')
            IS DISTINCT FROM {literal(marker)}
        OR shobj_description((SELECT oid FROM pg_roles WHERE rolname={literal(db+'_web')}),'pg_authid')
            IS DISTINCT FROM {literal(marker)}
      THEN RAISE EXCEPTION 'Destination de démonstration incompatible'; END IF;
    END $$;
    """
    state = installer.local_pg.sql(local, guard + """
      SELECT json_build_array(datconnlimit, current_setting('gemapi.demo_epoch',true),
        to_regnamespace('release02_demo_v070') IS NOT NULL,
        to_regclass('gemapi.equipements_mesure__desordres') IS NOT NULL)
      FROM pg_database WHERE datname=current_database();
    """, db)
    return guard, json.loads(state)


def stage(old, dest):
    source = installer.ROOT
    for a, b in ((old, dest), (source, dest), (old, source)):
        if a == b or a in b.parents or b in a.parents:
            raise ValueError("Les trois répertoires doivent être distincts et indépendants.")
    if dest.exists():
        raise ValueError("Le répertoire de préparation doit être neuf.")
    incoming = load(source, installer.demo_images.REGISTRY)
    outgoing = previous(old)
    settings, local = records(old)
    db = settings["database"]
    config = installer.runtime_config(settings, db+"_consultation", db+"_web", local)
    original, source_env, lines = configuration(old, old / ".env", config)
    _, (limit, epoch, archived, legacy) = sql_identity(old, settings, local)
    if limit == 0 or archived or not legacy or epoch not in (None, settings["epoch"]):
        raise ValueError("Le schéma actif ou sa génération diffère de la démonstration v0.7.0.")
    installer.demo_images.resolve(incoming["revision"], incoming["images"])
    # Copier également les fichiers opérateur non inventoriés. Ne jamais suivre un lien privé.
    shutil.copytree(old, dest, symlinks=True)
    for name in incoming["files"]:
        target = dest / name
        if target.resolve() != target or (target.exists() and name not in outgoing["files"]):
            raise ValueError(f"Collision avec un fichier local : {name}")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / name, target)
    for name in outgoing["files"].keys() - incoming["files"].keys():
        (dest / name).unlink()
    shutil.copyfile(source / MANIFEST, dest / MANIFEST)
    load(dest, installer.demo_images.REGISTRY)
    private = dest / PRIVATE
    new_epoch = str(uuid4())
    settings.setdefault("marker_epoch", settings["epoch"])
    state = dict(old=settings["epoch"], new=new_epoch, limit=limit, sql_epoch=epoch, revision=incoming["revision"])
    settings["epoch"] = new_epoch
    env = dest / ".env"
    replace_private(env, original, rendered(source_env, lines, {"FIELD_DATA_EPOCH": "'" + new_epoch + "'"}), staging=private)
    path = private / "installation.json"
    replace_private(path, read_private(path), json.dumps(settings), staging=private)
    installer.local_pg.persist(private / "release02.json", json.dumps(state).encode(), staging=private)
    print("Kit préparé. La reconstruction SQL demande une commande distincte.")


def switch(root, rollback, confirm):
    settings, local = records(root)
    db = settings["database"]
    if confirm != db:
        raise ValueError("Confirmer le nom exact de la base de démonstration.")
    state = json.loads(read_private(root / PRIVATE / "release02.json"))
    if (load(root, installer.demo_images.REGISTRY)["revision"] != state["revision"]
            or state["new"] != settings["epoch"]):
        raise ValueError("La préparation et la distribution ne correspondent pas.")
    guard, (limit, epoch, archived, legacy) = sql_identity(root, settings, local)
    if limit not in (0, state["limit"]) or state["limit"] == 0:
        raise ValueError("Limite de connexions incompatible.")
    if archived == legacy or epoch != (state["new"] if archived else state["sql_epoch"]):
        raise ValueError("État SQL incompatible avec la préparation.")
    groups = tuple(db + "_" + suffix for suffix in ("consultation", "prestations", "patrimoine"))
    reader = identifier(groups[0])
    def query(statement):
        return installer.local_pg.sql(local, statement, db)
    def connections(count):
        query(transaction(guard + f"ALTER DATABASE {identifier(db)} CONNECTION LIMIT {int(count)};"))
    if archived == rollback:
        archive = NEW_SCHEMA if rollback else OLD_SCHEMA
        # Le droit d'entrée du seul groupe lecteur sera rétabli au retour arrière.
        body = f"""
        DO $$ BEGIN
          IF NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='gemapi' AND nspowner=current_user::regrole)
             OR to_regnamespace('release02_demo_v080') IS NOT NULL
             OR EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database()
                     AND pid<>pg_backend_pid() AND backend_type='client backend')
             OR EXISTS (SELECT FROM pg_prepared_xacts WHERE database=current_database())
             OR EXISTS (SELECT FROM pg_namespace n,
                 LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
                 WHERE n.nspname='gemapi' AND n.nspowner<>a.grantee AND
                   (a.grantee<>{literal(groups[0])}::regrole OR a.privilege_type<>'USAGE' OR a.is_grantable))
          THEN RAISE EXCEPTION 'Fermer les sessions ou vérifier les droits du schéma'; END IF;
        END $$;
        ALTER SCHEMA gemapi RENAME TO {archive};
        REVOKE USAGE ON SCHEMA {archive} FROM {reader};
        """
        if rollback:
            body += f"ALTER SCHEMA {OLD_SCHEMA} RENAME TO gemapi; GRANT USAGE ON SCHEMA gemapi TO {reader};"
            epoch_sql = "RESET gemapi.demo_epoch" if state["sql_epoch"] is None else (
                "SET gemapi.demo_epoch = " + literal(state["sql_epoch"]))
        else:
            body += install("gemapi", 2154) + dataset("gemapi") + permissions("gemapi", groups)
            epoch_sql = "SET gemapi.demo_epoch = " + literal(state["new"])
        connections(0)
        try:
            query(transaction(guard + "SET LOCAL lock_timeout='10s';" + body +
                              f"ALTER DATABASE {identifier(db)} {epoch_sql};"))
        finally:
            connections(state["limit"])
    elif limit == 0:
        connections(state["limit"])
    print("Schéma v0.7.0 actif." if rollback else "Schéma v0.8.0 actif.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    prepare = sub.add_parser("preparer")
    prepare.add_argument("ancienne", type=Path)
    prepare.add_argument("destination", type=Path)
    for action in ("reconstruire", "retablir"):
        sub.add_parser(action).add_argument("--confirmer-base", required=True)
    args = parser.parse_args()
    root = args.ancienne.resolve(strict=True) if args.action == "preparer" else installer.ROOT
    with locked(root / PRIVATE):
        if args.action == "preparer":
            stage(root, args.destination.resolve())
        else:
            switch(root, args.action == "retablir", args.confirmer_base)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError:
        sys.exit("Opération interrompue par un contrôle système ou PostgreSQL.")
    except (ValueError, OSError) as error:
        sys.exit(f"Opération interrompue : {error}")
