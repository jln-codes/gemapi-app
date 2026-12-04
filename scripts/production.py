"""Contrôles communs au poste de maintenance PostgreSQL 16+ de production."""
from dataclasses import dataclass
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import sys
import tomllib
from uuid import UUID

import psycopg

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from model.install import identifier
from gemapi.crs import qualified_business_crs

PROFILES = ("consultation", "prestations", "patrimoine")


@dataclass(frozen=True)
class Target:
    instance: str
    host: str
    port: int
    database: str
    schema: str
    owner: str
    groups: tuple
    srid: int
    web_host: str = ""
    web_port: int | None = None

    @property
    def marker(self):
        return "gemapi:production:" + self.instance

    @classmethod
    def load(cls, path):
        with path.open("rb") as stream:
            config = tomllib.load(stream)
        if config.pop("mode", None) != "production":
            raise ValueError("Une fiche de production explicite est requise.")
        if os.getenv("AUTH_DEPLOYMENT", "production") != "production" or any(
            os.getenv(k) for k in ("AUTH_DEMO_LOGIN", "AUTH_DEMO_PASSWORD")
        ) or os.getenv("AUTH_DEMO_PREFILL", "0") != "0":
            raise ValueError("Configuration de démonstration incompatible.")
        config["instance"] = str(UUID(config["instance"]))
        config["groups"] = tuple(config["groups"])
        target = cls(**config)
        if not target.host or "," in target.host or not 1 <= target.port <= 65535:
            raise ValueError("Une seule destination PostgreSQL explicite est requise.")
        if len(target.groups) != 3 or len(set((*target.groups, target.owner))) != 4:
            raise ValueError("Un propriétaire et trois groupes distincts sont requis.")
        if "=" in target.database or "://" in target.database or target.schema == "$user":
            raise ValueError("Nom de base ou de schéma incompatible.")
        for name in (target.database, target.schema, target.owner, *target.groups):
            identifier(name)
            if name.lower().startswith(("pg_", "gemapi_demo_")):
                raise ValueError("Nom réservé ou de démonstration.")
        qualified_business_crs(target.srid)
        return target

    def connect(self):
        if any(os.getenv(k) for k in ("PGSERVICE", "PGHOSTADDR", "PGOPTIONS", "PGPASSWORD")):
            raise ValueError("Utiliser PGUSER et un fichier privé PGPASSFILE pour la maintenance.")
        options = {} if self.host.startswith("/") else {"require_auth": "scram-sha-256"}
        return psycopg.connect(host=self.host, port=self.port, dbname=self.database,
                               sslmode="verify-full", gssencmode="disable", connect_timeout=8,
                               options="-c search_path=pg_catalog,pg_temp -c standard_conforming_strings=on -c lock_timeout=5000",
                               application_name="gemapi-maintenance", **options)

    def acl_seal(self, db):
        """Empreinte des concessions du modèle installé, indépendante des OID après restauration."""
        rows = db.execute("""
            WITH objects(kind,name,owner,acl) AS (
                SELECT 'schema',nspname,nspowner,nspacl FROM pg_namespace WHERE nspname=%(schema)s
                UNION ALL SELECT 'relation',relname,relowner,relacl FROM pg_class
                    WHERE relnamespace=to_regnamespace(quote_ident(%(schema)s))
                UNION ALL SELECT 'column',c.relname||'.'||a.attname,c.relowner,a.attacl
                    FROM pg_class c JOIN pg_attribute a ON c.oid=a.attrelid
                    WHERE c.relnamespace=to_regnamespace(quote_ident(%(schema)s)) AND a.attacl IS NOT NULL
                UNION ALL SELECT 'function',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
                    p.proowner,p.proacl FROM pg_proc p WHERE p.pronamespace=to_regnamespace(quote_ident(%(schema)s))
            ) SELECT kind,name,pg_get_userbyid(owner),pg_get_userbyid(a.grantor),
                    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
                    a.privilege_type,a.is_grantable
              FROM objects LEFT JOIN LATERAL aclexplode(acl) a ON true
            """, {"schema": self.schema}).fetchall()
        records = sorted(json.dumps(row, ensure_ascii=True) for row in rows)
        return hashlib.sha256(("\n".join((self.instance, self.database, self.schema, self.owner, *self.groups, *records))).encode()).hexdigest()

    def verify(self, db, *, installing=False, revoking=False):
        # Le marqueur du propriétaire est préparé hors sauvegarde de la base par le DBA.
        row = db.execute("""
            SELECT current_database(), shobj_description(d.oid,'pg_database'),
                   shobj_description(r.oid,'pg_authid'), obj_description(n.oid,'pg_namespace'),
                   n.nspowner=r.oid, r.rolcanlogin OR r.rolsuper OR r.rolcreaterole OR r.rolcreatedb
                     OR r.rolreplication OR r.rolbypassrls
            FROM pg_database d, pg_roles r, pg_namespace n
            WHERE d.datname=current_database() AND r.rolname=%s AND n.nspname=%s
        """, (self.owner, self.schema)).fetchone()
        if (not row or row[0] != self.database or (row[1] or "").startswith("gemapi:montagny:")
                or row[2] != self.marker or not row[4] or row[5]
                or (row[3] is not None if installing else
                    not (row[3] or "").startswith(self.marker + ":"))):
            raise ValueError("Destination, propriétaire ou marqueur de production incompatible.")
        if revoking:
            return
        if not installing and row[3] != self.marker + ":" + self.acl_seal(db):
            raise ValueError("Empreinte des propriétaires ou permissions restaurées incompatible.")
        if installing and db.execute("""SELECT EXISTS (SELECT FROM pg_default_acl
                WHERE defaclrole=quote_ident(%s)::regrole AND defaclnamespace IN (0,to_regnamespace(quote_ident(%s))))""",
                                     (self.owner,self.schema)).fetchone()[0]:
            raise ValueError("Examiner les privilèges par défaut du propriétaire avant installation.")
        group_refs = [identifier(name) for name in self.groups]
        for index, group in enumerate(self.groups):
            roles = db.execute("""
                SELECT r.rolname, r.rolcanlogin OR r.rolsuper OR r.rolcreaterole OR r.rolcreatedb
                       OR r.rolreplication OR r.rolbypassrls, pg_has_role(g.oid,r.oid,'USAGE')
                FROM pg_roles g JOIN pg_roles r ON pg_has_role(g.oid,r.oid,'MEMBER')
                WHERE g.rolname=%s
            """, (group,)).fetchall()
            if {r[0] for r in roles} != set(self.groups[:index+1]) or any(r[1] or not r[2] for r in roles):
                raise ValueError("Hiérarchie des trois profils incompatible.")
        if db.execute("""SELECT EXISTS (SELECT FROM pg_auth_members WHERE
                member=ANY(%s::regrole[]) AND admin_option)""", (group_refs,)).fetchone()[0]:
            raise ValueError("Un profil peut administrer une appartenance.")
        marker = self.marker + ":user"
        strangers = db.execute("""
            SELECT EXISTS (SELECT FROM pg_roles u WHERE u.rolcanlogin AND NOT u.rolsuper AND
                ((starts_with(u.rolname,'gemapi_demo_') OR
                  shobj_description(u.oid,'pg_authid') LIKE 'gemapi:montagny:%%')
                  AND has_database_privilege(u.oid,current_database(),'CONNECT')
                 OR EXISTS (SELECT FROM unnest(%s::regrole[]) g
                            WHERE pg_has_role(u.oid,g,'USAGE') OR pg_has_role(u.oid,g,'SET'))
                    AND shobj_description(u.oid,'pg_authid') IS DISTINCT FROM %s))
        """, (group_refs, marker)).fetchone()[0]
        if strangers:
            raise ValueError("Login de démonstration ou membre non habilité dans les accès de production.")
        if db.execute("""SELECT EXISTS (SELECT FROM pg_roles u
                WHERE shobj_description(u.oid,'pg_authid')=%s AND (
                  u.rolsuper OR u.rolcreaterole OR u.rolcreatedb OR u.rolreplication OR u.rolbypassrls OR
                  (SELECT count(*) FROM pg_auth_members m WHERE m.member=u.oid) <> u.rolcanlogin::int OR
                  EXISTS (SELECT FROM pg_auth_members m WHERE m.member=u.oid AND
                      (m.roleid<>ALL(%s::regrole[]) OR m.admin_option OR m.set_option OR NOT m.inherit_option)) OR
                  EXISTS (SELECT FROM pg_shdepend d WHERE d.refclassid='pg_authid'::regclass
                    AND d.refobjid=u.oid AND d.classid<>'pg_auth_members'::regclass
                    AND d.deptype IN ('o','a','i','r'))))""", (marker,group_refs)).fetchone()[0]:
            raise ValueError("Un compte individuel porte des droits ou des appartenances inattendus.")
        if db.execute("""SELECT EXISTS (
                SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE n.nspname<>%s AND n.nspname<>'information_schema' AND NOT starts_with(n.nspname,'pg_')
                    AND c.relkind IN ('r','p','v','m','f') AND has_schema_privilege(%s,n.oid,'USAGE')
                    AND has_table_privilege(%s,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
                    AND NOT EXISTS (SELECT FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
                        WHERE d.classid='pg_class'::regclass AND d.objid=c.oid
                            AND d.refclassid='pg_extension'::regclass AND d.deptype='e' AND e.extname='postgis'))
                OR EXISTS (SELECT FROM pg_shdepend d WHERE d.refclassid='pg_authid'::regclass
                    AND d.refobjid=ANY(%s::regrole[]) AND d.dbid<>0
                    AND d.dbid<>(SELECT oid FROM pg_database WHERE datname=current_database()))""",
                      (self.schema,self.groups[2],self.groups[2],group_refs)).fetchone()[0]:
            raise ValueError("Accès à un autre schéma ou réemploi des profils dans une autre base.")
        if db.execute("""SELECT EXISTS (SELECT FROM pg_namespace n,
                    LATERAL aclexplode(n.nspacl) a WHERE n.nspname=%s
                    AND a.grantee NOT IN (n.nspowner,quote_ident(%s)::regrole::oid))
                OR has_database_privilege(%s,current_database(),'CREATE')
                OR NOT has_database_privilege(%s,current_database(),'CONNECT')""",
                      (self.schema, self.groups[0], self.groups[2], self.groups[0])).fetchone()[0]:
            raise ValueError("ACL de la base ou du schéma incompatible avec la production.")


def verify_hba(db, target):
    """Le bloc dédié précède les règles générales. Des règles DBA nominatives sont admises."""
    reader = "+" + target.groups[0]
    allowed = False
    denied = set()
    admins = {name for name, in db.execute("SELECT rolname FROM pg_roles WHERE rolsuper OR rolcreaterole")}
    for kind, databases, users, address, mask, method, error in db.execute("""
            SELECT type,database,user_name,address,netmask,auth_method,error FROM pg_hba_file_rules
            ORDER BY rule_number NULLS FIRST"""):
        if error:
            raise ValueError("Erreur PostgreSQL dans le HBA.")
        if users and all(name in admins or name == db.info.user for name in users):
            continue
        if users == [reader] and databases == ["all"] and method == "reject" and (
                kind == "local" or kind == "host" and address == "all"):
            denied.add(kind)
        elif users == [reader] and databases == [target.database] and method == "scram-sha-256" and (
                kind == "local" and kind not in denied or
                kind == "hostssl" and "host" not in denied and mask and int(ipaddress.ip_address(mask))):
            allowed = True
        else:
            break
        if allowed and denied == {"host", "local"}:
            break
    if not allowed or denied != {"host", "local"}:
        raise ValueError("Le bloc HBA SCRAM et ses refus TCP/socket doivent précéder les règles générales.")
    if db.execute("""SELECT EXISTS (SELECT FROM pg_hba_file_rules WHERE error IS NOT NULL OR
                     (pg_stat_file(file_name)).modification > pg_conf_load_time())""").fetchone()[0]:
        raise ValueError("Corriger et recharger le HBA avant de poursuivre.")


def run(main):
    try:
        main()
    except psycopg.Error as error:
        # Les erreurs SQL de maintenance peuvent inclure le texte d'un ALTER ROLE.
        sys.exit(f"Maintenance PostgreSQL interrompue (SQLSTATE {error.sqlstate or 'connexion'}).")
    except (ValueError, KeyError, TypeError, OSError) as error:
        sys.exit(str(error))
