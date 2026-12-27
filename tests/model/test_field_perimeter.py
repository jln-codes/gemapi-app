"""Témoins de périmètre REC-12 sur PostgreSQL jetable."""

import unittest
from time import monotonic
from unittest.mock import patch
from uuid import uuid4

from test_map_consultation import DisposableDemo
from gemapi_webapp import field_perimeter


class FieldPerimeterTest(DisposableDemo, unittest.TestCase):
    def perimeter(self, client, choice, status=200, **extra):
        response = client.post("/api/terrain/perimetre", json={"choix": choice, **extra})
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_progressive_basemap_coverage(self):
        with self.login("lecture") as client:
            full = self.perimeter(client, [], tout=True, historique=False, photos_par_album=0, fonds=True)
            cover = full["couverture_fonds"]
            self.assertTrue(cover["territoire"])
            self.assertTrue(cover["intermediaire"])
            self.assertTrue(cover["precis"])
            self.assertIn(cover["buffer_m"], range(101))
            self.assertEqual(len([row for row in cover["sans_emprise"] if row["famille"] in ("systemes","ah")]), 2)
            absent = [{"famille": row["famille"], "id": row["id"]} for row in cover["sans_emprise"]
                      if row["famille"] in ("systemes","ah")]
            partial = self.perimeter(client, absent, historique=False, photos_par_album=0, fonds=True)["couverture_fonds"]
            self.assertIsNone(partial["precis"])
            self.assertTrue(partial["intermediaire"])
            self.assertEqual(partial["territoire"], cover["territoire"])
            self.perimeter(client, [], tout=True, fonds=True, status=422)

    def test_strict_scope_multi_choice_and_page(self):
        digue, systeme, cours_eau = self.admin.execute("""
            SELECT id, systeme_endiguement_id, cours_eau_id FROM digues
            WHERE cours_eau_id IS NOT NULL AND systeme_endiguement_id IS NOT NULL ORDER BY id LIMIT 1
        """).fetchone()
        with self.login("lecture") as client:
            selection = [{"famille": "digues", "id": str(digue)}]
            manifest = self.perimeter(client, selection)
            self.assertEqual(manifest["effectifs"]["digues"], 1)
            self.assertEqual(manifest["effectifs"]["systemes"], 1)
            self.assertEqual(manifest["effectifs"]["cours_eau"], self.admin.execute("SELECT count(*) FROM cours_eau").fetchone()[0])

            combined = selection + [{"famille": "systemes", "id": str(systeme)}] + selection
            roots = self.perimeter(client, combined)
            count = self.admin.execute(
                "SELECT count(*) FROM digues WHERE systeme_endiguement_id=%s", (systeme,)
            ).fetchone()[0]
            self.assertEqual(roots["effectifs"]["digues"], count)
            river = self.perimeter(client, [{"famille": "cours_eau", "id": str(cours_eau)}])
            self.assertEqual(river["effectifs"]["digues"], 0)
            self.assertEqual(river["effectifs"]["ah"], 0)

            page = self.perimeter(client, selection, famille="digues", empreinte=manifest["empreinte"])
            expected = client.get("/api/edition/digues/formulaire", params={"id": str(digue)}).json()["objet"]
            self.assertEqual(page["items"], [expected])
            self.assertIsNone(page["suite"])
            revisions = self.perimeter(client, selection, famille="digues", empreinte=manifest["empreinte"],
                                       revisions_seules=True)
            self.assertEqual(revisions["items"], [{"id": expected["id"], "revision": expected["revision"]}])
            fetched = self.perimeter(client, selection, famille="digues", empreinte=manifest["empreinte"],
                                     objets=[str(digue), str(uuid4())])
            self.assertEqual(fetched["items"], page["items"])

            self.assertFalse(manifest["formulaires"]["observations"]["droits"]["creation"])
            self.assertIn("geom", [field["name"] for field in manifest["formulaires"]["digues"]["champs"]])
            options = self.perimeter(client, selection, famille="observations",
                                     empreinte=manifest["empreinte"], champ="urgence_id")
            self.assertTrue(any(row["id"] == "RefUrgence:99" for row in options["items"]))
            self.assertTrue(all(len(row["revision"]) == 64 for row in options["items"]))
            self.perimeter(client, selection, status=404, famille="photos",
                           empreinte=manifest["empreinte"], champ="storage_key")
            response = client.post("/api/terrain/perimetre", json={"choix": selection},
                                   headers={"X-Gemapi-CSRF": "0"})
            self.assertEqual(response.status_code, 403)
            response = client.post("/api/terrain/perimetre", json={"choix": selection},
                                   headers={"X-Gemapi-Context": "autre session"})
            self.assertEqual(response.status_code, 409)

            self.perimeter(client, [{"famille": "digues", "id": str(uuid4())}], status=404)
            self.perimeter(client, selection, status=422, famille="digues")
            self.perimeter(client, selection, status=409, famille="digues", empreinte=roots["empreinte"])

    def test_large_branch_pagination_and_inconsistent_snapshot(self):
        (digue,) = self.admin.execute("SELECT id FROM digues ORDER BY id LIMIT 1").fetchone()
        inserted = self.admin.execute("""
            INSERT INTO observations(digue_id, date_observation, designation)
            SELECT %s, CURRENT_DATE, 'Observation REC-12 ' || i FROM generate_series(1,320) i
            RETURNING id
        """, (digue,)).fetchall()
        choice = [{"famille": "digues", "id": str(digue)}]
        try:
            with self.login("lecture") as client:
                t = monotonic()
                manifest = self.perimeter(client, choice)
                first = self.perimeter(client, choice, famille="observations", empreinte=manifest["empreinte"])
                cursor = first["suite"]
                ids = [row["id"] for row in first["items"]]
                self.assertEqual(len(ids), field_perimeter.PAGE_ROWS)
                while cursor:
                    next_page = self.perimeter(client, choice, famille="observations",
                                               empreinte=manifest["empreinte"], apres=cursor)
                    cursor = next_page["suite"]
                    ids.extend(row["id"] for row in next_page["items"])
                self.assertEqual(len(ids), len(set(ids)))
                self.assertEqual(len(ids), manifest["effectifs"]["observations"])
                self.assertTrue({str(identifier) for identifier, in inserted}.issubset(ids))
                print(f"REC-12: manifeste et {len(ids)} observations paginées en {monotonic()-t:.3f}s")

                self.admin.execute("UPDATE milieux_naturels SET designation=designation")
                outside = self.perimeter(client, choice)
                self.assertNotEqual(manifest["revisions"], outside["revisions"])
                self.assertEqual(manifest["empreinte"], outside["empreinte"])
                with patch.object(field_perimeter, "PAGE_BYTES", 1):
                    self.perimeter(client, choice, status=413, famille="observations",
                                   empreinte=manifest["empreinte"])
                self.admin.execute("UPDATE observations SET designation=%s WHERE id=%s",
                                   ("REC-12 modifiée entre deux pages", inserted[0][0]))
                self.perimeter(client, choice, status=409, famille="observations",
                               empreinte=manifest["empreinte"], apres=first["suite"])
        finally:
            self.admin.execute("DELETE FROM observations WHERE id=ANY(%s)", ([r[0] for r in inserted],))

    def test_decoupage_complet_du_parent_hors_branche(self):
        digue, = self.admin.execute("""INSERT INTO digues(designation,systeme_endiguement_id,date_debut,geom)
            SELECT 'Digue périmètre PG05',systeme_endiguement_id,date_debut,geom FROM digues LIMIT 1 RETURNING id""").fetchone()
        self.admin.execute("INSERT INTO troncons_virtuels(digue_id,debut_m) VALUES(%s,0),(%s,20)",(digue,digue))
        component, = self.admin.execute("""INSERT INTO parties_physiques(digue_id,date_debut,geometry,type_partie_id)
            SELECT %s,'2024-01-01',ST_GeomFromText('LINESTRING(1 1,2 2)',2154),type_partie_id FROM parties_physiques LIMIT 1 RETURNING id""",(digue,)).fetchone()
        with self.login("patrimoine") as client:
            selection = [{"famille":"parties_physiques","id":str(component)}]
            manifest = self.perimeter(client,selection)
            self.assertEqual(manifest["effectifs"]["troncons_virtuels"],0)
            self.assertEqual(manifest["identite"]["version_modele"],911)
            self.assertFalse({"date_debut","date_fin"} & {
                field["name"] for field in manifest["formulaires"]["troncons_virtuels"]["champs"]})
            row = self.perimeter(client,selection,famille="digues",empreinte=manifest["empreinte"])["items"][0]
            self.assertEqual(row["id"],str(digue))
            self.assertEqual([item["debut_m"] for item in row["decoupage"]["troncons"]],[0,20])
            self.assertTrue(all(len(item["revision"])==64 for item in row["decoupage"]["troncons"]))
            self.admin.execute("UPDATE troncons_virtuels SET debut_m=30 WHERE digue_id=%s AND debut_m=20",(digue,))
            self.perimeter(client,selection,status=409,famille="digues",empreinte=manifest["empreinte"])

    def test_preparation_complete_et_campagne_sans_historique(self):
        selected = self.admin.execute("SELECT id FROM systemes ORDER BY id LIMIT 2").fetchall()
        selected += self.admin.execute("SELECT id FROM ah ORDER BY id LIMIT 1").fetchall()
        selected += self.admin.execute("SELECT id FROM milieux_naturels ORDER BY id LIMIT 1").fetchall()
        choice = [{"famille":family,"id":str(row[0])} for family,row in zip(
            ["systemes","systemes","ah","milieux_naturels"],selected)]
        with self.login("patrimoine") as client:
            complete = self.perimeter(client, [], tout=True)
            for family,count in complete["effectifs"].items():
                self.assertEqual(count,self.admin.execute(f"SELECT count(*) FROM {family}").fetchone()[0])
            historic = self.perimeter(client, choice, photos_par_album=1)
            campaign = self.perimeter(client, choice, historique=False, photos_par_album=1)
            for family in ("desordres","observations","prestations","photos"):
                self.assertEqual(campaign["effectifs"][family],0)
                self.assertTrue(campaign["formulaires"][family]["droits"]["creation"])
            self.assertEqual(campaign["estimation"]["originaux"],[])
            self.assertEqual(campaign["ensembles_lidar"],historic["ensembles_lidar"])
            self.assertEqual({row["id"] for row in campaign["ensembles_lidar"]},
                             {entry["id"] for entry in choice if entry["famille"]!="milieux_naturels"})
            for family in field_perimeter.MANAGEMENT_PARENTS.keys()-field_perimeter.HISTORY:
                self.assertEqual(campaign["effectifs"][family],historic["effectifs"][family])
            self.assertGreater(historic["effectifs"]["observations"],0)
            self.assertEqual(set(campaign["territoires"]),{"administratif","bassin","communes"})
            self.perimeter(client,choice,historique=False,famille="digues",empreinte=historic["empreinte"],status=409)
            self.perimeter(client,choice,historique=False,famille="digues",empreinte=campaign["empreinte"])
            self.admin.execute("UPDATE observations SET designation=designation")
            self.assertEqual(self.perimeter(client,choice,historique=False)["empreinte"],campaign["empreinte"])
            self.assertNotEqual(self.perimeter(client,choice)["empreinte"],historic["empreinte"])
            self.perimeter(client,choice,tout=True,status=422)
