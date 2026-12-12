"""Contrat des Vues, catalogue fermé et vérification sur PostgreSQL jetable."""
import unittest

from gemapi_webapp.base_reads import catalogue, compatible, aggregation, axes, compatible_axes


class CatalogueTest(unittest.TestCase):
    def test_relations(self):
        self.assertEqual({r["id"] for r in catalogue()["roots"] if not r["selectable"]},
                         {"photos", "observations"})
        for pair in (("digues", "cours_eau"), ("ah", "cours_eau"), ("desordres", "prestations"),
                     ("prestations", "troncons_virtuels"), ("observations", "prestations")):
            self.assertFalse(compatible(*pair))
        for pair in (("cours_eau", "prestations"), ("photos", "systemes"), ("photos", "desordres")):
            self.assertTrue(compatible(*pair))
        self.assertFalse(compatible_axes("ah", "digues"))
        self.assertTrue(compatible_axes("systemes", "digues"))

    def test_semantique(self):
        self.assertTrue({"annee", "prestataire", "type_prestation", "systemes", "digues"} <= axes("prestations").keys())
        self.assertNotIn("prestations", axes("digues"))
        self.assertIsNone(aggregation("desordres", "date_debut"))
        self.assertIsNone(aggregation("prestations", "statut_id"))
        self.assertEqual(aggregation("prestations", "statut"), "distribution")
        self.assertEqual(aggregation("prestations", "quantite"), "units")
