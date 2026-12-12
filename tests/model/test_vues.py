"""Contrat des Vues, catalogue fermé et vérification sur PostgreSQL jetable."""
import unittest

from gemapi_webapp.base_reads import catalogue, compatible, aggregation, axes, compatible_axes


from test_base_consultation import payload
from test_map_consultation import DisposableDemo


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


class ViewsTest(DisposableDemo, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.digues = [str(row[0]) for row in self.admin.execute("""
            INSERT INTO digues(systeme_endiguement_id,designation,geom)
            SELECT d.systeme_endiguement_id,'Homonyme', d.geom
            FROM (SELECT * FROM digues LIMIT 1) d CROSS JOIN generate_series(1,2)
            RETURNING id""")]
        self.addCleanup(self.admin.execute,"DELETE FROM digues WHERE id=ANY(%s::uuid[])",(self.digues,))
        self.admin.execute("""
            INSERT INTO prestations(digue_id,designation,type_prestation_id,prestataire_id,statut_id,
                                    date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le,quantite,unite)
            SELECT %s,'Test '||n,type_prestation_id,prestataire_id,statut_id,
                   make_date(2025+n%%2,1,1),date '2026-02-01',
                   ST_GeomFromText('LINESTRING(700000 6600000,700003 6600004)',2154),
                   technicien_id,'Prestation',now(),2,CASE WHEN n%%2=1 THEN 'm' ELSE 'kg' END
            FROM (SELECT * FROM prestations LIMIT 1) p CROSS JOIN generate_series(1,8)n""",(self.digues[0],))
        self.addCleanup(self.admin.execute,"DELETE FROM prestations WHERE digue_id=%s",(self.digues[0],))
        self.admin.execute("""INSERT INTO desordres(digue_id,designation,geometry)
                              SELECT id,'Témoin',ST_StartPoint(geom) FROM digues CROSS JOIN generate_series(1,5)
                              WHERE id=%s""",(self.digues[0],))
        self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE digue_id=%s",(self.digues[0],))

    def test_branches(self):
        q = payload("digues", ("prestations","effectif"), ("desordres","effectif"),
                    ("prestations","quantite"), ("prestations","longueur_m"),
                    ("prestations","type_prestation"), ("desordres","categorie_desordre"),
                    selected_ids=self.digues)
        with self.login("lecture") as client:
            def values(filters):
                r = client.post("/api/data/view-query",json={**q,"filters":filters})
                self.assertEqual(r.status_code,200,r.text[:300])
                self.assertEqual(r.json()["total"],2)
                rows = {row["id"]:row["values"] for row in r.json()["rows"]}
                self.assertEqual(rows[self.digues[1]], [0,0,None,None,None,None])
                return rows[self.digues[0]]
            row = values([])
            self.assertEqual(row[:4],[8,5,"8 kg · 8 m",40])
            self.assertTrue(row[4].endswith(" (8)"))
            self.assertEqual(row[5],"Non renseigné (5)")
            year = {"table":"prestations","field":"annee","value":"2026"}
            self.assertEqual(values([year])[:4],[4,5,"8 m",20])
            self.assertEqual(values([year,dict(year,field="unite",value="kg")])[:4],[0,5,None,None])
