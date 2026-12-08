"""Assistant du ZIP PostgreSQL 901 sur Montagny jetable et réponse Mistral simulée.

QT_QPA_PLATFORM=offscreen PYTHONPATH=.:webapp/backend:tests/model .venv/bin/python plugin/tests/test_assistant_integration.py
"""

from hashlib import sha256
import gc
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from zipfile import ZipFile


def run():
    from psycopg import sql
    from qgis.PyQt.QtCore import QCoreApplication, QEvent, QEventLoop, QTimer
    from qgis.PyQt.QtWidgets import QMessageBox
    from qgis.core import QgsApplication, QgsDataSourceUri, QgsProject, QgsVectorLayer
    from plugin.tools.build_plugin import validate_archive, validate_plugin, write_archive
    from test_map_consultation import DisposableDemo, SCHEMA

    class Assistant901(DisposableDemo, unittest.TestCase):
        def test_assistant_du_paquet(self):
            directory = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="gemapi-assistant-901-")))
            archive = write_archive(validate_plugin(), directory / "gemapi-app.zip")
            validate_archive(archive)
            digest = sha256(archive.read_bytes()).hexdigest()
            if expected := os.getenv("GEMAPI_ASSISTANT_ZIP_SHA"):
                self.assertEqual(digest, expected)
            print("SHA-256 du paquet assistant", digest, flush=True)
            with ZipFile(archive) as contents:
                contents.extractall(directory)
            sys.path.insert(0, str(directory))
            runtime = importlib.import_module("gemapi_app")
            self.assertEqual(Path(runtime.__file__).resolve().parent, directory / "gemapi_app")
            from gemapi_app import assistant as engine, assistant_dialog
            from gemapi_app.record import TARGETS
            from test_assistant import COMPLETE_PHRASE, FULL, PHRASE, proposal, response
            from test_assistant_qgis import Reply
            from test_qgis_runtime import Interface
            iface, project = Interface(), QgsProject.instance()
            self.admin.execute("INSERT INTO prestataires(nom) VALUES ('Veolia')")
            tech = self.admin.execute("INSERT INTO techniciens(prenom,nom) VALUES ('Jean','Dubois') RETURNING id::text").fetchone()[0]
            names = {"ah_ouvrage": FULL["patrimoine"], "ah_stockage": "Stockage fictif Assistant", "vegetation": "Zone fictive Assistant"}
            targets = {}
            for family, label in names.items():
                field = "designation" if family == "vegetation" else "nom"
                query = sql.SQL("UPDATE {t} SET {f}=%s WHERE id=(SELECT id FROM {t} ORDER BY id LIMIT 1) RETURNING id::text").format(
                    t=sql.Identifier(family), f=sql.Identifier(field))
                targets[family] = self.admin.execute(query, (label,)).fetchone()[0]
            count = lambda: self.admin.execute("SELECT count(*) FROM prestations").fetchone()[0]
            before = count()
            self.assertEqual(before, 100)

            def open_plugin(role):
                project.clear()
                uri = QgsDataSourceUri()
                uri.setConnection(os.environ["PGHOST"], "5432", "demo_carte", role, self.password)
                uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
                layer = QgsVectorLayer(uri.uri(False), "Prestations", "postgres")
                self.assertTrue(layer.isValid())
                project.addMapLayer(layer)
                plugin = runtime.classFactory(iface)
                plugin.initGui()
                plugin.show_dialog()
                return plugin

            reader = open_plugin("lecture")
            try:
                self.assertFalse(reader.home.assistantButton.isEnabled())
                with self.assertRaisesRegex(ValueError, "INSERT"):
                    reader.open_creation_draft({}, [])
            finally:
                reader.unload()
            plugin = open_plugin("prestation")
            try:
                self.assertTrue(plugin.home.assistantButton.isEnabled())
                plugin.home.assistantButton.click()
                assistant = plugin.assistant
                self.assertTrue(assistant.isVisible())
                self.assertEqual(plugin.session.connection().login, "prestation")
                ticks = []
                heartbeat = QTimer()
                heartbeat.timeout.connect(lambda: ticks.append(True))
                heartbeat.start(5)

                def send(text, raw):
                    reply = Reply(raw)
                    with (patch.object(assistant, "network", Mock(post=Mock(return_value=reply))),
                          patch.object(assistant_dialog, "read_api_key", return_value="cle-simulee")):
                        assistant.submit_user_message(text)
                    self.assertIs(assistant._reply, reply, assistant.history.toPlainText())
                    loop = QEventLoop()
                    reply.finished.connect(loop.quit)
                    QTimer.singleShot(25, reply.complete)
                    QTimer.singleShot(5000, loop.quit)
                    loop.exec_()
                    self.assertIsNone(assistant._reply)

                send(PHRASE, response(**(FULL | {"date_fin":None, "message":"Quelle est la date de fin ?"})))
                self.assertFalse(assistant.open_button.isEnabled())
                self.assertEqual(assistant.draft.names.get("date_debut"), "2026-11-11")
                send("Le même jour.", response(date_fin="MEME_JOUR", message="Je complète la date de fin."))
                # Le catalogue qualifie l’ouvrage par le nom de son AH. Le nom
                # court dicté exige une confirmation par UUID dans le dialogue.
                self.assertFalse(assistant.open_button.isEnabled())
                combo = assistant.reference_boxes["patrimoine"]
                choice = combo.findData(targets["ah_ouvrage"])
                self.assertGreater(choice, 0)
                combo.setCurrentIndex(choice)
                combo.activated.emit(choice)
                assistant.apply_button.click()
                self.assertTrue(assistant.open_button.isEnabled(), assistant.history.toPlainText())
                self.assertTrue(ticks)
                heartbeat.stop()
                assistant.open_button.click()
                transcript = assistant.history.toPlainText()
                first = plugin.creation
                self.assertIsNotNone(first, assistant.history.toPlainText())
                self.assertEqual(first._values()["technicien_id"], tech)
                self.assertEqual(first._values()["date_fin"], "2026-11-11")
                self.assertEqual(first._associations(), [("ah_ouvrage", targets["ah_ouvrage"])])
                self.assertEqual(count(), before)
                with patch.object(QMessageBox, "question", return_value=QMessageBox.No):
                    first.backButton.click()
                self.assertTrue(first.isVisible())
                self.assertEqual(count(), before)
                with patch.object(QMessageBox, "question", return_value=QMessageBox.Yes):
                    first.backButton.click()
                app.processEvents()
                self.assertTrue(assistant.isVisible())
                self.assertEqual(assistant.history.toPlainText(), transcript)

                references = engine.load_catalog(plugin.session.connection(), None, for_interpretation=True)["patrimoines"]
                self.assertEqual(len(references), 13)
                self.assertEqual(set(references), set(TARGETS))
                for family, choices in references.items():
                    with self.subTest(family=family):
                        persisted = self.admin.execute(sql.SQL("SELECT id::text FROM {}").format(sql.Identifier(family))).fetchall()
                        self.assertTrue(persisted)
                        self.assertCountEqual([row[0] for row in choices], [row[0] for row in persisted])
                        targets.setdefault(family, choices[0][0])
                        name = names.get(family, "Patrimoine proposé à confirmer")
                        draft = engine.Draft()
                        draft.apply(proposal(**(FULL | {"famille":family, "patrimoine":name})),
                                    user_message=COMPLETE_PHRASE.replace(FULL["patrimoine"],name))
                        catalog = engine.load_catalog(plugin.session.connection(), family)
                        draft.correct({"patrimoine": targets[family]}, {}, catalog)
                        resolved = draft.resolve(catalog)
                        self.assertTrue(resolved["values"], resolved["issues"])
                        form = plugin.open_creation_draft(resolved["values"],resolved["associations"])
                        self.assertEqual(form._associations(), [(family,targets[family])])
                        self.assertIsNone(form.geometry)
                        self.assertEqual(count(), before)
                        form.captureParent.setChecked(False)
                        self.assertFalse(form.saveButton.isEnabled())
                        form.captureParent.setChecked(True)
                        self.assertTrue(form.saveButton.isEnabled(), form.statusLabel.text())
                        form.saveButton.click()
                        before += 1
                        self.assertEqual(count(), before, form.statusLabel.text())
                        target = TARGETS[family]
                        row = self.admin.execute(sql.SQL("""
                            SELECT p.{fk}::text, p.origine_mesures, p.capture_le IS NOT NULL, p.modifie_par,
                                   ST_AsBinary(p.geom)=ST_AsBinary(t.{geom}), p.technicien_id::text
                            FROM prestations p JOIN {table} t ON t.id=p.{fk} WHERE p.id=%s
                        """).format(table=sql.Identifier(family), fk=sql.Identifier(target.fk),
                                    geom=sql.Identifier(target.geometry)), (form.saved_prestation_id,)).fetchone()
                        self.assertEqual(row,(targets[family], "Patrimoine de rattachement",True,"prestation",True,tech))
                        form.backButton.click()
                        app.processEvents()
            finally:
                plugin.unload()
                project.clear()
                iface.window.close()
                iface.window.deleteLater()
                app.processEvents()

    with tempfile.TemporaryDirectory(prefix="gemapi-assistant-profil-") as profile:
        app = QgsApplication([], True, profile)
        app.setPrefixPath("/usr", True)
        app.initQgis()
        try:
            return unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Assistant901))
        finally:
            QCoreApplication.sendPostedEvents(None, QEvent.DeferredDelete)
            gc.collect()
            app.processEvents()
            app.exitQgis()


if __name__ == "__main__":
    raise SystemExit(0 if run().wasSuccessful() else 1)
