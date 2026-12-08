"""Recette HTTP du kit construit sur le poste SIG, avec les sessions individuelles de Montagny jetable."""

from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

from fastapi.testclient import TestClient
from psycopg import sql
from gemapi_webapp.app import create_app
from gemapi_webapp import qgis_distribution as distribution
from test_map_consultation import DisposableDemo, ORIGIN, ROOT, SCHEMA


URL = "/api/qgis/archive"


def pack(members):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for name, value in members.items():
            archive.writestr(name, value)
    return stream.getvalue()


@unittest.skipUnless(os.getenv("GEMAPI_TEST_DISTRIBUTION_QGIS") == "1", "Poste de recette PyQGIS requis")
class Distribution901(DisposableDemo, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.folder = Path(cls.enterClassContext(tempfile.TemporaryDirectory(prefix="gemapi-kit-901-")))
        subprocess.run([sys.executable, "-c", """
from pathlib import Path
import sys
from scripts.qgis_bundle import bundle
bundle(sys.argv[1], sys.argv[2], 2154, 'extensions', Path(sys.argv[3]))
""", os.environ["FIELD_INSTANCE_ID"], SCHEMA, str(cls.folder)], cwd=ROOT, check=True,
                       env=os.environ | {"QT_QPA_PLATFORM": "offscreen"}, timeout=180, capture_output=True)
        cls.archive, = cls.folder.glob("*.zip")
        cls.original = cls.archive.read_bytes()
        with ZipFile(BytesIO(cls.original)) as archive:
            cls.members = {name: archive.read(name) for name in archive.namelist()}
        cls.qualified = (sha256(cls.members["gemapi-app.zip"]).hexdigest(),
                         sha256((ROOT / "demo/prestations_demo.qgz").read_bytes()).hexdigest())
        cls.enterClassContext(patch.object(distribution, "ARCHIVES", cls.folder))

    def setUp(self):
        self.archive.write_bytes(self.original)
        self.enterContext(patch.dict(os.environ, {"GEMAPI_QGIS_SHA256": sha256(self.original).hexdigest()}))
        # L’admission du couple examiné est simulée exclusivement dans ce processus de recette.
        self.enterContext(patch.object(distribution, "QUALIFIED_PAIRS", {self.qualified}))

    def replace(self, content):
        self.archive.write_bytes(content)
        os.environ["GEMAPI_QGIS_SHA256"] = sha256(content).hexdigest()

    def test_downloads_and_revocation(self):
        with TestClient(create_app(), base_url=ORIGIN) as public:
            for method in (public.get, public.head):
                self.assertEqual(method(URL).status_code, 401)
            self.assertEqual(public.get("/static/qgis/gemapi-app.zip").status_code, 404)
        for role in ("lecture", "prestation", "patrimoine"):
            with self.subTest(role=role), self.login(role) as client:
                self.assertEqual(client.get(URL, headers={"X-Gemapi-Context": str(uuid4())}).status_code, 409)
                head = client.head(URL)
                self.assertEqual(head.status_code, 200)
                self.assertEqual(head.content, b"")
                self.assertEqual(int(head.headers["Content-Length"]), len(self.original))
                download = client.get(URL)
                self.assertEqual(download.content, self.original)
                self.assertEqual(download.headers["Content-Type"], "application/zip")
                self.assertIn("no-store", download.headers["Cache-Control"])
        with self.login("lecture") as client:
            self.admin.execute(sql.SQL("REVOKE USAGE ON SCHEMA {} FROM milieux_consultation").format(sql.Identifier(SCHEMA)))
            try:
                self.assertIn(client.get(URL).status_code, (401, 403))
            finally:
                self.admin.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO milieux_consultation").format(sql.Identifier(SCHEMA)))

    def test_closed_and_incompatible_packages(self):
        with self.login("lecture") as client:
            with patch.object(distribution, "QUALIFIED_PAIRS", set()):
                self.assertEqual(client.head(URL).headers["X-Gemapi-QGIS-State"], "qualification")
                self.assertEqual(client.get(URL).status_code, 503)
            with patch.dict(os.environ, {"GEMAPI_QGIS_SHA256": ""}):
                self.assertEqual(client.get(URL).status_code, 503)
            self.archive.unlink()
            self.assertEqual(client.get(URL).status_code, 503)
            self.archive.write_bytes(b"ancienne archive")
            self.assertEqual(client.get(URL).status_code, 503)
            for field, altered in (("modele", 800), ("srid", 3948), ("schema", "gemapi"),
                                   ("postgis", "public"), ("instance", str(uuid4())), ("signature", "ancien"),
                                   ("service", "service_etranger"), ("projet_reference_sha256", "0" * 64)):
                with self.subTest(field=field):
                    manifest = json.loads(self.members["manifest.json"]) | {field: altered}
                    self.replace(pack(self.members | {"manifest.json": json.dumps(manifest)}))
                    self.assertEqual(client.get(URL).status_code, 503)
            for member in ("gemapi-app.zip", "NOTICE", "gemapi.qgz"):
                with self.subTest(member=member):
                    self.replace(pack(self.members | {member: b"empreinte differente"}))
                    self.assertEqual(client.get(URL).status_code, 503)
            members = self.members | {"gemapi.qgz": (ROOT / "demo/prestations_demo.qgz").read_bytes()}
            manifest = json.loads(members["manifest.json"])
            manifest["sha256"]["gemapi.qgz"] = sha256(members["gemapi.qgz"]).hexdigest()
            self.replace(pack(members | {"manifest.json": json.dumps(manifest)}))
            self.assertEqual(client.get(URL).status_code, 503)  # projet d’un autre service sur le même SCR
            with ZipFile(BytesIO(self.members["gemapi.qgz"])) as project:
                document, = project.namelist()
                original_xml = project.read(document)
            for alteration in ("service GPS", "URI imbriquée", "identité personnelle", "couche territoriale", "emprise"):
                with self.subTest(alteration=alteration):
                    root = ElementTree.fromstring(original_xml)
                    if alteration == "service GPS":
                        root.find("ProjectGpsSettings").set("destinationLayerSource", "service='autre' key='id'")
                    elif alteration == "URI imbriquée":
                        root.find(".//layer-tree-layer[@providerKey='postgres']").set("source", "dbname='autre'")
                    elif alteration == "identité personnelle":
                        source = root.find("./projectlayers/maplayer[provider='postgres']/datasource")
                        source.text += " user='compte_test'"
                    elif alteration == "couche territoriale":
                        layers = root.find("projectlayers")
                        layer = next(layer for layer in layers if '"contour_administratif"' in layer.findtext("datasource", ""))
                        layers.remove(layer)
                    else:
                        ElementTree.SubElement(root.find("mapcanvas"), "extent")
                    project = pack({document: ElementTree.tostring(root, encoding="utf-8")})
                    manifest = json.loads(self.members["manifest.json"])
                    manifest["sha256"]["gemapi.qgz"] = sha256(project).hexdigest()
                    self.replace(pack(self.members | {"gemapi.qgz": project, "manifest.json": json.dumps(manifest)}))
                    self.assertEqual(client.get(URL).status_code, 503)
            self.replace(pack(self.members | {"montagny.sqlite": b"recette"}))
            self.assertEqual(client.get(URL).status_code, 503)
            self.replace(self.original)
            self.admin.execute("ALTER TABLE systemes ADD COLUMN temoin_compatibilite text")
            try:
                self.assertEqual(client.get(URL).status_code, 503)
            finally:
                self.admin.execute("ALTER TABLE systemes DROP COLUMN temoin_compatibilite")
