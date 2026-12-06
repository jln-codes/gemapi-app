"""Oracles GDAL du lot Montagny, indépendants des fonctions spatiales PostgreSQL."""
from pathlib import Path

from osgeo import ogr

ROOT = Path(__file__).resolve().parents[2]
GPKG = ROOT / "demo/gpkg"
TERRITORIES = (("communes", "communes", 64), ("territoire_administratif", "contour_administratif", 1),
               ("bassin_versant", "bassin_hydrographique", 1))


def territories():
    for name, table, count in TERRITORIES:
        ds = ogr.Open(str(GPKG / (name + ".gpkg")), 0)
        layer = ds.GetLayerByName(name)
        assert layer.GetSpatialRef().GetAuthorityCode(None) == "2154"
        assert layer.GetFeatureCount() == count
        records = {}
        for feature in layer:
            geom = feature.GetGeometryRef()
            assert geom.GetGeometryType() == ogr.wkbMultiPolygon and geom.IsValid() and not geom.IsEmpty()
            key = (feature["insee"], feature["nom"]) if count > 1 else (1,)
            assert key not in records
            records[key] = bytes(geom.ExportToWkb(ogr.wkbNDR))
        yield table, records


def test_sources():
    assert sum(len(records) for _, records in territories()) == 66
    ds = ogr.Open(str(GPKG / "cours_eau.gpkg"), 0)
    reaches = ds.GetLayerByName("cours_eau")
    assert reaches.GetFeatureCount() == len({f["id"] for f in reaches}) == 105
    assert reaches.GetSpatialRef().GetAuthorityCode(None) == "2154"


if __name__ == "__main__":
    test_sources()
