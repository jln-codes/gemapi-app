"""Contrats privés des rapports, sur deux sessions SCRAM et Montagny jetable."""

from contextlib import contextmanager, closing
from io import BytesIO
from threading import Event
from time import monotonic, sleep
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pypdf import PdfReader

from gemapi_webapp.app import create_app
from test_map_consultation import DisposableDemo, ORIGIN

REPORT = "/api/base/rapports-prestations"


class PrestationReportHttpTest(DisposableDemo, unittest.TestCase):
    def sign_in(self, client, login):
        headers = {"Origin": ORIGIN, "X-Gemapi-CSRF": "1"}
        response = client.post("/api/auth/login", headers=headers, json={"login": login, "password": self.password})
        self.assertEqual(response.status_code, 200, response.text)
        client.headers.update(headers | {"X-Gemapi-Context": response.json()["context"]})

    @contextmanager
    def clients(self):
        app = create_app()
        with TestClient(app, base_url=ORIGIN) as reader, closing(TestClient(app, base_url=ORIGIN)) as writer:
            self.sign_in(reader, "lecture")
            self.sign_in(writer, "prestation")
            yield reader, writer

    def count(self, client, query):
        response = client.post(REPORT + "/compter", json=query)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def request_report(self, client, query, kind, expected=202, revision=None):
        revision = self.count(client, query)["revision"] if revision is None else revision
        response = client.post(REPORT + "/taches", json={**query, "type": kind, "fond": "sans", "revision": revision})
        self.assertEqual(response.status_code, expected, response.text)
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        return response.json()

    def wait_pdf(self, client, job, *, deadline=45):
        expires = monotonic() + deadline
        while monotonic() < expires:
            response = client.get(job)
            self.assertEqual(response.status_code, 200, response.text)
            state = response.json()
            if state["etat"] != "attente" and state["etat"] != "encours":
                self.assertEqual(state["etat"], "termine", state)
                return client.get(job + "/pdf")
            sleep(.1)
        self.fail("Le rapport n’a pas été composé avant le délai de recette.")

    def test_isolation_concurrence_et_documents_reels(self):
        digues = self.admin.execute("""
            SELECT d.id,d.designation FROM digues d WHERE EXISTS(SELECT FROM prestations p WHERE p.digue_id=d.id)
            ORDER BY d.id LIMIT 2
        """).fetchall()
        self.assertEqual(len(digues), 2)
        with self.clients() as (reader, writer):
            options = reader.get(REPORT + "/options")
            self.assertEqual(options.status_code, 200, options.text)
            self.assertGreater(len(options.json()["options"]["digues"]), 1)
            picked = [{"filtres": {"digues": [str(identifier)]}, "regroupements": groups}
                      for (identifier, _), groups in zip(digues, ([], ["digues"]), strict=True)]
            first = REPORT + "/taches/" + self.request_report(reader, picked[0], "fiches")["id"]
            second = REPORT + "/taches/" + self.request_report(writer, picked[1], "synthese")["id"]
            self.assertEqual(writer.get(first).status_code, 404)
            self.assertEqual(reader.get(second + "/pdf").status_code, 404)
            self.assertEqual(writer.delete(first).status_code, 404)
            for client, job, expected, (_, digue) in zip(
                    (reader, writer), (first, second), ("fiches-prestations.pdf", "synthese-prestations.pdf"), digues,
                    strict=True):
                response = self.wait_pdf(client, job)
                self.assertEqual(response.status_code, 200, response.text if not response.is_success else "")
                self.assertEqual(response.headers["content-type"], "application/pdf")
                self.assertIn(expected, response.headers["content-disposition"])
                self.assertEqual(response.headers["cache-control"], "private, no-store")
                pdf = PdfReader(BytesIO(response.content))
                self.assertTrue(pdf.pages)
                text = " ".join(page.extract_text() for page in pdf.pages)
                self.assertIn(digue, " ".join(text.split()))

    def test_revision_annulation_revocation_et_csrf(self):
        started = Event()
        release = Event()

        def renderer(*_, progress, **__):
            started.set()
            release.wait(5)
            progress(1, 1, "Témoin")
            return b"%PDF-1.7"

        selection = {"filtres": {}, "regroupements": []}
        with patch("gemapi_webapp.prestation_reports_routes.render_report", renderer), self.clients() as (reader, writer):
            self.assertEqual(reader.post(REPORT + "/compter", headers={"Origin": "https://autre.test"}, json=selection).status_code, 403)
            stale = self.count(reader, selection)["revision"]
            identity, title = self.admin.execute("SELECT id,designation FROM prestations ORDER BY id LIMIT 1").fetchone()
            try:
                self.admin.execute("UPDATE prestations SET designation='Témoin de changement' WHERE id=%s", (identity,))
                rejected = self.request_report(reader, selection, "synthese", expected=409, revision=stale)
                self.assertEqual(rejected["detail"]["code"], "revision_obsolete")
                job = REPORT + "/taches/" + self.request_report(reader, selection, "synthese")["id"]
                self.assertTrue(started.wait(5))
                self.request_report(reader, selection, "synthese", expected=429)
                self.assertEqual(reader.delete(job).json()["etat"], "annule")
                release.set()
                self.assertEqual(reader.get(job + "/pdf").status_code, 425)
                candidate = REPORT + "/taches/" + self.request_report(writer, selection, "synthese")["id"]
                self.assertEqual(self.wait_pdf(writer, candidate).status_code, 200)
                self.admin.execute("ALTER ROLE prestation NOLOGIN")
                self.assertEqual(writer.get(candidate + "/pdf").status_code, 403)
                self.sign_in(reader, "lecture")
                self.assertEqual(reader.get(job).status_code, 404)
            finally:
                release.set()
                self.admin.execute("ALTER ROLE prestation LOGIN")
                self.admin.execute("UPDATE prestations SET designation=%s WHERE id=%s", (title, identity))
