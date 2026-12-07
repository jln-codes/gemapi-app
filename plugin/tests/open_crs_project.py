"""Ouvrir le projet de la recette CRS-01 avec le service libpq temporaire."""

import json
from pathlib import Path
import sys

from qgis.core import QgsApplication, QgsCoordinateReferenceSystem, QgsDataSourceUri, QgsPointXY, QgsProject, QgsProviderRegistry

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gemapi_app.digitize import geometry_from_vertices
from gemapi_app.postgres_901 import identifier, inspect
from gemapi_app.record import build_insert
from gemapi_app.session_data import connection_from_project, installed_srid


def write_capture(point, srid, schema):
    provider = QgsProviderRegistry.instance().providerMetadata("postgres")
    writer = provider.createConnection("service='qualification_edition'", {})
    inspect(writer, schema)
    name = identifier(schema)
    fields = ("type_prestation_id", "prestataire_id", "statut_id", "technicien_id", "date_debut", "date_fin")
    columns = ", ".join(f"{field}::text" for field in fields)
    row = writer.executeSql(
        f"SELECT {columns}, cours_eau_id::text FROM {name}.prestations WHERE intitule='Rapport CRS'"
    )[0]
    values = dict(zip(fields, row))
    values["intitule"] = "QGIS vers web"
    writer.executeSql(build_insert(values, [("cours_eau", row[-1])], point.asWkt(17), srid=srid, schema=schema))
    assert writer.executeSql(
        f"SELECT modifie_par, ST_SRID(geom) FROM {name}.prestations WHERE intitule='QGIS vers web'"
    ) == [["prestation", srid]]


def main(path, srid, shared=False):
    QgsApplication.setPrefixPath("/usr", True)
    app = QgsApplication([], False)
    app.initQgis()
    project = QgsProject.instance()
    assert project.read(path)
    target = QgsCoordinateReferenceSystem.fromEpsgId(srid)
    assert project.crs() == target
    layers = [layer for layer in project.mapLayers().values() if layer.providerType() == "postgres"]
    assert len(layers) == 66
    for layer in layers:
        assert layer.isValid(), layer.name()
        uri = QgsDataSourceUri(layer.source())
        assert uri.service() == "qualification" and not uri.password()
        if uri.geometryColumn():
            assert layer.crs() == target, layer.name()
            assert layer.metadata().crs() == target, layer.name()
    connection = connection_from_project()
    assert installed_srid(connection) == srid
    if shared:
        name = identifier(connection.schema)
        assert connection.executeSql(
            f"SELECT modifie_par FROM {name}.cours_eau WHERE nom='Web vers QGIS'"
        ) == [["patrimoine"]]
        from gemapi_app.report_data import build_report_query, prepare_rows
        from gemapi_app.report_maps import location_layers

        records = prepare_rows(connection.executeSql(build_report_query({}, connection, include_geometry=True)))
        record = next(row for row in records if row["intitule"] == "Rapport CRS")
        overlays, bounds, _ = location_layers(record)
        assert bounds and len(overlays) == 1
        expected = connection.executeSql(
            "SELECT ST_X(p), ST_Y(p) FROM (SELECT geom p "
            f"FROM {name}.prestations WHERE intitule='Rapport CRS') f"
        )[0]
        observed = next(overlays[0].getFeatures()).geometry().asPoint()
        assert observed.distance(QgsPointXY(*expected)) < 0.001
    controls = json.loads(
        (Path(__file__).resolve().parents[2] / "tests/fixtures/metropolitan-crs-controls.json").read_text()
    )["controls"]
    selected = [c for c in controls if c["srid"] == srid]
    for control in selected:
        geometry = geometry_from_vertices(
            "point", [QgsPointXY(*control["lonlat"])], QgsCoordinateReferenceSystem("EPSG:4326"), target
        )
        assert geometry.asPoint().distance(QgsPointXY(*control["xy"])) < 0.001
        if shared and control == selected[1]:
            write_capture(geometry, srid, connection.schema)
    assert all(r.isValid() for r in project.relationManager().relations().values())
    project.clear()


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]), "--shared" in sys.argv[3:])
