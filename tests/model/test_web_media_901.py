"""Photos 904 par HTTP, PostgreSQL SCRAM et volume local privé jetables."""
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
from test_disorder_reports import DisorderReportClient, REPORT

from gemapi_webapp.editing import path
from gemapi_webapp.inspect_photo_storage import inventory
from test_map_consultation import DisposableDemo, SCHEMA


def image_bytes(color):
    data = BytesIO()
    Image.new("RGB", (1200, 600), color).save(data, format="PNG")
    return data.getvalue()


def headers(revision, content, mime="image/png"):
    return {"If-Match": '"' + revision + '"', "Content-Type": mime,
            "X-Content-Sha256": sha256(content).hexdigest()}


class WebMedia904(DisorderReportClient, DisposableDemo, unittest.TestCase):
    def test_visit_original_preview_pdf_concurrent_replace_and_detach(self):
        disorder, observation = self.admin.execute(
            "SELECT desordre_id,id FROM observations WHERE desordre_id IS NOT NULL ORDER BY id LIMIT 1").fetchone()
        with (tempfile.TemporaryDirectory() as volume, patch.dict(os.environ, {"MEDIA_ROOT": volume}),
              self.login("patrimoine") as writer, self.login("lecture") as reader):
            saved = writer.post(path("photos"), json={"champs": {
                "observation_id": str(observation), "designation": "Photo de recette",
                "date_photo": "2099-12-30"}})
            self.assertEqual(saved.status_code, 201, saved.text)
            uid, revision = saved.json()["id"], saved.json()["revision"]
            update, read = f"/api/edition/photos/{uid}/medias/original", f"/api/photos/{uid}/content"
            red, blue = image_bytes((201, 31, 45)), image_bytes((24, 53, 195))
            self.assertEqual(reader.put(update, headers=headers(revision, red), content=red).status_code, 403)
            self.assertEqual(writer.put(update, headers=headers(revision, red, "image/jpeg"), content=red).status_code, 415)
            first = writer.put(update, headers=headers(revision, red), content=red)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(reader.get(read).content, red)
            for variant, size in (("preview", (960,480)), ("thumbnail", (256,128))):
                response = reader.get(read, params={"variant": variant})
                self.assertEqual(response.status_code, 200, response.text[:100] if not response.is_success else "")
                self.assertEqual(response.headers["cache-control"], "private, no-store")
                with Image.open(BytesIO(response.content)) as image:
                    self.assertEqual((image.format, image.size), ("JPEG",size))

            # Interruption après publication, sous verrou SQL. Aucun écrasement au rejeu.
            publish_file = os.link
            def change_after_publish(source, destination):
                publish_file(source, destination)
                raise OSError("Interruption simulée après publication")
            with patch("gemapi_webapp.edit_media.os.link", side_effect=change_after_publish):
                interrupted = writer.put(update, headers=headers(first.json()["revision"], blue), content=blue)
            self.assertEqual(interrupted.status_code, 503, interrupted.text)
            self.admin.execute("UPDATE photos SET commentaire='Édité au bureau' WHERE id=%s", (uid,))
            conflict = writer.put(update, headers=headers(first.json()["revision"], blue), content=blue)
            self.assertEqual(conflict.status_code, 409, conflict.text)
            self.assertEqual(reader.get(read).content, red)
            root = Path(volume)
            uncertain = [(state, (root / key).read_bytes()) for state, key in inventory(self.admin, SCHEMA, root)]
            self.assertCountEqual(uncertain, [("référencé", red), ("à rapprocher", blue)])

            current = writer.get("/api/edition/photos/formulaire", params={"id": uid}).json()["objet"]
            retry = writer.put(update, headers=headers(current["revision"], blue), content=blue)
            self.assertEqual(retry.status_code, 200, retry.text)
            self.assertEqual(reader.get(read).content, blue)
            self.assertEqual(len(list((root / "photos").iterdir())), 2)
            query = {"filtres": {"objet": [str(disorder)], "etat": []}}
            job = self.generate(reader, query, "fiches")
            pdf = self.document(reader, job, filename="fiche-desordre.pdf")
            embedded = [item.image for page in pdf.pages for item in page.images]
            photos = [im.convert("RGB") for im in embedded if im.size == (850, 425)]
            self.assertEqual(len(photos), 1, [im.size for im in embedded])
            for point in ((10, 10), (425, 212), (839, 414)):
                self.assertTrue(all(abs(v-e) <= 5 for v,e in zip(photos[0].getpixel(point), (24,53,195))),
                                "Le PDF doit contenir l’aperçu du nouvel original bleu.")
            detached = writer.delete(update, headers=headers(retry.json()["revision"], blue))
            self.assertEqual(detached.status_code, 200, detached.text)
            obsolete = reader.get(REPORT + "/taches/" + job["id"] + "/pdf")
            self.assertEqual(obsolete.status_code, 409)
            self.assertEqual(obsolete.json()["detail"]["code"], "revision_obsolete")
            self.assertEqual(reader.get(read).status_code, 404)
            self.assertEqual([status for status,_ in inventory(self.admin, SCHEMA, root)], ["à rapprocher"]*2)
            self.assertIsNone(self.admin.execute("SELECT storage_key FROM photos WHERE id=%s", (uid,)).fetchone()[0])

    def test_quota_bytes_and_prestation_variants(self):
        pid, original = self.admin.execute("SELECT id,storage_key FROM photos WHERE prestation_id IS NOT NULL ORDER BY id LIMIT 1").fetchone()
        self.addCleanup(self.admin.execute, "UPDATE photos SET storage_key=%s WHERE id=%s", (original, pid))
        with (tempfile.TemporaryDirectory() as volume, patch.dict(os.environ, {"MEDIA_ROOT": volume}),
              self.login("prestation") as client):
            revision = client.get("/api/edition/photos/formulaire", params={"id": str(pid)}).json()["objet"]["revision"]
            content = image_bytes((33,91,55))
            route = f"/api/edition/photos/{pid}/medias/original"
            rejected = client.put(route, headers=headers(revision,content), content=b"z"*(16*1024*1024+1))
            self.assertEqual(rejected.status_code, 413)
            self.assertFalse(any(f.is_file() for f in Path(volume).rglob("*")))
            ok = client.put(route, headers=headers(revision,content), content=content)
            self.assertEqual(ok.status_code, 200, ok.text)
            location = f"/api/photos/{pid}/content"
            self.assertEqual(client.get(location).content, content)
            for variant, maximum in (("preview", 960), ("thumbnail", 256)):
                response = client.get(location, params={"variant": variant})
                self.assertEqual(response.status_code, 200)
                with Image.open(BytesIO(response.content)) as image:
                    self.assertEqual((image.format, max(image.size)), ("JPEG", maximum))

    def test_collision_sur_un_nom_occupe_preserve_les_deux_contenus(self):
        uid, previous = self.admin.execute(
            "SELECT id,storage_key FROM photos WHERE prestation_id IS NOT NULL ORDER BY id LIMIT 1"
        ).fetchone()
        with (tempfile.TemporaryDirectory() as volume, patch.dict(os.environ, {"MEDIA_ROOT": volume}),
              self.login("prestation") as client):
            revision = client.get("/api/edition/photos/formulaire", params={"id":str(uid)}).json()["objet"]["revision"]
            content = image_bytes((122, 33, 180))
            folder = Path(volume) / "photos"
            folder.mkdir()
            occupied = folder / f"{uid}-original-{sha256(content).hexdigest()}.png"
            occupied.write_bytes(b"fichier a rapprocher")
            answer = client.put(f"/api/edition/photos/{uid}/medias/original",
                                headers=headers(revision,content),content=content)
            self.assertEqual(answer.status_code,409,answer.text)
            self.assertEqual(occupied.read_bytes(),b"fichier a rapprocher")
            self.assertEqual(self.admin.execute("SELECT storage_key FROM photos WHERE id=%s", (uid,)).fetchone()[0], previous)
