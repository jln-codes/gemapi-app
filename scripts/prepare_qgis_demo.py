"""Émettre un service libpq privé pour une personne sur la démonstration installée."""
import argparse
import fcntl
import json
import re
import secrets
import subprocess
import sys
from uuid import UUID

from install_demo import (PRIVATE, admin_environment, demo_env, identifier, installation_marker,
                          literal, local_pg, port, psql, scram_verifier, transaction)


def prepare(person, profile, tunnel_port):
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,20}", person):
        raise ValueError("Identifiant personnel attendu (1 à 21 lettres minuscules, chiffres ou _).")
    if not (PRIVATE / "installed").is_file() or any((PRIVATE / name).exists() for name in
            ("rolled-back", "reset.json", "kit-update.json")):
        raise ValueError("Une démonstration installée et disponible est requise.")
    settings = json.loads(demo_env.read_private(PRIVATE / "installation.json"))
    database = settings["database"]
    if not re.fullmatch(r"gemapi_demo_[a-z0-9_]{1,32}", database):
        raise ValueError("Base de démonstration attendue.")
    login = f"{database}_qgis_{person}"
    if len(login) > 63:
        raise ValueError("Identifiant personnel trop long pour cette installation.")
    group = database + "_" + profile
    marker = installation_marker(settings)
    cluster = (PRIVATE / "database-requested").read_text()
    local_file = PRIVATE / "local.json"
    local = json.loads(demo_env.read_private(local_file)) if local_file.exists() else None

    def query(statement):
        if local:
            return local_pg.sql(local, statement, database)
        return psql(database, statement, admin_environment())

    target = PRIVATE / f"{login}.conf"
    pending = PRIVATE / f"{login}.pending"
    # Persister l'identité de cette émission avant la transaction PostgreSQL.
    # Une reprise réutilise le même secret et ne reprend jamais un rôle tiers.
    existing = demo_env.read_private(target)
    if existing is not None and not pending.exists():
        raise ValueError("Émission privée incomplète pour ce login.")
    if not pending.exists():
        local_pg.persist(pending, json.dumps([secrets.token_urlsafe(32), secrets.token_hex(16)]).encode())
    password, token = json.loads(demo_env.read_private(pending))
    owner = literal(f"{marker}:qgis:{token}")
    account = identifier(login)
    profiles = ("consultation", "prestations", "patrimoine")
    expected = ", ".join(literal(database + "_" + p) for p in profiles[:profiles.index(profile) + 1])
    verify = f"""
    DO $qgis$ BEGIN
      IF current_database() <> {literal(database)} OR
         (SELECT system_identifier::text FROM pg_control_system()) <> {literal(cluster)} OR
         (SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database())
              IS DISTINCT FROM {literal(marker)}
      THEN RAISE EXCEPTION 'Destination de démonstration incompatible'; END IF;
      IF EXISTS (SELECT FROM pg_roles r WHERE pg_has_role({literal(group)},r.oid,'MEMBER')
                 AND (r.rolname NOT IN ({expected}) OR r.rolcanlogin OR r.rolsuper OR r.rolcreaterole
                      OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls))
      THEN RAISE EXCEPTION 'Profil SQL incompatible'; END IF;
      IF EXISTS (SELECT FROM pg_roles WHERE rolname={literal(login)}) THEN
        IF NOT EXISTS (SELECT FROM pg_roles r WHERE rolname={literal(login)}
            AND shobj_description(r.oid,'pg_authid')={owner} AND rolcanlogin AND rolinherit
            AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
            AND (SELECT array_agg(roleid) FROM pg_auth_members WHERE member=r.oid)
                = ARRAY[{literal(group)}::regrole::oid])
        THEN RAISE EXCEPTION 'Login existant ou profil incompatible'; END IF;
      ELSE
        IF {str(existing is not None).lower()} THEN RAISE EXCEPTION 'Login révoqué'; END IF;
        CREATE ROLE {account} LOGIN INHERIT PASSWORD {literal(scram_verifier(password))};
        GRANT {identifier(group)} TO {account};
        COMMENT ON ROLE {account} IS {owner};
      END IF;
    END $qgis$;
    """
    # Le service et le transfert SSH visent exclusivement la boucle locale du poste.
    client_port = tunnel_port or settings["db_port"]
    alias = "gemapi_" + UUID(settings["instance"]).hex
    contents = (f"[{alias}]\nhost=127.0.0.1\nport={client_port}\ndbname={database}\n"
                f"user={login}\npassword={password}\nrequire_auth=scram-sha-256\n"
                "connect_timeout=8\napplication_name=gemapi-qgis\n"
                "options=-c search_path=pg_catalog,public -c default_transaction_read_only=on\n")
    if existing is not None and existing != contents:
        raise ValueError("Un service différent existe déjà pour ce login.")
    query(transaction(verify))
    if existing is None:
        local_pg.persist(target, contents.encode())
    print(f"Service libpq privé : {target}\nProfil {profile}, login {login}, base {database}.")
    print(f"Destination PostgreSQL de l’installation : port {settings['db_port']}.")
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("personne")
    parser.add_argument("--profil", choices=("consultation", "prestations", "patrimoine"), default="patrimoine")
    parser.add_argument("--port-tunnel", type=port, help="Port de boucle locale du tunnel sur le poste QGIS")
    args = parser.parse_args()
    try:
        if PRIVATE.is_symlink() or PRIVATE.stat().st_mode & 0o077:
            raise ValueError("Répertoire privé .gemapi-demo (0700) requis.")
        with (PRIVATE / "lock").open("a") as lock:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            prepare(args.personne, args.profil, args.port_tunnel)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Préparation QGIS interrompue : {error}")


if __name__ == "__main__":
    main()
