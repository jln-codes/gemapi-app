#!/usr/bin/env python3
"""Vérifier la copie contractuelle et sa projection JavaScript autonome."""
import argparse
import hashlib
import json
from pathlib import Path

import jsonschema

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / "gemapi/cartography"
FRONTEND = ROOT / "webapp/frontend/js/cartographic-charter-data.js"
EXPECTED = {
    "charter.json": "cf10eb97a132556e42ac5f3b4ce665b29b646d13b6d4d7d3c34e9b455748d666",
    "charter.schema.json": "8d2a04c9b1fc6ab60467c95d33b0517140d2500ef4b274732e43cf310edeb5ee",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-js", action="store_true", help="Régénérer la ressource du navigateur depuis la copie vérifiée.")
    args = parser.parse_args()
    hashes = {name: digest for digest, name in (line.split() for line in (CONTRACT / "charter.sha256").read_text().splitlines())}
    if hashes != EXPECTED:
        raise ValueError("Manifeste de charte différent de la référence 0.1.2-draft.2 approuvée")
    for name, digest in hashes.items():
        if hashlib.sha256((CONTRACT / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f"Empreinte invalide : {name}")
    charter = json.loads((CONTRACT / "charter.json").read_text())
    jsonschema.validate(charter, json.loads((CONTRACT / "charter.schema.json").read_text()))
    if charter["version"] != "0.1.2-draft.2" or charter["status"] != "provisoire" or charter["models"]["postgresql"] != 911:
        raise ValueError("Version de charte incompatible")
    expected = {(family["id"], dimension) for family in charter["families"] for dimension in family["geometries"]}
    ordered = [(family, level["geometry"]) for level in charter["render_order"]["levels"] for family in level.get("families", [])]
    if len(ordered) != len(expected) or set(ordered) != expected:
        raise ValueError("Ordre de rendu incomplet")
    # Projection générée, sans nomenclature indépendante ni chargement réseau au démarrage.
    data = {key: charter[key] for key in ("version", "status", "families", "legend", "render_order", "urgency", "prestations", "backgrounds")}
    js = "/* Généré par scripts/check_cartographic_charter.py --write-js. */\n(function(root){\n  const data = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n  if(typeof module === 'object' && module.exports) module.exports = data;\n  else root.CartographicCharter = data;\n})(globalThis);\n"
    if args.write_js:
        FRONTEND.write_text(js, encoding="utf-8")
    if FRONTEND.read_text(encoding="utf-8") != js:
        raise ValueError("Projection JavaScript différente de la charte vérifiée")
    print(f"Charte 0.1.2-draft.2 · {len(charter['families'])} familles, {len(expected)} dimensions, empreintes et projection conformes.")


if __name__ == "__main__":
    main()
