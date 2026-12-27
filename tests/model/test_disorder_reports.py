"""Recette des rapports de surveillance sous identité PostgreSQL individuelle."""

from io import BytesIO
import os
from pathlib import Path
from shutil import copyfile
from time import monotonic, sleep
import unittest
from unittest.mock import patch

from pypdf import PdfReader

from test_map_consultation import DisposableDemo

REPORT = "/api/base/rapports-desordres"


class DisorderReportClient:
    def count(self, client, query, expected=200):
        response = client.post(REPORT + "/compter", json=query)
        self.assertEqual(response.status_code,expected,response.text)
        return response.json()

    def generate(self, client, query, kind, expected=202, **options):
        revision = options.pop("revision", None) or self.count(client,query)["revision"]
        response = client.post(REPORT + "/taches", json={**query,"type":kind,"fond":"sans",
                                                         "revision":revision,**options})
        self.assertEqual(response.status_code,expected,response.text)
        self.assertEqual(response.headers["cache-control"],"private, no-store")
        return response.json()

    def document(self, client, job, name=None, *, filename=None):
        path = REPORT + "/taches/" + job["id"]
        deadline = monotonic() + 40
        while monotonic() < deadline:
            response = client.get(path)
            self.assertEqual(response.status_code,200)
            state = response.json()
            if state["etat"] in {"attente","encours"}:
                sleep(.1)
                continue
            self.assertEqual(state["etat"],"termine",state)
            pdf = client.get(path + "/pdf")
            self.assertEqual(pdf.status_code,200)
            self.assertEqual(pdf.headers["content-type"], "application/pdf")
            self.assertEqual(pdf.headers["cache-control"], "private, no-store")
            if filename:
                self.assertIn(f'filename="{filename}"', pdf.headers["content-disposition"])
            if name and (folder := os.getenv("GEMAPI_REPORT_PROOFS")):
                Path(folder, name + ".pdf").write_bytes(pdf.content)
            return PdfReader(BytesIO(pdf.content))
        self.fail("Le rapport n’a pas terminé.")


class DisorderReportsTest(DisorderReportClient, DisposableDemo, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.digue, self.system = self.admin.execute(
            "SELECT id,systeme_endiguement_id FROM digues ORDER BY id LIMIT 1").fetchone()
        self.ids = []
        for shape in ("ST_StartPoint(geom)", "geom", "ST_Buffer(geom,1)"):
            identifier, = self.admin.execute(f"""
                INSERT INTO desordres(date_debut,digue_id,designation,geometry,commentaire)
                SELECT '2024-01-01',id,'Témoin homonyme',{shape},'Le Pré' FROM digues WHERE id=%s RETURNING id
            """, (self.digue,)).fetchone()
            self.ids.append(str(identifier))
        self.addCleanup(self.admin.execute,
                        "DELETE FROM desordres WHERE id=ANY(%s::uuid[])", (self.ids,))
        self.obs = []
        old, = self.admin.execute("""INSERT INTO observations(desordre_id,date_observation,urgence_id,commentaire)
            VALUES (%s,'2025-01-01','RefUrgence:4','Témoin urgence historique') RETURNING id""", (self.ids[1],)).fetchone()
        self.obs.append(old)
        new, = self.admin.execute("""INSERT INTO observations(desordre_id,date_observation,commentaire)
            VALUES (%s,'2026-01-01',%s) RETURNING id""",
            (self.ids[1], "Commentaire intégral. " * 480 + " FIN-TEMOIN-CHRONOLOGIE")).fetchone()
        self.obs.append(new)
        defined, = self.admin.execute("""INSERT INTO observations(desordre_id,date_observation,urgence_id)
            VALUES (%s,'2026-01-01','RefUrgence:1') RETURNING id""", (self.ids[2],)).fetchone()
        self.obs.append(defined)
        self.addCleanup(self.admin.execute, "DELETE FROM observations WHERE id=ANY(%s)", (self.obs,))
        self.admin.execute("""INSERT INTO photos(observation_id,commentaire,date_photo,storage_key)
            VALUES (%s,'Photo sans fichier',DATE '2026-01-09',NULL),(%s,'Référence manquante',DATE '2026-01-08','temoin-absent.jpg')""", (new,new))
        self.addCleanup(self.admin.execute, "DELETE FROM photos WHERE observation_id=%s", (new,))
        for order, source in enumerate(sorted(Path("demo/photos").glob("photo_*.jpg"))[:3],3):
            relative = f"photos/temoin-{new}-{order}.jpg"
            destination = self.media / relative
            copyfile(source, destination)
            self.addCleanup(destination.unlink)
            self.admin.execute("""INSERT INTO photos(observation_id,commentaire,date_photo,storage_key)
                VALUES (%s,%s,DATE '2026-01-10'-%s,%s)""", (new,f"Légende {order} de l’album",order,relative))

    def test_catalogue_criteres_droits_et_origine(self):
        path = REPORT + "/catalogue"
        filters = {"digues": [str(self.digue)], "objet": self.ids, "urgence": ["jamais_observe"]}
        body = {"filtres": filters}
        with self.login("lecture") as client:
            response = client.post(path, json=body)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.headers["cache-control"], "private, no-store")
            result = response.json()
            self.assertEqual([item["id"] for item in result["objets"]], [self.ids[0]])
            self.assertEqual(result["objets"][0]["lien_perimetre"], "Rattachement direct")
            self.assertEqual(result["revision"], self.count(client, body)["revision"])
            self.assertEqual(client.post(path, json=body, headers={"Origin":"https://autre.test"}).status_code, 403)
            for suffix in ("/compter", "/catalogue"):
                self.assertEqual(client.post(REPORT + suffix + "?critere=x", json=body).status_code, 422)
                self.assertEqual(client.post(REPORT + suffix, json={"filtres":{"inconnu":[]}}).status_code, 422)
            for extra in ({"systemes":[str(self.system)]}, {"troncons_virtuels":self.ids}):
                self.assertEqual(client.post(path, json={"filtres": filters | extra}).status_code, 422)
            self.admin.execute("REVOKE SELECT ON photos FROM milieux_consultation")
            try:
                denied = client.post(path, json=body)
                self.assertEqual(denied.status_code, 403)
                self.assertNotIn("objets", denied.json())
                # La révocation ferme la session dès le premier refus.
                self.assertEqual(client.post(REPORT + "/compter", json=body).status_code, 401)
            finally:
                self.admin.execute("GRANT SELECT ON photos TO milieux_consultation")

    def test_selection_urgence_filiation_et_revisions(self):
        scope = {"objet":self.ids, "systemes":[str(self.system)], "digues":[str(self.digue)]}
        with self.login("lecture") as client:
            self.assertEqual(self.count(client,{"filtres":scope})["effectif"],3)
            for urgency in ("RefUrgence:99","jamais_observe","RefUrgence:1"):
                self.assertEqual(self.count(client,{"filtres":scope | {"urgence":[urgency]}})["effectif"],1)
            self.assertEqual(self.count(client,{"filtres":scope | {"urgence":["RefUrgence:4"]}})["effectif"],0)
            for family in ("cours_eau", "troncons_virtuels"):
                self.count(client,{"filtres":{family:[]}},422)
            self.count(client,{"regroupements":["digues","systemes"]},422)
            self.generate(client,{"filtres":scope,"regroupements":["urgence"]},"fiches",422)
            detail = client.get("/api/desordres/" + self.ids[1]).json()
            self.assertEqual(detail["derniere_observation"]["id"],str(self.obs[1]))
            expected = self.count(client,{"filtres":scope})["revision"]
            self.admin.execute("UPDATE desordres SET date_fin=CURRENT_DATE WHERE id=%s",(self.ids[0],))
            self.assertEqual(self.count(client,{"filtres":scope})["effectif"],2)
            self.assertEqual(self.count(client,{"filtres":scope | {"etat":[]}})["effectif"],3)
            self.generate(client,{"filtres":scope},"fiches",409,revision=expected)

    def test_annee_indefini_et_observation_apres_cloture(self):
        self.admin.execute("UPDATE desordres SET date_fin='2025-03-01',type_desordre_id='RefTypeDesordre:99' WHERE id=%s",(self.ids[1],))
        link, = self.admin.execute("""INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise)
            SELECT id,%s,false FROM prestations ORDER BY id LIMIT 1 RETURNING id""",(self.ids[1],)).fetchone()
        self.addCleanup(self.admin.execute,"DELETE FROM prestations_objets WHERE id=%s",(link,))
        body = {"filtres":{"objet":self.ids,"etat":[],"annee":[2024],"type":["RefTypeDesordre:99"]}}
        with self.login("lecture") as client:
            self.assertEqual(self.count(client,body)["effectif"],3)
            self.assertEqual(self.count(client,{"filtres":body["filtres"]|{"annee":[2025]}})["effectif"],0)
            job = self.generate(client,{"filtres":body["filtres"]|{"objet":[self.ids[1]]}},"fiches")
            pdf = self.document(client,job,"apres-cloture")
            text = " ".join(page.extract_text() for page in pdf.pages)
            self.assertIn("FIN-TEMOIN-CHRONOLOGIE",text)
            self.assertIn("01/01/2026",text)
            self.assertIn("Prestations associées",text)
            self.assertIn("Informative",text)

    def test_communes_superposees_et_limite_album(self):
        communes = [str(row[0]) for row in self.admin.execute("""
            INSERT INTO communes(nom,insee,geom)
            SELECT 'Communes homonymes','RPT02-' || n,ST_Multi(ST_Buffer(d.geom,10))
            FROM digues d CROSS JOIN generate_series(1,2) n WHERE d.id=%s RETURNING id
        """,(self.digue,))]
        self.addCleanup(self.admin.execute,"DELETE FROM communes WHERE id=ANY(%s::uuid[])",(communes,))
        with self.login("lecture") as client:
            filters = {"objet": self.ids[:1], "commune": communes}
            self.assertEqual(self.count(client,{"filtres":filters})["effectif"],1)
            pdf = self.document(client,self.generate(client,{"filtres":filters,"regroupements":["commune"]},
                                                     "synthese"),"registre-communes-homonymes")
            self.assertGreaterEqual(len(pdf.pages),2)
            text = " ".join(page.extract_text() for page in pdf.pages)
            self.assertIn("1 désordre(s) distinct(s)",text)
            self.assertIn("plusieurs communes",text)
            self.assertGreaterEqual(text.count("Communes homonymes"),2)
            with patch("gemapi_webapp.disorder_reports_data.MAX_PHOTOS",1):
                self.generate(client,{"filtres":{"objet":self.ids}},"fiches",413)

    def test_options_photos_classement_inter_observations(self):
        old = self.obs[0]
        self.admin.execute("""INSERT INTO photos(observation_id,commentaire,date_photo)
            VALUES (%s,'PRISE-PLUS-RECENTE','2026-02-01'),(%s,'PRISE-PLUS-ANCIENNE','2024-12-01')""", (old,old))
        self.addCleanup(self.admin.execute, "DELETE FROM photos WHERE observation_id=%s", (old,))
        query = {"filtres":{"objet":[self.ids[1]]}}
        with self.login("lecture") as client:
            for count, expected in (
                (2, (True,False,True)), (4, (True,True,True)), (None, (True,True,True)),
            ):
                with self.subTest(count=count):
                    job = self.generate(client,query,"fiches",photo_count=count)
                    text = " ".join(page.extract_text() for page in self.document(client,job).pages)
                    self.assertIn("Témoin urgence historique",text)
                    self.assertIn("FIN-TEMOIN-CHRONOLOGIE",text)
                    self.assertEqual(tuple(label in text for label in
                        ("PRISE-PLUS-RECENTE","PRISE-PLUS-ANCIENNE","Photo sans fichier")), expected)
            for invalid in (0,1,3,601,2.5):
                self.generate(client,query,"fiches",422,photo_count=invalid)
            self.generate(client,query,"fiches",422,photo_mode="inconnu")

    def test_plafond_reparti_sur_les_visites_extremes_et_intermediaires(self):
        created = self.admin.execute("""INSERT INTO observations(desordre_id,date_observation,designation)
            SELECT %s, date '2024-01-02'+i, 'Visite '||i FROM generate_series(1,7) i RETURNING id""",
            (self.ids[0],)).fetchall()
        visit_ids = [r[0] for r in created]
        self.addCleanup(self.admin.execute,"DELETE FROM observations WHERE id=ANY(%s)",(visit_ids,))
        self.admin.execute("""INSERT INTO photos(observation_id,designation)
            SELECT id,'Image témoin de visite '|| (date_observation-date '2024-01-02')
            FROM observations WHERE id=ANY(%s)""",(visit_ids,))
        self.addCleanup(self.admin.execute,"DELETE FROM photos WHERE observation_id=ANY(%s)",(visit_ids,))
        with self.login("lecture") as client:
            selection = {"filtres":{"objet":self.ids[:1]}}
            for count, expected in ((2,[1,7]),(4,[1,3,5,7]),(None,list(range(1,8)))):
                job = self.generate(client,selection,"fiches",photo_count=count)
                text = " ".join(" ".join(page.extract_text() for page in self.document(client,job).pages).split())
                self.assertEqual([i for i in range(1,8) if f"Image témoin de visite {i}" in text],expected)

    def test_pagination_longue_et_texte_litteral(self):
        ids = self.admin.execute("""
            INSERT INTO observations(desordre_id,date_observation,commentaire)
            SELECT %s, date '2024-12-31' - n, repeat('Observation ' || lpad(n::text,3,'0') ||
                ' avec <balises> & plusieurs mots. ',5)
            FROM generate_series(0,89) n RETURNING id
        """, (self.ids[0],))
        self.obs.extend(row[0] for row in ids)
        with self.login("lecture") as client:
            job = self.generate(client, {"filtres":{"objet":self.ids[:1]}}, "fiches")
            pages = [page.extract_text() for page in self.document(client, job).pages]
            self.assertGreater(len(pages), 3)
            self.assertIn("Observation 000", pages[0])
            self.assertIn("Observation 089", " ".join(pages[1:]))
            self.assertIn("<balises> &", " ".join(pages))

    def test_fiches_et_registres(self):
        query = {"filtres":{"objet":self.ids}}
        with self.login("lecture") as client:
            job = self.generate(client,query,"fiches",photo_count=None)
            wrong_path = "/api/base/rapports-prestations/taches/" + job["id"]
            self.assertEqual(client.get(wrong_path).status_code,404)
            pdf = self.document(client,job,"catalogue")
            pages = [page.extract_text() for page in pdf.pages]
            text = " ".join(pages)
            self.assertGreaterEqual(len(pages),3)
            for value in ("FIN-TEMOIN-CHRONOLOGIE","Jamais observé","Indéfini","Témoin urgence historique",
                          "Commentaire sans fichier","Photographie indisponible","Référence manquante","Légende 5 de l’album"):
                self.assertIn(value,text)
            pdf = self.document(client,self.generate(client,query,"fiches"),"catalogue-deux-photos")
            self.assertNotIn("Légende 5 de l’album"," ".join(page.extract_text() for page in pdf.pages))
            for axes in ([],["digues"],["digues","type"],["systemes","digues","urgence"]):
                job = self.generate(client,query | {"regroupements":axes},"synthese")
                pdf = self.document(client,job,f"registre-{len(axes)}-axes")
                text = " ".join(page.extract_text() for page in pdf.pages)
                for value in ("Total général","Témoin homonyme","Jamais observé","Indéfini"):
                    self.assertIn(value,text)
                self.assertIn("FIN-TEMOIN-CHRONOLOGIE",text)
                self.assertNotIn("Témoin urgence historique",text)
