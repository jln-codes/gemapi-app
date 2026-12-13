"""Recette locale DEPLOY-PRODUCTION-01, cluster 16+ jetable sur boucle locale et socket privé."""
from contextlib import closing
import getpass
import hashlib
import json
from io import BytesIO
import os
import re
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

import psycopg
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "webapp/backend"), str(ROOT / "scripts")]
from gemapi_webapp.app import create_app
from install_demo import check_public_cluster
from urllib.request import urlopen

ORIGIN = "https://production.test"


class Production(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory(prefix="gemapi-prod-", dir="/tmp"))
        self.work = Path(folder)
        self.enterContext(patch.dict(os.environ, {k:v for k,v in os.environ.items()
            if not k.startswith(("PG","PSQL","AUTH_","DATABASE_","FIELD_","GEMAPI_"))}, clear=True))
        self.bin = Path(subprocess.check_output(["pg_config","--bindir"], text=True).strip())
        self.data = self.work / "data"
        self.run_pg("initdb", "-D", self.data, "-U", "postgres", "-A", "reject", "--no-locale", "-E", "UTF8")
        self.sockdir = self.work / "socket"
        self.sockdir.mkdir(mode=0o755)
        (self.data/"pg_ident.conf").write_text(f"maintenance {getpass.getuser()} postgres\n")
        self.hba = self.data / "pg_hba.conf"
        self.rules = ("local all postgres peer map=maintenance\nlocal territory +prod_read scram-sha-256\n"
                      "hostssl territory +prod_read 127.0.0.1/32 scram-sha-256\n"
                      "host all +prod_read all reject\nlocal all +prod_read reject\n")
        self.hba.write_text(self.rules)
        cert = self.data / "server.crt"
        key = self.data / "server.key"
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj",
                        "/CN=localhost","-addext","subjectAltName=DNS:localhost","-keyout",key,"-out",cert],
                       capture_output=True, check=True)
        key.chmod(0o600)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            self.port = sock.getsockname()[1]
        self.log = self.work / "postgres.log"
        self.run_pg("pg_ctl","-D",self.data,"-l",self.log,"-o",
                    f"-c listen_addresses=127.0.0.1 -c ssl=on -p {self.port} -k {self.sockdir}", "-w","start")
        self.addCleanup(self.run_pg,"pg_ctl","-D",self.data,"-m","fast","-w","stop")
        os.environ.update(PGHOST=str(self.sockdir), PGPORT=str(self.port), PGUSER="postgres")
        self.instance = str(uuid4())
        local = {"transport":"socket", "socket":str(self.sockdir), "port":self.port,
                 "version":self.bin.parent.name,"admin":"postgres","owner":getpass.getuser()}
        check_public_cluster(local,"gemapi_demo_test")
        self.run_pg("createdb","territory")
        with self.assertRaisesRegex(ValueError,"contient une autre base"):
            check_public_cluster(local,"gemapi_demo_test")
        self.admin = self.enterContext(closing(psycopg.connect(dbname="territory",autocommit=True)))
        self.admin.execute("""
            CREATE ROLE prod_owner; CREATE ROLE prod_read; CREATE ROLE prod_work IN ROLE prod_read;
            CREATE ROLE prod_assets IN ROLE prod_work;
            REVOKE CONNECT ON DATABASE territory FROM PUBLIC;
            GRANT CONNECT ON DATABASE territory TO prod_read;
            CREATE SCHEMA gemapi AUTHORIZATION prod_owner; CREATE SCHEMA extensions;
            CREATE EXTENSION postgis SCHEMA extensions;
            GRANT USAGE ON SCHEMA extensions TO prod_owner,prod_read;
            CREATE SCHEMA voisin; CREATE TABLE voisin.temoin (v int);
        """)
        self.admin.execute(f"COMMENT ON ROLE prod_owner IS 'gemapi:production:{self.instance}'")
        self.config = self.work / "target.toml"
        self.config.write_text(f'''mode = "production"
instance = "{self.instance}"
host = "{self.sockdir}"
web_host = "/run/pg"
port = {self.port}
database = "territory"
schema = "gemapi"
owner = "prod_owner"
groups = ["prod_read","prod_work","prod_assets"]
srid = 2154
''')
        self.password = secrets.token_urlsafe(32)
        self.output = ""
        os.environ.update(AUTH_DEPLOYMENT="production", AUTH_ORIGIN=ORIGIN, AUTH_READER_GROUP="prod_read",
                          FIELD_INSTANCE_ID=self.instance,FIELD_DATA_EPOCH=str(uuid4()),
                          DATABASE_SCHEMA="gemapi", DATABASE_URL=f"host={self.sockdir} port={self.port} dbname=territory")

    def run_pg(self, name, *args):
        return subprocess.run([self.bin / name,*args],check=True,capture_output=True)

    def cli(self, program, *args, secret=None, success=True):
        cmd = [sys.executable, ROOT/"scripts"/(program+".py"), "--target",self.config,*args]
        if secret:
            cmd.append("--password-stdin")
        result = subprocess.run(cmd, input=(secret+"\n" if secret else ""), capture_output=True, text=True)
        self.output += result.stdout + result.stderr
        self.assertFalse(self.password in self.output, "Secret détecté dans le journal CLI")
        detail = ""
        if result.returncode and success:
            rights = re.findall(r"ERROR:  (permission denied for (?:function|table|view|schema|database) [\w.]+)",
                                self.log.read_text())
            detail = rights[-1] if rights else ""
        self.assertEqual(result.returncode == 0, success, result.stdout+result.stderr+detail)
        return result.stdout

    def account(self,*args,**kw):
        return self.cli("production_accounts",*args,**kw)

    def install(self,*args,**kw):
        return self.cli("install_production",*args,**kw)

    def direct(self, password, **options):
        params = dict(host=str(self.sockdir),port=self.port,dbname="territory",user="personne",
                      password=password,require_auth="scram-sha-256",connect_timeout=3,
                      application_name="gemapi-qgis",autocommit=True)
        return psycopg.connect(**(params|options))

    def test_session_recovery(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event
        from gemapi_webapp import session_database
        self.install("install")
        self.account("create","personne","--profile","patrimoine","--limit","6",secret=self.password)
        os.environ.update(AUTH_PER_ACCOUNT="3", AUTH_MAX_SESSIONS="3", AUTH_CONNECTION_BUDGET="4",
                          AUTH_ATTEMPTS_PER_MINUTE="30")
        origin = {"Origin":ORIGIN,"X-Gemapi-CSRF":"1"}
        client = self.enterContext(TestClient(create_app(),base_url=ORIGIN))
        cookies = []
        def login(password=None, **extra):
            return client.post("/api/auth/login",headers=origin,
                               json=dict(login="personne", password=password or self.password, **extra))

        def pids():
            return {r[0] for r in self.admin.execute(
                "SELECT pid FROM pg_stat_activity WHERE usename='personne' AND application_name='gemapi-web'")}

        def count(n):
            for _ in range(100):
                if len(pids()) == n:
                    return
                time.sleep(.01)
            self.assertEqual(len(pids()), n)

        for i in range(3):
            client.cookies.clear()
            self.assertEqual(login().status_code, 200)
            count(i+1)
            cookies.append(dict(client.cookies))
        initial = pids()
        identity = client.get("/api/auth/me").json()
        self.assertEqual(login("faux").status_code, 401)
        self.assertEqual(client.get("/api/auth/me").json(), identity)
        self.assertEqual(initial, pids())
        self.admin.execute("ALTER ROLE personne CONNECTION LIMIT 3")
        self.assertEqual(login().status_code, 503)
        self.assertEqual(client.get("/api/auth/me").json(), identity)
        self.assertEqual(initial, pids())
        self.admin.execute("ALTER ROLE personne CONNECTION LIMIT 6")

        opened = session_database.open_individual
        peaks = []
        ready, release = Event(), Event()
        def measure(*args):
            result = opened(*args)
            peaks.append(len(pids()))
            if len(peaks) == 3:
                ready.set()
                if not release.wait(10):
                    result[0].close()
                    self.fail("Délai de libération de l'authentification")
            return result
        with patch.object(session_database, "open_individual", side_effect=measure):
            replaced = login()
            self.assertEqual(replaced.status_code, 200)
            self.assertNotEqual(replaced.json()["context"], identity["context"])
            count(3)
            self.assertEqual(len(initial & pids()), 2)
            client.cookies.clear()
            current = pids()
            self.assertEqual(login("faux").status_code, 401)
            proposal = login()
            self.assertEqual(proposal.status_code, 409)
            self.assertEqual(proposal.headers["cache-control"], "no-store")
            self.assertFalse(client.cookies)
            proof = proposal.json()["confirmation"]
            count(3)
            self.assertEqual(current, pids())
            self.assertEqual(login("faux",confirmation=proof).status_code, 401)
            self.assertEqual(current, pids())
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(login, confirmation=proof)
                try:
                    self.assertTrue(ready.wait(10))
                    self.assertEqual(login(confirmation=proof).status_code, 503)
                    count(4)
                finally:
                    release.set()
                self.assertEqual(pending.result().status_code, 200)
            count(3)
            self.assertEqual(len(current & pids()), 2)
            self.assertEqual(peaks, [4,4,4])
        client.cookies.clear()
        self.assertEqual(login(confirmation=proof).status_code, 409)
        count(3)
        for cookie, status in zip(cookies, (401,200,401)):
            client.cookies.clear()
            client.cookies.update(cookie)
            self.assertEqual(client.get("/api/auth/me").status_code, status)
        self.admin.execute("ALTER ROLE personne NOLOGIN")
        client.cookies.clear()
        client.cookies.update(cookies[1])
        self.assertEqual(client.get("/api/auth/me").status_code, 403)
        self.assertTrue(client.get("/api/auth/me").json()["session_lost"])
        count(2)

    def test_installer_privileges(self):
        self.admin.execute("""
            CREATE ROLE installateur LOGIN;
            GRANT CONNECT ON DATABASE territory TO installateur;
            GRANT USAGE ON SCHEMA extensions TO installateur;
            GRANT prod_owner TO installateur WITH INHERIT FALSE, SET TRUE;
            GRANT SELECT ON pg_hba_file_rules TO installateur;
            GRANT EXECUTE ON FUNCTION pg_hba_file_rules(), pg_stat_file(text) TO installateur;
        """)
        with (self.data/"pg_ident.conf").open("a") as identities:
            identities.write(f"maintenance {getpass.getuser()} installateur\n")
        self.hba.write_text(self.rules+"local territory installateur peer map=maintenance\n")
        self.run_pg("pg_ctl","-D",self.data,"reload")
        with patch.dict(os.environ,{"PGUSER":"installateur"}):
            self.install("install")
            self.install("check")
            self.account("create","individu","--profile","consultation","--limit","3",
                         secret=self.password,success=False)
        row = self.admin.execute("""SELECT pg_get_userbyid(c.relowner),r.rolcreaterole,r.rolsuper
            FROM pg_class c,pg_roles r WHERE c.oid='gemapi.systemes'::regclass
            AND r.rolname='installateur'""").fetchone()
        self.assertEqual(row,("prod_owner",False,False))

    def test_deployment(self):
        self.install("install")
        self.install("check")
        self.install("install",success=False)
        self.assertFalse(self.admin.execute("SELECT EXISTS(SELECT FROM pg_roles WHERE rolname LIKE 'gemapi_demo_%')").fetchone()[0])
        self.admin.execute("CREATE ROLE homonyme LOGIN")
        self.account("create","homonyme","--profile","patrimoine","--limit","3",secret=self.password,success=False)
        self.account("create","personne","--profile","consultation","--limit","3",secret=self.password)
        self.assertIn("personne\tLOGIN\tconsultation\t3",self.account("list"))
        headers = {"Origin":ORIGIN,"X-Gemapi-CSRF":"1"}
        client = self.enterContext(TestClient(create_app(),base_url=ORIGIN))
        self.assertEqual(client.post("/api/auth/demo",headers=headers).json(),{})
        for method in (client.get, client.head):
            self.assertEqual(method("/api/qgis/archive").status_code, 404)
        self.assertEqual(client.get("/static/qgis/prestations_demo.qgz").status_code,404)
        def login(password):
            return client.post("/api/auth/login",headers=headers,json={"login":"personne","password":password})
        result = login(self.password)
        self.assertEqual(result.status_code,200,result.text)
        headers["X-Gemapi-Context"] = result.json()["context"]
        self.assertEqual(client.get("/api/base-summary",headers=headers).status_code,200)
        with closing(self.direct(self.password,host="localhost",sslmode="verify-full",
                                 sslrootcert=str(self.data/"server.crt"))) as direct:
            self.assertEqual(direct.execute("SELECT session_user,count(*) FROM gemapi.systemes").fetchone(),("personne",0))
            for stmt in ("INSERT INTO gemapi.systemes(designation) VALUES ('essai')", "SELECT * FROM voisin.temoin"):
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    direct.execute(stmt)
            with closing(self.direct(self.password)):
                with self.assertRaises(psycopg.OperationalError):
                    self.direct(self.password)
        for opts in ({"dbname":"postgres"}, {"host":"127.0.0.1","sslmode":"disable"},
                     {"host":"127.0.0.1","sslmode":"verify-full","sslrootcert":str(self.data/"server.crt")}):
            with self.assertRaises(psycopg.OperationalError):
                self.direct(self.password,**opts)
        self.account("profile","personne","--previous","consultation","--profile","prestations")
        with closing(self.direct(self.password)) as direct:
            self.assertEqual(direct.execute("""SELECT has_table_privilege('gemapi.prestations','UPDATE'),
                has_table_privilege('gemapi.systemes','UPDATE')""").fetchone(),(True,False))
        self.account("profile","personne","--previous","prestations","--profile","patrimoine")
        with closing(self.direct(self.password)) as direct:
            self.assertEqual(direct.execute("INSERT INTO gemapi.systemes(designation) VALUES ('Test') RETURNING modifie_par").fetchone(),("personne",))
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                direct.execute("TRUNCATE gemapi.systemes")
        self.account("profile","personne","--previous","patrimoine","--profile","consultation")
        self.assertIn(client.get("/api/auth/me").status_code,(401,503))
        new_password = secrets.token_urlsafe(32)
        self.account("rotate","personne",secret=new_password)
        self.assertNotEqual(login(self.password).status_code,200)
        response = login(new_password)
        self.assertEqual(response.status_code,200,response.text)
        headers["X-Gemapi-Context"] = response.json()["context"]
        for method in (client.get, client.head):
            self.assertEqual(method("/api/qgis/archive", headers=headers).status_code, 404)
        self.qualify_restore(client,headers)
        if os.getenv("PRODUCTION_TEST_APP_IMAGE") and os.getenv("PRODUCTION_TEST_BASEMAP_IMAGE"):
            self.qualify_compose(new_password)
        with closing(self.direct(new_password)) as active:
            self.account("revoke","personne")
            with self.assertRaises(psycopg.OperationalError):
                active.execute("SELECT 1")
        self.account("revoke","personne")
        self.assertEqual(self.admin.execute("SELECT count(*) FROM pg_stat_activity WHERE usename='personne'").fetchone()[0],0)
        self.assertIn(client.get("/api/auth/me").status_code,(401,503))
        self.assertNotEqual(login(new_password).status_code,200)
        self.assertIn("personne\tNOLOGIN",self.account("list"))
        self.account("rotate","personne",secret=new_password,success=False)
        logs = self.output+self.log.read_text()
        for value in (self.password,new_password,"SCRAM-SHA-256$"):
            self.assertFalse(value in logs, "Secret détecté dans les journaux de recette")

    @unittest.skipUnless(os.getenv("GEMAPI_TEST_DISTRIBUTION_QGIS") == "1", "Recette SIG facultative")
    def test_archive_qgis_901(self):
        self.install("install")
        self.account("create","personne","--profile","patrimoine","--limit","3",secret=self.password)
        with closing(self.direct(self.password)) as direct:
            direct.execute("INSERT INTO gemapi.systemes(designation) VALUES ('Recette SIG')")
        password = self.password
        folder = self.work / "packages"
        output = self.install("qgis", folder)
        path, = folder.glob("*.zip")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        self.assertIn("GEMAPI_QGIS_SHA256=" + digest, output)
        with ZipFile(path) as archive:
            self.assertEqual(set(archive.namelist()),
                             {"gemapi.qgz", "gemapi-app.zip", "manifest.json", "LISEZ-MOI.md", "LICENSE", "NOTICE"})
            manifest = json.loads(archive.read("manifest.json"))
            self.assertEqual((manifest["modele"], manifest["instance"], manifest["schema"]),
                             (901, self.instance, "gemapi"))
            self.assertEqual(manifest["projet_reference_sha256"],
                             hashlib.sha256((ROOT / "demo/prestations_demo.qgz").read_bytes()).hexdigest())
            self.assertEqual(set(manifest["sha256"]), set(archive.namelist()) - {"manifest.json"})
            for name, sha in manifest["sha256"].items():
                self.assertEqual(hashlib.sha256(archive.read(name)).hexdigest(), sha)
            for item in ("gemapi.qgz", "gemapi-app.zip"):
                with ZipFile(BytesIO(archive.read(item))) as inner:
                    for name in inner.namelist():
                        self.assertFalse(name.lower().endswith((".sqlite",".gpkg",".pgpass",".pem",".key")))
                        contents = inner.read(name)
                        for needle in (password.encode(), self.password.encode(), b"SCRAM-SHA-256$"):
                            self.assertFalse(needle in contents, "Secret détecté dans le kit")
                        if name.endswith(".qgs"):
                            root = ElementTree.fromstring(contents)
                            self.assertFalse(root.get("saveUser") or root.get("saveUserFull")
                                             or root.findtext("./projectMetadata/author"))
                            layers = [layer for layer in root.findall(".//projectlayers/maplayer")
                                      if layer.findtext("provider") == "postgres"]
                            self.assertEqual(len(layers),66)
                            self.assertTrue(all(layer.get("readOnly") == "1" for layer in layers))
                            sources = [layer.findtext("datasource") for layer in layers]
                            for source in sources:
                                self.assertIn(manifest["service"],source)
                                self.assertFalse(re.search(r"(?i)\b(?:host|user|password|authcfg|dbname|passfile)\s*=",source))
        self.qualify_qgis_provider(sources,password)

    def qualify_qgis_provider(self,sources,password):
        # Paramètres personnels hors du projet, lisibles du seul utilisateur.
        alias = "gemapi_"+self.instance.replace("-","")
        service = self.work/"service.conf"
        service.touch(mode=0o600)
        service.write_text(f"[{alias}]\nhost={self.sockdir}\nport={self.port}\ndbname=territory\n"
                           f"user=personne\npassword={password}\nrequire_auth=scram-sha-256\n")
        command = """import sys
from qgis.core import QgsApplication,QgsProviderRegistry,QgsVectorLayer
app=QgsApplication([],False)
app.setPrefixPath('/usr',True)
app.initQgis()
connection=QgsProviderRegistry.instance().providerMetadata('postgres').createConnection(sys.argv[1],{})
assert connection.executeSql("SELECT session_user")==[['personne']]
layer=QgsVectorLayer(sys.argv[2],'systèmes','postgres')
assert layer.isValid() and layer.featureCount()==1
"""
        source = next(src for src in sources if '"systemes"' in src)
        result = subprocess.run([sys.executable,"-c",command,"service='"+alias+"'",source],
                    env=os.environ|{"PGSERVICEFILE":str(service),"QT_QPA_PLATFORM":"offscreen"},
                    capture_output=True,text=True,timeout=180)
        self.assertFalse(password in result.stderr, "Secret détecté dans la sortie QGIS")
        self.assertEqual(result.returncode,0,result.stderr[-700:])

    def qualify_compose(self,password):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port = sock.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        envfile = self.work/"production.env"
        values = dict(AUTH_DEPLOYMENT="production",AUTH_ORIGIN=origin,AUTH_READER_GROUP="prod_read",
                      FIELD_INSTANCE_ID=self.instance,FIELD_DATA_EPOCH=os.environ["FIELD_DATA_EPOCH"],
                      GEMAPI_PORT=port,
                      DATABASE_URL=f"host=/run/pg port={self.port} dbname=territory",
                      GEMAPI_APP_IMAGE=os.environ["PRODUCTION_TEST_APP_IMAGE"],
                      GEMAPI_BASEMAP_IMAGE=os.environ["PRODUCTION_TEST_BASEMAP_IMAGE"])
        envfile.write_text("".join(f"{key}='{value}'\n" for key,value in values.items()))
        overrides = self.work/"socket.yaml"
        overrides.write_text(f"services:\n  app:\n    volumes:\n      - {self.sockdir}:/run/pg:ro\n")
        files = [ROOT/"compose.yaml",ROOT/"docker/compose.ghcr.yaml",overrides]
        base = ["docker","compose","-p","gemapi-prod-"+self.instance.replace("-",""),
                "--env-file",str(envfile)]
        for file in files:
            base.extend(["-f",str(file)])
        # Empêcher les réglages de la fixture hôte de surcharger ceux du conteneur.
        env = {k:v for k,v in os.environ.items() if k not in values}
        self.addCleanup(subprocess.run,[*base,"down","-v"],env=env,capture_output=True,check=True)
        with patch.dict(os.environ,env,clear=True):
            self.install("start","--env-file",envfile,"--override",files[1],"--override",overrides)
        for _ in range(80):
            try:
                with urlopen(origin+"/api/health",timeout=1) as response:
                    if response.status==200:
                        break
            except OSError:
                time.sleep(.5)
        else:
            self.fail("Le service HTTP de recette est resté indisponible sur le port jetable.")

        result = subprocess.run(["npx","--no-install","playwright","test","--workers=1",
                    "--output",str(self.work/"playwright"),"tests/e2e/gemapi-production-qgis.spec.js"],
                    cwd=ROOT,env=env|{"GEMAPI_E2E_URL":origin,"GEMAPI_TEST_PASSWORD":password,
                                      "GEMAPI_TEST_PRODUCTION":"1"},
                    capture_output=True,text=True,timeout=240)
        self.assertEqual(result.returncode,0,result.stdout[-2000:].replace(password,"[masqué]"))
        self.assertIn("1 passed", result.stdout)
        logs = subprocess.check_output([*base,"logs","--no-color"],env=env)
        for needle in (password.encode(), self.password.encode(), b"SCRAM-SHA-256$"):
            self.assertFalse(needle in logs, "Secret détecté dans les journaux Compose")

    def qualify_restore(self,client,headers):
        dump = self.work/"schema.dump"
        self.run_pg("pg_dump","-Fc","-n","gemapi","-f",dump,"territory")
        self.admin.execute("DROP SCHEMA gemapi CASCADE")
        self.run_pg("pg_restore","--exit-on-error","-d","territory",dump)
        self.install("check")
        self.admin.execute("GRANT UPDATE ON gemapi.systemes TO prod_read")
        self.install("check",success=False)
        self.admin.execute("REVOKE UPDATE ON gemapi.systemes FROM prod_read")
        self.install("check")
        self.admin.execute("CREATE ROLE gemapi_demo_test_web LOGIN IN ROLE prod_read")
        self.install("check",success=False)
        self.admin.execute("REVOKE prod_read FROM gemapi_demo_test_web")
        from production_accounts import set_password
        with self.admin.transaction():
            set_password(self.admin,"gemapi_demo_test_web",self.password)
        with self.assertRaises(psycopg.OperationalError):
            self.direct(self.password,user="gemapi_demo_test_web")
        refused = client.post("/api/auth/login",headers=headers,
                              json={"login":"gemapi_demo_test_web","password":self.password})
        self.assertNotEqual(refused.status_code,200)
        self.admin.execute("COMMENT ON DATABASE territory IS 'gemapi:montagny:restauree'")
        self.install("check",success=False)
        self.admin.execute("COMMENT ON DATABASE territory IS NULL")
        self.hba.write_text("local all all trust\n"+self.rules)
        self.run_pg("pg_ctl","-D",self.data,"reload")
        self.install("check",success=False)
        self.hba.write_text(self.rules)
        self.run_pg("pg_ctl","-D",self.data,"reload")
        self.install("check")


if __name__ == "__main__":
    unittest.main()
