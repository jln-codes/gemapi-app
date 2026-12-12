"""Lecture bornée des tables physiques d'un GeoPackage local en lecture seule."""

from collections.abc import Iterator
from contextlib import contextmanager, closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory

from .territoire_import import TerritoireImportError, _project_geometry, _require_gdal

MAX_LAYERS = 64
MAX_FIELDS = 128
MAX_ROWS = 20_000
MAX_VERTICES = 1_000_000


@contextmanager
def private_diagnostics():
    # Les diagnostics GDAL peuvent contenir des coordonnées ou des chemins.
    gdal, _, _ = _require_gdal()
    gdal.PushErrorHandler("CPLQuietErrorHandler")
    try:
        yield
    finally:
        gdal.PopErrorHandler()


@contextmanager
def source(payload: bytes) -> Iterator:
    if payload[:16] != b"SQLite format 3\0" or payload[68:72] != b"GPKG":
        raise TerritoireImportError("Un GeoPackage conforme est requis.")
    gdal, ogr, osr = _require_gdal()
    with TemporaryDirectory(prefix="gemapi-sig-") as directory:
        path = Path(directory) / "source.gpkg"
        path.write_bytes(payload)
        try:
            with closing(sqlite3.connect(path.as_uri() + "?immutable=1&mode=ro", uri=True)) as sql:
                sql.execute("PRAGMA trusted_schema=OFF")
                names = [name for (name,) in sql.execute("""
                    SELECT c.table_name FROM gpkg_contents c JOIN sqlite_schema s ON s.name=c.table_name
                    WHERE c.data_type IN ('features','attributes') AND s.type='table'
                      AND upper(ltrim(s.sql)) LIKE 'CREATE TABLE %'
                    ORDER BY c.table_name LIMIT ?
                """,(MAX_LAYERS+1,))]
            if not names or len(names) > MAX_LAYERS:
                raise TerritoireImportError("Le fichier doit contenir de 1 à 64 couches ou tables admissibles.")
            dataset = gdal.OpenEx(str(path), gdal.OF_VECTOR | gdal.OF_READONLY,
                                  allowed_drivers=["GPKG"], open_options=["LIST_ALL_TABLES=NO"])
        except (RuntimeError, sqlite3.Error) as exc:
            raise TerritoireImportError("GeoPackage illisible ou catalogue invalide.") from exc
        if dataset is None:
            raise TerritoireImportError("GeoPackage illisible.")
        try:
            yield dataset, names, ogr, osr
        except RuntimeError as exc:
            raise TerritoireImportError("Lecture ou transformation du GeoPackage impossible.") from exc
        finally:
            dataset = None


def layer_schema(layer, ogr):
    if layer is None:
        raise TerritoireImportError("Une couche du catalogue est inaccessible.")
    schema = layer.GetLayerDefn()
    if schema.GetFieldCount() > MAX_FIELDS or schema.GetGeomFieldCount() > 1:
        raise TerritoireImportError("La couche a trop de champs ou plusieurs colonnes géométriques.")
    return schema, schema.GetGeomFieldCount() == 1 and schema.GetGeomType() != ogr.wkbNone


def layer_crs(layer):
    srs = layer.GetSpatialRef()
    if srs:
        srs = srs.Clone()
        try:
            srs.AutoIdentifyEPSG()
        except RuntimeError:
            pass
    if not srs or srs.GetAuthorityName(None) != "EPSG" or not srs.GetAuthorityCode(None):
        return None
    code = srs.GetAuthorityCode(None)
    if not code.isascii() or not code.isdecimal():
        return None
    epsg = int(code)
    return epsg if epsg > 0 else None


def describe_layer(layer, ogr):
    schema, spatial = layer_schema(layer, ogr)
    return {
        "nom": layer.GetName(), "type": ogr.GeometryTypeToName(schema.GetGeomType()) if spatial else "Attributaire",
        "spatiale": spatial, "scr": layer_crs(layer) if spatial else None,
        "effectif": layer.GetFeatureCount(),
        "champs": [schema.GetFieldDefn(i).GetName() for i in range(schema.GetFieldCount())],
    }


def inventory(payload):
    with source(payload) as (dataset, names, ogr, _):
        return [describe_layer(dataset.GetLayerByName(name), ogr) for name in names]


def transform_layer(layer, srid, osr):
    epsg = layer_crs(layer)
    if epsg is None:
        raise TerritoireImportError("La couche spatiale doit déclarer un SCR EPSG identifiable.")
    origin, target = osr.SpatialReference(), osr.SpatialReference()
    if origin.ImportFromEPSG(epsg) != 0 or target.ImportFromEPSG(srid) != 0:
        raise TerritoireImportError("Le SCR source ou cible ne peut pas être utilisé.")
    declared = layer.GetSpatialRef().Clone()
    for crs in (origin, declared, target):
        crs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    if not (origin.IsProjected() or origin.IsGeographic()) or not declared.IsSame(origin):
        raise TerritoireImportError("La définition du SCR source ne concorde pas avec son code EPSG.")
    return osr.CoordinateTransformation(origin, target)


def vertices(shape):
    stack, count = [shape], 0
    while stack:
        part = stack.pop()
        count += part.GetPointCount()
        if count > MAX_VERTICES:
            break
        stack.extend(part.GetGeometryRef(i) for i in range(part.GetGeometryCount()))
    return count


def project_feature(feature, allowed, transform, ogr):
    geom = feature.GetGeometryRef()
    if geom is None or geom.IsEmpty() or geom.Is3D() or geom.IsMeasured():
        raise TerritoireImportError("Une géométrie XY non vide est requise.")
    names = {ogr.wkbPoint:"Point", ogr.wkbMultiPoint:"MultiPoint",
             ogr.wkbLineString:"LineString", ogr.wkbMultiLineString:"MultiLineString",
             ogr.wkbPolygon:"Polygon", ogr.wkbMultiPolygon:"MultiPolygon"}
    kind = names.get(geom.GetGeometryType())
    if kind not in allowed:
        if kind == "Polygon" and "MultiPolygon" in allowed:
            geom = ogr.ForceToMultiPolygon(geom.Clone())
        elif kind == "LineString" and "MultiLineString" in allowed:
            geom = ogr.ForceToMultiLineString(geom.Clone())
        else:
            raise TerritoireImportError("Type géométrique incompatible avec la famille cible.")
    else:
        geom = geom.Clone()
    return _project_geometry(geom, transform).hex()
