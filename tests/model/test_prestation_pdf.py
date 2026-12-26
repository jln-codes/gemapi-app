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
        self.assertIn("Fiches de prestations", text)
        self.assertNotIn("Parties géométriques", text)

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
            self.assertIn("Territoire et mesures", page)
            self.assertIn(f"Page {index} / {len(pages)}", page)
        text = " ".join(" ".join(pages).split())
        self.assertIn("Carte : 300 m", text)
        self.assertIn("Intersection avec Tronçon A : 50 m", text)
        self.assertIn("Intersection avec Tronçon B : 250 m", text)
        self.assertIn("Déclaré : 320,00000000001 m", text)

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
        self.assertEqual(text.count("Légende"), 600)
        self.assertEqual(text.count("complète."), 600)
        self.assertIn("Fin de la légende.", text)
        self.assertGreater(len(pages), 1)
        self.assertTrue(all("Prestation témoin" in page for page in pages))

    def test_registre_sans_carte_reutilise_les_groupes_et_ne_rend_aucun_fond(self):
        with patch.object(ReportBasemap, "image_for_extent", side_effect=AssertionError("carte non demandée")) as image:
            content = render_report(prepared_report(), kind="synthese", include_maps=False, basemap="epure")
        image.assert_not_called()
        pages = text_pages(content)
        self.assertEqual(len(pages), 1)
        self.assertIn("Tronçon A", pages[0])
        self.assertIn("Tronçon B", pages[0])
        self.assertNotIn("IGN Plan Épuré", pages[0])
        self.assertEqual(pages[0].count("Prestation témoin"), 2)

    def test_orientation_cible_et_raster_final_unique(self):
        from gemapi.reports.prestation_assets import map_fit, _ground_scale, PrestationMap
        from reportlab.lib.units import mm
        from reportlab.lib.utils import ImageReader
        from reportlab.pdfgen.canvas import Canvas
        from math import radians, sin, cos, isclose
        width, height = 188.8*mm, 79.375*mm
        x,y = 523000,5720000
        parts = [("LineString", [(x,y),(x+40,y+11000)]),
                 ("Point", (x+10,y+5000))]
        fit = map_fit(parts,width,height)
        self.assertNotEqual(fit.angle,0)
        north_scale = (11000+2*max(75/_ground_scale(y+5500),220))/(height-6*mm)
        self.assertGreaterEqual(north_scale/fit.projected_per_pt,1.10-1e-10)
        for vx,vy in (parts[0][1]+[parts[1][1]]):
            u,v = fit.project(vx,vy)
            self.assertLessEqual(abs(u),fit.width/2-3*mm*fit.projected_per_pt)
            self.assertLessEqual(abs(v),fit.height/2-3*mm*fit.projected_per_pt)
            a=radians(fit.angle)
            dx,dy=(vx-fit.center[0])/fit.projected_per_pt,(vy-fit.center[1])/fit.projected_per_pt
            self.assertTrue(isclose(u/fit.projected_per_pt,cos(a)*dx+sin(a)*dy,abs_tol=1e-9))
            self.assertTrue(isclose(v/fit.projected_per_pt,-sin(a)*dx+cos(a)*dy,abs_tol=1e-9))
        for geometry in ([("Point",(x,y))], [("LineString",[(x,y),(x+10,y+20)])],
                         [("LineString",[(x,y),(x+11000,y)])]):
            self.assertEqual(map_fit(geometry,width,height).angle,0)
        self.assertIsNone(map_fit([],width,height))
        image = ImageReader(Image.new("RGB",(100,100),"#d4d7da"))
        with patch.object(ReportBasemap,"image_for_extent",return_value=(image,"Raster de contrôle")) as provider:
            picture = PrestationMap(width,height,parts,[("Point",(x-1e5,y-1e5))],
                                    ReportBasemap("sans"),lambda:None,lambda _:None)
            output = BytesIO()
            canvas = Canvas(output)
            picture.drawOn(canvas,10,20)
            canvas.save()
            provider.assert_called_once()
            self.assertEqual(provider.call_args.args[0],fit.raster_extent())
        self.assertIn("Raster de contrôle",text_pages(output.getvalue())[0])

    def test_carte_vectorielle_presente_les_designations_du_contexte(self):
        from reportlab.pdfgen.canvas import Canvas
        from gemapi.reports.prestation_assets import PrestationMap

        row = {
            "geom": {"type": "Point", "coordinates": [523000, 5720000]},
            "support_geom": {"type": "Point", "coordinates": [523100, 5720050]},
            "parents": [{"famille": "ouvrages_hydrauliques", "id": "p",
                         "label": "Vanne de contrôle", "direct": True}],
        }
        geometry, context = map_geometry([row])
        picture = PrestationMap(500, 220, geometry, context, ReportBasemap("sans"),
                                lambda: None, lambda _: None)
        output = BytesIO()
        canvas = Canvas(output)
        picture.drawOn(canvas, 10, 20)
        canvas.save()
        self.assertIn("Vanne de contrôle", text_pages(output.getvalue())[0])

    def test_album_reel_impair_et_legende_longue(self):
        buffer = BytesIO()
        Image.new("RGB",(1000,700),"green").save(buffer,format="JPEG")
        data = prepared_report()
        data["rows"][0]["photos"] = [
            {"storage_key":str(i),"designation":f"Vue témoin {i}",
             "commentaire":"Motif complet. "*400 if i==0 else None}
            for i in range(3)]
        data["photo_count"] = 4
        pages = text_pages(render_report(data,kind="fiches",photo_loader=lambda _:buffer.getvalue()))
        text = " ".join(" ".join(pages).split())
        for i in range(3):
            self.assertIn(f"Vue témoin {i}",text)
        self.assertEqual(text.count("Motif"),400)
        self.assertEqual(text.count("complet."),400)
        self.assertGreater(len(pages),1)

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
