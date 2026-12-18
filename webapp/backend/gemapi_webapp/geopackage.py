"""Génération de GeoPackages depuis un résultat complet du moteur de vues."""

from __future__ import annotations

import json
import re
import tempfile
import unicodedata
from pathlib import Path
from typing import Any

class DataGeoPackageError(ValueError):
    """Le résultat affiché ne peut pas produire de couche GeoPackage."""


LAYER_SUFFIXES = {
    "point": "points",
    "line": "lignes",
    "polygon": "polygones",
    "other": "autres_geometries",
}


def _field_name(value: str, used: set[str]) -> str:
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    base = re.sub(r"[^a-zA-Z0-9_]+", "_", normalized).strip("_").lower()
    base = (base or "champ")[:55]
    candidate = base
    suffix = 2
    while candidate in used or candidate == "id_objet":
        candidate = f"{base[:51]}_{suffix}"
        suffix += 1
    used.add(candidate)
    return candidate


def _display_value(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def build_geopackage(
    result: dict[str, Any], entity_classes: list[str], *, srid: int
) -> bytes:
    """Construit les couches géographiques et la table exacte des lignes de vue."""

    try:
        from osgeo import ogr, osr
    except ImportError as exc:  # pragma: no cover - dépend du runtime système.
        raise DataGeoPackageError("Export GeoPackage indisponible sur ce serveur.") from exc
    ogr.UseExceptions()
    osr.UseExceptions()

    columns = result.get("columns") or []
    rows = result.get("rows") or []
    grouped = result.get("granularity") == "group"
    included_classes = set() if grouped else set(entity_classes)
    entities: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        for entity in row.get("entities") or []:
            entity_class = entity.get("class")
            entity_id = str(entity.get("id") or "")
            if entity_class not in included_classes or not entity_id:
                continue
            key = (entity_class, entity_id)
            stored = entities.setdefault(key, {
                "attributes": {}, "geometry": None, "family": None,
                "origin": entity.get("origine_localisation"),
            })
            stored["attributes"].update({
                name: value for name, value in (entity.get("attributes") or {}).items()
                if value is not None
            })
            if stored["geometry"] is None and entity.get("wkb") is not None:
                geometry = ogr.CreateGeometryFromWkb(bytes(entity["wkb"]))
                if geometry is None:
                    raise DataGeoPackageError("Géométrie illisible dans la sélection.")
                # Garder la géométrie native, y compris sa dimension et son type simple/multiple.
                families = {"POINT":"point", "LINESTRING":"line", "POLYGON":"polygon"}
                family = families.get(geometry.GetGeometryName().removeprefix("MULTI"), "other")
                stored.update(family=family, geometry=geometry)
    geographic_entities = [
        (entity_class, entity_id, stored)
        for (entity_class, entity_id), stored in entities.items()
        if stored["geometry"] is not None
    ]
    columns_by_class = {
        entity_class: [
            column for column in columns
            if column.get("source_class") == entity_class
        ]
        for entity_class in included_classes
    }
    spatial_reference = osr.SpatialReference()
    spatial_reference.ImportFromEPSG(srid)
    spatial_reference.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    driver = ogr.GetDriverByName("GPKG")
    if driver is None:  # pragma: no cover - installation GDAL incomplète.
        raise DataGeoPackageError("Pilote GeoPackage indisponible sur ce serveur.")

    with tempfile.TemporaryDirectory(prefix="gemapi-app-data-gpkg-") as directory:
        path = Path(directory) / "gemapi-donnees.gpkg"
        dataset = driver.CreateDataSource(str(path))
        if dataset is None:  # pragma: no cover - erreur native GDAL.
            raise DataGeoPackageError("Création du GeoPackage impossible.")
        layers = {}
        try:
            layer_keys = sorted({
                (entity_class, stored["family"])
                for entity_class, _entity_id, stored in geographic_entities
            })
            for entity_class, family in layer_keys:
                layer_name = f"{entity_class}_{LAYER_SUFFIXES[family]}"
                family_entities = [
                    (entity_id, stored)
                    for row_class, entity_id, stored in geographic_entities
                    if row_class == entity_class and stored["family"] == family
                ]
                layer = dataset.CreateLayer(
                    layer_name, spatial_reference, ogr.wkbUnknown,
                )
                if layer is None:
                    raise DataGeoPackageError(f"Création de la couche {layer_name} impossible.")
                layer.CreateField(ogr.FieldDefn("id_objet", ogr.OFTString))
                layer.CreateField(ogr.FieldDefn("origine_localisation", ogr.OFTString))
                used_names = {"origine_localisation", "id_objet"}
                field_definitions = [
                    (column, _field_name(column["source_field"], used_names))
                    for column in columns_by_class.get(entity_class, [])
                ]
                for _column, field_name in field_definitions:
                    layer.CreateField(ogr.FieldDefn(field_name, ogr.OFTString))
                layers[layer_name] = layer
                for entity_id, stored in family_entities:
                    feature = ogr.Feature(layer.GetLayerDefn())
                    feature.SetField("id_objet", entity_id)
                    feature.SetField("origine_localisation",stored["origin"])
                    for column, field_name in field_definitions:
                        value = stored["attributes"].get(column["source_field"])
                        display_value = _display_value(value)
                        if display_value is not None:
                            feature.SetField(field_name, display_value)
                    feature.SetGeometry(stored["geometry"])
                    if layer.CreateFeature(feature) != 0:
                        raise DataGeoPackageError("Écriture d’un objet dans le GeoPackage impossible.")
                    feature = None

            # Même grain que le tableau affiché, sans identité fictive pour les groupes.
            row_layer = dataset.CreateLayer("vue_resultats", geom_type=ogr.wkbNone)
            if row_layer is None:
                raise DataGeoPackageError("Création de la table des résultats impossible.")
            row_layer.CreateField(ogr.FieldDefn("ligne", ogr.OFTInteger64))
            row_layer.CreateField(ogr.FieldDefn("racine", ogr.OFTString))
            row_layer.CreateField(ogr.FieldDefn("granularite", ogr.OFTString))
            row_field_names: set[str] = {"ligne", "racine", "granularite"}
            if not grouped:
                row_layer.CreateField(ogr.FieldDefn("origine_localisation", ogr.OFTString))
                row_field_names.add("origine_localisation")
            row_fields = [
                (column, _field_name(column.get("key") or column.get("label") or "champ", row_field_names))
                for column in columns
            ]
            for _column, field_name in row_fields:
                row_layer.CreateField(ogr.FieldDefn(field_name, ogr.OFTString))
            identity_fields = {}
            for entity_class in sorted(included_classes):
                field_name = _field_name(f"{entity_class}_ids", row_field_names)
                identity_fields[entity_class] = field_name
                row_layer.CreateField(ogr.FieldDefn(field_name, ogr.OFTString))
            for row_index, row in enumerate(rows, start=1):
                feature = ogr.Feature(row_layer.GetLayerDefn())
                feature.SetField("ligne", row_index)
                feature.SetField("racine", str(result.get("root") or ""))
                feature.SetField("granularite", str(result.get("granularity") or ""))
                for value, (_column, field_name) in zip(
                    row.get("values") or [], row_fields, strict=False
                ):
                    display_value = _display_value(value)
                    if display_value is not None:
                        feature.SetField(field_name, display_value)
                if not grouped:
                    feature.SetField("origine_localisation", row["entities"][0]["origine_localisation"])
                identities = {entity_class: [] for entity_class in identity_fields}
                for entity in row.get("entities") or []:
                    entity_class = entity.get("class")
                    identifier = entity.get("id")
                    if entity_class in identities and identifier is not None:
                        value = str(identifier)
                        if value not in identities[entity_class]:
                            identities[entity_class].append(value)
                for entity_class, identifiers in identities.items():
                    if identifiers:
                        feature.SetField(
                            identity_fields[entity_class],
                            json.dumps(identifiers, ensure_ascii=False, separators=(",", ":")),
                        )
                if row_layer.CreateFeature(feature) != 0:
                    raise DataGeoPackageError("Écriture d’une ligne de vue impossible.")
                feature = None
            layers["vue_resultats"] = row_layer
        finally:
            layers.clear()
            dataset = None
        return path.read_bytes()
