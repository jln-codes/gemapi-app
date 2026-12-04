"""Carte et IA en lecture seule, avec transport fournisseur fermé aux autres API."""

import unittest
from unittest.mock import patch

from gemapi_webapp import hydrometric_stations as stations
from gemapi_webapp.hydrometry import (
    TopageClient, HydrometryClient, HUBEAU_SITES_URL, HUBEAU_STATIONS_URL, HUBEAU_OBSERVATIONS_URL,
    HydrometryServiceUnavailableError,
)

TERRITORY = {"type": "FeatureCollection", "features": [{
    "properties": {"id": "T"},
    "geometry": {"type": "Polygon", "coordinates": [
        [[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]],
        [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]],
    ]},
}]}


class StationPathTest(unittest.TestCase):
    def setUp(self):
        self.requests = []
        self.q_down = False
        stations._public_references.cache_clear()
        self.addCleanup(stations._public_references.cache_clear)
        for target, kwargs in [
            (TopageClient, {"features": self.fail}),
            (HydrometryClient, {"_get_json": lambda client, url, **kw: self.provider(url, kw["params"])}),
        ]:
            cm = patch.multiple(target, **kwargs)
            cm.start()
            self.addCleanup(cm.stop)

    def provider(self, url, params):
        self.requests.append((url, params))
        if url in (HUBEAU_STATIONS_URL, HUBEAU_SITES_URL):
            self.assertEqual(params["bbox"], "0.0000000,0.0000000,3.0000000,3.0000000")
        if url == HUBEAU_STATIONS_URL:
            rows = [
                {"code_station": code, "code_site": site, "longitude_station": x, "latitude_station": y,
                 "en_service": active, "libelle_station": code + " nom"}
                for code, site, x, y, active in [
                    ("S1", "A", .3, .3, True), ("S2", "A", .4, .5, True),
                    ("S3", "B", 1.5, 1.5, True), ("S4", "C", 0, 1, False),
                    ("S5", "D", .7, .6, True),
                ]
            ]
        elif url == HUBEAU_SITES_URL:
            rows = [{"code_site": code, "libelle_site": code + " site",
                     "longitude_site": x, "latitude_site": y}
                    for code, x, y in [("A", .2, .3), ("B", 1.5, 1.5), ("E", 2.5, 2.8), ("D", 1.5, 1.5)]]
        elif url == HUBEAU_OBSERVATIONS_URL:
            self.assertNotIn("S4", params["code_entite"])
            self.assertNotIn("S3", params["code_entite"])
            q = params["grandeur_hydro"]
            if q == "Q" and self.q_down:
                raise HydrometryServiceUnavailableError("test")
            codes = params["code_entite"].split(",")
            rows = [{"code_station": code, "grandeur_hydro": q, "date_obs": "2026-11-28T08:05:00Z",
                     "resultat_obs": 1234} for code in codes if code == "S1" or q == "H"]
        else:
            self.fail(url)
        return {"count": len(rows), "data": rows}

    def test_catalog_then_latest_with_two_series_and_a_hole(self):
        data = stations.fetch_hydrometric_sites(TERRITORY)
        self.assertCountEqual([r[0] for r in self.requests], [HUBEAU_STATIONS_URL, HUBEAU_SITES_URL])
        features = {f["id"]: f for f in data["features"]}
        self.assertEqual(set(features), {"A", "C", "D", "E"})
        a = features["A"]
        self.assertEqual(a["geometry"]["coordinates"], [.2, .3])
        self.assertEqual(a["properties"]["stations"][1]["position"]["latitude"], .5)
        self.assertEqual(a["properties"]["name"], "A site")
        self.assertEqual(a["properties"]["station_codes"], ["S1", "S2"])
        self.assertEqual(features["D"]["properties"]["position_source"], "S5")
        self.assertEqual(features["D"]["geometry"]["coordinates"], [.7, .6])
        self.assertEqual(features["E"]["properties"]["stations"], [])
        latest = stations.fetch_hydrometric_latest(TERRITORY)
        self.assertEqual(latest["territory_fingerprint"], data["territory_fingerprint"])
        self.assertEqual(len(self.requests), 4)
        values = latest["sites"]["A"]
        self.assertEqual(values["series_resolution"]["height"]["status"], "multiple_unresolved")
        self.assertIsNone(values["latest"]["height"])
        self.assertEqual([m["station_code"] for m in values["station_series"]["height"]], ["S1", "S2"])
        self.assertEqual(values["latest"]["discharge"]["station_code"], "S1")
        self.assertEqual(values["latest"]["discharge"]["value"], 1.234)
        self.assertEqual(values["latest"]["discharge"]["source_time"], "2026-11-28T08:05:00Z")

    def test_partial_response_is_explicit(self):
        self.q_down = True
        values = stations.fetch_hydrometric_latest(TERRITORY)["sites"]["A"]
        self.assertEqual(values["series_resolution"]["discharge"]["status"], "partial")
        self.assertIsNone(values["latest"]["discharge"])

    def test_ai_history_targets_only_requested_site(self):
        data = stations.site_details(TERRITORY, station="A", kind="observation")
        self.assertEqual(data["site"]["code_site"], "A")
        self.assertCountEqual([p["code_entite"] for url, p in self.requests if url == HUBEAU_OBSERVATIONS_URL],
                              ["S1", "S1", "S2", "S2"])
        self.assertTrue(all(p["sort"] == "asc" for url, p in self.requests if url == HUBEAU_OBSERVATIONS_URL))

    def test_ai_partial_history_does_not_elect_remaining_station(self):
        provider = self.provider
        def partial(url, params):
            if url == HUBEAU_OBSERVATIONS_URL and params["code_entite"] == "S2":
                raise HydrometryServiceUnavailableError("test")
            return provider(url, params)

        self.provider = partial
        data = stations.site_details(TERRITORY, station="A", kind="observation")
        self.assertTrue(data["partial_errors"])
        self.assertEqual({series["resolution"] for series in data["series"]}, {"partial"})
        self.assertEqual({series["station_code"] for series in data["series"]}, {"S1"})

    def test_latest_pages_query_only_their_own_stations(self):
        with patch.object(stations, "MEASUREMENT_PAGE_SIZE", 2):
            first = stations.fetch_hydrometric_latest(TERRITORY)
            self.assertEqual(set(first["sites"]), {"A", "C"})
            self.assertEqual(first["next_offset"], 2)
            self.assertEqual({p["code_entite"] for url, p in self.requests if url == HUBEAU_OBSERVATIONS_URL}, {"S1,S2"})
            self.requests.clear()
            second = stations.fetch_hydrometric_latest(TERRITORY, first["next_offset"])
            self.assertEqual(set(second["sites"]), {"D", "E"})
            self.assertIsNone(second["next_offset"])
            self.assertEqual({p["code_entite"] for url, p in self.requests}, {"S5"})
