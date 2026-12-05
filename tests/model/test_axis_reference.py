"""Contrat métrique des bornes implicites, PostgreSQL/PostGIS et session de lecture réels."""
import unittest
from gemapi_webapp import reperage
from uuid import uuid4

from test_map_consultation import DisposableDemo


class AxisReferenceTest(DisposableDemo, unittest.TestCase):
    def test_metric_axis(self):
        uid = self.admin.execute("SELECT t.id FROM troncons t JOIN digues_reperes r ON r.digue_id=t.digue_id ORDER BY t.id LIMIT 1").fetchone()[0]
        path = f"/api/edition/troncons/{uid}/axe"

        def axis(wkt):
            self.admin.execute("UPDATE troncons SET geometry_reperage=ST_GeomFromText(%s,2154) WHERE id=%s", (wkt,uid))

        with self.login("lecture") as reader:
            axis(None)
            self.assertEqual(reader.get(path).status_code, 404)
            self.assertEqual(reader.get(f"/api/edition/troncons/{uuid4()}/axe").status_code, 404)
            axis("LINESTRING(700000 6600000,700050 6600000,700000 6600000)")
            self.assertEqual(reader.get(path).json()["longueur"], 100)
            axis("LINESTRING(700000 6600000,700030 6600000,700030 6600040)")
            meta = reader.get(path).json()
            self.assertEqual(meta["longueur"], 70)
            self.assertEqual(meta["points"], [])

            def calc(origin, distance, **extra):
                return reader.get(path, params={"origine":origin,"distance":distance,"signature":meta["signature"],**extra})

            def point(origin, distance):
                response = calc(origin,distance)
                self.assertEqual(response.status_code, 200, response.text)
                return response.json()["points"][0]["coordinates"]

            start, end = point("debut", 0), point("fin", 0)
            self.assertEqual(start, point("fin", 70))
            self.assertEqual(end, point("debut", 70))
            self.assertEqual(calc("debut", -1).status_code, 422)
            self.assertEqual(calc("fin", 70.001).status_code, 422)
            self.assertEqual(calc("debut", 5, origine_fin="fin").status_code, 422)
            pair = calc("debut", 30, origine_fin="fin", distance_fin=40).json()["points"]
            self.assertEqual(pair[0],pair[1])
            xy = self.admin.execute("SELECT ST_AsGeoJSON(ST_Transform(ST_SetSRID(ST_Point(700030,6600000),2154),4326),15)::json").fetchone()[0]
            self.assertEqual(pair[0],xy)
            # Le chemin historique cible public.troncons. Cet alias transactionnel
            # exerce ses deux requêtes sur la même ligne synthétique.
            with self.admin.transaction(force_rollback=True):
                self.admin.execute("CREATE VIEW public.troncons AS SELECT * FROM troncons")
                old = reperage.implicit_calculation(self.admin, uid,
                    reperage.Calculation(mode="abscisse", abscisse_m=30))
                self.assertEqual(old["geometry"]["coordinates"], [700030,6600000])
                inverse = reperage.implicit_calculation(self.admin, uid,
                    reperage.Calculation(mode="xy", coordinates=[700010,6600005], srid=2154))
                self.assertAlmostEqual(inverse["abscisse_m"],10)
                self.assertAlmostEqual(inverse["distance_axe_m"],5)
            target = self.admin.execute("""INSERT INTO desordres(troncon_id,geometry)
                VALUES (%s,ST_GeomFromText('POINT(700010 6600005)',2154)) RETURNING id""",(uid,)).fetchone()[0]
            detail = reader.get(f"/api/desordres/{target}").json()
            measure, = detail["reperage_metrique"]
            self.assertAlmostEqual(measure["depuis_debut_m"],10)
            self.assertAlmostEqual(measure["depuis_fin_m"],60)
            self.assertAlmostEqual(measure["ecart_m"],5)
            axis("LINESTRING(700000 6600000,700030 6600000,700030 6600010,700000 6600010)")
            ambiguous, = reader.get(f"/api/desordres/{target}").json()["reperage_metrique"]
            self.assertIsNone(ambiguous["depuis_debut_m"])
            self.assertIsNone(ambiguous["depuis_fin_m"])
            self.assertAlmostEqual(ambiguous["ecart_m"],5)
            axis("LINESTRING(700030 6600040,700030 6600000,700000 6600000)")
            self.assertEqual(calc("debut", 0).status_code,409)
            meta = reader.get(path).json()
            self.assertEqual(point("debut",0),end)
            before_middle = point("debut",35)
            # Direction hydrologique inconnue sur la rivière du repère de la digue.
            changed = self.admin.execute("""UPDATE cours_eau SET direction=NULL WHERE id IN
                (SELECT r.riviere_id FROM digues_reperes r JOIN troncons t ON t.digue_id=r.digue_id WHERE t.id=%s)""", (uid,))
            self.assertGreater(changed.rowcount,0)
            self.assertEqual(point("debut",35),before_middle)
            axis("LINESTRING(700030 6600040,700030 6600000,699930 6600000)")
            self.assertEqual(calc("debut",10).status_code,409)
            meta = reader.get(path).json()
            self.assertEqual(meta["longueur"],140)
            self.assertEqual(point("debut",35),before_middle)
            self.assertNotEqual(point("debut",meta["longueur"]/2),before_middle)
            self.assertEqual(reader.get(f"/api/desordres/{target}").json()["geometry"],detail["geometry"])
