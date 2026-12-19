"""Contrat métrique des bornes implicites, PostgreSQL/PostGIS et session de lecture réels."""
import unittest
from uuid import uuid4

from test_map_consultation import DisposableDemo


class AxisReferenceTest(DisposableDemo, unittest.TestCase):
    def test_metric_axis(self):
        uid = self.admin.execute("""INSERT INTO digues(date_debut,designation,systeme_endiguement_id,cours_eau_id,geom)
            SELECT '2024-01-01','Axe de recette',systeme_endiguement_id,(SELECT id FROM cours_eau LIMIT 1),geom FROM digues
            ORDER BY id LIMIT 1 RETURNING id""").fetchone()[0]
        path = f"/api/edition/digues/{uid}/axe"

        def axis(wkt):
            self.admin.execute("UPDATE digues SET geom=ST_GeomFromText(%s,2154) WHERE id=%s", (wkt,uid))

        with self.login("lecture") as reader:
            self.assertEqual(reader.get(f"/api/edition/digues/{uuid4()}/axe").status_code, 404)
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
            target = self.admin.execute("""INSERT INTO desordres(date_debut,digue_id,geometry)
                VALUES ('2024-01-01',%s,ST_GeomFromText('POINT(700010 6600005)',2154)) RETURNING id""",(uid,)).fetchone()[0]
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
                (SELECT cours_eau_id FROM digues WHERE id=%s)""", (uid,))
            self.assertGreater(changed.rowcount,0)
            self.assertEqual(point("debut",35),before_middle)
            axis("LINESTRING(700030 6600040,700030 6600000,699930 6600000)")
            self.assertEqual(calc("debut",10).status_code,409)
            meta = reader.get(path).json()
            self.assertEqual(meta["longueur"],140)
            self.assertEqual(point("debut",35),before_middle)
            self.assertNotEqual(point("debut",meta["longueur"]/2),before_middle)
            self.assertEqual(reader.get(f"/api/desordres/{target}").json()["geometry"],detail["geometry"])
