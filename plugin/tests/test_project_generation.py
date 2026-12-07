"""Recette du QGZ de référence et de la synchronisation sur des copies fictives."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from qgis.core import QgsDataSourceUri
from projet_qgis import REFERENCE, archive, canonical, compare, digest, installed_project
from test_postgres_integration import command


class ProjetDemo(unittest.TestCase):
    def test_generation_et_synchronisation(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, second = (Path(tmp) / name for name in ("premier.qgz", "second.qgz"))
            script = Path(__file__).resolve().parents[1] / "tools/projet_qgis.py"
            for path in (first, second):
                command(sys.executable, str(script), "--generer", str(path))
            self.assertEqual(first.read_bytes(), second.read_bytes())
            self.assertNotEqual(command(sys.executable, str(script), "--generer", str(first), check=False).returncode, 0)
            reference, built = archive(REFERENCE), archive(first)
            self.assertEqual(canonical(reference["root"]), canonical(built["root"]))
            self.assertEqual({e.filename: b for e,b in reference["members"] if e.filename.endswith(".db")},
                             {e.filename: b for e,b in built["members"] if e.filename.endswith(".db")})
            layers = built["root"].findall("./projectlayers/maplayer")
            self.assertEqual(sum(l.findtext("provider")=="postgres" for l in layers), 66)
            for element in built["root"].iter():
                for value in (*element.attrib.values(),element.text or ""):
                    if value.startswith(("dbname=", "service=")):
                        uri = QgsDataSourceUri(value)
                        self.assertEqual((uri.service(),uri.schema()), ("gemapi_demo","gemapi"))
                        self.assertFalse(any((uri.password(),uri.username(),uri.host(),uri.database(),uri.authConfigId())))
            # Exercer l'application d'une différence graphique et sa sauvegarde.
            from zipfile import ZipFile
            original = archive(second)
            with ZipFile(second, 'w') as output:
                for entry,data in original["members"]:
                    if entry.filename == original["name"]:
                        self.assertIn(b"<layername>",data)
                        data = data.replace(b"<layername>",b"<layername>Test ",1)
                    output.writestr(entry,data)
            previous = digest(second)
            plan = compare(first,second)
            self.assertTrue(plan.pending)
            backup = plan.apply(Path(tmp)/"sauvegardes")
            self.assertEqual(digest(backup), previous)
            self.assertFalse(compare(first,second).pending)
            with ZipFile(second, "w") as output:
                for entry, content in built["members"]:
                    if entry.filename == built["name"]:
                        self.assertIn(b'>901</Modele>', content)
                        content = content.replace(b'>901</Modele>', b'>800</Modele>')
                    output.writestr(entry, content)
            with self.assertRaisesRegex(ValueError, "901"):
                compare(first, second)


    def test_actions_prestations_sur_uuid(self):
        actions = {layer.findtext("layername"): action.attrib["action"]
                   for layer in archive(REFERENCE)["root"].findall("projectlayers/maplayer")
                   for action in layer.findall("attributeactions/actionsetting")
                   if action.attrib.get("name") == "Ouvrir cette prestation"}
        self.assertEqual(set(actions), {"prestations-lignes", "prestations-points", "prestations-polygones",
                                      "prestations_fiches"})
        for code in actions.values():
            self.assertIn('dispatch_map_edit(iface, "[% @layer_id %]", "[% "id" %]")', code)
        photos = [action.get("action") for layer in archive(REFERENCE)["root"].findall("projectlayers/maplayer")
                  if layer.findtext("layername") == "Photos des observations"
                  for action in layer.findall("attributeactions/actionsetting") if action.get("name") == "Voir la photographie"]
        self.assertEqual(len(photos), 1)
        self.assertIn('dispatch_visit_photo(iface, "[% @layer_id %]", "[% "id" %]")', photos[0])

    def test_service_schema_and_storage_crs_offline(self):
        from qgis.core import QgsApplication
        from gemapi.crs import QUALIFIED_BUSINESS_CRS
        app = QgsApplication.instance() or QgsApplication([], False)
        app.initQgis()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "instance.qgz"
            for srid in QUALIFIED_BUSINESS_CRS:
                with self.subTest(srid=srid):
                    path.write_bytes(installed_project("service_sig", schema="Schéma d'essai",
                                       production_srid=srid, postgis_schema="Extensions SIG"))
                    document = archive(path)
                    self.assertEqual(len(document["members"]), 1)
                    root = document["root"]
                    self.assertEqual(root.findtext("projectCrs/spatialrefsys/authid"), f"EPSG:{srid}")
                    self.assertIsNone(root.find("ProjectViewSettings/DefaultViewExtent"))
                    self.assertIsNone(root.find("mapcanvas/extent"))
                    layers = root.findall("./projectlayers/maplayer")
                    tables = set()
                    for layer in layers:
                        if layer.findtext("provider") != "postgres":
                            continue
                        self.assertEqual(layer.get("readOnly"), "1")
                        uri = QgsDataSourceUri(layer.findtext("datasource"))
                        self.assertEqual((uri.service(), uri.schema(), uri.keyColumn()),
                                         ("service_sig", "Schéma d'essai", "id"))
                        self.assertFalse(any((uri.password(),uri.username(),uri.host(),uri.database(),uri.authConfigId())))
                        if uri.geometryColumn():
                            self.assertEqual(uri.srid(), str(srid))
                            self.assertEqual(layer.findtext("resourceMetadata/crs/spatialrefsys/authid"), f"EPSG:{srid}")
                        if uri.sql():
                            self.assertIn('"Extensions SIG".ST_Dimension(', uri.sql())
                        tables.add(uri.table())
                        self.assertIsNone(layer.find("extent"))
                    self.assertTrue({"contour_administratif", "bassin_hydrographique", "structures_constitutives",
                                     "parties_physiques", "troncons_virtuels_carte"} <= tables)
                    self.assertFalse({"mobilier", "troncons", "digues_reperes"} & tables)
                    self.assertNotIn(b"gemapi_demo", document["xml"])
                    self.assertNotIn(b"sqlite", document["xml"].lower())



if __name__ == "__main__":
    unittest.main()
