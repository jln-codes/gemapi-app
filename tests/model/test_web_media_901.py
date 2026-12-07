"""Photos 901 par HTTP, PostgreSQL SCRAM et volume local privé jetables."""
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
from pypdf import PdfReader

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


class WebMedia901(DisposableDemo, unittest.TestCase):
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

            # Une seconde connexion SQL agit entre le lien filesystem durable et l'UPDATE.
            publish_file = os.link
            def change_after_publish(source, destination):
                publish_file(source, destination)
                self.admin.execute("UPDATE photos SET commentaire='Édité au bureau' WHERE id=%s", (uid,))
            with patch("gemapi_webapp.edit_media.os.link", side_effect=change_after_publish):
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
            result = reader.get(f"/api/desordres/{disorder}/pdf")
            self.assertEqual(result.status_code, 200)
            pdf = PdfReader(BytesIO(result.content))
            embedded = [item.image for page in pdf.pages for item in page.images]
            self.assertTrue(any(im.size == (450,225) and all(abs(v-e) <= 5 for v,e in
                zip(im.convert("RGB").getpixel((225,112)), (24,53,195))) for im in embedded),
                "Le PDF doit contenir l'aperçu du nouvel original bleu.")
            detached = writer.delete(update, headers=headers(retry.json()["revision"], blue))
            self.assertEqual(detached.status_code, 200, detached.text)
            self.assertEqual(reader.get(read).status_code, 404)
            self.assertEqual([status for status,_ in inventory(self.admin, SCHEMA, root)], ["à rapprocher"]*2)
            self.assertIsNone(self.admin.execute("SELECT storage_key FROM photos WHERE id=%s", (uid,)).fetchone()[0])

    def test_quota_bytes_and_prestation_variants(self):
        pid, original = self.admin.execute("SELECT id,photo_2 FROM prestations ORDER BY id LIMIT 1").fetchone()
        self.addCleanup(self.admin.execute, "UPDATE prestations SET photo_2=%s WHERE id=%s", (original, pid))
        with (tempfile.TemporaryDirectory() as volume, patch.dict(os.environ, {"MEDIA_ROOT": volume}),
              self.login("prestation") as client):
            revision = client.get("/api/edition/prestations/formulaire", params={"id": str(pid)}).json()["objet"]["revision"]
            content = image_bytes((33,91,55))
            route = f"/api/edition/prestations/{pid}/medias/photo_2"
            rejected = client.put(route, headers=headers(revision,content), content=b"z"*(16*1024*1024+1))
            self.assertEqual(rejected.status_code, 413)
            self.assertFalse(any(f.is_file() for f in Path(volume).rglob("*")))
            ok = client.put(route, headers=headers(revision,content), content=content)
            self.assertEqual(ok.status_code, 200, ok.text)
            location = f"/api/consultation/prestations/{pid}/photos/2"
            self.assertEqual(client.get(location).content, content)
            for variant, maximum in (("preview", 960), ("thumbnail", 256)):
                response = client.get(location, params={"variant": variant})
                self.assertEqual(response.status_code, 200)
                with Image.open(BytesIO(response.content)) as image:
                    self.assertEqual((image.format, max(image.size)), ("JPEG", maximum))
