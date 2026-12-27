"""Filiation et Vues dans un PostgreSQL/PostGIS de démonstration jetable."""

import csv
import io
from types import SimpleNamespace
import unittest
from uuid import uuid4

from gemapi_webapp.heritage import HeritageTarget, ancestry, descendant_ctes, descendant_predicate, direct_children
from gemapi_webapp.map_reads import MapReader
from test_map_consultation import DisposableDemo, SCHEMA


class HeritageScopeTest(DisposableDemo, unittest.TestCase):
    def test_scoped_views_follow_actual_attachments(self):
        db = self.admin
        root, zone, river = db.execute("""
            SELECT s.ah_id,s.id,h.cours_eau_id FROM ah_stockage s
            JOIN ah h ON h.id=s.ah_id WHERE h.cours_eau_id IS NOT NULL ORDER BY s.id LIMIT 1
        """).fetchone()
        other_root, = db.execute("SELECT id FROM ah WHERE id<>%s ORDER BY id LIMIT 1", (root,)).fetchone()
        # Le même UUID dans deux familles désigne deux objets distincts.
        equipment, other_equipment = zone, uuid4()
        db.execute("""INSERT INTO equipements_mesure(date_debut,id,type_id,geometry,ah_stockage_id)
                      SELECT DATE '2024-01-01',%s,(SELECT id FROM types_equipement_mesure ORDER BY id LIMIT 1),
                         ST_PointOnSurface(geom),id FROM ah_stockage WHERE id=%s""", (equipment, zone))
        db.execute("""INSERT INTO equipements_mesure(date_debut,id,type_id,geometry,digue_id)
                      SELECT DATE '2024-01-01',%s,type_id,geometry,(SELECT id FROM digues ORDER BY id LIMIT 1) FROM equipements_mesure WHERE id=%s""", (other_equipment, equipment))
        active, archived, outside = uuid4(), uuid4(), uuid4()
        db.execute("""INSERT INTO desordres(date_debut,id,equipement_mesure_id,designation,geometry,date_fin)
                      SELECT DATE '2024-01-01',%s,id,'Désordre actif de recette',geometry,NULL FROM equipements_mesure WHERE id=%s
                      UNION ALL
                      SELECT DATE '2024-01-01',%s,id,'Désordre archivé de recette',geometry,'2026-01-01'::date
                        FROM equipements_mesure WHERE id=%s
                      UNION ALL
                      SELECT DATE '2024-01-01',%s,id,'Désordre hors périmètre de recette',geometry,NULL FROM equipements_mesure WHERE id=%s""",
                   (active, equipment, archived, equipment, outside, other_equipment))
        observation, photo = uuid4(), uuid4()
        db.execute("INSERT INTO observations(id,desordre_id,date_observation) VALUES (%s,%s,CURRENT_DATE)",
                   (observation, active))
        db.execute("INSERT INTO photos(id,observation_id) VALUES (%s,%s)", (photo, observation))
        prestation = uuid4()
        db.execute("""INSERT INTO prestations(id, equipement_mesure_id, designation,
                        type_prestation_id, prestataire_id, statut_id, date_debut, date_fin,
                        geom, technicien_id, origine_mesures, capture_le)
                      SELECT %s,%s,'Prestation secondaire de recette',
                        type_prestation_id,prestataire_id,statut_id,date_debut,date_fin,
                        geom,technicien_id,origine_mesures,capture_le FROM prestations ORDER BY id LIMIT 1""",
                   (prestation, equipment))
        self.assertIsNone(db.execute("SELECT id FROM prestations__ah WHERE prestation_id=%s", (prestation,)).fetchone())
        self.assertEqual(set(direct_children("ah")), {
            ("ah_ouvrage", "ah_id"), ("ah_stockage", "ah_id"), ("ah_sections", "ah_id"),
        })
        self.assertEqual(direct_children("troncons_virtuels"), ())

        reader = MapReader(SimpleNamespace(connection=db, schema=SCHEMA))
        path = reader.relations("photos", photo, 0, 1)["chemin"]
        self.assertEqual([(node["famille"], node["id"]) for node in path], [
            ("ah", root), ("ah_stockage", zone), ("equipements_mesure", equipment),
            ("desordres", active), ("observations", observation),
        ])
        self.assertTrue(all(node["libelle"] for node in path))
        self.assertNotIn("chemin", reader.relations("photos", photo, 1, 1))
        links = reader.relations("ah", root, 0, 500)
        self.assertEqual(links["chemin"], [])
        self.assertEqual(next(row["liens"] for row in links["items"] if row["id"] == river),
                         ["Référence hydrographique"])
        self.assertIn("Rattachement indirect",next(row["liens"] for row in links["items"] if row["id"] == prestation))
        ancestry_result = ancestry(reader, HeritageTarget(famille="photos", id=photo))
        self.assertEqual(ancestry_result["parents"], [{"famille": "observations", "id": observation}])
        self.assertEqual(ancestry_result["racines"], [{"famille": "ah", "id": root}])
        self.assertEqual({(item["famille"], item["id"]) for item in ancestry_result["ancetres"]}, {
            ("observations", observation), ("desordres", active), ("equipements_mesure", equipment),
            ("ah_stockage", zone), ("ah", root),
        })
        outside_tree = ancestry(reader, HeritageTarget(famille="equipements_mesure", id=other_equipment))
        self.assertEqual([p["famille"] for p in outside_tree["parents"]], ["digues"])
        self.assertEqual([r["famille"] for r in outside_tree["racines"]], ["systemes"])

        args = {}
        ctes = descendant_ctes(reader, HeritageTarget(famille="cours_eau", id=river), args,
                               ("ah", "digues", "prestations"))
        row, = reader.rows(f"""WITH {', '.join(ctes)}
             SELECT (SELECT count(*) FROM heritage_ah) AS ah,
                    (SELECT count(*) FROM heritage_digues) AS digues,
                    ARRAY(SELECT id FROM heritage_prestations ORDER BY id) AS prestations""", args)
        expected = db.execute("SELECT id FROM prestations WHERE cours_eau_id=%s ORDER BY id", (river,)).fetchall()
        self.assertEqual(row, {"ah": 0, "digues": 0, "prestations": [identifier for identifier, in expected]})

        with self.login("lecture") as client:
            scope = {"famille": "ah", "id": str(root)}
            query = {"patrimoine": scope, "root": "desordres", "archive": "actifs",
                     "fields": [{"table": "desordres", "field": "id"}],
                     "selected_ids": [str(active), str(archived), str(outside)]}

            def results(body):
                response = client.post("/api/data/view-query", json=body)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result["total"], len(result["rows"]))
                return {row["id"] for row in result["rows"]}

            self.assertEqual(results(query), {str(active)})
            self.assertEqual(results(query | {"archive": "archives"}), {str(archived)})
            self.assertEqual(results(query | {"heritage_exclusions": {"equipements_mesure": [str(equipment)]}}), set())
            p = {"patrimoine": scope, "root": "prestations", "selected_ids": [str(prestation)],
                 "fields": [{"table":"prestations","field":"id"}]}
            self.assertEqual(results(p), {str(prestation)})
            self.assertEqual(results(p | {"heritage_exclusions":{"ah":[str(root)]}}), set())
            self.assertEqual(results(p | {"heritage_exclusions":{"cours_eau":[str(river)]}}), {str(prestation)})
            export = client.post("/api/data/export-csv", json=query)
            self.assertEqual(export.status_code, 200, export.text)
            data = list(csv.reader(io.StringIO(export.content.decode("utf-8-sig")), delimiter=";"))
            self.assertEqual(data[1:], [[str(active), str(active)]])
            with db.transaction(force_rollback=True):
                db.execute("UPDATE ah_stockage SET ah_id=%s WHERE id=%s", (other_root, zone))
                self.assertEqual(results(query), {str(active)})
            self.assertEqual(results(query), {str(active)})
            db.execute("UPDATE ah_stockage SET ah_id=%s WHERE id=%s", (other_root, zone))
            self.assertEqual(results(query), set())
            self.assertEqual(results(query | {"patrimoine": scope | {"id": str(other_root)}}), {str(active)})

        args = {}
        ctes = descendant_ctes(reader, HeritageTarget(famille="ah", id=other_root), args, ("photos",))
        args["photo"] = photo
        rows = reader.rows(f"WITH {', '.join(ctes)} SELECT t.id FROM {reader.schema}.photos t "
                           f"WHERE t.id=%(photo)s AND {descendant_predicate('photos')}", args)
        self.assertEqual(rows, [{"id": photo}])


if __name__ == "__main__":
    unittest.main()
