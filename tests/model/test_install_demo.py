"""Recette DEPLOY-01 sur un cluster PostgreSQL/PostGIS jetable avec TLS."""
from argparse import Namespace
from contextlib import redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import install_demo as installer
import prepare_qgis_demo
from demo_runtime import install_photos, photo_plan, reset_media


class DemoInstallTests(unittest.TestCase):
    def test_photo_budget(self):
        from demo_runtime import photo_files
        files = photo_files(ROOT / "demo/photos")
        self.assertEqual((len(files), sum(p.stat().st_size for p in files)), (36, 6_067_448))
        with patch("demo_runtime.PHOTO_BYTES_MAX", 6_000_000):
            with self.assertRaisesRegex(ValueError, "plafond"):
                photo_files(ROOT / "demo/photos")

    def test_media_is_additive_and_reports_conflicts(self):
        fixtures = ROOT / "demo/photos"
        plan = photo_plan(fixtures)
        with TemporaryDirectory() as directory:
            root = Path(directory)
            volume = root / "photos"
            install_photos(fixtures, volume, seed=True)
            copies = {root / key: original for key, original in plan.items() if original}
            absent = [root / key for key, original in plan.items() if original is None]
            self.assertEqual((len(copies), len(absent)), (123, 20))
            self.assertEqual(set(volume.iterdir()), set(copies))
            self.assertEqual(len({p.stat().st_ino for p in copies}), len(copies))
            for path, source in copies.items():
                self.assertEqual(path.read_bytes(), source.read_bytes())
                self.assertFalse(path.samefile(source))
            (volume / "extra.jpg").write_bytes(b"operator")
            install_photos(fixtures, volume, seed=False)
            twins = [path for path, original in copies.items() if original.name == "photo_4x3.jpg"]
            edited, same_source = twins[:2]
            edited.write_bytes(b"edited")
            self.assertEqual(same_source.read_bytes(), copies[edited].read_bytes())
            with self.assertRaisesRegex(ValueError, "Photographie différente"):
                install_photos(fixtures, volume, seed=True)
            self.assertEqual(edited.read_bytes(), b"edited")
            edited.unlink()
            os.link(same_source, edited)
            with self.assertRaisesRegex(ValueError, "Photographie différente ou liée"):
                install_photos(fixtures, volume, seed=True)
            edited.unlink()
            absent[0].write_bytes(b"operator")
            with self.assertRaisesRegex(ValueError, "attendue absente"):
                install_photos(fixtures, volume, seed=True)
            self.assertFalse(edited.exists())
            self.assertEqual((volume / "extra.jpg").read_bytes(), b"operator")
            with self.assertRaisesRegex(ValueError, "Volume média dédié absent"):
                reset_media(fixtures, root)
            with patch("demo_runtime.is_mounted", return_value=True):
                reset_media(fixtures, root)
            install_photos(fixtures, volume, seed=False)
            self.assertEqual(set(volume.iterdir()), set(copies))
            self.assertFalse(any(path.exists() for path in absent))

    @staticmethod
    def options(mode=None):
        return Namespace(database=None, db_host=None, db_port=None, web_port=None,
                         env_file=None, ca=None, maintenance_db=None, cluster=None,
                         mode=mode, approve_local=True, recover_env=None, prepare_env_only=False)

    def test_public_origin_is_recorded_and_protects_the_generated_configuration(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            private = root / ".gemapi-demo"
            private.mkdir()
            shutil.copy(ROOT / ".env.example", root)
            local = {"project": "test-public", "transport": "socket", "socket": "/run/postgresql"}
            options = self.options()
            options.public_origin = "https://gemapi.dev"
            with patch.object(installer, "ROOT", root), patch.object(installer, "PRIVATE", private):
                settings = installer.load_settings(options)
                self.assertEqual(installer.load_settings(self.options()), settings)
                config = installer.runtime_config(settings, "reader", "demo", local)
                self.assertEqual(config["AUTH_ORIGIN"], options.public_origin)
                self.assertIn("docker/compose.demo-public.yaml", config["COMPOSE_FILE"].split(":"))
                self.assertIn("docker/compose.demo-socket.yaml", config["COMPOSE_FILE"].split(":"))
                self.assertIn("docker/compose.demo-qgis.yaml", config["COMPOSE_FILE"].split(":"))
                self.assertEqual(config["COMPOSE_PROJECT_NAME"], local["project"])

    def test_incompatible_configuration_is_refused_before_local_preparation(self):
        for text in ("existing-private-settings", "DATABASE_URL=private-production-dsn",
                     "AUTH_DEPLOYMENT=production", "COMPOSE_FILE=elsewhere.yaml",
                     "DATABASE_AI_READONLY_URL=private-secret", "PGHOST=elsewhere",
                     "MISTRAL_API_KEY=first\nMISTRAL_API_KEY=second",
                     "MISTRAL_API_KEY=$(touch sentinel)", "GEMAPI_ENVIRONMENT=production",
                     "GEMAPI_LOCAL_POSTGRES_PASSWORD=private-secret"):
            with self.subTest(key=text.partition("=")[0]), TemporaryDirectory() as directory:
                root = Path(directory)
                shutil.copy(ROOT / ".env.example", root)
                target = root / ".env"
                target.write_text(text)
                with patch.object(installer, "ROOT", root), patch.object(installer, "PRIVATE", root), \
                     patch.object(installer.local_pg, "prepare") as prepare:
                    with self.assertRaises(ValueError) as error:
                        installer.dispatch(self.options("local"))
                    prepare.assert_not_called()
                    self.assertNotIn("private-secret", str(error.exception))
                self.assertEqual(target.read_text(), text)
                self.assertFalse((root / ".env.demo").exists())
                self.assertFalse((root / "installation.json").exists())

    def test_new_resume_rotate_and_restart(self):
        template = (ROOT / ".env.example").read_text()
        secret = "synthetic-$cash # literal"
        for initial in (None, template, template.replace("MISTRAL_API_KEY=", f"MISTRAL_API_KEY='{secret}'")):
            with self.subTest(prepared=initial is not None, provider=bool(initial and secret in initial)), \
                 TemporaryDirectory() as directory:
                root = Path(directory)
                private = root / ".gemapi-demo"
                private.mkdir()
                shutil.copy(ROOT / ".env.example", root)
                target = root / ".env"
                if initial is not None:
                    target.write_text(initial)
                local = {"project": "gemapi-test", "transport": "socket", "socket": "/run/postgresql"}
                (private / "local.json").write_text(json.dumps(local))
                logs = io.StringIO()
                with patch.object(installer, "ROOT", root), patch.object(installer, "PRIVATE", private), \
                     patch.object(installer, "verify_http"), patch.object(installer, "install_sql") as sql, \
                     patch.object(installer.subprocess, "run") as run, redirect_stdout(logs):
                    run.return_value.stdout = "d6974a8f-88aa-49ef-a030-abeb2b4a1a48"
                    installer.install(self.options(), local)
                    self.assertFalse((root / ".env.demo").exists())
                    archive = private / "before-install.env.backup"
                    self.assertEqual(archive.exists(), initial is not None)
                    if initial is not None:
                        self.assertTrue(archive.read_text() == initial)
                        self.assertEqual(archive.stat().st_mode & 0o777, 0o600)
                    self.assertEqual(target.stat().st_mode & 0o777, 0o600)
                    installed_values, _ = installer.demo_env.assignments(target.read_text(), None)
                    self.assertGreaterEqual(len(installed_values["LIDAR_INTERNAL_TOKEN"]), 32)
                    self.assertGreaterEqual(len(installed_values["BASEMAP_ADMIN_TOKEN"]), 32)
                    settings = (private / "installation.json").read_bytes()
                    if initial and secret in initial:
                        self.assertIn(f"MISTRAL_API_KEY='{secret}'", target.read_text())
                    edited = target.read_text().replace(
                        next(line for line in target.read_text().splitlines() if line.startswith("MISTRAL_API_KEY=")),
                        "MISTRAL_API_KEY=synthetic-renewed")
                    target.write_text("# commentaire opérateur\n" + edited)
                    run.reset_mock()
                    installer.install(self.options(), local)
                    installer.dispatch(self.options("start"))
                    self.assertEqual(sql.call_count, 1)
                    commands = [call.args[0] for call in run.call_args_list]
                    self.assertEqual(sum(cmd[-3:] == ["up", "-d", "--no-build"] for cmd in commands), 2)
                    self.assertFalse(any("build" in cmd for cmd in commands))
                    self.assertEqual(target.read_text(), "# commentaire opérateur\n" + edited)
                    self.assertEqual(settings, (private / "installation.json").read_bytes())
                    for mutation in (edited.replace("DATABASE_SCHEMA='gemapi'", "DATABASE_SCHEMA=foreign"),
                                     edited.replace("FIELD_DATA_EPOCH=", "#FIELD_DATA_EPOCH=")):
                        target.write_text(mutation)
                        run.reset_mock()
                        with self.assertRaisesRegex(ValueError, "configuration technique"):
                            installer.dispatch(self.options("start"))
                        with self.assertRaisesRegex(ValueError, "configuration technique"):
                            installer.install(self.options(), local)
                        run.assert_not_called()
                    self.assertNotIn(secret, logs.getvalue())
                    self.assertNotIn("synthetic-renewed", logs.getvalue())

    def test_existing_installation_keeps_recorded_alternate_file_and_identity(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            private = root / ".gemapi-demo"
            private.mkdir()
            shutil.copy(ROOT / ".env.example", root)
            original = b"AUTH_DEPLOYMENT=production\n"
            (root / ".env").write_bytes(original)
            options = self.options()
            options.env_file = ".env.demo"
            local = {"project": "gemapi-test", "transport": "socket", "socket": "/run/postgresql"}
            with patch.object(installer, "ROOT", root), patch.object(installer, "PRIVATE", private):
                settings = installer.load_settings(options)
                database = settings["database"]
                config = installer.runtime_config(settings, database + "_consultation", database + "_web", local)
                snapshot = "".join(f"{key}='{value}'\n" for key, value in config.items())
                (private / "compose.env").write_text(snapshot)
                (private / "local.json").write_text(json.dumps(local))
                (root / ".env.demo").write_text(snapshot + "MISTRAL_API_KEY=updated\n")
                with patch.object(installer.subprocess, "run") as run:
                    installer.dispatch(self.options("start"))
                    self.assertEqual(run.call_args.args[0][-3:], ["up", "-d", "--no-build"])
                self.assertEqual((root / ".env").read_bytes(), original)
                self.assertEqual(installer.load_settings(options), settings)

    def test_concurrent_operator_edit_is_kept_and_links_are_refused(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copy(ROOT / ".env.example", root)
            (root / ".gemapi-demo").mkdir(mode=0o700)
            path = root / ".env"
            path.write_text("MISTRAL_API_KEY=initial")
            prepared = installer.demo_env.configuration(root, path)
            path.write_text("MISTRAL_API_KEY=edited")
            with self.assertRaisesRegex(ValueError, "modifié pendant"):
                installer.demo_env.write_configuration(path, *prepared, {})
            self.assertEqual(path.read_text(), "MISTRAL_API_KEY=edited")
            path.unlink()
            path.symlink_to(root / ".env.example")
            with self.assertRaisesRegex(ValueError, "sans lien"):
                installer.demo_env.configuration(root, path)

    def test_epoch_edit_preserves_other_bytes(self):
        old = "# configuration opérateur\r\nFIELD_DATA_EPOCH='ancien' # génération\r\n\r\n# fin"
        _, lines = installer.demo_env.assignments(old)
        self.assertEqual(installer.demo_env.rendered(old, lines, {"FIELD_DATA_EPOCH": "'nouveau'"}),
                         old.replace("'ancien'", "'nouveau'"))

    def test_media_volume_must_be_exclusive_and_local(self):
        from demo_reset import media_target

        container = "c" * 64
        volume = {"Driver": "local", "Options": None, "Labels": {
            "com.docker.compose.project": "qualification", "com.docker.compose.volume": "media"}}
        mount = {"Name": "qualification_media", "Type": "volume", "RW": True,
                 "Destination": "/var/lib/gemapi/media"}

        def compose(*args, **kwargs):
            return subprocess.CompletedProcess(args, 0, stdout=container)

        for other_user, options, project, success in [
            (False, None, "qualification", True),
            (True, None, "qualification", False),
            (False, {"device": "/srv/partage"}, "qualification", False),
            (False, None, "tiers", False),
        ]:
            with self.subTest(other_user=other_user, options=options, project=project):
                volume["Options"] = options
                volume["Labels"]["com.docker.compose.project"] = project
                responses = [str(ROOT), "qualification", json.dumps([mount]), json.dumps([volume]),
                             container + ("\n" + "d" * 64 if other_user else ""), container]
                with patch("demo_reset.subprocess.check_output", side_effect=responses):
                    if success:
                        self.assertEqual(media_target(compose, {}, ROOT, "qualification"),
                                         "qualification_media")
                    else:
                        with self.assertRaises(ValueError):
                            media_target(compose, {}, ROOT, "qualification")

    def test_prepare_only_recovers_external_or_in_place_file(self):
        for external in (True, False):
            with self.subTest(external=external), TemporaryDirectory() as directory:
                root = Path(directory) / "clone"
                private = root / ".gemapi-demo"
                private.mkdir(parents=True, mode=0o700)
                shutil.copy(ROOT / ".env.example", root)
                target = root / ".env"
                source = root.parent / "old.env" if external else target
                old = ("AUTH_DEPLOYMENT=demo\r\nDATABASE_URL=host=obsolete\r\n"
                       "GEMAPI_LOCAL_POSTGRES_PASSWORD=old-password\r\n"
                       "FIELD_INSTANCE_ID=old-instance\r\nOTHER_SECRET=unused\r\n"
                       "MISTRAL_API_KEY='synthetic-$test # literal' # unrelated metadata\r\n"
                       "RADAR_API_KEY=synthetic-radar\r\nAUTH_MAX_SESSIONS=13\r\nINFOCLIMAT_API_KEY=reserved\r\n").encode()
                if external:
                    shutil.copy(root / ".env.example", target)
                source.write_bytes(old)
                options = self.options()
                options.recover_env = source
                options.prepare_env_only = True
                output = io.StringIO()
                with patch.object(installer, "ROOT", root), patch.object(installer, "PRIVATE", private), \
                     patch.object(installer.subprocess, "run") as docker, \
                     patch.object(installer.local_pg, "prepare") as prepare, redirect_stdout(output):
                    docker.return_value.stdout = b""
                    installer.dispatch(options)
                    prepare.assert_not_called()
                    self.assertEqual(docker.call_count, 1)
                    self.assertEqual(docker.call_args.args[0][:3], ["docker", "ps", "-aq"])
                    self.assertFalse((private / "installation.json").exists())
                    self.assertTrue((private / "source.env.backup").read_bytes() == old)
                    self.assertEqual((private / "source.env.backup").stat().st_mode & 0o777, 0o600)
                    self.assertEqual(target.stat().st_mode & 0o777, 0o600)
                    if external:
                        self.assertTrue(source.read_bytes() == old)
                        self.assertTrue((private / "destination.env.backup").read_bytes() == (root / ".env.example").read_bytes())
                    expected = (root / ".env.example").read_text().replace(
                        "MISTRAL_API_KEY=\n", "MISTRAL_API_KEY='synthetic-$test # literal'\n"
                    ).replace("RADAR_API_KEY=\n", "RADAR_API_KEY=synthetic-radar\n").replace("AUTH_MAX_SESSIONS=20", "AUTH_MAX_SESSIONS=13").replace(
                        "INFOCLIMAT_API_KEY=\n", "INFOCLIMAT_API_KEY=reserved\n")
                    self.assertTrue(target.read_text() == expected)
                    self.assertNotIn("synthetic-", output.getvalue())
                    installer.demo_env.configuration(root, target)

    def test_durable_user_file_keeps_comments_during_installation_and_new_setup(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            private = root / ".gemapi-demo"
            private.mkdir()
            shutil.copy(ROOT / ".env.example", root)
            path = root / ".env"
            path.write_text("# Repère opérateur\nMISTRAL_API_KEY='synthetic-key' # fournisseur\n"
                            "DATABASE_SCHEMA=gemapi # schéma attribué\n")
            prepared = installer.demo_env.configuration(root, path)
            installer.demo_env.write_configuration(path, *prepared, {
                "DATABASE_SCHEMA": "gemapi", "AUTH_DEPLOYMENT": "demo", "FIELD_DATA_EPOCH": "old-epoch"})
            self.assertIn("DATABASE_SCHEMA='gemapi' # schéma attribué", path.read_text())
            self.assertIn("AROME_API_KEY=\n", path.read_text())
            _, _, fresh = installer.demo_env.recovery_plan(root, path)
            self.assertIn("# Repère opérateur\nMISTRAL_API_KEY='synthetic-key' # fournisseur", fresh)
            self.assertIn("DATABASE_SCHEMA=gemapi # schéma attribué", fresh)
            self.assertNotIn("old-epoch", fresh)

    def test_recovery_refuses_ambiguous_or_installed_targets(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            private = root / ".gemapi-demo"
            private.mkdir()
            shutil.copy(ROOT / ".env.example", root)
            source = root / "legacy"
            target = root / ".env"
            source.write_text("MISTRAL_API_KEY=synthetic-source")
            options = self.options()
            options.recover_env = source
            options.prepare_env_only = True
            with patch.object(installer, "ROOT", root), patch.object(installer, "PRIVATE", private), \
                 patch.object(installer.subprocess, "run") as docker:
                docker.return_value.stdout = b"existing-container"
                with self.assertRaisesRegex(ValueError, "conteneurs"):
                    installer.dispatch(options)
                docker.return_value.stdout = b""
                marker = private / "local.json"
                marker.touch()
                with self.assertRaisesRegex(ValueError, "état"):
                    installer.dispatch(options)
                marker.unlink()
                for text, in_place in (("AUTH_DEPLOYMENT=production", True), ("DATABASE_URL=foreign", True),
                                       ("MISTRAL_API_KEY=another", False),
                                       ("AUTH_DEPLOYMENT=demo\nMISTRAL_API_KEY=duplicate", True)):
                    target.write_text(text + ("\nMISTRAL_API_KEY=synthetic-source" if in_place else ""))
                    options.recover_env = target if in_place else source
                    before = target.read_bytes()
                    with self.assertRaises(ValueError):
                        installer.dispatch(options)
                    self.assertTrue(target.read_bytes() == before)
                self.assertEqual(list(private.iterdir()), [])

    @unittest.skipUnless(shutil.which("pg_config") and shutil.which("openssl"),
                         "PostgreSQL et openssl requis")
    def test_sql_tls_permissions_and_reexecution(self):
        bindir = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
        if not (bindir / "initdb").is_file() or os.getuid() == 0:
            self.skipTest("Serveur PostgreSQL et compte Unix non root requis")

        with TemporaryDirectory(prefix="gemapi-deploy-test-") as directory:
            root = Path(directory)
            data = root / "pgdata"
            subprocess.run([bindir / "initdb", "-D", data, "-U", "postgres", "-A", "trust",
                            "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
            cert, key = data / "server.crt", data / "server.key"
            subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                            "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                            "-days", "1", "-keyout", key, "-out", cert],
                           check=True, capture_output=True)
            key.chmod(0o600)
            database = "gemapi_demo_test"
            login = database + "_web"
            groups = tuple(database + suffix for suffix in ("_consultation", "_prestations", "_patrimoine"))
            scoped = (f"hostssl {database} {login} 127.0.0.1/32 scram-sha-256\n"
                      f"host all {login} all reject\n"
                      f"local all {login} reject\n"
                      f"hostssl {database} {database}_qgis_sig 127.0.0.1/32 scram-sha-256\n")
            hba = data / "pg_hba.conf"
            hba.write_text(scoped + "local all postgres trust\nhostssl all postgres 127.0.0.1/32 scram-sha-256\n")
            try:
                with socket.socket() as listener:
                    listener.bind(("127.0.0.1", 0))
                    port = str(listener.getsockname()[1])
            except PermissionError:
                self.skipTest("Sockets TCP interdits dans cet environnement")
            control = [bindir / "pg_ctl", "-D", data]
            subprocess.run([*control, "-l", root / "postgres.log", "-o",
                            f"-c listen_addresses=127.0.0.1 -c ssl=on -p {port} -k {root}", "-w", "start"],
                           check=True, stdout=subprocess.DEVNULL)
            try:
                with patch.dict(os.environ, {"PGHOST": str(root), "PGPORT": port, "PGUSER": "postgres"}), \
                     patch.object(installer, "PRIVATE", root):
                    installer.psql("postgres", "ALTER ROLE postgres PASSWORD 'DbaSynth_123';",
                                   installer.admin_environment())
                    admin_pass = root / "admin-pass"
                    admin_pass.write_text(f"localhost:{port}:*:postgres:DbaSynth_123\n")
                    admin_pass.chmod(0o600)
                    with patch.dict(os.environ, {"PGHOST": "localhost", "PGSSLROOTCERT": str(cert),
                                                 "PGPASSFILE": str(admin_pass)}):
                        self.qualify_sql(root, database, groups, login, cert, bindir)
            finally:
                subprocess.run([*control, "-m", "fast", "-w", "stop"],
                               check=True, stdout=subprocess.DEVNULL)

    def qualify_sql(self, root, database, groups, login, cert, bindir):
        env = installer.admin_environment()
        query = lambda statement, db="postgres": installer.psql(db, statement, env)
        query("CREATE DATABASE digues_app;")
        query("CREATE TABLE public.temoin (value text); INSERT INTO public.temoin VALUES ('intact');", "digues_app")
        query("CREATE DATABASE gemapi_demo_existing;")
        with self.assertRaisesRegex(ValueError, "provenance incompatible"):
            # An unrelated installation may have supplied valid dedicated HBA entries.
            with patch.object(installer, "check_hba"):
                other = {"database": "gemapi_demo_existing", "maintenance_db": "postgres"}
                installer.install_sql(other, groups, login, "foreign")
        settings = {"database": database, "maintenance_db": "postgres", "password": "Synthetique_24",
                    "instance": str(uuid4()), "epoch": str(uuid4()), "db_port": int(env["PGPORT"])}
        marker = installer.installation_marker(settings)
        with self.assertRaisesRegex(ValueError, "Isoler le login public"):
            installer.check_hba(lambda _: '[[], false]', database, login)
        incomplete = root / "incomplete"
        incomplete.mkdir()
        (incomplete / "fixture.jpg").touch()
        with patch.object(installer, "PHOTOS", incomplete), self.assertRaisesRegex(ValueError, "JPEG originaux"):
            installer.install_sql(settings, groups, login, marker)
        plan = photo_plan(installer.PHOTOS)
        original_key = next(key for key, source in plan.items() if source)
        plan["photos/cle-de-recette-erronee.jpg"] = plan.pop(original_key)
        with patch.object(installer, "photo_plan", return_value=plan), self.assertRaises(subprocess.CalledProcessError):
            installer.install_sql(settings, groups, login, marker)
        self.assertEqual(query("SELECT count(*) FROM pg_extension WHERE extname='postgis'", database), "0")
        self.assertEqual(query(f"SELECT count(*) FROM pg_roles WHERE rolname='{login}'"), "0")
        installer.install_sql(settings, groups, login, marker)

        installer.publish(root / "installation.json", json.dumps(settings).encode())
        (root / "installed").touch()
        with patch.object(prepare_qgis_demo, "PRIVATE", root):
            service = prepare_qgis_demo.prepare("sig", "consultation", None)
            self.assertEqual(prepare_qgis_demo.prepare("sig", "consultation", None), service)
        alias = "gemapi_" + settings["instance"].replace("-", "")
        result = subprocess.check_output(
            ["psql", "-XAtw", "service=" + alias, "-c",
             "SELECT session_user, current_setting('default_transaction_read_only'), "
             "has_table_privilege('gemapi.systemes','UPDATE')"],
            env={"PATH": os.environ["PATH"], "PGSERVICEFILE": str(service)}, text=True)
        self.assertEqual(result.strip(), f"{database}_qgis_sig|on|f")
        self.assertEqual(service.stat().st_mode & 0o777, 0o600)

        counts = query("""SELECT (SELECT count(*) FROM gemapi.communes),
            (SELECT count(*) FROM gemapi.contour_administratif),
            (SELECT count(*) FROM gemapi.bassin_hydrographique),
            (SELECT count(*) FROM gemapi.cours_eau),
            (SELECT count(*) FROM gemapi.systemes),
            (SELECT count(*) FROM gemapi.prestations),
            (SELECT count(*) FROM gemapi.desordres),
            (SELECT count(*) FROM gemapi.observations);""", database)
        self.assertEqual(counts, "64|1|1|105|4|100|101|166")
        def fingerprint():
            dump = subprocess.check_output(
                [bindir / "pg_dump", "--schema=gemapi", "--data-only", database], env=env
            )
            return hashlib.sha256(b"\n".join(
                line for line in dump.splitlines() if not line.startswith((b"\\restrict ", b"\\unrestrict "))
            )).hexdigest()

        before = fingerprint()

        passfile = root / "passfile"
        passfile.write_text(f"localhost:{env['PGPORT']}:*:{login}:{settings['password']}\n")
        passfile.chmod(0o600)
        public_env = {**env, "PGHOST": "localhost", "PGUSER": login, "PGPASSFILE": str(passfile),
                      "PGSSLROOTCERT": str(cert), "PGREQUIREAUTH": "scram-sha-256"}
        self.assertEqual(installer.psql(database, f"""
            SELECT ssl, pg_has_role(current_user, '{groups[2]}', 'USAGE'),
                   has_database_privilege(current_database(), 'CREATE'),
                   has_schema_privilege('gemapi', 'CREATE'),
                   has_table_privilege('gemapi.systemes', 'TRUNCATE'),
                   EXISTS (SELECT FROM pg_roles WHERE pg_has_role(oid, 'MEMBER')
                           AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
            FROM pg_stat_ssl WHERE pid=pg_backend_pid();
        """, public_env), "t|t|f|f|f|f")
        self.assertEqual(installer.psql(database, r"""
            BEGIN;
            INSERT INTO gemapi.systemes (designation) VALUES ('Témoin DEPLOY-03') RETURNING id \gset
            UPDATE gemapi.systemes SET commentaire='modifié' WHERE id=:'id' RETURNING commentaire;
            DELETE FROM gemapi.systemes WHERE id=:'id' RETURNING designation;
            ROLLBACK;
        """, public_env), "modifié\nTémoin DEPLOY-03")
        forbidden = subprocess.run(["psql", "-XAtw", "-d", "digues_app", "-c", "SELECT 1"],
                                   env=public_env, capture_output=True, text=True)
        self.assertNotEqual(forbidden.returncode, 0)
        self.assertIn("rejects connection", forbidden.stderr)
        installer.install_sql(settings, groups, login, marker)
        self.assertEqual(query("SELECT value FROM public.temoin;", "digues_app"), "intact")
        self.assertEqual(before, fingerprint())


if __name__ == "__main__":
    unittest.main()
