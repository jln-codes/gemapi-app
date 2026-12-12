"""Contrat de préparation et garde de replay dans une base jetable."""

import os
import unittest
from uuid import uuid4
from unittest.mock import patch

from gemapi_webapp.editing import path
from test_map_consultation import DisposableDemo


class FieldScopeTest(DisposableDemo, unittest.TestCase):
    def test_filtered_scope_native_rights_and_generation(self):
        with self.login("patrimoine") as patrimony, self.login("lecture") as reader:
            identifier = self.admin.execute("SELECT id FROM observations LIMIT 1").fetchone()[0]
            url = "/api/terrain/preparation/observations/" + str(identifier)
            packet = patrimony.get(url)
            self.assertEqual(packet.status_code, 200, packet.text)
            self.assertEqual(packet.headers["cache-control"], "private, no-store")
            pack = packet.json()
            self.assertEqual(pack["objet"]["id"], str(identifier))
            self.assertTrue(pack["formulaires"]["photos"]["droits"]["creation"])
            readonly = reader.get(url).json()
            self.assertFalse(readonly["formulaires"]["photos"]["droits"]["creation"])
            self.assertNotEqual(pack["identite"]["proprietaire"], readonly["identite"]["proprietaire"])
            headers = {"X-Gemapi-Terrain": pack["identite"]["proprietaire"], "Operation-Id": str(uuid4())}
            body = {"champs": {"designation": "Témoin différé"}, "creation_id": str(uuid4())}
            self.assertEqual(reader.post(path("systemes"), json=body, headers=headers).status_code, 409)
            with patch.dict(os.environ, {"FIELD_DATA_EPOCH": str(uuid4())}):
                self.assertEqual(
                    patrimony.post(path("systemes"), json=body, headers=headers).status_code, 409
                )
            with patch.dict(os.environ, {"FIELD_INSTANCE_ID": ""}):
                self.assertEqual(
                    patrimony.post(path("systemes"), json=body, headers=headers).status_code, 503
                )
            with self.admin.transaction():
                self.admin.execute("ALTER TABLE systemes ADD COLUMN qualification_temp integer")
            try:
                self.assertEqual(
                    patrimony.post(path("systemes"), json=body, headers=headers).status_code, 409
                )
            finally:
                self.admin.execute("ALTER TABLE systemes DROP COLUMN qualification_temp")
            without_receipt = {"X-Gemapi-Terrain": headers["X-Gemapi-Terrain"]}
            self.assertEqual(patrimony.post(path("systemes"), json=body, headers=without_receipt).status_code, 428)
            saved = patrimony.post(path("systemes"), json=body, headers=headers)
            self.assertEqual(saved.status_code, 201, saved.text)
            replayed = patrimony.post(path("systemes"), json=body, headers=headers)
            self.assertEqual(replayed.status_code, 201)
            self.assertEqual(replayed.json(), saved.json())
            changed = dict(body, champs={"designation": "Intention différente"})
            self.assertEqual(patrimony.post(path("systemes"), json=changed, headers=headers).status_code, 409)
            self.admin.execute("REVOKE milieux_patrimoine FROM patrimoine")
            self.admin.execute("GRANT milieux_consultation TO patrimoine")
            try:
                self.assertEqual(
                    patrimony.post(path("systemes"), json=body, headers=headers).status_code, 403
                )
            finally:
                self.admin.execute("GRANT milieux_patrimoine TO patrimoine")
                self.admin.execute("REVOKE milieux_consultation FROM patrimoine")

    def test_committed_receipt_survives_direct_sql_delete(self):
        with self.login("patrimoine") as c:
            owner = c.get("/api/terrain/identite").json()["proprietaire"]
            ident = str(uuid4())
            headers = {"X-Gemapi-Terrain": owner, "Operation-Id": str(uuid4())}
            data = {"creation_id": ident, "champs": {"designation": "Émission puis suppression"}}
            saved = c.post(path("systemes"), headers=headers, json=data)
            self.assertEqual(saved.status_code, 201, saved.text)
            self.admin.execute("DELETE FROM systemes WHERE id=%s", (ident,))
            replay = c.post(path("systemes"), headers=headers, json=data)
            self.assertEqual(replay.status_code, 201)
            self.assertEqual(replay.json(), saved.json())
            self.assertEqual(c.get("/api/edition/systemes/formulaire", params={"id": ident}).status_code, 404)
            self.assertEqual(self.admin.execute("SELECT COUNT(*) FROM web_recus WHERE operation=%s",
                                               (headers["Operation-Id"],)).fetchone()[0], 1)

    def test_changed_dictionary_parent_and_recreated_login(self):
        from psycopg import sql

        with self.login("patrimoine") as c:
            ident = self.admin.execute("SELECT id FROM observations LIMIT 1").fetchone()[0]
            pack = c.get(f"/api/terrain/preparation/observations/{ident}").json()
            headers = {"X-Gemapi-Terrain": pack["identite"]["proprietaire"], "Operation-Id": str(uuid4())}
            opt = pack["formulaires"]["observations"]["options"]
            urgency = opt["urgence_id"][0]
            parent = opt["desordre_id"][0]
            payload = {
                "creation_id": str(uuid4()),
                "champs": {
                    "date_observation": "2026-11-20",
                    "urgence_id": urgency["id"],
                    "desordre_id": parent["id"],
                },
                "references": {
                    "urgence_id": {urgency["id"]: urgency["revision"]},
                    "desordre_id": {parent["id"]: parent["revision"]},
                },
            }
            self.assertEqual(c.post(path("observations"), json=payload, headers=headers).status_code, 201)
            self.admin.execute(
                "UPDATE urgences SET libelle=libelle || ' (recette)' WHERE id=%s", (urgency["id"],)
            )
            payload["creation_id"] = str(uuid4())
            headers["Operation-Id"] = str(uuid4())
            self.assertEqual(c.post(path("observations"), json=payload, headers=headers).status_code, 409)
            obs = c.post(
                path("desordres"), json={"champs": {"designation": "Parent provisoire de recette",
                                           "geometry": {"type": "Point", "coordinates": [4.74, 45.63]}, "digue_id": str(self.admin.execute("SELECT id FROM digues LIMIT 1").fetchone()[0])}}
            ).json()
            payload["champs"].pop("urgence_id")
            payload["references"].pop("urgence_id")
            payload["champs"]["desordre_id"] = obs["id"]
            payload["references"]["desordre_id"] = {obs["id"]: obs["revision"]}
            self.admin.execute("DELETE FROM desordres WHERE id=%s", (obs["id"],))
            self.assertEqual(c.post(path("observations"), json=payload, headers=headers).status_code, 409)
            self.assertEqual(
                self.admin.execute(
                    "SELECT count(*) FROM observations WHERE id=%s", (payload["creation_id"],)
                ).fetchone()[0],
                0,
            )

        def make_role():
            self.admin.execute(
                sql.SQL("CREATE ROLE terrain_equipe LOGIN PASSWORD {} IN ROLE milieux_patrimoine").format(
                    sql.Literal(self.password)
                )
            )

        make_role()
        with self.login("terrain_equipe") as c:
            first = c.get("/api/terrain/identite").json()
        self.admin.execute("ALTER ROLE terrain_equipe RENAME TO terrain_renomme")
        with self.login("terrain_renomme") as c:
            self.assertEqual(c.get("/api/terrain/identite").json(), first)
        self.admin.execute("DROP ROLE terrain_renomme")
        make_role()
        with self.login("terrain_equipe") as c:
            self.assertNotEqual(c.get("/api/terrain/identite").json()["proprietaire"], first["proprietaire"])
            self.assertEqual(
                c.post(
                    path("systemes"),
                    json={"champs": {"designation": "Refus dossier ancien"}},
                    headers={"X-Gemapi-Terrain": first["proprietaire"]},
                ).status_code,
                409,
            )

    def test_prestation_reference_readonly_and_revoked_media(self):
        with self.login("prestation") as operator:
            identifier = self.admin.execute("SELECT id FROM prestations ORDER BY id LIMIT 1").fetchone()[0]
            packet = operator.get(f"/api/terrain/preparation/prestations/{identifier}").json()
            reference = packet["formulaires"]["prestations"]["options"]["statut_id"][0]
            expected = packet["identite"]["proprietaire"]
            headers = {"X-Gemapi-Terrain": expected, "Operation-Id": str(uuid4()), "If-Match": '"' + packet["objet"]["revision"] + '"'}
            update = operator.put(
                path("prestations") + "/" + str(identifier),
                headers=headers,
                json={
                    "champs": {"statut_id": reference["id"]},
                    "references": {"statut_id": {reference["id"]: reference["revision"]}},
                },
            )
            self.assertEqual(update.status_code, 200, update.text)
            self.assertEqual(update.json()["auteur"], "prestation")
            headers["If-Match"] = '"' + update.json()["revision"] + '"'
            photo = self.admin.execute("INSERT INTO photos(prestation_id) VALUES (%s) RETURNING id", (identifier,)).fetchone()[0]
            self.assertEqual(packet["formulaires"]["photos"]["droits"]["parents"], ["prestations"])
            route = f"/api/edition/photos/{photo}/medias/original"
            wrong = operator.put(route, headers={**headers, "X-Gemapi-Terrain": "autre-dossier"}, content=b"")
            self.assertEqual(wrong.status_code, 409)
            self.admin.execute("REVOKE milieux_prestations FROM prestation")
            self.admin.execute("GRANT milieux_consultation TO prestation")
            try:
                refused = operator.put(route, headers=headers, content=b"")
                self.assertEqual(refused.status_code, 403)
            finally:
                self.admin.execute("GRANT milieux_prestations TO prestation")
                self.admin.execute("REVOKE milieux_consultation FROM prestation")
