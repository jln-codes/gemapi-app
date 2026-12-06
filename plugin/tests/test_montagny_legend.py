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


# Empreintes du QGZ de gemapi-qgis à 261755434ac5a21db9fadc9ecd37ae2df398aa26.
REFERENCE = {
    "arbre": "3ead268e4a7ab7bc3447fdb3aabd5f628fe934cc842cd6a4210105002ca3066e",
    "dessin": "7b059bf1c83c433252093377e3e16d54383fd0b9ff1a946515cd3a18dfdaed81",
    "symboles": "c7533a7a8b7236eac63f89d3e039a8e83ec99715007030ca45e3f3de181ae4f8",
    "etiquettes": "5d7c2772602256ef82fd027ae7bf2114934ddfef85ee3551b1782bed0f73c41d",
}


class PresentationMontagny(unittest.TestCase):
    def test_projet_postgresql(self):
        self.assertEqual(signature(ROOT / "demo/prestations_demo.qgz"), REFERENCE)


if __name__ == "__main__":
    unittest.main()
