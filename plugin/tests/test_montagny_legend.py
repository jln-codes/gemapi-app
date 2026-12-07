"""Comparer la référence de présentation des deux éditions sans charger de fournisseur."""
import hashlib
import json
from pathlib import Path
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]


def signature(project):
    with ZipFile(project) as archive:
        root = ET.fromstring(archive.read(next(n for n in archive.namelist() if n.endswith(".qgs"))))
    tree = root.find("layer-tree-group")

    def hierarchy(node):
        return [(child.tag, child.get("id"), child.get("name"), child.get("checked"), hierarchy(child))
                for child in node if child.tag.startswith("layer-tree-")]

    def normalize(node):
        if node is None:
            return None
        return node.tag, sorted(node.attrib.items()), (node.text or "").strip(), [normalize(c) for c in node]

    layers = sorted(root.findall("projectlayers/maplayer"), key=lambda l: l.findtext("id"))
    symbols = ("renderer-v2", "pipe", "legend", "layerOpacity", "blendMode", "featureBlendMode", "selection")
    flags = ("hasScaleBasedVisibilityFlag", "minScale", "maxScale", "symbologyReferenceScale")
    data = {
        "arbre": hierarchy(tree),
        "dessin": [normalize(tree.find("custom-order")), normalize(root.find("layerorder"))],
        "symboles": [(l.findtext("id"), l.findtext("layername"), [normalize(l.find(k)) for k in symbols],
                      [l.get(k) for k in flags]) for l in layers],
        "etiquettes": [(l.findtext("id"), l.get("labelsEnabled"), normalize(l.find("labeling"))) for l in layers],
    }
    return {key: hashlib.sha256(json.dumps(value, ensure_ascii=False).encode()).hexdigest()
            for key, value in data.items()}


# Empreintes calculées sur dist/prestations_demo.qgz, référence SQLite 901
# figée à e613acd1110fc520023fd22af1e779c7a15da9bf.
REFERENCE = {
    "arbre": "72e6e8f9b0135c9e66b40bc86e7bee4da8b222f03ecbad8ed4c606cd4d1f8dec",
    "dessin": "68cad64354c7efe6d4d12cfdfdd2484ab7a1541828188cd165bdbf32e9d03aba",
    "symboles": "02f152aca879bdacf08704d34044b845a942c79c886ee9d9eaada8679348938e",
    "etiquettes": "fbb589c43cbff991af9658f351180198751f5b6eb1e361f00db24c3db0008014",
}


class PresentationMontagny(unittest.TestCase):
    def test_projet_postgresql(self):
        self.assertEqual(signature(ROOT / "demo/prestations_demo.qgz"), REFERENCE)


if __name__ == "__main__":
    unittest.main()
