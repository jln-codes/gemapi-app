"""Référentiel cartographique 0.1.2-draft.2 embarqué, commun aux supports App."""
import json
from pathlib import Path

CHARTER = json.loads(Path(__file__).with_name("charter.json").read_text(encoding="utf-8"))
FAMILIES = {family["id"]: family for family in CHARTER["families"]}
URGENCIES = {state["id"]: state for state in CHARTER["urgency"]["states"]}


def symbol_parts(family, dimension, status=None):
    """Parties graphiques canoniques pour une dimension et un statut éventuel."""
    style = FAMILIES[family]["styles"]["Line" if dimension == "LineString" else dimension]
    category = next((item for item in style["classification"]["categories"]
                     if status is not None and status in (item["value"], item["label"])), None)
    symbol = style["symbols"][category["symbol"]] if category else next(iter(style["symbols"].values()))
    return symbol["parts"]


def symbol_part(family, dimension, status=None):
    return symbol_parts(family, dimension, status)[0]
