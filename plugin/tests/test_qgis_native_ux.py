"""Contrôle hors ligne des widgets de rattachement du projet livré."""
import unittest
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]


def project_nodes():
    path = ROOT / 'demo/prestations_demo.qgz'
    with ZipFile(path) as z:
        return ET.fromstring(z.read(next(n for n in z.namelist() if n.endswith('.qgs'))))


class NativeUx(unittest.TestCase):
    def test_demo_references_each_child_family(self):
        root = project_nodes()
        sources = {n.findtext('id'): n for n in root.findall('./projectlayers/maplayer')}
        relations = {r.get('id'):r for r in root.findall('./relations/relation')}
        checked = 0
        for layer in sources.values():
            if layer.findtext('layername') not in ('prestations_fiches','prestations-points','prestations-lignes','prestations-polygones'):
                continue
            for fk,family in [('partie_physique_id','parties_physiques'), ('structure_id','structures_constitutives'),
                              ('ouvrage_particulier_id','ouvrages_particuliers'), ('cheminement_id','cheminements'),
                              ('vegetation_id','vegetation')]:
                widget = layer.find(f"./fieldConfiguration/field[@name='{fk}']/editWidget")
                checked += 1
                self.assertEqual(widget.get('type'), 'RelationReference')
                relation = relations[widget.find(".//Option[@name='Relation']").get('value')]
                self.assertEqual(relation.get('referencingLayer'), layer.findtext('id'))
                key, = relation.findall('fieldRef')
                self.assertEqual((key.get('referencingField'), key.get('referencedField')), (fk, 'id'))
                target = sources[relation.get('referencedLayer')]
                self.assertIn(f'"gemapi"."{family}"', target.findtext('datasource'))
                self.assertNotIn('site_terrestre_id IS NOT NULL', target.findtext('datasource'))

        self.assertEqual(checked, 20)


if __name__=='__main__':unittest.main()
