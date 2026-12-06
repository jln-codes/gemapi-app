"""Rapports du patrimoine fictif de démonstration sur une base neuve du conteneur de test."""
import os
from pathlib import Path
import time
import unittest
from uuid import uuid4

import psycopg2

from test_postgres_integration import ROOT, command, install_demo
from gemapi_app.report_data import build_report_query, prepare_rows


class DemoAhReports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.container = "gemapi-montagny-rapports-" + uuid4().hex[:10]
        command("docker", "run", "--rm", "-d", "--name", cls.container, "-p", "127.0.0.1::5432",
                "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgis/postgis:16-3.4")
        cls.addClassCleanup(command, "docker", "stop", cls.container, check=False)
        for _ in range(90):
            if command("docker", "exec", cls.container, "pg_isready", "-h", "127.0.0.1",
                       "-U", "postgres", check=False).returncode == 0:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("PostGIS de recette indisponible")
        install_demo(cls.container, dedicated_postgis=True)
        port = command("docker", "port", cls.container, "5432").stdout.strip().rsplit(":", 1)[1]
        cls.db = psycopg2.connect(host="127.0.0.1", port=port, dbname="demo_qualification", user="postgres",
                                  options="-csearch_path=pg_catalog,extensions,gemapi")
        cls.addClassCleanup(cls.db.close)

    def tearDown(self):
        self.db.rollback()

    def indirect(self, cursor):
        # La géométrie de ce témoin croise une section dans la transaction du test.
        uid = "d6dd30f8-d2d8-54bd-bc8d-6fd0f239139a"
        cursor.execute("""SELECT p.cours_eau_id::text, s.ah_id::text, s.id::text
                           FROM prestations p JOIN ah_sections s USING(cours_eau_id)
                           WHERE p.id=%s AND p.ah_stockage_id IS NULL AND p.ah_ouvrage_id IS NULL""", (uid,))
        river, parent, section = cursor.fetchone()
        cursor.execute("""UPDATE prestations p SET geom=ST_Translate(p.geom,
            ST_X(anchor)-ST_X(ST_PointOnSurface(p.geom)), ST_Y(anchor)-ST_Y(ST_PointOnSurface(p.geom)))
            FROM (SELECT ST_LineInterpolatePoint(ST_LineMerge(geom_reference),0.5) anchor
                  FROM ah_sections WHERE id=%s) s WHERE p.id=%s""", (section, uid))
        return uid, river, parent

    def test_memberships_and_snapshot(self):
        with self.db.cursor() as q:
            q.execute(build_report_query({}, include_geometry=True))
            records = prepare_rows(q.fetchall())
            self.assertEqual(len(records), len({r["id"] for r in records}))
            self.assertEqual(len(records), 100)
            q.execute("SELECT id,nom FROM ah ORDER BY nom")
            for uid, name in q.fetchall():
                with self.subTest(name=name):
                    q.execute("""SELECT prestation_id::text FROM prestations__ah WHERE ah_id=%s
                                 UNION SELECT p.id::text FROM prestations p
                                 JOIN ah_sections_carte s USING(cours_eau_id)
                                 WHERE s.ah_id=%s AND s.etat_reference='CONFORME' AND s.cours_eau_qualifie
                                   AND ST_Intersects(p.geom,s.geom_reference)""", (uid, uid))
                    expected = {r[0] for r in q.fetchall()}
                    q.execute(build_report_query({"ah":[str(uid)]}, include_geometry=True))
                    self.assertEqual({str(r["id"]) for r in prepare_rows(q.fetchall())}, expected)
            from gemapi_app.report_maps import location
            uid, river, parent = self.indirect(q)
            for scope in ({"cours_eau": [river]}, {"ah": [parent]}):
                q.execute(build_report_query(scope, include_geometry=True))
                (row,) = [r for r in prepare_rows(q.fetchall()) if str(r["id"]) == uid]
                self.assertEqual((float(row["quantite"]), row["unite"]), (96, "m²"))
                self.assertEqual(location(row)[0][0], row["own_wkt"])
            for family in ("ah_stockage", "ah_ouvrage"):
                q.execute("SELECT id::text FROM " + family + " WHERE ah_id=%s", (parent,))
                children = [r[0] for r in q.fetchall()]
                self.assertTrue(children)
                q.execute(build_report_query({family: children}, include_geometry=True))
                self.assertNotIn(uid, {str(r["id"]) for r in prepare_rows(q.fetchall())})
            q.execute("SELECT id,cours_eau_id,geom_cours_eau_signature FROM ah_sections ORDER BY id LIMIT 1")
            section, river, signature = q.fetchone()
            q.execute("UPDATE cours_eau SET geom=ST_Translate(geom,1,0) WHERE id=%s", (river,))
            q.execute("SELECT etat_reference,geom_cours_eau_signature FROM ah_sections_carte WHERE id=%s", (section,))
            self.assertEqual(q.fetchone(), ("REFERENTIEL_MODIFIE",signature))

    @unittest.skipUnless(os.getenv("DEMO_AH_PDFS") == "1", "Génération PDF explicite")
    def test_pdf_100(self):
        from qgis.core import QgsApplication, QgsProject, QgsVectorLayer
        from gemapi_app.report_synthetic_portrait import export_synthetic_portrait_report
        from gemapi_app.report_pdf import export_detailed_report
        from tempfile import TemporaryDirectory
        app = QgsApplication.instance() or QgsApplication([], False)
        app.initQgis()
        QgsProject.instance().setFileName(str(ROOT / "demo/prestations_demo.qgz"))
        with self.db.cursor() as q, TemporaryDirectory() as folder:
            q.execute(build_report_query({}, include_geometry=True))
            records = prepare_rows(q.fetchall())
            self.assertEqual(len(records), 100)
            path = Path(folder) / "prestations.pdf"
            layer = QgsVectorLayer("Polygon?crs=EPSG:2154", "Fond de test", "memory")
            export_synthetic_portrait_report(records, {}, str(path), basemap_layer=layer)
            self.assertTrue(path.read_bytes().startswith(b"%PDF"))
            uid, _, parent = self.indirect(q)
            q.execute(build_report_query({"ah": [parent]}, include_geometry=True))
            (row,) = [r for r in prepare_rows(q.fetchall()) if str(r["id"]) == uid]
            detail = Path(folder) / "prestation-indirecte.pdf"
            export_detailed_report([row], str(detail), export_dpi=90, _shared_basemap=layer)
            contents = command("pdftotext", "-layout", str(detail), "-").stdout
            self.assertIn("reconnaissance indirecte", contents)
            self.assertNotRegex(contents, r"(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
            self.assertEqual(len([p for p in contents.split("\f") if p.strip()]), 1)


if __name__ == "__main__":
    unittest.main()
