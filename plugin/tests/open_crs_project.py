"""Ouvrir le projet de la recette CRS-01 avec le service libpq temporaire."""

import json
import importlib.util
from pathlib import Path
import sys

from qgis.PyQt.QtCore import QDateTime
from qgis.core import QgsApplication, QgsCoordinateReferenceSystem, QgsDataSourceUri, QgsGeometry, QgsPointXY, QgsProject, QgsWkbTypes

if importlib.util.find_spec("gemapi_app") is None:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gemapi_app.digitize import geometry_from_vertices
from gemapi_app.native_edit import NativeEditing
from gemapi_app.postgres_901 import identifier
from gemapi_app.session_data import SessionData, installed_srid


def write_capture(layers, geometry, session):
    guard = NativeEditing(None, session)
    try:
        guard.arm()
        layer, = [item for item in layers if QgsDataSourceUri(item.source()).table() == "prestations"
                  and item.geometryType() == QgsWkbTypes.PointGeometry]
        assert not layer.readOnly()
        assert all(item.readOnly() for item in layers if QgsDataSourceUri(item.source()).table() in
                   {"cours_eau", "digues", "prestations_fiches", "troncons_virtuels_carte"})
        db = session.connection()
        stored = (f"SELECT md5(ST_AsEWKB(geom)),GeometryType(geom),capture_le::text "
                  f"FROM {identifier(db.schema)}.prestations")
        before, = db.executeSql(stored)
        assert before[1] == "POINT"
        assert layer.startEditing()
        feature, = list(layer.getFeatures())
        assert feature["intitule"] == "Rapport CRS" and feature["description"] == "Saisie Web croisée"
        assert layer.changeAttributeValue(feature.id(), layer.fields().indexOf("description"), "Édition attributaire QGIS")
        assert layer.commitChanges(), layer.commitErrors()
        assert db.executeSql(stored) == [before]
        assert layer.startEditing()
        feature, = list(layer.getFeatures())
        assert layer.changeAttributeValue(feature.id(), layer.fields().indexOf("intitule"), "QGIS vers web")
        assert layer.changeAttributeValue(feature.id(), layer.fields().indexOf("capture_le"), QDateTime.currentDateTimeUtc())
        assert layer.changeGeometry(feature.id(), geometry)
        assert layer.commitChanges(), layer.commitErrors()
        assert db.executeSql(
            f"SELECT modifie_par, ST_SRID(geom), ST_NumGeometries(geom) FROM {identifier(db.schema)}.prestations "
            "WHERE intitule='QGIS vers web'"
        ) == [["prestation", db.srid, 2]]
    finally:
        guard.close()


def qualify_project(path, srid, shared, generate_schema):
    if generate_schema:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
        from projet_qgis import installed_project
        Path(path).write_bytes(installed_project("qualification", schema=generate_schema))
    project = QgsProject.instance()
    assert project.read(path)
    target = QgsCoordinateReferenceSystem.fromEpsgId(srid)
    assert project.crs() == target
    layers = [layer for layer in project.mapLayers().values() if layer.providerType() == "postgres"]
    assert len(layers) == 66
    for layer in layers:
        assert layer.isValid(), (layer.name(), layer.error().summary())
        uri = QgsDataSourceUri(layer.source())
        assert uri.service() == "qualification" and not uri.password()
        if uri.geometryColumn():
            assert layer.crs() == target, (layer.name(), "SCR des données", layer.crs().authid())
            assert layer.metadata().crs() == target, (layer.name(), "SCR des métadonnées", layer.metadata().crs().authid())
    session = SessionData(project)
    connection = session.connection()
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
    projected = []
    for control in selected:
        geometry = geometry_from_vertices(
            "point", [QgsPointXY(*control["lonlat"])], QgsCoordinateReferenceSystem("EPSG:4326"), target
        )
        assert geometry.asPoint().distance(QgsPointXY(*control["xy"])) < 0.001
        projected.append(geometry.asPoint())
    if shared:
        write_capture(layers, QgsGeometry.fromMultiPointXY(projected[1:]), session)
    assert all(r.isValid() for r in project.relationManager().relations().values())
    session.close()


if __name__ == "__main__":
    schema = sys.argv[sys.argv.index("--generate") + 1] if "--generate" in sys.argv[3:] else None
    QgsApplication.setPrefixPath("/usr", True)
    app = QgsApplication([], False)
    app.initQgis()
    try:
        qualify_project(sys.argv[1], int(sys.argv[2]), "--shared" in sys.argv[3:], schema)
    finally:
        QgsProject.instance().clear()
        app.processEvents()
        QgsApplication.exitQgis()
