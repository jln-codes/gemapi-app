"""Préparation locale explicite. Le processus HTTP ne reçoit aucun accès DBA."""
import base64
from contextlib import closing
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import platform
import pwd
import re
import secrets
import socket
import subprocess
import tempfile
import time
from uuid import uuid4

from demo_images import OVERRIDE


def run(cmd, **kwargs):
    return subprocess.run(cmd, check=True, **kwargs)


def output(cmd):
    return subprocess.check_output(cmd, text=True).strip()


def owner_command(owner):
    return [] if pwd.getpwuid(os.getuid()).pw_name == owner else ["sudo", "-u", owner, "--"]


def clusters():
    rows = json.loads(output(["pg_lsclusters", "--json"]))
    for row in rows:
        print(f"PostgreSQL {row['version']}/{row['cluster']} · port {row['port']} · "
              f"{'actif' if row['running'] else 'arrêté'}", flush=True)
    return rows


def select_cluster(rows, selection):
    candidates = [row for row in rows if row["running"] and int(row["version"]) >= 16
                  and (not selection or selection == f"{row['version']}/{row['cluster']}")]
    if len(candidates) != 1:
        raise ValueError("Choisir un cluster actif PostgreSQL 16+ avec --cluster VERSION/NOM.")
    row = candidates[0]
    if not Path(f"/usr/share/postgresql/{row['version']}/extension/postgis.control").is_file():
        raise ValueError(f"Installer le paquet postgresql-{row['version']}-postgis-3.")
    return row


def confirm(approved, message):
    print(message, flush=True)
    if not approved and input("Autoriser cette opération locale [oui/N] ? ").strip().lower() != "oui":
        raise ValueError("Opération locale annulée.")


def sql_command(state, database):
    return [*owner_command(state["owner"]), "/usr/bin/env", "-i", "PATH=/usr/bin:/bin",
            "PGOPTIONS=-c search_path=pg_catalog,pg_temp -c standard_conforming_strings=on",
            f"/usr/lib/postgresql/{state['version']}/bin/psql", "-XqAtw", "-v", "ON_ERROR_STOP=1",
            "-h", state["socket"], "-p", str(state["port"]), "-U", state["admin"], "-d", database]


def sql(state, statement, database="postgres"):
    return run(sql_command(state, database), input=statement, text=True, stdout=subprocess.PIPE).stdout.strip()


def persist(path, data, *, mode=0o600, staging=None):
    """Publier un fichier entier et durable sans écraser un fichier existant."""
    with tempfile.NamedTemporaryFile(dir=staging or path.parent) as tmp:
        tmp.write(data)
        tmp.flush()
        os.fchmod(tmp.fileno(), mode)
        os.fsync(tmp.fileno())
        os.link(tmp.name, path)
    folder = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)


def docker_environment(root):
    managed = set(re.findall(r"(?m)^([A-Z][A-Z_0-9]+)=", (root / ".env.example").read_text()))
    return {k: v for k, v in os.environ.items() if k not in managed and k != "GEMAPI_TLS_PROJECT"
            and not k.startswith(("COMPOSE_", "PG", "AUTH_", "DATABASE_", "GEMAPI_PG_", "GEMAPI_DISTRIBUTION_"))}


def probe_command(root, project, images=None):
    command = ["docker", "compose", "--env-file", "/dev/null", "-f", str(root / "compose.yaml"), "-p", project]
    if images:
        command.extend(["-f", str(root / OVERRIDE)])
    return command


def select_web_port(root, project, requested, images=None):
    # Docker Desktop publie côté Windows. Un bind réussi dans WSL seul ne suffit pas.
    command = probe_command(root, project, images) + ["run", "--rm", "--no-deps", "-T", "--entrypoint", "/bin/true"]
    for candidate in ((requested,) if requested else range(8080, 8100)):
        with socket.socket() as listener:
            try:
                listener.bind(("127.0.0.1", candidate))
            except OSError:
                continue
        result = subprocess.run(command + ["--publish", f"127.0.0.1:{candidate}:8000", "app"],
                                env=docker_environment(root) | (images or {}), capture_output=True, text=True)
        if result.returncode == 0:
            return candidate
        if not any(message in result.stderr.lower() for message in (
                "ports are not available", "port is already allocated", "address already in use")):
            raise ValueError("Échec de la sonde de publication Docker : " + result.stderr.strip())
    raise ValueError("Docker ne peut pas publier le port HTTP demandé. Choisir --web-port.")


def probe(root, state, private_cluster, images=None, *, socket_only=False):
    command = probe_command(root, state["project"], images)
    env = docker_environment(root) | (images or {})
    if not images:
        run(command + ["build", "app"], env=env)
    container = ["run", "--rm", "--no-deps", "-T", "--user", "10001:10001", "--entrypoint", "python"]
    if not private_cluster:
        target = f"/run/gemapi-pg/.s.PGSQL.{state['port']}"
        code = "import socket,sys; s=socket.socket(socket.AF_UNIX); s.settimeout(3); s.connect(sys.argv[1])"
        directory = Path(state["socket"])
        # Un montage de /tmp, du répertoire de données ou d'un répertoire partagé
        # exposerait aussi ses autres fichiers au conteneur.
        try:
            suitable = (directory.is_absolute() and re.fullmatch(r"[A-Za-z0-9_./ -]+", str(directory))
                        and not directory.stat().st_mode & 0o002
                        and all(re.fullmatch(r"(?:\.s\.PGSQL\.\d+(?:\.lock)?|[\w.-]+\.pid)", entry.name)
                                for entry in directory.iterdir()))
        except PermissionError:
            suitable = False
        if suitable:
            result = subprocess.run(command + container + ["-v", state["socket"] + ":/run/gemapi-pg:ro", "app",
                                                 "-c", code, target], env=env, stderr=subprocess.PIPE)
            if result.returncode == 0:
                return "socket", {}
    if socket_only:
        raise ValueError("Le socket PostgreSQL du cluster doit être accessible au conteneur app.")
    print("Qualification du trajet TCP vers le cluster privé.", flush=True)
    # La connexion courte identifie les deux adresses réellement utilisées par Docker.
    with closing(socket.socket()) as listener:
        listener.bind(("0.0.0.0", 0))
        listener.listen()
        listener.settimeout(8)
        nonce = secrets.token_hex(16)
        code = ("import socket,sys; s=socket.create_connection(('host.docker.internal',int(sys.argv[1])),5);"
                "s.sendall(sys.argv[2].encode()); s.close()")
        tcp_command = command.copy()
        if not state["desktop"]:
            tcp_command.extend(["-f", str(root / "docker/compose.demo-gateway.yaml")])
        run(tcp_command + container + ["app", "-c", code, str(listener.getsockname()[1]), nonce], env=env)
        with listener.accept()[0] as conn:
            conn.settimeout(2)
            if conn.makefile("rb").read(len(nonce)) != nonce.encode():
                raise ValueError("Connexion Docker témoin non reconnue.")
            address, peer = conn.getsockname()[0], ipaddress.ip_address(conn.getpeername()[0])
    network = json.loads(output(["docker", "network", "inspect", state["project"] + "_default"]))[0]
    source = next((r["Subnet"] for r in network["IPAM"]["Config"]
                   if peer in ipaddress.ip_network(r["Subnet"])), str(peer) + "/32")
    return "tcp", {"listen": address, "source": source}


def prepare_native(private, state):
    directory = private / "native"
    data = directory / "data"
    bin_dir = Path(f"/usr/lib/postgresql/{state['version']}/bin")
    directory.mkdir(mode=0o700, exist_ok=True)
    ready = directory / "configured"
    if str(directory) != state["socket"] or state["owner"] != pwd.getpwuid(os.getuid()).pw_name:
        raise ValueError("Chemin ou propriétaire du cluster privé incompatible.")
    if ready.exists() and not (data / "PG_VERSION").is_file():
        raise ValueError("Répertoire des données privées absent. Restaurer la sauvegarde.")
    if not ready.exists():
        if (private / "installation.json").exists() or data.exists():
            raise ValueError("Initialisation native interrompue. Conserver le dossier native et vérifier son état.")
        owner = state["owner"]
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_.-]*", owner):
            raise ValueError("Nom du compte système incompatible avec le mappage peer.")
        run([bin_dir / "initdb", "-D", data, "-U", "postgres", "--auth-local=peer",
             "--auth-host=scram-sha-256", "--encoding=UTF8", "--no-locale"], stdout=subprocess.DEVNULL)
        # Ces fichiers appartiennent exclusivement au nouveau cluster.
        for name in ("postgresql.conf", "pg_hba.conf", "pg_ident.conf"):
            persist(directory / (name + ".initial"), (data / name).read_bytes())
        with tempfile.TemporaryDirectory(dir=directory) as tmp:
            tmp = Path(tmp)
            def openssl(*args):
                run(["openssl", *args], cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            openssl("req", "-x509", "-newkey", "rsa:3072", "-nodes", "-days", "1825",
                    "-subj", "/CN=GEMAPI local CA", "-addext", "basicConstraints=critical,CA:TRUE",
                    "-keyout", "ca.key", "-out", "ca.pem")
            openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=host.docker.internal",
                    "-keyout", data / "server.key", "-out", "server.csr")
            (tmp / "san").write_text("subjectAltName=DNS:host.docker.internal\nextendedKeyUsage=serverAuth\n")
            openssl("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key",
                    "-CAcreateserial", "-days", "825", "-extfile", "san", "-out", data / "server.crt")
            persist(directory / "ca.pem", (tmp / "ca.pem").read_bytes())
        (data / "server.key").chmod(0o600)
        (data / "pg_ident.conf").write_text(f"gemapi_owner {owner} postgres\n")
        (data / "pg_hba.conf").write_text("local all postgres peer map=gemapi_owner\n")
        with (data / "postgresql.conf").open("a") as conf:
            directory_sql = str(directory).replace("'", "''").replace("\\", "\\\\")
            conf.write(f"\nssl=on\nlisten_addresses='{state['listen']}'\nport={state['port']}\n"
                       f"unix_socket_directories='{directory_sql}'\n")
        persist(ready, b"1")
    if subprocess.run([bin_dir / "pg_ctl", "-D", data, "status"], stdout=subprocess.DEVNULL).returncode:
        run([bin_dir / "pg_ctl", "-D", data, "-l", directory / "postgres.log", "-w", "start"])


# Exécution comme propriétaire du HBA. Comparaison sous verrou avant remplacement.
REPLACE = """
import base64, fcntl, hashlib, json, os, shutil, stat, sys, tempfile
from pathlib import Path
p = Path(sys.argv[1])
folder = os.open(p.parent, os.O_RDONLY)
fcntl.flock(folder, fcntl.LOCK_EX)
expected, replacement = json.load(sys.stdin)
info = p.lstat()
if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or hashlib.sha256(p.read_bytes()).hexdigest() != expected:
    sys.exit('HBA modifié simultanément ou fichier non ordinaire.')
with tempfile.NamedTemporaryFile(dir=p.parent, delete=False) as f:
    temp = Path(f.name)
try:
    temp.write_bytes(base64.b64decode(replacement))
    os.chown(temp, info.st_uid, info.st_gid)
    shutil.copystat(p, temp)
    os.utime(temp)
    with temp.open('rb') as f:
        os.fsync(f.fileno())
    os.replace(temp, p)
    os.fsync(folder)
finally:
    temp.unlink(missing_ok=True)
"""


def replace(state, path, before, after):
    payload = [hashlib.sha256(before).hexdigest(), base64.b64encode(after).decode()]
    run([*owner_command(state["owner"]), "/usr/bin/python3", "-I", "-c", REPLACE, path],
        input=json.dumps(payload), text=True)


def reload(state):
    before = sql(state, "SELECT pg_conf_load_time()")
    if sql(state, "SELECT pg_reload_conf()") != "t":
        raise ValueError("PostgreSQL refuse la relecture de la configuration.")
    for _ in range(40):
        if sql(state, "SELECT pg_conf_load_time()") != before:
            return
        time.sleep(.1)
    raise ValueError("Rechargement PostgreSQL non confirmé.")


def configure_hba(private, state, database, marker, rollback=False):
    if not re.fullmatch(r"gemapi_demo_[a-z0-9_]{1,32}", database):
        raise ValueError("Nom de base locale incompatible.")
    sysid = sql(state, "SELECT system_identifier FROM pg_control_system()")
    hba = sql(state, "SHOW hba_file")
    if state["transport"] == "tcp":
        data = private / "native/data"
        if (Path(hba) != data / "pg_hba.conf" or Path(sql(state, "SHOW data_directory")) != data
                or Path(state["socket"]) != data.parent):
            raise ValueError("La cible SQL ne correspond pas au répertoire du cluster privé.")

    identity = private / "hba-target.json"
    target = json.dumps([sysid, hba, database, marker]).encode()
    if identity.exists() and identity.read_bytes() != target:
        raise ValueError("La sauvegarde HBA appartient à une autre cible.")
    login = database + "_web"
    role = sql(state, f"SELECT oid FROM pg_roles WHERE rolname='{login}'")
    provenance = sql(state, f"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='{database}'")
    role_marker = sql(state, f"SELECT shobj_description(oid,'pg_authid') FROM pg_roles WHERE rolname='{login}'")
    if role and (provenance != marker or role_marker != marker):
        raise ValueError("Login homonyme ou provenance SQL incompatible.")
    if not rollback and not role and sql(state, f"SELECT 1 FROM pg_database WHERE datname='{database}'") and provenance != marker + ":reserved":
        raise ValueError("Base homonyme ou provenance SQL incompatible.")
    block = (f"local {database} {login} scram-sha-256\n" if state["transport"] == "socket" else
             f"hostssl {database} {login} {state['source']} scram-sha-256\n")
    block = (f"# GEMAPI {marker}\n" + block + f"host all {login} all reject\nlocal all {login} reject\n").encode()
    current = subprocess.check_output([*owner_command(state["owner"]), "/bin/cat", "--", hba])
    backup = private / "pg_hba.conf.before"
    if rollback and not (backup.exists() and identity.exists()):
        raise ValueError("Sauvegarde de la configuration HBA absente.")
    # Un HBA principal déjà journalisé est comparé octet par octet ci-dessous.
    # Les fichiers inclus et les mappages ident restent contrôlés à chaque relecture.
    first = not (identity.exists() and backup.exists())
    pending = sql(state, f"""SELECT EXISTS (
        SELECT FROM (SELECT file_name FROM pg_hba_file_rules
                     UNION SELECT current_setting('hba_file')
                     UNION SELECT file_name FROM pg_ident_file_mappings
                     UNION SELECT current_setting('ident_file')) conf
        WHERE ({'true' if first else 'false'} OR file_name <> current_setting('hba_file'))
          AND (pg_stat_file(file_name)).modification > pg_conf_load_time())""")
    if pending != "f":
        raise ValueError("Le HBA ou le fichier ident contient une modification non rechargée.")
    if not identity.exists():
        persist(identity, target)
    if not backup.exists():
        persist(backup, current)
    original = backup.read_bytes()
    installed = block + original
    if current not in (original, installed):
        raise ValueError("Le HBA a été modifié depuis la sauvegarde. Rapprochement DBA requis.")
    if sql(state, """SELECT EXISTS (SELECT FROM pg_hba_file_rules WHERE error IS NOT NULL)
        OR EXISTS (SELECT FROM pg_file_settings WHERE error IS NOT NULL
          OR (pg_stat_file(sourcefile)).modification > pg_conf_load_time())""") != "f":
        raise ValueError("Configuration PostgreSQL invalide ou modifications en attente de rechargement.")
    if rollback and role:
        sql(state, f'ALTER ROLE "{login}" NOLOGIN')
        sql(state, f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                   f"WHERE usename='{login}' AND datname='{database}'")
    wanted = original if rollback else installed
    if current != wanted:
        replace(state, hba, current, wanted)
    try:
        if sql(state, "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL") != "0":
            raise ValueError("Le serveur refuse le HBA préparé.")
        reload(state)
    except BaseException:
        if current != wanted:
            replace(state, hba, wanted, current)
            reload(state)
        raise


def prepare(root, private, selection, approved, private_cluster, images=None, *, socket_only=False):
    path = private / "local.json"
    if path.exists():
        state = json.loads(path.read_text())
        if socket_only and state["transport"] != "socket":
            raise ValueError("Le mode public exige le socket du cluster Ubuntu.")
        if private_cluster and state["transport"] != "tcp":
            raise ValueError("L’installation existante utilise le cluster sur socket.")
        if selection and selection != state["cluster"]:
            raise ValueError("La sélection diffère du cluster enregistré.")
        return state
    rows = clusters()
    desktop = "docker desktop" in output(["docker", "info", "--format", "{{.OperatingSystem}}"]).lower()
    system = "WSL2" if "microsoft" in platform.release().lower() else "Linux"
    state = dict(project="gemapi-demo-" + uuid4().hex[:12], desktop=desktop)
    if private_cluster or (not socket_only and not selection and not any(row["running"] and int(row["version"]) >= 16 for row in rows)):
        if selection:
            raise ValueError("Choisir soit le cluster partagé, soit --private-cluster.")
        versions = [int(path.name) for path in Path("/usr/lib/postgresql").iterdir()
                    if path.name.isdigit() and int(path.name) >= 16 and (path / "bin/initdb").is_file()
                    and Path(f"/usr/share/postgresql/{path.name}/extension/postgis.control").is_file()]
        if not versions:
            raise ValueError("Installer PostgreSQL 16+ et le paquet PostGIS correspondant.")
        state.update(version=str(max(versions)), cluster="privé")
        private_cluster = True
    else:
        row = select_cluster(rows, selection)
        owner = pwd.getpwuid(row["owneruid"]).pw_name
        state.update(version=row["version"], cluster=f"{row['version']}/{row['cluster']}", socket=row["socketdir"],
                     owner=owner, admin=owner, port=int(row["port"]))
    if socket_only:
        message = f"Préparer la démonstration HTTPS et ses règles HBA sur le socket de {state['cluster']} ?"
    else:
        message = ("Préparer un cluster PostgreSQL natif privé pour la démonstration GEMAPI ?"
            if private_cluster else f"Préparer le compte public de démonstration et ses règles HBA dans {state['cluster']} "
            "si le socket est accessible, ou créer un cluster privé TLS sur ce poste ?")
    confirm(approved, message)
    transport, network = probe(root, state, private_cluster, images, socket_only=socket_only)
    print(f"{system}, Docker {'Desktop' if desktop else 'Engine'}, transport {transport}.")
    state.update(transport=transport, **network)
    if transport == "tcp":
        with closing(socket.socket()) as server:
            server.bind((state["listen"], 0))
            state["port"] = server.getsockname()[1]
        state.update(socket=str(private / "native"), admin="postgres", owner=pwd.getpwuid(os.getuid()).pw_name)
    persist(path, json.dumps(state).encode())
    return state
