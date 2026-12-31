"""Installer explicitement la démonstration GEMAPI sur PostgreSQL indépendant."""
import argparse
import base64
from contextlib import contextmanager
import fcntl
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import subprocess
import sys
from tempfile import NamedTemporaryFile
from uuid import UUID, uuid4

import demo_distribution
import demo_env
import demo_images
import demo_update
import proxy
import local_postgres as local_pg
from demo_runtime import photo_plan, verify_http

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".gemapi-demo"
PHOTOS = ROOT / "demo/photos"
sys.path.insert(0, str(ROOT / "demo/data"))
from import_demo import check_media_sql, demo, execute, literal
from install import identifier, permissions, transaction


def publish(path, content, mode=0o600):
    local_pg.persist(path, content, mode=mode, staging=PRIVATE)


def ca_bundle(path):
    data = Path(path).read_bytes()
    certificates = rb"-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----"
    if re.sub(certificates, b"", data).strip():
        raise ValueError("Le fichier CA doit contenir exclusivement des certificats PEM publics.")
    ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT).load_verify_locations(cadata=data.decode("ascii"))
    return data


def load_settings(args):
    path = PRIVATE / "installation.json"
    if path.exists():
        settings = json.loads(path.read_text())
        for name, value in vars(args).items():
            if name != "ca" and value is not None and settings.get(name) != value:
                raise ValueError(f"Le réglage {name} diffère de celui de l’installation existante.")
        if args.ca and ca_bundle(args.ca) != (PRIVATE / "ca.pem").read_bytes():
            raise ValueError("La CA diffère de celle de l’installation existante.")
    else:
        settings = {
            "database": "gemapi_demo_montagny", "db_host": "host.docker.internal",
            "db_port": 5432, "web_port": 8080, "env_file": ".env",
            "maintenance_db": "postgres",
        }
        settings.update((key, value) for key, value in vars(args).items() if key != "ca" and value is not None)
        demo_env.configuration(ROOT, ROOT / settings["env_file"])
        if not re.fullmatch(r"gemapi_demo_[a-z0-9_]{1,32}", settings["database"]):
            raise ValueError("Utiliser un nom de base dédié commençant par gemapi_demo_.")
        if not re.fullmatch(r"[a-zA-Z0-9_.:-]+", settings["db_host"]):
            raise ValueError("Utiliser un nom TLS ou une adresse IP unique pour PostgreSQL.")
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]{0,62}", settings["maintenance_db"]) or (
            settings["maintenance_db"] == settings["database"]
        ):
            raise ValueError("Fournir le nom d’une base de maintenance distincte.")
        ca = ca_bundle(args.ca) if args.ca else None
        if ca is not None and not (PRIVATE / "ca.pem").exists():
            publish(PRIVATE / "ca.pem", ca, mode=0o644)
        if ca != ((PRIVATE / "ca.pem").read_bytes() if (PRIVATE / "ca.pem").exists() else None):
            raise ValueError("Reprendre l’installation avec le même fichier CA.")
        settings.update(instance=str(uuid4()), epoch=str(uuid4()), password=secrets.token_urlsafe(24),
                        ca_hash=hashlib.sha256(ca).hexdigest() if ca else None)
        publish(path, json.dumps(settings).encode())
    if settings["ca_hash"] and hashlib.sha256((PRIVATE / "ca.pem").read_bytes()).hexdigest() != settings["ca_hash"]:
        raise ValueError("Le certificat de confiance copié a changé.")
    return settings


def runtime_config(settings, reader, login, local=None):
    origin = settings.get("public_origin") or f"http://127.0.0.1:{settings['web_port']}"
    ca = "/run/gemapi-demo/ca.pem" if settings["ca_hash"] else "/etc/ssl/certs/ca-certificates.crt"
    files = "compose.yaml:docker/compose.demo-qgis.yaml"
    extra = {}
    if settings.get("public_origin"):
        files += ":docker/compose.demo-public.yaml"
        if settings.get("tls_project"):
            files += ":docker/compose.demo-tls-existing.yaml"
            extra["GEMAPI_TLS_PROJECT"] = settings["tls_project"]
    if settings["ca_hash"]:
        files += ":docker/compose.demo-ca.yaml"
    host = settings["db_host"]
    project = settings["database"].replace("_", "-") + "-" + settings["instance"][:8]
    if local:
        project = local["project"]
        if local["transport"] == "socket":
            files += ":docker/compose.demo-socket.yaml"
            extra["GEMAPI_PG_SOCKET"] = local["socket"]
            host = "/run/gemapi-pg"
        elif not local["desktop"]:
            files += ":docker/compose.demo-gateway.yaml"
    return {
        **extra,
        "COMPOSE_FILE": files,
        "COMPOSE_PROJECT_NAME": project,
        "GEMAPI_PORT": str(settings["web_port"]), "AUTH_ORIGIN": origin,
        "DATABASE_URL": (
            f"host={host} port={settings['db_port']} dbname={settings['database']} "
            f"sslmode=verify-full sslrootcert={ca}"
        ),
        "DATABASE_SCHEMA": "gemapi", "AUTH_READER_GROUP": reader,
        "AUTH_DEPLOYMENT": "demo", "AUTH_DEMO_PREFILL": "1",
        "AUTH_DEMO_LOGIN": login, "AUTH_DEMO_PASSWORD": settings["password"],
        "FIELD_INSTANCE_ID": settings["instance"], "FIELD_DATA_EPOCH": settings["epoch"],
    }


def admin_environment():
    env = {key: value for key, value in os.environ.items() if not key.startswith(("PG", "PSQL"))}
    for key in ("PGHOST", "PGPORT", "PGUSER", "PGPASSFILE", "PGSSLROOTCERT", "PGSSLCERT", "PGSSLKEY"):
        if os.getenv(key):
            env[key] = os.environ[key]
    env.setdefault("PGHOST", "/var/run/postgresql")
    env.setdefault("PGUSER", "postgres")
    env.setdefault("PGPORT", "5432")
    if "," in env["PGHOST"]:
        raise ValueError("PGHOST doit désigner une seule destination d’administration.")
    env.update(PGSSLMODE="verify-full", PGGSSENCMODE="disable", PGCONNECT_TIMEOUT="10",
               PGOPTIONS="-c search_path=pg_catalog,pg_temp -c standard_conforming_strings=on")
    if not env["PGHOST"].startswith("/"):
        env["PGREQUIREAUTH"] = "scram-sha-256"
    return env


def psql(database, statement, env):
    result = subprocess.run(
        ["psql", "-XqAtw", "-v", "ON_ERROR_STOP=1", "--dbname", database],
        input=statement + "\n", text=True, env=env, stdout=subprocess.PIPE, check=True,
    )
    return result.stdout.strip()


def check_hba(query, database, login, *, unix=False):
    rules, pending_changes = json.loads(query("""
        SELECT json_build_array(
            json_agg(json_build_array(type, database, user_name, address, netmask, auth_method)
                     ORDER BY rule_number),
            coalesce(bool_or(error IS NOT NULL OR (pg_stat_file(file_name)).modification > pg_conf_load_time()), true)
        ) FROM pg_hba_file_rules;
    """))
    if pending_changes:
        raise ValueError("Faire relire un pg_hba.conf valide par PostgreSQL avant l’installation.")
    relevant = [rule for rule in rules if any(
        user in (login, "all") or user.startswith(("+", "/", "@")) for user in rule[2]
    )]
    host_deny = ["host", ["all"], [login], "all", None, "reject"]
    local_deny = ["local", ["all"], [login], None, None, "reject"]
    allowed = 0
    for kind, databases, users, _, netmask, auth in relevant:
        if unix:
            if [kind, databases, users, auth] == ["local", [database], [login], "scram-sha-256"]:
                allowed += 1
                continue
            break
        if (kind, databases, users, auth) != ("hostssl", [database], [login], "scram-sha-256"):
            break
        if netmask is None or not int(ipaddress.ip_address(netmask)):
            break
        allowed += 1
    if not allowed or len(relevant) < allowed + 2 or (
        host_deny not in relevant[allowed:allowed + 2] or local_deny not in relevant[allowed:allowed + 2]
    ):
        raise ValueError("Isoler le login public avec les règles HBA documentées pour la base de démonstration, avant les règles générales.")


def scram_verifier(password):
    # Le mot de passe généré est ASCII. Seul le vérificateur transite dans le SQL.
    salt = secrets.token_bytes(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("ascii"), salt, 4096)
    client = hmac.digest(key, b"Client Key", "sha256")
    stored, server = hashlib.sha256(client).digest(), hmac.digest(key, b"Server Key", "sha256")
    salt, stored, server = [base64.b64encode(value).decode("ascii") for value in (salt, stored, server)]
    return f"SCRAM-SHA-256$4096:{salt}${stored}:{server}"


def install_sql(settings, groups, login, marker, local=None):
    database = settings["database"]
    db_name = identifier(database)
    env = None if local else admin_environment()

    def query(statement):
        if local:
            return local_pg.sql(local, statement, settings["maintenance_db"])
        return psql(settings["maintenance_db"], statement, env)

    unix = bool(local and local["transport"] == "socket")
    tls_prerequisite = "true" if unix else "current_setting('ssl')::boolean"
    prerequisites = query(f"""
        SELECT current_setting('server_version_num')::int >= 160000
            AND {tls_prerequisite}
            AND current_setting('is_superuser')::boolean
            AND NOT pg_is_in_recovery()
            AND EXISTS (SELECT FROM pg_available_extensions WHERE name='postgis'
              AND string_to_array(substring(default_version FROM '^[0-9]+[.][0-9]+'),'.')::int[]
                  >= ARRAY[3,3]);
    """)
    if prerequisites != "t":
        raise ValueError("PostgreSQL 16+ en écriture, TLS, PostGIS 3.3+ et une session DBA superutilisateur sont requis.")
    initial_marker = marker + ":reserved"
    state = query(
        "SELECT coalesce(shobj_description(oid, 'pg_database'), 'inconnue') "
        f"FROM pg_database WHERE datname={literal(database)};"
    )
    requested = PRIVATE / "database-requested"
    cluster = query("SELECT system_identifier FROM pg_control_system();")
    if requested.exists() and requested.read_text() != cluster:
        raise ValueError("L’administration PostgreSQL vise un autre cluster.")
    if state and (state not in (initial_marker, marker) or not requested.exists()):
        raise ValueError("La base cible existe avec une provenance incompatible. Elle est conservée.")
    if not state:
        if requested.exists():
            raise ValueError("La création a déjà été demandée. Le DBA doit vérifier la cible avant toute reprise.")
        if query("SELECT rolname FROM pg_roles WHERE rolname IN (%s);" %
                 ", ".join(map(literal, (*groups, login)))):
            raise ValueError("Un rôle homonyme existe déjà. Choisir un autre nom de base dédié.")
    if local:
        local_pg.configure_hba(PRIVATE, local, database, marker)
    check_hba(query, database, login, unix=unix)
    if state == marker:
        return
    if not state:
        publish(requested, cluster.encode())
        query(f"CREATE DATABASE {db_name} WITH TEMPLATE template0 ALLOW_CONNECTIONS false;")
        query(f"""
            BEGIN;
            REVOKE ALL ON DATABASE {db_name} FROM PUBLIC;
            COMMENT ON DATABASE {db_name} IS {literal(initial_marker)};
            ALTER DATABASE {db_name} ALLOW_CONNECTIONS true;
            COMMIT;
        """)

    reader, works, asset = map(identifier, groups)
    account = identifier(login)
    media = check_media_sql("gemapi", photo_plan(PHOTOS))
    role_marker = f"COMMENT ON ROLE {account} IS {literal(marker)};" if local else ""
    body = f"""
        SET LOCAL search_path = pg_catalog, pg_temp;
        DO $$ BEGIN
            IF current_database() <> {literal(database)} OR
               (SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname=current_database())
                   IS DISTINCT FROM {literal(initial_marker)}
            THEN RAISE EXCEPTION 'Provenance de la base incompatible'; END IF;
        END $$;
        CREATE EXTENSION postgis WITH SCHEMA public;
        CREATE ROLE {reader} NOLOGIN INHERIT;
        CREATE ROLE {works} NOLOGIN INHERIT;
        CREATE ROLE {asset} NOLOGIN INHERIT;
        GRANT {reader} TO {works};
        GRANT {works} TO {asset};
        CREATE ROLE {account} LOGIN INHERIT PASSWORD {literal(scram_verifier(settings['password']))};
        {role_marker}
        GRANT {asset} TO {account};
        GRANT CONNECT ON DATABASE {db_name} TO {reader};
    """ + demo(database, "gemapi", installation_marker=initial_marker) + permissions("gemapi", groups) + media + f"""
        COMMENT ON DATABASE {db_name} IS {literal(marker)};
    """
    if local:
        local_pg.sql(local, transaction(body), database)
    else:
        execute(database, body, env)


@contextmanager
def verified_compose(env_file, config, images=None):
    # Compose relit son fichier à chaque commande. Figer les valeurs validées
    # pour qu’une édition simultanée ne change pas la destination en cours de recette.
    original, _, _ = demo_env.configuration(ROOT, env_file, config)
    archives = PRIVATE / "qgis"
    if archives.is_symlink():
        raise ValueError("Le dossier des archives QGIS de démonstration est un lien.")
    archives.mkdir(mode=0o755, exist_ok=True)
    env_file.chmod(0o600)
    env = local_pg.docker_environment(ROOT)
    with NamedTemporaryFile(dir=PRIVATE) as snapshot:
        snapshot.write(original.encode())
        snapshot.flush()
        command = ["docker", "compose", "--project-directory", str(ROOT), "--env-file", snapshot.name]

        if images:
            env.update(images)
            for filename in [*config["COMPOSE_FILE"].split(":"), demo_images.OVERRIDE]:
                command.extend(["-f", str(ROOT / filename)])
        proxy_file = PRIVATE / "proxy.toml"
        if proxy_file.exists():
            if not images or "docker/compose.demo-public.yaml" not in config["COMPOSE_FILE"].split(":"):
                raise ValueError("Le frontal externe exige une démonstration HTTPS distribuée.")
            env.update(proxy.settings(proxy_file, config["AUTH_ORIGIN"]))
            command.extend(["-f", str(ROOT / "docker/compose.proxy.yaml")])

        def compose(*arguments, **kwargs):
            return subprocess.run([*command, *arguments], cwd=ROOT, env=env, check=True, **kwargs)

        yield compose


def installed(env_file):
    return (PRIVATE / "installed").is_file() or (
        (PRIVATE / "compose.env").is_file() and env_file.is_file()
    )


def check_public_cluster(local, database):
    """Le socket de la démo publique doit aboutir à un cluster réservé à cette installation."""
    if not re.fullmatch(r"gemapi_demo_[a-z0-9_]{1,32}", database) or local["transport"] != "socket":
        raise ValueError("Le mode public exige la base dédiée sur socket.")
    if any(a.strip() not in ("", "localhost", "127.0.0.1", "::1")
           for a in local_pg.sql(local, "SHOW listen_addresses").split(",")):
        raise ValueError("Limiter PostgreSQL à la boucle locale ou au socket avant l’installation publique.")
    reserved = [database + suffix for suffix in ("_consultation", "_prestations", "_patrimoine", "_web")]
    allowed = ",".join(literal(name) for name in (*reserved, local["admin"]))
    foreign = local_pg.sql(local, f"""
        SELECT EXISTS (SELECT FROM pg_database WHERE datname NOT IN
                      ('postgres','template0','template1',{literal(database)}))
            OR EXISTS (SELECT FROM pg_roles WHERE NOT starts_with(rolname,'pg_')
                    AND rolname NOT IN ({allowed}) AND NOT (
                        starts_with(rolname,{literal(database + '_qgis_')}) AND
                        coalesce(shobj_description(oid,'pg_authid'),'') LIKE 'gemapi:montagny:%:qgis:%'))
            OR EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
                    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND NOT starts_with(n.nspname,'pg_'))
    """)
    if foreign != "f":
        raise ValueError("Le cluster de démonstration publique contient une autre base, un autre rôle ou des objets tiers.")


def installation_marker(settings):
    # Le marqueur appartient à l’installation et à sa sauvegarde HBA.
    epoch = settings.get("marker_epoch", settings["epoch"])
    return f"gemapi:montagny:{settings['instance']}:{epoch}"


def install(args, local=None, *, existing_images=False, images=None):
    settings = load_settings(args)
    database = settings["database"]
    groups = tuple(f"{database}_{profile}" for profile in ("consultation", "prestations", "patrimoine"))
    login = f"{database}_web"
    marker = installation_marker(settings)
    config = runtime_config(settings, groups[0], login, local)
    env_file = ROOT / settings["env_file"]
    # Les anciennes versions publiaient le fichier opérateur seulement après
    # la recette HTTP. Leur snapshot compose.env contient les réglages techniques.
    completed = installed(env_file)
    managed = completed or (PRIVATE / "environment-written").exists()
    if not managed:
        # Reprise d’une interruption entre le remplacement atomique et le marqueur.
        try:
            demo_env.configuration(ROOT, env_file, config)
        except ValueError:
            template = demo_env.configuration(ROOT, env_file)
            initial_values, _ = demo_env.assignments(template[1], set(template[2].values()))
            generated = config.copy()
            if not initial_values.get("LIDAR_INTERNAL_TOKEN"):
                generated["LIDAR_INTERNAL_TOKEN"] = secrets.token_urlsafe(32)
            if not initial_values.get("BASEMAP_ADMIN_TOKEN"):
                generated["BASEMAP_ADMIN_TOKEN"] = secrets.token_urlsafe(32)
            if template[0] is not None:
                backup_original("before-install.env.backup", template[0])
            demo_env.write_configuration(env_file, *template, generated)
        publish(PRIVATE / "environment-written", b"1")
    with verified_compose(env_file, config, images) as compose:
        compose("config", "--quiet")
        subprocess.run(["docker", "info", "--format", "{{.ServerVersion}}"], check=True)
        if completed and not existing_images:
            # Compose prépare uniquement ce qui manque. Les contrôles suivants
            # vérifient les médias existants avant de démarrer la pile.
            compose("create", "--no-recreate", *(["--no-build"] if images else []))
        if not completed:
            print("Préparation de l’image et installation PostgreSQL explicite.", flush=True)
            if not images:
                compose("build", "app")
            install_sql(settings, groups, login, marker, local)
        print("Vérification du transport, de SCRAM, des droits et des médias depuis Docker.", flush=True)
        sample = compose(
            "run", "--rm", "--no-deps", "-T", "--user", "10001:10001",
            "-v", f"{PHOTOS}:/mnt/montagny/photos:ro",
            "-v", f"{PHOTOS.parent / 'data/photos_montagny.json'}:/mnt/montagny/data/photos_montagny.json:ro",
            "-v", f"{ROOT / 'scripts/demo_runtime.py'}:/mnt/demo-runtime.py:ro",
            "app", "python", "/mnt/demo-runtime.py", "verify" if completed else "seed", marker, groups[2],
            stdout=subprocess.PIPE, text=True,
        )
        sample_id = UUID(sample.stdout.strip())
        compose("up", "-d", "--no-build" if completed or images else "--build")
        verify_http(config["AUTH_ORIGIN"], {"login": login, "password": settings["password"]}, sample_id)
    if not (PRIVATE / "installed").exists():
        publish(PRIVATE / "installed", b"1")
    print(f"Démonstration vérifiée sur {config['AUTH_ORIGIN']}/. Configuration : {env_file.name}.")


def port(value):
    result = int(value)
    if not 1 <= result <= 65535:
        raise argparse.ArgumentTypeError("Port hors de la plage 1 à 65535")
    return result


def backup_original(name, content):
    path = PRIVATE / name
    if os.path.lexists(path):
        if demo_env.read_private(path) != content:
            # Une nouvelle édition après interruption mérite sa propre sauvegarde.
            path = PRIVATE / (uuid4().hex + "-" + name)
        else:
            return
    publish(path, content.encode())


def recover_environment(source):
    target = ROOT / ".env"
    backups = {"source.env.backup", "destination.env.backup"}
    if any(p.name not in backups | {"lock"} for p in PRIVATE.iterdir()):
        raise ValueError("Ce clone contient un état d’installation. Utiliser un clone neuf pour la récupération.")
    legacy, original, recovered = demo_env.recovery_plan(ROOT, source)
    containers = subprocess.run(
        ["docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project.working_dir={ROOT}"],
        check=True, capture_output=True, env=local_pg.docker_environment(ROOT),
    )
    if containers.stdout.strip():
        raise ValueError("Des conteneurs Compose utilisent déjà ce clone. Utiliser un clone distinct.")
    copies = {"source.env.backup": legacy}
    if original is not None and source.resolve() != target.resolve():
        copies["destination.env.backup"] = original
    for name, content in copies.items():
        backup = PRIVATE / name
        if os.path.lexists(backup):
            if demo_env.read_private(backup) != content:
                raise ValueError("Une sauvegarde de récupération différente existe déjà. Elle est conservée.")
        else:
            backup_original(name, content)
    demo_env.replace_private(target, original, recovered, staging=PRIVATE)
    print("Réglages de services récupérés. Original sauvegardé dans .gemapi-demo/source.env.backup.", flush=True)


def reset_demo(args, local, images=None):
    from demo_reset import media_target, reset_body, restore_media

    if not (PRIVATE / "installation.json").is_file():
        raise ValueError("Aucune installation enregistrée à réinitialiser.")
    settings = load_settings(args)
    database = settings["database"]
    env_file = ROOT / settings["env_file"]
    if not installed(env_file) or not re.fullmatch(r"gemapi_demo_[a-z0-9_]{1,32}", database):
        raise ValueError("La cible doit être une installation de démonstration achevée.")
    marker = installation_marker(settings)
    cluster = (PRIVATE / "database-requested").read_text()
    journal = PRIVATE / "reset.json"
    pending = json.loads(journal.read_text()) if journal.exists() else None
    old = pending["old"] if pending else settings["epoch"]
    new = pending["new"] if pending else str(uuid4())
    if settings["epoch"] not in (old, new):
        raise ValueError("Le journal de réinitialisation ne correspond pas à cette génération.")
    config = runtime_config(settings, database + "_consultation", database + "_web", local)
    # Une interruption peut survenir entre les écritures atomiques du .env et de installation.json.
    try:
        demo_env.configuration(ROOT, env_file, config)
    except ValueError:
        if not pending:
            raise
        config["FIELD_DATA_EPOCH"] = new
        demo_env.configuration(ROOT, env_file, config)
    admin = None if local else admin_environment()

    def sql(statement):
        if local:
            return local_pg.sql(local, statement, database)
        return psql(database, statement, admin)

    guard = f"""
    DO $$ BEGIN
        IF current_database() <> {literal(database)}
           OR (SELECT system_identifier::text FROM pg_control_system()) <> {literal(cluster)}
           OR (SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database())
                IS DISTINCT FROM {literal(marker)}
        THEN RAISE EXCEPTION 'Provenance SQL de démonstration incompatible'; END IF;
    END $$;
    """
    state = json.loads(sql(guard + """
        SELECT json_build_array(datconnlimit, current_setting('gemapi.demo_epoch', true))
        FROM pg_database WHERE datname=current_database();
    """))
    limit, sql_epoch = state
    original_limit = pending["limit"] if pending else limit
    if limit not in (original_limit, 0) or sql_epoch not in (old, new, None):
        raise ValueError("L’état SQL ne correspond pas à cette génération.")
    if sql_epoch is None and settings.get("marker_epoch"):
        raise ValueError("Marqueur de génération SQL manquant.")
    if not pending and limit == 0:
        raise ValueError("La base est déjà en maintenance.")
    docker_env = local_pg.docker_environment(ROOT)
    with verified_compose(env_file, config, images) as compose:
        # Une pile en marche peut encore utiliser des images dont les tags
        # ont disparu. Vérifier les trois références avant toute interruption.
        installed_refs = compose("config", "--images", capture_output=True, text=True).stdout.splitlines()
        subprocess.run(["docker", "image", "inspect", "--format", "{{.Id}}", *installed_refs],
                       check=True, stdout=subprocess.DEVNULL, env=docker_env)
        # Une reconstruction peut avoir remplacé l’image de l’ancien
        # conteneur. Exécuter la copie avec l’image désormais publiée localement.
        image, = compose("config", "--images", "app", capture_output=True, text=True).stdout.splitlines()
        volume = media_target(compose, docker_env, ROOT, config["COMPOSE_PROJECT_NAME"])
        if pending and pending["volume"] != volume:
            raise ValueError("Le volume média de la réinitialisation a changé.")
        print(f"Réinitialiser les données SQL et tous les médias de {database}. "
              "Les modifications locales de la démonstration seront perdues.", flush=True)
        if input("Confirmer en saisissant le nom complet de la base : ").strip() != database:
            raise ValueError("Réinitialisation annulée.")
        body = reset_body()
        photo_plan(PHOTOS)
        if not pending:
            backup_original("before-reset-" + old + ".env.backup", demo_env.read_private(env_file))
            publish(journal, json.dumps(dict(old=old, new=new, limit=limit, volume=volume)).encode())
        db = identifier(database)
        if settings["epoch"] != new:
            compose("stop", "app")
            sql(transaction(guard + f"ALTER DATABASE {db} CONNECTION LIMIT 0;"))
            if sql_epoch != new:
                idle = """DO $$ BEGIN IF EXISTS (SELECT FROM pg_stat_activity
                    WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend')
                    THEN RAISE EXCEPTION 'Déconnecter les autres clients de cette démonstration'; END IF; END $$;"""
                sql(transaction(guard + idle + "SET LOCAL lock_timeout='10s';" + body
                                + f"ALTER DATABASE {db} SET gemapi.demo_epoch = {literal(new)};"))
            restore_media(docker_env, volume, image, PHOTOS, ROOT / "scripts/demo_runtime.py")
            original, source, lines = demo_env.configuration(ROOT, env_file, config)
            text = demo_env.rendered(source, lines, {"FIELD_DATA_EPOCH": "'" + new + "'"})
            demo_env.replace_private(env_file, original, text, staging=PRIVATE)
            settings.setdefault("marker_epoch", old)
            settings["epoch"] = new
            path = PRIVATE / "installation.json"
            demo_env.replace_private(path, demo_env.read_private(path), json.dumps(settings), staging=PRIVATE)
        sql(transaction(guard + f"ALTER DATABASE {db} CONNECTION LIMIT {int(original_limit)};"))
    journal.unlink()
    install(args, local, existing_images=True, images=images)


def dispatch(options):
    if (PRIVATE / "kit-update.json").exists():
        raise ValueError("Mise à jour interrompue. Relancer la commande --update-kit depuis le kit de destination.")
    args = argparse.Namespace(**{name: getattr(options, name) for name in (
        "database", "maintenance_db", "db_host", "db_port", "ca", "web_port", "env_file"
    )})
    mode = options.mode
    args.public_origin = getattr(options, "public_origin", None)
    args.tls_project = getattr(options, "tls_project", None)
    if args.tls_project and not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,62}", args.tls_project):
        raise ValueError("Nom du projet Compose TLS invalide.")
    existing = PRIVATE / "installation.json"
    recorded = json.loads(existing.read_text()).get("public_origin") if existing.exists() else None
    if args.public_origin and existing.exists() and args.public_origin != recorded:
        raise ValueError("L’origine demandée diffère de celle de l’installation existante.")
    public = args.public_origin or recorded
    if args.tls_project and not public:
        raise ValueError("La reprise des volumes TLS nécessite le mode public.")
    if public:
        proxy.https_host(public)
        if not (ROOT / demo_distribution.MANIFEST).is_file():
            raise ValueError("Le mode public nécessite le kit autonome.")
        manifest = demo_distribution.load(ROOT, demo_images.REGISTRY, verify_files=False)
        if not demo_distribution.PUBLIC_FILES <= manifest["files"].keys():
            raise ValueError("Le kit ne contient pas les fichiers de déploiement public.")
        if mode in ("private", "prepared") or any((args.web_port, args.db_host, args.db_port, args.ca)):
            raise ValueError("Le mode public utilise les ports 80/443 et le socket du cluster Ubuntu.")
    if options.cluster and mode not in (None, "local"):
        raise ValueError("--cluster sélectionne un serveur dans le parcours local partagé.")
    if options.prepare_env_only and not options.recover_env:
        raise ValueError("--prepare-env-only nécessite --recover-env FICHIER.")
    if options.recover_env:
        if mode in ("start", "rollback", "reset") or args.env_file not in (None, ".env"):
            raise ValueError("--recover-env prépare le .env d’une nouvelle installation.")
        recover_environment(options.recover_env)
        if options.prepare_env_only:
            return
    record = PRIVATE / "local.json"
    if mode == "prepared" and record.exists():
        raise ValueError("Ce clone possède déjà une installation locale.")
    retired = PRIVATE / "rolled-back"
    if retired.exists():
        if mode == "rollback":
            print("Retour arrière déjà effectué.")
            return
        raise ValueError("Cette installation a fait l’objet d’un retour arrière. Base et sauvegardes conservées.")
    if (PRIVATE / "reset.json").exists():
        if mode != "reset" or getattr(options, "ghcr", False):
            raise ValueError("Réinitialisation interrompue. Reprendre avec --reset-demo.")
    images = {}
    if mode != "rollback":
        images = demo_images.select(ROOT, PRIVATE, getattr(options, "ghcr", False))
    if public and mode in ("start", "reset"):
        check_public_cluster(json.loads(record.read_text()), json.loads(existing.read_text())["database"])
    if mode == "reset":
        return reset_demo(args, json.loads(record.read_text()) if record.is_file() else None, images)
    if mode in ("rollback", "start"):
        local = json.loads(record.read_text())
        if not existing.is_file():
            raise ValueError("État d’installation absent. Vérifier la préparation avant le démarrage ou le retour arrière.")
        settings = load_settings(args) if mode == "start" else json.loads(existing.read_text())
        if mode == "rollback":
            local_pg.confirm(options.approve_local, "Désactiver le compte de démonstration et restaurer le HBA sauvegardé ?")
            marker = installation_marker(settings)
            local_pg.configure_hba(PRIVATE, local, settings["database"], marker, rollback=True)
            if local["transport"] == "tcp":
                subprocess.run([f"/usr/lib/postgresql/{local['version']}/bin/pg_ctl", "-D",
                                PRIVATE / "native/data", "-m", "fast", "-w", "stop"], check=True)
            publish(retired, b"1")
            print("Configuration restaurée. Base et médias conservés.")
        else:
            deployed = ROOT / settings["env_file"]
            if not installed(deployed):
                raise ValueError("Installation inachevée. Relancer install-demo.sh avant le démarrage.")
            database = settings["database"]
            config = runtime_config(settings, database + "_consultation", database + "_web", local)
            with verified_compose(deployed, config, images) as compose:
                if local["transport"] == "tcp":
                    local_pg.prepare_native(PRIVATE, local)
                compose("up", "-d", "--no-build")
        return
    local = None
    remote_options = args.db_host or args.db_port or args.ca or args.maintenance_db
    admin_host = os.getenv("PGHOST", "")
    remote_admin = admin_host not in ("", "localhost", "127.0.0.1", "::1") and not admin_host.startswith("/")
    if (public or mode in ("private", "local") or record.exists() or options.cluster or
            (mode is None and not existing.exists() and not remote_options and not remote_admin)):
        if mode == "prepared" or remote_options:
            raise ValueError("Les options d’endpoint DBA concernent le mode --prepared.")
        if existing.exists() and not record.exists():
            raise ValueError("Ce clone contient une installation DEPLOY-01.")
        if not existing.exists():
            prefilled = ROOT / (args.env_file or ".env")
            demo_env.configuration(ROOT, prefilled)
            if prefilled.exists():
                prefilled.chmod(0o600)
        local = local_pg.prepare(ROOT, PRIVATE, options.cluster, options.approve_local, mode == "private", images,
                                 socket_only=bool(public))
        if public:
            database = json.loads(existing.read_text())["database"] if existing.exists() else args.database
            check_public_cluster(local, database or "gemapi_demo_montagny")
        elif not existing.exists():
            args.web_port = local_pg.select_web_port(ROOT, local["project"], args.web_port, images)
        args.db_port = local["port"]
        if local["transport"] == "tcp":
            local_pg.prepare_native(PRIVATE, local)
            args.ca = str(PRIVATE / "native/ca.pem")
    install(args, local, images=images)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--ghcr", action="store_true", help="Installer les images GHCR de la révision Git du clone")
    cli.add_argument("--database", help="Base dédiée (défaut : gemapi_demo_montagny)")
    cli.add_argument("--maintenance-db", help="Base de maintenance DBA (défaut : postgres)")
    cli.add_argument("--db-host", help="Nom TLS vu depuis Docker (défaut : host.docker.internal)")
    cli.add_argument("--db-port", type=port, help="Port PostgreSQL vu depuis Docker (défaut : 5432)")
    cli.add_argument("--ca", help="Fichier PEM de l’autorité PostgreSQL si elle est privée")
    cli.add_argument("--tls-project", help="Réutiliser les deux volumes TLS existants de ce projet Compose public")
    cli.add_argument("--public-origin", help="Origine HTTPS publique du kit sur le cluster Ubuntu")
    cli.add_argument("--web-port", type=port, help="Port HTTP sur la boucle locale (défaut : 8080)")
    cli.add_argument("--env-file", choices=(".env", ".env.demo"), help="Configuration privée à utiliser (défaut : .env)")
    cli.add_argument("--recover-env", type=Path, metavar="FICHIER",
                     help="Sauvegarder un ancien .env et récupérer ses réglages de services dans une nouvelle installation")
    cli.add_argument("--prepare-env-only", action="store_true",
                     help="Avec --recover-env, préparer uniquement le nouveau .env puis quitter avant l’installation")
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--update-kit", type=Path, metavar="INSTALLATION",
                      help="Appliquer ce kit à un répertoire d’installation autonome existant")
    mode.add_argument("--reset-demo", dest="mode", action="store_const", const="reset",
                      help="Restaurer le jeu de données et les médias de cette démonstration, après confirmation")
    mode.add_argument("--prepared", dest="mode", action="store_const", const="prepared", help="Serveur préparé par le DBA (DEPLOY-01)")
    mode.add_argument("--local", dest="mode", action="store_const", const="local", help="Préparer PostgreSQL local (défaut sur un clone neuf)")
    mode.add_argument("--rollback-local", dest="mode", action="store_const", const="rollback", help="Désactiver le login public et restaurer le HBA")
    mode.add_argument("--start-local", dest="mode", action="store_const", const="start", help="Démarrer les services déjà installés")
    mode.add_argument("--private-cluster", dest="mode", action="store_const", const="private", help="Préférer une instance native privée TLS sur le poste")
    cli.add_argument("--kit-source", type=Path, metavar="KIT",
                     help="Avec --update-kit, appliquer un autre kit intact, notamment pour un retour arrière")
    cli.add_argument("--cluster", help="Cluster Ubuntu VERSION/NOM si plusieurs candidats")
    cli.add_argument("--approve-local", action="store_true", help="Autorisation explicite de l’administrateur local")
    args = cli.parse_args()
    if args.kit_source and not args.update_kit:
        cli.error("--kit-source nécessite --update-kit.")
    try:
        target = args.update_kit.resolve(strict=True) if args.update_kit else ROOT
        private = target / ".gemapi-demo"
        if args.update_kit and not (target / demo_distribution.MANIFEST).is_file():
            raise ValueError("Le répertoire cible doit contenir une distribution autonome.")
        private.mkdir(mode=0o700, exist_ok=True)
        if private.is_symlink() or private.stat().st_mode & 0o077:
            raise ValueError("Le répertoire .gemapi-demo doit être privé (0700).")
        with (private / "lock").open("a") as lock:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.update_kit:
                source = args.kit_source.resolve(strict=True) if args.kit_source else ROOT
                demo_update.update(source, target, private)
            else:
                dispatch(args)
    except subprocess.CalledProcessError as exc:
        sys.exit(f"Installation interrompue. {exc.cmd[0]} a échoué (code {exc.returncode}).")
    except BlockingIOError:
        sys.exit("Une installation est déjà en cours dans ce clone.")
    except (EOFError, ValueError, OSError) as exc:
        sys.exit(str(exc))


if __name__ == "__main__":
    main()
