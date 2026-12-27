"""Photos par HTTP, PostgreSQL SCRAM et volume local privé jetables."""
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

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
            def change_after_publish(source, destination, **kwargs):
                publish_file(source, destination, **kwargs)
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
            self.assertEqual(len(list((root / "medias").rglob("*.png"))), 3)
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
            self.assertEqual([status for status,_ in inventory(self.admin, SCHEMA, root)], ["à rapprocher"]*3)
            self.assertIsNone(self.admin.execute("SELECT storage_key FROM photos WHERE id=%s", (uid,)).fetchone()[0])

    def test_network_photo_keeps_branch_after_reclassification(self):
        uid, digue = self.admin.execute("""
            INSERT INTO reseaux_equipements(date_debut,digue_id,nature_id,service_id,implantation_id,geometry)
            SELECT '2024-01-01',d.id,r.nature_id,r.service_id,r.implantation_id,r.geometry
            FROM reseaux_equipements r CROSS JOIN digues d LIMIT 1 RETURNING id,digue_id
        """).fetchone()
        obs, = self.admin.execute("""
            INSERT INTO observations(reseau_equipement_id,date_observation,valid)
            VALUES(%s,CURRENT_DATE,true) RETURNING id""", (uid,)).fetchone()
        kind, = self.admin.execute("SELECT type_id FROM ouvrages_particuliers LIMIT 1").fetchone()
        with (tempfile.TemporaryDirectory() as volume, patch.dict(os.environ, {"MEDIA_ROOT": volume}),
              self.login("patrimoine") as writer, self.login("lecture") as reader):
            saved = writer.post(path("photos"), json={"champs": {"observation_id": str(obs)}})
            self.assertEqual(saved.status_code, 201, saved.text)
            photo = saved.json()["id"]
            self.addCleanup(self.admin.execute, "DELETE FROM photos WHERE id=%s", (photo,))
            png = image_bytes((10, 30, 55))
            result = writer.put(f"/api/edition/photos/{photo}/medias/original",
                                headers=headers(saved.json()["revision"], png), content=png)
            self.assertEqual(result.status_code, 200, result.text)
            folder = Path(volume) / "medias" / "digues" / str(digue) / "reseaux_equipements" / str(uid)
            original, = folder.glob("*.png")
            url = f"/api/edition/reseaux_equipements/{uid}/reclassement"
            body = {"destination": "ouvrages_particuliers", "qualification": {"type_id": str(kind)},
                    "conserver_details": True}
            preview = writer.post(url + "?action=previsualiser", json=body)
            self.assertEqual(preview.status_code, 200, preview.text)
            done = writer.post(url + "?action=confirmer", json=body,
                               headers={"Operation-Id": str(uuid4()), "If-Plan": preview.json()["plan"]})
            self.assertEqual(done.status_code, 200, done.text)
            self.assertEqual(original.read_bytes(), png)
            self.assertEqual(reader.get(f"/api/photos/{photo}/content").content, png)
            self.assertEqual(self.admin.execute("SELECT storage_key,date_photo FROM photos WHERE id=%s",
                                                (photo,)).fetchone(), (str(original.relative_to(volume)), None))

            moved = folder.rename(folder.with_name("autre"))
            folder.symlink_to(moved, target_is_directory=True)
            self.assertEqual(reader.get(f"/api/photos/{photo}/content").status_code, 404)
            self.assertEqual((moved / original.name).read_bytes(), png)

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
            link = os.link
            occupied = []
            def occupy(source, destination, **kwargs):
                directory = kwargs["dst_dir_fd"]
                with os.fdopen(os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY,
                                       0o600, dir_fd=directory), "wb") as stream:
                    stream.write(b"fichier a rapprocher")
                occupied.extend((Path(volume) / "medias").rglob(destination))
                link(source, destination, **kwargs)
            with patch("gemapi_webapp.edit_media.os.link", side_effect=occupy):
                answer = client.put(f"/api/edition/photos/{uid}/medias/original",
                                    headers=headers(revision,content),content=content)
            self.assertEqual(answer.status_code,409,answer.text)
            self.assertEqual(occupied[0].read_bytes(),b"fichier a rapprocher")
            self.assertEqual(self.admin.execute("SELECT storage_key FROM photos WHERE id=%s", (uid,)).fetchone()[0], previous)

    def test_milieux_naturels_conservent_les_chemins_enregistres(self):
        milieu, = self.admin.execute("SELECT id FROM milieux_naturels ORDER BY id LIMIT 1").fetchone()
        obs, = self.admin.execute("""INSERT INTO observations(milieu_naturel_id,date_observation)
                                      VALUES (%s,CURRENT_DATE) RETURNING id""",(milieu,)).fetchone()
        self.addCleanup(self.admin.execute,"DELETE FROM observations WHERE id=%s",(obs,))
        historic = f"medias/sites_terrestres/{milieu}/{uuid4()}.png"
        picture, = self.admin.execute("INSERT INTO photos(observation_id,storage_key) VALUES(%s,%s) RETURNING id",
                                      (obs,historic)).fetchone()
        self.addCleanup(self.admin.execute,"DELETE FROM photos WHERE observation_id=%s",(obs,))
        with (tempfile.TemporaryDirectory() as volume, patch.dict(os.environ, {"MEDIA_ROOT":volume}),
              self.login("patrimoine") as writer, self.login("lecture") as reader):
            original = Path(volume)/historic
            original.parent.mkdir(parents=True)
            content = image_bytes((10,20,30))
            original.write_bytes(content)
            self.assertEqual(reader.get(f"/api/photos/{picture}/content").content,content)
            new = writer.post(path("photos"),json={"champs":{"observation_id":str(obs)}})
            self.assertEqual(new.status_code,201,new.text)
            state = new.json()
            uploaded = writer.put(f"/api/edition/photos/{state['id']}/medias/original",
                                  headers=headers(state["revision"],content),content=content)
            self.assertEqual(uploaded.status_code,200,uploaded.text)
            key, = self.admin.execute("SELECT storage_key FROM photos WHERE id=%s",(state["id"],)).fetchone()
            self.assertTrue(key.startswith(f"medias/milieux_naturels/{milieu}/"))
            self.assertEqual(original.read_bytes(),content)
            self.assertEqual(self.admin.execute("SELECT storage_key FROM photos WHERE id=%s",(picture,)).fetchone()[0],historic)
