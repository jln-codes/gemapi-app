"""Inventaire FastAPI et contrat fermé des rapports."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.routing import APIRoute
from pydantic import ValidationError

from gemapi_webapp.app import create_app
from gemapi_webapp import prestation_reports_routes as routes


class DisorderCatalogRouteTest(unittest.TestCase):
    def test_only_shared_reports_are_registered(self):
        actual = [(method, route.path) for route in create_app().routes if isinstance(route, APIRoute)
                  for method in route.methods if "/rapports-" in route.path or
                  route.path.endswith("/pdf") or route.path.endswith("/desordres/catalogue")]
        expected = {("POST", "/api/base/rapports-desordres/catalogue")}
        for family in ("prestations", "desordres"):
            root = "/api/base/rapports-" + family
            task = root + "/taches/{identifier}"
            expected.update({("GET", root + "/options"), ("POST", root + "/compter"),
                             ("POST", root + "/taches"), ("GET", task), ("DELETE", task),
                             ("GET", task + "/pdf")})
        self.assertCountEqual(actual, expected)
        self.assertEqual(routes.OPEN_REPORTS, expected)

    def test_unknown_criteria_do_not_select_all(self):
        for model in (routes.GenerationRequest, routes.DisorderGenerationRequest):
            for extra in ({"scope": "all"}, {"filtres": {"inconnu": []}},
                          {"filtres": {"objet": ["invalid"]}}, {"regroupements": ["digues"]}):
                with self.subTest(model=model, extra=extra), self.assertRaises(ValidationError):
                    model(type="fiches", fond="sans", revision="a"*64, **extra)

    def test_missing_photo_is_optional_but_permission_and_storage_errors_propagate(self):
        for status in (404, 413, 403, 503):
            with patch.object(routes, "photo_content", side_effect=HTTPException(status)) as photo:
                if status in (404, 413):
                    self.assertIsNone(routes.report_photo("photo.jpg"))
                else:
                    with self.assertRaises(HTTPException) as failure:
                        routes.report_photo("photo.jpg")
                    self.assertEqual(failure.exception.status_code, status)
                photo.assert_called_once_with("photo.jpg", "preview")
