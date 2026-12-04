"""Administrer les logins individuels de la seule instance désignée."""
import argparse
import getpass
from datetime import datetime
import sys
import warnings
from pathlib import Path

from psycopg import sql

from production import PROFILES, Target, run, verify_hba
from model.install import identifier

ATTRIBUTES = "rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls"


def set_password(db, name, password):
    if not password or "\x00" in password:
        raise ValueError("Mot de passe vide ou invalide.")
    # Aucun secret en clair dans SQL. Le vérificateur doit aussi rester hors des logs.
    # Refuser une politique d'audit incompatible, y compris les extensions qui
    # journalisent les instructions imbriquées. Le DBA peut dédier une session.
    for setting, off in (("log_statement", "none"), ("log_min_duration_statement", "-1"),
                         ("log_min_duration_sample", "-1"), ("log_transaction_sample_rate", "0"),
                         ("pgaudit.log", "none"), ("auto_explain.log_min_duration", "-1")):
        value = db.execute("SELECT current_setting(%s,true)", (setting,)).fetchone()[0]
        if value is not None and value != off:
            raise ValueError("Journalisation de la session incompatible avec une émission de mot de passe.")
    if db.execute("SELECT current_setting('pg_stat_statements.track_utility',true)").fetchone()[0] == "on":
        db.execute("SET LOCAL pg_stat_statements.track_utility=off")
    if db.execute("SHOW log_min_error_statement").fetchone()[0] != "panic":
        db.execute("SET LOCAL log_min_error_statement=panic")
    encrypted = db.pgconn.encrypt_password(password.encode(), name.encode(), b"scram-sha-256").decode()
    db.execute(sql.SQL("ALTER ROLE {} PASSWORD {}").format(sql.Identifier(name), sql.Literal(encrypted)))


def memberships(db, name):
    return db.execute("""SELECT g.rolname,m.inherit_option,m.set_option,m.admin_option
        FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.roleid
        WHERE m.member=(SELECT oid FROM pg_roles WHERE rolname=%s)""", (name,)).fetchall()


def close_sessions(db, oid):
    # NOLOGIN est déjà validé lors d'une révocation. L'OID protège contre l'homonymie.
    results = db.execute("""SELECT pg_terminate_backend(pid,5000) FROM pg_stat_activity
        WHERE usesysid=%s AND backend_type='client backend' AND pid<>pg_backend_pid()""", (oid,)).fetchall()
    if any(not closed for closed, in results):
        raise ValueError("Coupure incomplète. Vérifier les sessions puis reprendre la révocation.")


def change(db, target, args, password):
    name = args.login
    account = sql.Identifier(name)
    identifier(name)
    if (name.lower().startswith(("pg_", "gemapi_demo_")) or
            name in (*target.groups, target.owner, db.info.user, "public", "postgres")):
        raise ValueError("Login invalide ou réservé.")
    marker = target.marker + ":user"
    previous = None
    downgrade = False
    with db.transaction():
        target.verify(db, revoking=args.operation == "revoke")
        if args.operation != "revoke":
            verify_hba(db, target)
        row = db.execute(f"""SELECT oid,rolcanlogin,shobj_description(oid,'pg_authid'),{ATTRIBUTES}
                             FROM pg_roles WHERE rolname=%s""", (name,)).fetchone()
        if args.operation == "create":
            if row:
                raise ValueError("Login déjà présent dans le cluster. Aucune reprise implicite.")
            db.execute(sql.SQL("CREATE ROLE {} NOLOGIN INHERIT CONNECTION LIMIT {}").format(
                account, sql.Literal(args.limit)))
            db.execute(sql.SQL("COMMENT ON ROLE {} IS {}").format(account, sql.Literal(marker)))
        elif not row or row[2] != marker or row[3]:
            raise ValueError("Ce rôle ne relève pas des comptes individuels de cette instance.")
        groups = memberships(db, name)
        if args.operation == "revoke":
            db.execute(sql.SQL("ALTER ROLE {} NOLOGIN PASSWORD NULL").format(account))
            for group, *_ in groups:
                if group in target.groups:
                    db.execute(sql.SQL("REVOKE {} FROM {}").format(sql.Identifier(group), account))
        else:
            if row:
                if (not row[1] or len(groups) != 1 or groups[0][0] not in target.groups or
                        groups[0][1:] != (True, False, False)):
                    raise ValueError("Compte désactivé ou appartenances incompatibles.")
                previous = groups[0][0]
                if db.execute("""SELECT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass
                        AND refobjid=%s AND classid<>'pg_auth_members'::regclass
                        AND deptype IN ('o','a','i','r'))""", (row[0],)).fetchone()[0]:
                    raise ValueError("Propriété ou privilèges directs inattendus.")
            if args.operation in ("create", "profile"):
                group = target.groups[PROFILES.index(args.profile)]
                if args.operation == "profile":
                    expected = target.groups[PROFILES.index(args.previous)]
                    if previous not in (expected, group):
                        raise ValueError("Le profil a changé depuis la demande.")
                    downgrade = PROFILES.index(args.previous) > PROFILES.index(args.profile)
                    if previous != group:
                        db.execute(sql.SQL("REVOKE {} FROM {}").format(sql.Identifier(previous), account))
                if previous != group:
                    db.execute(sql.SQL("GRANT {} TO {} WITH INHERIT TRUE, SET FALSE, ADMIN FALSE").format(
                        sql.Identifier(group), account))
                if memberships(db, name) != [(group, True, False, False)]:
                    raise ValueError("Des appartenances supplémentaires subsistent.")
            if args.operation in ("create", "rotate"):
                set_password(db, name, password)
                if args.valid_until is not None:
                    db.execute(sql.SQL("ALTER ROLE {} VALID UNTIL {}").format(
                        account, sql.Literal(args.valid_until.isoformat())))
            if args.operation == "create":
                db.execute(sql.SQL("ALTER ROLE {} LOGIN").format(account))
    if args.operation == "revoke" or downgrade:
        close_sessions(db, row[0])
        if args.operation == "revoke" and db.execute(
                "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usesysid=%s)", (row[0],)).fetchone()[0]:
            raise ValueError("Révocation validée, des sessions restent à fermer. Reprendre revoke.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", type=Path, required=True)
    ops = parser.add_subparsers(dest="operation", required=True)
    ops.add_parser("list")
    for action in ("create", "profile", "rotate", "revoke"):
        op = ops.add_parser(action)
        op.add_argument("login")
        if action in ("create", "profile"):
            op.add_argument("--profile", choices=PROFILES, required=True)
        if action == "profile":
            op.add_argument("--previous", choices=PROFILES, required=True)
        if action == "create":
            op.add_argument("--limit", type=int, required=True)
        if action in ("create", "rotate"):
            op.add_argument("--valid-until", type=datetime.fromisoformat, help="Échéance ISO 8601 avec fuseau")
            op.add_argument("--password-stdin", action="store_true", help="Lire une ligne sur un tube privé")
    args = parser.parse_args()
    target = Target.load(args.target)
    password = None
    if args.operation in ("create", "rotate"):
        if args.valid_until is not None and args.valid_until.tzinfo is None:
            parser.error("--valid-until exige un fuseau horaire.")
        if args.operation == "create" and args.limit < 1:
            parser.error("--limit doit être positif.")
        if args.password_stdin:
            if sys.stdin.isatty():
                parser.error("--password-stdin requiert une entrée privée redirigée.")
            password = sys.stdin.readline().rstrip("\r\n")
        else:
            if not sys.stdin.isatty():
                parser.error("Terminal privé ou --password-stdin requis.")
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                try:
                    password = getpass.getpass("Nouveau mot de passe PostgreSQL : ")
                    if password != getpass.getpass("Confirmation : "):
                        parser.error("Les deux saisies diffèrent.")
                except getpass.GetPassWarning:
                    parser.error("La saisie masquée est indisponible sur ce terminal.")
    with target.connect() as db:
        db.autocommit = True
        if args.operation == "list":
            target.verify(db)
            rows = db.execute("""
                SELECT u.rolname,u.rolcanlogin,u.rolconnlimit,u.rolvaliduntil::text,g.rolname
                FROM pg_roles u LEFT JOIN pg_auth_members m ON m.member=u.oid
                LEFT JOIN pg_roles g ON g.oid=m.roleid
                WHERE shobj_description(u.oid,'pg_authid')=%s ORDER BY u.rolname
            """, (target.marker + ":user",))
            for name, active, limit, expiry, group in rows:
                profile = PROFILES[target.groups.index(group)] if group in target.groups else "—"
                print(name, "LOGIN" if active else "NOLOGIN", profile, limit, expiry or "—", sep="\t")
            return
        db.execute("SELECT pg_advisory_lock(hashtextextended(%s,0))", ("gemapi:account:"+args.login,))
        change(db, target, args, password)
        print(args.operation, args.login, "OK")


if __name__ == "__main__":
    run(main)
