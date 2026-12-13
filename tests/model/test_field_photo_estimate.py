"""Estimation REC-12 avec de vrais JPEG dans un magasin jetable."""

from pathlib import Path
import unittest
from uuid import UUID, uuid4

from test_map_consultation import DisposableDemo


class FieldPhotoEstimateTest(DisposableDemo, unittest.TestCase):
    def test_limit_is_per_album_and_sizes_are_measured(self):
        digue, = self.admin.execute("SELECT id FROM digues ORDER BY id LIMIT 1").fetchone()
        albums = [uuid4(), uuid4()]
        ids = [UUID(int=index) for index in range(1, 7)]
        source = Path(__file__).resolve().parents[2] / "demo" / "photos" / "photo_4x3.jpg"
        data = source.read_bytes()
        files = self.media / "photos"
        criteria = {"choix": [{"famille": "digues", "id": str(digue)}]}
        try:
            for album in albums:
                self.admin.execute("INSERT INTO observations(id,digue_id,date_observation) VALUES (%s,%s,CURRENT_DATE)",
                                   (album, digue))
            dates = ("2025-03-01", "2025-03-01", None, "2025-04-02", None, None)
            for index, (id_, date) in enumerate(zip(ids, dates)):
                # L'original le plus récent du premier album manque.
                key = f"photos/rec12-estimation-{id_}.jpg"
                if index != 3:
                    (self.media / key).write_bytes(data)
                self.admin.execute("INSERT INTO photos(id,observation_id,ordre,date_photo,storage_key)"
                                   " VALUES (%s,%s,%s,%s,%s)",
                                   (id_, albums[index >= 4], 20-index, date, key))

            with self.login("lecture") as client:
                def estimate(limit):
                    response = client.post("/api/terrain/perimetre", json={**criteria, "photos_par_album": limit})
                    self.assertEqual(response.status_code, 200, response.text)
                    return response.json()

                no_originals = estimate(0)
                one = estimate(1)
                two = estimate(2)
                self.assertEqual(no_originals["effectifs"], one["effectifs"])
                self.assertEqual(one["effectifs"], two["effectifs"])
                self.assertEqual(no_originals["estimation"]["octets_photos"], 0)
                self.assertGreater(no_originals["estimation"]["octets_donnees"], 0)
                self.assertEqual(no_originals["estimation"]["fiches"], sum(one["effectifs"].values()))
                known = {str(id_) for id_ in ids}
                self.assertEqual({row["id"] for row in one["estimation"]["originaux"]} & known,
                                 {str(ids[0]), str(ids[4])})
                in_plan = [row for row in two["estimation"]["originaux"] if row["id"] in known]
                self.assertEqual({row["id"] for row in in_plan}, {str(ids[i]) for i in (0, 1, 4, 5)})
                self.assertEqual(sum(row["octets"] for row in in_plan), 4 * len(data))
                summary = two["estimation"]
                self.assertEqual(summary["octets_total"], summary["octets_donnees"] + summary["octets_photos"])
                media = next(row for row in in_plan if row["id"] == str(ids[0]))
                content = client.get(f"/api/photos/{ids[0]}/content")
                self.assertEqual(content.status_code, 200, content.text)
                self.assertEqual(content.headers["etag"], media["version"])
                self.assertEqual(len(content.content), media["octets"])
        finally:
            self.admin.execute("DELETE FROM photos WHERE id=ANY(%s)", (ids,))
            self.admin.execute("DELETE FROM observations WHERE id=ANY(%s)", (albums,))
            for file in files.glob("rec12-estimation-*.jpg"):
                file.unlink()
