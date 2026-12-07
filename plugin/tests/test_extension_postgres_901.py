"""Recette PyQGIS/PostgreSQL locale sur le Montagny jetable du harnais HTTP.

QT_QPA_PLATFORM=offscreen PYTHONPATH=.:webapp/backend:tests/model:plugin \
  .venv/bin/python plugin/tests/test_extension_postgres_901.py
"""
import os
from pathlib import Path
import tempfile
import socket
import subprocess
import threading
import time
from unittest.mock import patch
import unittest

from qgis.core import QgsApplication, QgsDataSourceUri, QgsProject, QgsProviderRegistry, QgsVectorLayer

from gemapi_app.creation import CreationDialog
from gemapi_app.management import list_prestations, load_prestation
from gemapi_app.permissions import prestation_permissions
from gemapi_app.plugin import resolve_map_prestation
from gemapi_app.postgres_901 import inspect
from gemapi_app.assistant import load_catalog
from gemapi_app.media_http import MediaError, MediaSession, configured_origin
from gemapi_app.record import TARGETS, build_delete, build_insert, build_update, targets_query
from gemapi_app.report_pdf import export_detailed_report, photo_slots
from gemapi_app.report_data import build_report_query, direct_attachment_label, prepare_rows
from gemapi_app.session_data import SessionData
from test_map_consultation import DisposableDemo, SCHEMA
from test_qgis_runtime import Interface


class Extension(DisposableDemo, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.folder = tempfile.TemporaryDirectory(prefix="gemapi-qgis-profil-")
        cls.addClassCleanup(cls.folder.cleanup)
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
        cls.app = QgsApplication([], False, cls.folder.name)
        cls.app.setPrefixPath("/usr", True)
        cls.app.initQgis()
        cls.iface = Interface()

    def connection(self, role):
        uri = QgsDataSourceUri()
        uri.setConnection(os.environ["PGHOST"], "5432", "demo_carte", role, self.password)
        provider = QgsProviderRegistry.instance().providerMetadata("postgres").createConnection(uri.connectionInfo(False), {})
        return inspect(provider, SCHEMA), uri

    def test_acces_et_refus_800(self):
        for role, write in (("lecture", False), ("prestation", True), ("patrimoine", True)):
            db, _ = self.connection(role)
            self.assertEqual(prestation_permissions(db), dict(select=True, insert=write, update=write, delete=write))
            self.assertEqual((db.login, db.schema, db.postgis, db.srid), (role, SCHEMA, "extensions", 2154))
        self.admin.execute('CREATE SCHEMA ancien; CREATE TABLE ancien.troncons(id uuid); GRANT USAGE ON SCHEMA ancien TO milieux_consultation')
        with self.assertRaisesRegex(ValueError, "901"):
            inspect(db.provider, "ancien")

    def test_prestation_et_rapport(self):
        db, uri = self.connection("prestation")
        uid = self.admin.execute("SELECT id::text FROM prestations WHERE origine_mesures='Patrimoine de rattachement' ORDER BY id LIMIT 1").fetchone()[0]
        uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
        anchor = QgsVectorLayer(uri.uri(False), "Fiches", "postgres")
        self.assertTrue(anchor.isValid())
        project = QgsProject.instance()
        project.addMapLayer(anchor)
        self.addCleanup(project.removeAllMapLayers)
        self.assertEqual(resolve_map_prestation(project, anchor.id(), uid), uid)
        session = SessionData(project)
        self.addCleanup(session.close)
        form = CreationDialog(self.iface, self.iface.mainWindow(), mode="edit", session=session)
        self.addCleanup(form.deleteLater)
        form.load_existing(session.connection(), uid)
        self.assertIn("Patrimoine de rattachement", form.historyLabel.text())
        self.assertTrue(form.saveButton.isEnabled(), form.statusLabel.text())
        self.assertEqual({row[0] for row in form.objects}, set(TARGETS))
        before = self.admin.execute("SELECT ST_AsEWKB(geom), origine_mesures, capture_le, longueur_m, surface_m2 FROM prestations WHERE id=%s", (uid,)).fetchone()
        old, links, wkt = form._snapshot()
        version = form._loaded_version
        form.intituleEdit.setText("Contrôle PyQGIS 901")
        form._save()
        self.assertTrue(form._save_completed, form.statusLabel.text())
        after = self.admin.execute("SELECT ST_AsEWKB(geom), origine_mesures, capture_le, longueur_m, surface_m2 FROM prestations WHERE id=%s", (uid,)).fetchone()
        self.assertEqual(before, after)
        stale = build_update(uid, version, old, {**old, "intitule":"Périmée"}, links, links, wkt, wkt,
                             srid=db.srid, schema=db.schema)
        self.assertEqual(db.executeSql(stale), [])
        self.assertEqual(len(list_prestations(db)), 100)
        records = prepare_rows(db.executeSql(build_report_query({}, db, include_geometry=True)))
        self.assertEqual(len(records), 100)
        self.assertTrue(all(direct_attachment_label(item) for item in records))
        destination = Path(self.folder.name) / "prestation-historique.pdf"
        pages = export_detailed_report([next(item for item in records if item["id"] == uid)],
                                       destination, include_photos=False, map_background="sans")
        self.assertGreaterEqual(pages, 1)
        self.assertTrue(destination.read_bytes().startswith(b"%PDF-"))
        evidence = os.environ.get("GEMAPI_QGIS_PDF_TEMOIN")
        if evidence:
            Path(evidence).write_bytes(destination.read_bytes())
        catalog = load_catalog(db, "structures_constitutives", for_interpretation=True)
        self.assertEqual(set(catalog["patrimoines"]), set(TARGETS))
        self.assertEqual(len(catalog["patrimoine"]), 3)
        row, links = load_prestation(db, uid)
        self.assertEqual(row[1], "Contrôle PyQGIS 901")
        self.assertEqual(len(links), 1)

    def test_creation_recapture_et_suppression(self):
        db, _ = self.connection("prestation")
        parents = self.admin.execute("SELECT id::text FROM digues ORDER BY id LIMIT 2").fetchall()
        source = self.admin.execute("SELECT type_prestation_id::text,prestataire_id::text,statut_id::text,"
                                    "technicien_id::text,date_debut::text,date_fin::text FROM prestations "
                                    "WHERE date_fin IS NOT NULL AND technicien_id IS NOT NULL LIMIT 1").fetchone()
        fields = dict(zip(("type_prestation_id","prestataire_id","statut_id","technicien_id","date_debut","date_fin"), source))
        fields["intitule"] = "Prestation témoin jetable"
        links = [("digues", item[0]) for item in parents]
        options = dict(srid=db.srid, schema=db.schema)
        uid = db.executeSql(build_insert(fields, links[:1], capture_parent=True, **options))[0][0]
        def state():
            return self.admin.execute("SELECT p.xmin::text, p.origine_mesures, p.capture_le, "
                                      "ST_AsEWKB(p.geom)=ST_AsEWKB(d.geom), ST_NumGeometries(p.geom) "
                                      "FROM prestations p JOIN digues d ON d.id=p.digue_id WHERE p.id=%s", (uid,)).fetchone()
        first = state()
        self.assertEqual(first[1::2], ("Patrimoine de rattachement", True))
        sql = build_update(uid, first[0], fields, fields, links[:1], links[1:], None, None,
                           previous_origin=first[1], **options)
        self.assertEqual(db.executeSql(sql)[0][0], uid)
        second = state()
        self.assertTrue(second[3])
        self.assertGreater(second[2], first[2])
        self.assertEqual(db.executeSql(sql), [])
        redraw = build_update(uid, second[0], fields, fields, links[1:], links[1:], None,
                              "MULTIPOINT((700001 6600001),(700002 6600002))", previous_origin=second[1], **options)
        self.assertEqual(db.executeSql(redraw)[0][0], uid)
        third = state()
        self.assertEqual((third[1], third[3], third[4]), ("Prestation", False, 2))
        self.assertEqual(db.executeSql(build_delete(uid, second[0], schema=db.schema)), [])
        self.assertEqual(db.executeSql(build_delete(uid, third[0], schema=db.schema))[0][0], uid)
        self.assertIsNone(state())

    def test_relations_hydrologiques_et_sites(self):
        db, _ = self.connection("lecture")
        for family, table, column in (("ah", "ah", "ah_id"), ("site_terrestre", "sites_terrestres", "site_terrestre_id")):
            for uid, in self.admin.execute(f"SELECT id::text FROM {table} ORDER BY id"):
                with self.subTest(family=family, uid=uid):
                    expected = {value for value, in self.admin.execute(
                        f"SELECT prestation_id::text FROM prestations__{table} WHERE {column}=%s", (uid,))}
                    result = prepare_rows(db.executeSql(build_report_query({family: [uid]}, db)))
                    self.assertEqual({row["id"] for row in result}, expected)
        line, uid = self.admin.execute("SELECT ST_AsText(geom,17),id::text FROM digues ORDER BY id LIMIT 1").fetchone()
        nearby = db.executeSql(targets_query(db, nearby_wkt=line, distance=0))
        self.assertIn(("digues", uid), {(family, key) for family, key, _ in nearby})
        self.assertEqual(self.admin.execute("SELECT count(*) FROM prestations").fetchone()[0], 100)

    def test_https_photos_et_identite_des_deux_connexions(self):
        import uvicorn
        from gemapi_webapp.app import create_app
        from dataclasses import replace
        from gemapi_app.pdf_runtime import worker_environment
        from gemapi_app.photo_paths import resolve_photo

        db, _ = self.connection("lecture")
        cert = Path(self.folder.name) / "localhost.crt"
        key = Path(self.folder.name) / "localhost.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                        "-keyout", str(key), "-out", str(cert)], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            origin = f"https://127.0.0.1:{sock.getsockname()[1]}"
            with patch.dict(os.environ, {"GEMAPI_WEB_ORIGIN": origin, "AUTH_ORIGIN": origin,
                                         "SSL_CERT_FILE": str(cert)}):
                server = uvicorn.Server(uvicorn.Config(create_app(), ssl_keyfile=str(key), ssl_certfile=str(cert),
                                                       access_log=False, log_level="error"))
                thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
                thread.start()
                try:
                    deadline = time.monotonic() + 10
                    while not server.started and time.monotonic() < deadline:
                        time.sleep(0.05)
                    self.assertTrue(server.started)
                    with self.assertRaises(MediaError):
                        MediaSession().login(replace(db, schema="pg_catalog"), self.password)
                    client = MediaSession()
                    try:
                        client.verify_origin()
                        client.login(db, self.password)
                        self.assertTrue(client.verified)
                        uid = self.admin.execute("SELECT id::text FROM prestations WHERE photo_1 IS NOT NULL AND "
                                                 "photo_1 IN (SELECT storage_key FROM photos) LIMIT 1").fetchone()[0]
                        preview = client.preview(uid, 1)
                        self.assertTrue(preview.startswith(b"\xff\xd8\xff"))
                        # Le bouton d’aperçu reste accessible au profil Consultation.
                        _, uri = self.connection("lecture")
                        uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
                        anchor = QgsVectorLayer(uri.uri(False), "Fiches", "postgres")
                        project = QgsProject.instance()
                        project.addMapLayer(anchor)
                        self.addCleanup(project.removeMapLayer, anchor.id())
                        session = SessionData(project)
                        self.addCleanup(session.close)
                        session.connection()
                        session._media = client
                        form = CreationDialog(self.iface, self.iface.mainWindow(), mode="view", session=session)
                        self.addCleanup(form.deleteLater)
                        form.load_existing(session.connection(), uid)
                        self.assertTrue(form.photosGroup.isEnabled())
                        form._view_photo(0)
                        self.assertFalse(form.photo1Preview.pixmap().isNull(), form.statusLabel.text())
                        record = next(item for item in prepare_rows(db.executeSql(
                            build_report_query({}, db, include_geometry=True))) if item["id"] == uid)
                        evidence = os.environ.get("GEMAPI_QGIS_PDF_PHOTOS")
                        photo_dir = Path(self.folder.name) / "preview"
                        photo_dir.mkdir()
                        record["photo_1"] = "0"*32 + ".jpg"
                        (photo_dir / record["photo_1"]).write_bytes(preview)
                        with patch.dict(os.environ, {"GEMAPI_PDF_PHOTOS": str(photo_dir)}):
                            slot = photo_slots(record)[0]
                            self.assertEqual(slot[0], "available")
                            width, height = slot[4]
                            report = Path(self.folder.name) / "rapport-photos.pdf"
                            export_detailed_report([record], report, map_background="sans")
                            contents = subprocess.check_output(["pdfimages", "-list", str(report)], text=True)
                            self.assertRegex(contents, rf"(?m)^\s*1\s+\d+\s+image\s+{width}\s+{height}\s+")
                            if evidence:
                                Path(evidence).write_bytes(report.read_bytes())

                        visit = self.admin.execute("SELECT id::text FROM photos ORDER BY id LIMIT 1").fetchone()[0]
                        self.assertTrue(client.visit_preview(visit).startswith(b"\xff\xd8\xff"))
                        with self.assertRaisesRegex(MediaError, "404"):
                            client.preview("00000000-0000-0000-0000-000000000001", 2)
                        self.admin.execute("REVOKE milieux_consultation FROM lecture")
                        try:
                            with self.assertRaisesRegex(MediaError, "403"):
                                client.preview(uid, 1)
                        finally:
                            self.admin.execute("GRANT milieux_consultation TO lecture")
                    finally:
                        client.close()
                    with patch.dict(os.environ, {"SSL_CERT_FILE": ""}):
                        with self.assertRaises(MediaError):
                            MediaSession().verify_origin()
                finally:
                    server.should_exit = True
                    thread.join(15)
                    self.assertFalse(thread.is_alive())
        for address in ("http://127.0.0.1", "https://a@b", "https://host/project", "file:///tmp/"):
            with patch.dict(os.environ, {"GEMAPI_WEB_ORIGIN": address}), self.assertRaises(MediaError):
                configured_origin()
        self.assertIsNone(resolve_photo(str(cert)))
        env = worker_environment("/usr", "/usr/bin/python3", environment={"PGPASSWORD":"fixture",
                   "MISTRAL_API_KEY":"fixture","GEMAPI_WEB_ORIGIN":"https://example.invalid","LANG":"fr_FR"})
        self.assertNotIn("PGPASSWORD", env)
        self.assertNotIn("MISTRAL_API_KEY", env)
        self.assertNotIn("GEMAPI_WEB_ORIGIN", env)


if __name__ == "__main__":
    unittest.main(verbosity=2)
