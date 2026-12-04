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
        for root in ("desordres", "troncons"):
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
            root="troncons",
            fields=[{"table": "troncons", "field": "designation"}],
            hidden_troncon_ids=["00000000-0000-0000-0000-000000000001"],
        )
        endpoint = next(
            route.endpoint for route in self.app.routes
            if route.path == "/api/data/export-csv"
        )
        result = {
            "root": "troncons",
            "granularity": "troncons",
            "columns": [{"label": "Tronçons — Libellé"}],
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
        self.assertTrue(content.startswith("\ufeffIdentifiant racine;Tronçons — Libellé"))
        self.assertIn("T2000", content)
        self.assertEqual(response.media_type, "text/csv; charset=utf-8")
        self.assertEqual(
            response.headers["content-disposition"],
            'attachment; filename="gemapi-vue.csv"',
        )

    def test_export_limit_is_reported_explicitly_instead_of_truncating(self):
        request = ViewRequest(
            root="troncons",
            fields=[{"table": "troncons", "field": "designation"}],
        )
        endpoint = next(
            route.endpoint for route in self.app.routes
            if route.path == "/api/data/export-csv"
        )
        self.database.rows.return_value = [{"total": EXPORT_LIMIT + 1}]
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
        build.assert_called_once_with(result, ["desordres"], srid=3946, include_unlocated=True)
        self.assertEqual(response.status_code, 200)


class DisorderPdfPaginationTest(unittest.TestCase):
    def test_long_observation_history_keeps_last_entry_on_page(self):
        from gemapi.reports.disorder_sheet import build_disorder_sheet
        from gemapi.reports.pdf import render_disorder_sheet_pdf
        from pypdf import PdfReader

        notes = [{"date": "2026-01-10", "author": "Agent fictif",
                  "commentaire": f"Observation {i:03d} avec <balises> & plusieurs mots. " * 5}
                 for i in range(90)]
        sheet = build_disorder_sheet({"designation":"Désordre de recette"}, {},
                                    observer_name=str, disorder_types={}, sides={}, positions={},
                                    observations=notes)
        pdf = PdfReader(io.BytesIO(render_disorder_sheet_pdf(sheet)))
        pages = [page.extract_text() for page in pdf.pages]
        self.assertGreater(len(pages), 3)
        self.assertTrue(any("Observation 000" in text for text in pages))
        self.assertTrue(any("Observation 089" in text for text in pages[1:]))
        self.assertTrue(any("<balises> &" in text for text in pages))


if __name__ == "__main__":
    unittest.main()
