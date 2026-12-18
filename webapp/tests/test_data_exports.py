from contextlib import nullcontext
import csv
import io
import unittest
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException

from gemapi.crs import EPSG_3946
from gemapi_webapp.base_reads import EXPORT_LIMIT, ViewRequest
from gemapi_webapp.base_routes import register_base_routes
from gemapi_webapp.map_reads import MapReader


class DataCsvExportTest(unittest.TestCase):
    def setUp(self):
        self.database = MapReader(Mock(connection=Mock(), schema="schema de test"))
        self.database.rows = Mock()
        self.database.crs = EPSG_3946
        self.app = FastAPI()
        register_base_routes(self.app, lambda _: nullcontext(self.database), lambda _: None)

    def test_csv_neutralizes_formula_text_for_views_and_home_only_at_export(self):
        dangerous_and_regular_values = [
            "=1+1",
            "+1+1",
            "-1+1",
            "@SUM(A1:A2)",
            "   =1+1",
            "texte normal",
            "",
            None,
            "Été à Orléans",
            'lieu; "dit"\nligne suivante',
            42,
            -7,
        ]
        expected = [
            "'=1+1",
            "'+1+1",
            "'-1+1",
            "'@SUM(A1:A2)",
            "'   =1+1",
            "texte normal",
            "",
            "",
            "Été à Orléans",
            'lieu; "dit"\nligne suivante',
            "42",
            "-7",
        ]
        endpoint = next(
            route.endpoint for route in self.app.routes
            if route.path == "/api/data/export-csv"
        )
        for root in ("desordres", "digues"):
            with self.subTest(root=root):
                request = ViewRequest(
                    root=root,
                    fields=[{"table": root, "field": (
                        "designation"
                    )}],
                )
                result = {
                    "root": root,
                    "granularity": root,
                    "columns": [{"label": "Valeur métier"}],
                    "rows": [{
                        "id": "identite-racine",
                        "values": dangerous_and_regular_values,
                        "entities": [],
                    }],
                }
                with patch(
                    "gemapi_webapp.base_reads.view", return_value=result
                ):
                    response = endpoint(request, object())

                content = response.body.decode("utf-8")
                parsed = list(csv.reader(
                    io.StringIO(content.removeprefix("\ufeff")), delimiter=";"
                ))
                self.assertEqual(parsed[0], ["Identifiant racine", "Valeur métier"])
                self.assertEqual(parsed[1], ["identite-racine", *expected])
                self.assertEqual(
                    result["rows"][0]["values"], dangerous_and_regular_values
                )

    def test_csv_endpoint_replays_the_complete_filtered_view(self):
        request = ViewRequest(
            root="digues",
            fields=[{"table": "digues", "field": "designation"}],
            filters=[{"table":"digues","field":"designation","value":"T1"}],
        )
        endpoint = next(
            route.endpoint for route in self.app.routes
            if route.path == "/api/data/export-csv"
        )
        result = {
            "root": "digues",
            "granularity": "digues",
            "columns": [{"label": "Digues — Désignation"}],
            "rows": [{"id": str(index), "values": [f"T{index}"], "entities": []}
                     for index in range(2_001)],
        }
        connection = object()
        with patch(
            "gemapi_webapp.base_reads.view", return_value=result
        ) as execute:
            response = endpoint(request, connection)

        execute.assert_called_once_with(self.database, request, export=True)
        content = response.body.decode("utf-8")
        self.assertTrue(content.startswith("\ufeffIdentifiant racine;Digues — Désignation"))
        self.assertIn("T2000", content)
        self.assertEqual(response.media_type, "text/csv; charset=utf-8")
        self.assertEqual(
            response.headers["content-disposition"],
            'attachment; filename="gemapi-vue.csv"',
        )

    def test_export_limit_is_reported_explicitly_instead_of_truncating(self):
        request = ViewRequest(
            root="digues",
            fields=[{"table": "digues", "field": "designation"}],
        )
        endpoint = next(
            route.endpoint for route in self.app.routes
            if route.path == "/api/data/export-csv"
        )
        self.database.rows.return_value = [{"total": EXPORT_LIMIT + 1, "oversized": False}]
        with self.assertRaises(HTTPException) as raised:
            endpoint(request, object())
        self.assertEqual(raised.exception.status_code, 413)
        self.assertIn(str(EXPORT_LIMIT), raised.exception.detail)

    def test_geopackage_endpoint_accepts_a_complete_result_over_2000_rows(self):
        request = ViewRequest(
            root="desordres",
            fields=[{"table": "desordres", "field": "designation"}],
        )
        endpoint = next(
            route.endpoint for route in self.app.routes
            if route.path == "/api/data/export-gpkg"
        )
        result = {
            "root": "desordres",
            "granularity": "desordres",
            "columns": [],
            "rows": [{"values": [], "entities": []} for _ in range(2_001)],
        }
        connection = object()
        with (
            patch("gemapi_webapp.base_reads.view", return_value=result),
            patch("gemapi_webapp.base_routes.build_geopackage", return_value=b"gpkg") as build,
        ):
            response = endpoint(request, connection)
        build.assert_called_once_with(result, ["desordres"], srid=3946)
        self.assertEqual(response.status_code, 200)
