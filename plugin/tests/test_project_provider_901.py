"""Contrôle du fournisseur QGIS sur la vraie démo 901 dans un cluster privé neuf."""

from collections import defaultdict
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile

from qgis.core import QgsApplication, QgsDataSourceUri, QgsFeatureRequest, QgsProject
from psycopg import sql

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/model"))
sys.path.insert(0, str(ROOT / "plugin/tools"))
sys.path.append(str(ROOT / "plugin"))
from gemapi_app.plugin import resolve_map_prestation
from projet_qgis import installed_project
from gemapi_app.native_edit import NativeEditing
from gemapi_app.session_data import SessionData
from test_map_consultation import DisposableDemo, SCHEMA


class ProjectProvider901(DisposableDemo, unittest.TestCase):
    def test_project_uses_individual_provider_and_uuid(self):
        with tempfile.TemporaryDirectory() as working:
            folder = Path(working)
            service_file = folder / "pg_service.conf"
            service_file.touch(mode=0o600)
            service_file.write_text(
                f"[recette_qgis]\nhost={self.admin.info.host}\nport={self.admin.info.port}\n"
                f"dbname={self.admin.info.dbname}\nuser=patrimoine\npassword={self.password}\n"
                "options=-c search_path=pg_catalog,extensions -c default_transaction_read_only=on\n")
            with patch.dict(os.environ, {"PGSERVICEFILE": str(service_file),
                            "QT_QPA_PLATFORM": "offscreen", "QGIS_CUSTOM_CONFIG_PATH": str(folder)}):
                QgsApplication.setPrefixPath("/usr", True)
                app = QgsApplication.instance()
                if app is None:
                    app = QgsApplication([], False, str(folder))
                    app.initQgis()
                destination = folder / "recette.qgz"
                destination.write_bytes(installed_project("recette_qgis", schema=SCHEMA))
                project = QgsProject.instance()
                self.addCleanup(project.clear)
                self.assertTrue(project.read(str(destination)))
                layers = [layer for layer in project.mapLayers().values() if layer.providerType() == "postgres"]
                self.assertEqual(len(layers), 66)
                observed = defaultdict(list)
                for layer in layers:
                    with self.subTest(layer=layer.name()):
                        self.assertTrue(layer.isValid(), layer.error().summary())
                        uri = QgsDataSourceUri(layer.source())
                        self.assertEqual((uri.service(), uri.schema(), uri.keyColumn()), ("recette_qgis", SCHEMA, "id"))
                        observed[uri.table()].append(layer)
                        if uri.geometryColumn():
                            self.assertEqual(layer.crs().authid(), "EPSG:2154")
                        if uri.sql():
                            expected = self.admin.execute(sql.SQL("SELECT id::text FROM {} WHERE ")
                                      .format(sql.Identifier(uri.table())) + sql.SQL(uri.sql())).fetchall()
                            actual = [str(feature["id"]).strip("{}") for feature in layer.getFeatures()]
                            self.assertCountEqual(actual, [row[0] for row in expected])
                actions = [(name, layer, action) for name, group in observed.items() for layer in group
                           for action in layer.actions().actions() if action.name() == "Ouvrir cette prestation"]
                self.assertCountEqual([name for name, _, _ in actions], ["prestations"] * 3 + ["prestations_fiches"])
                for _, layer, action in actions:
                    feature = next(layer.getFeatures(QgsFeatureRequest().setLimit(1)))
                    uid = str(feature["id"]).strip("{}")
                    self.assertEqual(resolve_map_prestation(project, layer.id(), uid), uid)
                    self.assertIn("dispatch_map_edit", action.command())
                    self.assertIn('[% "id" %]', action.command())
                relations = project.relationManager().relations()
                photo_layer, = observed["photos"]
                photo_action, = [a for a in photo_layer.actions().actions() if a.name() == "Voir la photographie"]
                self.assertIn("dispatch_visit_photo", photo_action.command())
                photo = next(photo_layer.getFeatures())
                self.assertIsNotNone(self.admin.execute("SELECT id FROM photos WHERE id=%s", (str(photo["id"]).strip("{}"),)).fetchone())
                self.assertEqual(len(relations), 168)
                self.assertEqual([r.id() for r in relations.values() if not r.isValid()], [])
                for view in ("troncons_virtuels_carte", "prestations_fiches"):
                    self.assertTrue(all(layer.readOnly() for layer in observed[view]))
                self.assertTrue(all(layer.readOnly() for layer in layers))
                session = SessionData(project)
                self.addCleanup(session.close)
                guard = NativeEditing(None, session)
                self.addCleanup(guard.close)
                guard.arm()
                # Une sélection QGIS convertit le FID du fournisseur en UUID métier.
                layer = observed["systemes"][0]
                feature = next(layer.getFeatures())
                identifier = str(feature["id"]).strip("{}")
                field = layer.fields().indexOf("commentaire")
                self.assertTrue(layer.startEditing())
                self.assertTrue(layer.changeAttributeValue(feature.id(), field, "Essai natif QGIS"))
                self.assertTrue(layer.commitChanges(), layer.commitErrors())
                self.assertEqual(self.admin.execute("SELECT commentaire,modifie_par FROM systemes WHERE id=%s",
                                 (identifier,)).fetchone(), ("Essai natif QGIS", "patrimoine"))
                copy = folder / "copie.qgz"
                self.assertTrue(project.write(str(copy)))
                with ZipFile(copy) as archive:
                    document = ElementTree.fromstring(archive.read(next(n for n in archive.namelist() if n.endswith(".qgs"))))
                saved = [node for node in document.findall("./projectlayers/maplayer")
                         if node.findtext("provider") == "postgres"]
                self.assertEqual(len(saved), 66)
                self.assertTrue(all(node.get("readOnly") == "1" for node in saved))
                self.doCleanups()


if __name__ == "__main__":
    unittest.main()
