"""Contrôles du PDF de prestations à partir d'instantanés et de fonds simulés."""

from io import BytesIO
from unittest import TestCase
from unittest.mock import patch

from PIL import Image
from pypdf import PdfReader

from gemapi.reports.basemap import BasemapUnavailable
from gemapi.reports.prestation_assets import ReportBasemap, map_geometry
from gemapi.reports.prestation_pdf import render_report


def prepared_report():
    item = {
        "id": "test", "designation": "Prestation témoin", "date_debut": "2026-03-15",
        "date_fin": "2026-03-16", "quantite": "320.00000000001", "unite": "m",
        "longueur_m": 300, "geometry_parts": 1, "type": "Curage",
        "origine_mesures": "Prestation", "description": "Intervention indépendante & vérifiée <notice>",
        "geom": {"type": "LineString", "coordinates": [[523000, 5720000], [523300, 5720000]]},
        "parents": [
            {"famille": "parties_physiques", "id": "p", "label": "Crête témoin", "direct": True},
            {"famille": "digues", "id": "d", "label": "Digue témoin", "direct": False},
        ],
        "secteurs": [
            {"id": "t1", "label": "Tronçon A", "longueur_m": 50, "points": 0},
            {"id": "t2", "label": "Tronçon B", "longueur_m": 250, "points": 0},
        ],
        "photos": [{"storage_key": "present.jpg", "commentaire": "Original carré"},
                   {"storage_key": "chemin-prive-absent.jpg", "commentaire": "Témoin indisponible"}],
    }
    totals = {"count": 1, "longueur_m": 300, "surface_m2": 0, "nombre_points": 0,
              "quantites": {"m": "320.00000000001"}, "geometry_parts": 1}
    groups = [
        {"axis": "troncons_virtuels", "id": sector["id"], "label": sector["label"],
         "row_ids": ["test"], "totals": totals, "children": []}
        for sector in item["secteurs"]
    ]
    snapshot = {"rows": [item], "totals": totals, "groups": groups,
                "warnings": ["Les groupes peuvent se recouvrir."], "author": "Recette"}
    return snapshot


def text_pages(content):
    return [page.extract_text() for page in PdfReader(BytesIO(content)).pages]


class PrestationPdfTest(TestCase):
    def test_arrondi_metrique_sans_conversion_des_quantites(self):
        from gemapi.reports.prestation_pdf import _mesures, _quantity, _sector_line
        self.assertIn("Longueur cartographiée : 61 m", _mesures({"longueur_m":60.5}))
        self.assertIn("1 235 m", _sector_line({"label":"A", "longueur_m":1234.56789}))
        self.assertEqual(_quantity("60.500001", "m"), "60,500001 m")

    def test_detail_echappe_textes_et_preserve_intersections_et_photos(self):
        image = BytesIO()
        Image.new("RGB", (192, 192), "green").save(image, format="JPEG")
        data = prepared_report()
        pages = text_pages(render_report(
            data, kind="fiches", photo_loader=lambda key: image.getvalue() if key == "present.jpg" else None,
        ))
        text = " ".join(" ".join(pages).split())
        for label in ("Prestation témoin", "Crête témoin (partie physique)", "Digue témoin", "320,00000000001 m",
                      "Intervention indépendante & vérifiée <notice>", "50 m", "250 m", "Original carré",
                      "Photographie indisponible", "Témoin indisponible"):
            with self.subTest(label=label):
                self.assertIn(label, text)
        self.assertNotIn("chemin-prive-absent.jpg", text)
        self.assertEqual(text.count("FICHE DE PRESTATION"), 1)

    def test_fiche_photo_sans_original_et_date_inconnue(self):
        data = prepared_report()
        data["rows"][0]["photos"] = [{"id":"photo", "designation":"Relevé sans original", "date_photo":None,
                                         "storage_key":None,"commentaire":None}]
        text = " ".join(text_pages(render_report(data,kind="fiches")))
        self.assertIn("Fiche sans fichier",text)
        self.assertIn("Relevé sans original",text)

    def test_synthese_garde_identite_au_total_et_repetition_des_entetes(self):
        pages = text_pages(render_report(prepared_report(), kind="synthese"))
        self.assertEqual(sum("Total général : 1 prestation" in page for page in pages), 1)
        self.assertIn("Les groupes peuvent se recouvrir.", pages[0])
        self.assertEqual(sum("Prestation témoin" in page for page in pages), 2)
        for index, page in enumerate(pages, 1):
            self.assertIn("Territoire / mesures", page)
            self.assertIn(f"Page {index} / {len(pages)}", page)
        text = " ".join(" ".join(pages).split())
        self.assertIn("Longueur cartographiée : 300 m", text)
        self.assertIn("Intersection avec Tronçon A : 50 m", text)
        self.assertIn("Intersection avec Tronçon B : 250 m", text)
        self.assertIn("Quantité déclarée : 320,00000000001 m", text)

    def test_pagination_d_une_description_longue_et_annulation(self):
        data = prepared_report()
        data["rows"][0]["description"] = "Détail à conserver. " * 800 + "Fin de la description."
        metrics = {}
        pages = text_pages(render_report(data, kind="fiches", metrics=metrics))
        text = " ".join(" ".join(pages).split())
        self.assertEqual(text.count("Détail"), 800)
        self.assertEqual(text.count("conserver."), 800)
        self.assertIn("Fin de la description.", text)
        self.assertEqual(metrics["pages"], len(pages))
        self.assertGreater(metrics["rendu_cartes_ms"], 0)

        def stop(done, total, stage):
            if stage == "Préparation des photographies":
                raise RuntimeError("annulation témoin")

        with self.assertRaisesRegex(RuntimeError, "annulation témoin"):
            render_report(data, kind="fiches", progress=stop)

    def test_legende_photographique_longue_et_continuation(self):
        data = prepared_report()
        data["rows"][0]["photos"] = [
            {"storage_key": None, "commentaire": "Légende complète. " * 600 + "Fin de la légende."}
        ]
        pages = text_pages(render_report(data, kind="fiches"))
        text = " ".join(" ".join(pages).split())
        self.assertEqual(text.count("Légende complète."), 600)
        self.assertIn("Fin de la légende.", text)
        self.assertGreater(len(pages), 1)
        self.assertTrue(all("Prestation témoin" in page for page in pages))

    def test_fond_uniforme_annonce_indisponible(self):
        buffer = BytesIO()
        Image.new("RGB",(256,256),"white").save(buffer,format="PNG")
        with patch.dict("os.environ",{"BASEMAP_RASTER_URL":"http://renderer.invalid"}), patch(
            "gemapi.reports.prestation_assets.RasterXyzBasemap"
        ) as factory:
            factory.return_value.image_for_extent.return_value = buffer.getvalue()
            provider = ReportBasemap("epure")
            try:
                self.assertEqual(provider.image_for_extent((1,2,3,4)),
                                 (None,"IGN Plan Épuré indisponible — carte sans fond"))
            finally:
                provider.close()

    def test_multiparties_et_repli_du_fond_par_generation(self):
        rows = [{"geom": {"type": "MultiPoint", "coordinates": [[1, 2], [3, 4]]}}]
        shapes, context = map_geometry(rows)
        self.assertEqual(shapes, [("Point", [1, 2]), ("Point", [3, 4])])
        self.assertEqual(context, [])
        with patch.dict("os.environ", {"BASEMAP_RASTER_URL": "http://renderer.invalid"}), patch(
            "gemapi.reports.prestation_assets.RasterXyzBasemap"
        ) as factory:
            factory.return_value.image_for_extent.side_effect = BasemapUnavailable("simulation")
            provider = ReportBasemap("orthophoto")
            try:
                self.assertEqual(factory.call_args.kwargs["tilejson_path"], "/basemap/ign-ortho.json")
                for _ in range(2):
                    self.assertEqual(provider.image_for_extent((1, 2, 3, 4)),
                                     (None, "IGN Orthophotographies indisponible — carte sans fond"))
                factory.return_value.image_for_extent.assert_called_once()
                image = Image.new("RGB", (2, 2), "white")
                image.putpixel((0, 0), (0, 0, 0))
                payload = BytesIO()
                image.save(payload, format="PNG")
                factory.return_value.image_for_extent.side_effect = None
                factory.return_value.image_for_extent.return_value = payload.getvalue()
                factory.return_value.attribution = "Source simulée"
                self.assertIsNotNone(provider.image_for_extent((5, 6, 7, 8))[0])
                provider.network_budget = 0
                self.assertIsNone(provider.image_for_extent((9, 10, 11, 12))[0])
                self.assertEqual(factory.return_value.image_for_extent.call_count, 2)
            finally:
                provider.close()
