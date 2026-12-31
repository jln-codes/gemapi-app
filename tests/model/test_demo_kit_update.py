"""Vérifier le contrat des kits sans lancer Docker ni PostgreSQL."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import demo_distribution as distribution
import demo_images
import demo_update


class DemoKitUpdateTest(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.old = root / "historique"
        self.new = root / "candidat"
        self.target = root / "installation"
        self.private = self.target / ".gemapi-demo"
        self.private.mkdir(parents=True, mode=0o700)
        legacy = hashlib.sha256(b"importeur historique").hexdigest()
        self.enterContext(patch.object(distribution, "LEGACY_IMPORTER_SHA256", legacy))
        self.enterContext(patch.object(distribution, "photo_plan"))
        self.resolve = self.enterContext(patch.object(demo_images, "resolve"))
        self.old_manifest = self.kit(self.old, "a", historical=True)
        self.new_manifest = self.kit(self.new, "b")
        for name in (*self.old_manifest["files"], distribution.MANIFEST):
            target = self.target / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((self.old / name).read_bytes())

    def kit(self, path, revision, historical=False):
        names = distribution.FILES | {f"demo/photos/{n}.jpg" for n in range(distribution.PHOTO_COUNT)}
        if historical:
            names -= {distribution.MONTAGNY_COMPLEMENT}
        for name in names:
            file = path / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("référence")
        (path / distribution.DEMO_IMPORTER).write_text(
            "importeur historique" if historical else "importeur candidat")
        (path / distribution.DATA_SQL[-1]).write_text(f"jeu {revision}")
        return self.manifest(path, revision, names)

    def manifest(self, path, revision, names):
        manifest = {"format": 2, "revision": revision * 40, "sql_model": distribution.MODEL,
                    "images": {service: f"{demo_images.REGISTRY}/gemapi-{service}@sha256:{revision * 64}"
                               for service in ("app", "basemap")},
                    "files": {name: distribution.file_digest(path / name) for name in names}}
        (path / distribution.MANIFEST).write_text(json.dumps(manifest))
        return manifest

    def test_aller_retour_entre_inventaires(self):
        operator = self.target / ".env"
        operator.write_bytes(b"configuration locale")
        for source, manifest in ((self.new, self.new_manifest), (self.old, self.old_manifest),
                                 (self.new, self.new_manifest)):
            demo_update.update(source, self.target, self.private)
            self.assertEqual(distribution.load(self.target, demo_images.REGISTRY), manifest)
            self.assertEqual(operator.read_bytes(), b"configuration locale")
            self.assertEqual((self.target / distribution.MONTAGNY_COMPLEMENT).is_file(),
                             source == self.new)
            self.resolve.assert_called_with(manifest["revision"], manifest["images"])
        self.assertFalse((self.private / "kit-update.json").exists())

    def test_inventaire_tronque_ou_altere_refuse(self):
        changed = self.new / distribution.MONTAGNY_COMPLEMENT
        changed.write_text("altéré")
        with self.assertRaisesRegex(ValueError, "Empreinte invalide"):
            demo_update.update(self.new, self.target, self.private)
        self.manifest(self.new, "b", self.new_manifest["files"].keys() - {distribution.MONTAGNY_COMPLEMENT})
        with self.assertRaisesRegex(ValueError, "Inventaire du kit incomplet"):
            demo_update.update(self.new, self.target, self.private)
        self.resolve.assert_not_called()

    def test_modele_ou_plan_photo_incompatible_refuse(self):
        for name, message in ((distribution.MODEL_SQL[0], "modèle SQL a changé"),
                              (distribution.MONTAGNY_PHOTOS, "plan photographique")):
            with self.subTest(name=name):
                file = self.new / name
                file.write_text("différent")
                self.manifest(self.new, "b", self.new_manifest["files"])
                with self.assertRaisesRegex(ValueError, message):
                    demo_update.update(self.new, self.target, self.private)
                file.write_bytes((self.old / name).read_bytes())
        self.resolve.assert_not_called()

    def test_refus_ecrasement_et_reprise_apres_copie_partielle(self):
        importer = self.target / distribution.DEMO_IMPORTER
        importer.write_text("modification locale")
        with self.assertRaisesRegex(ValueError, "fichier local modifié"):
            demo_update.update(self.new, self.target, self.private)
        self.assertEqual(importer.read_text(), "modification locale")
        importer.write_bytes((self.old / distribution.DEMO_IMPORTER).read_bytes())
        replace = demo_update.replace_file

        def interrupt_after_copy(*args, **kwargs):
            replace(*args, **kwargs)
            raise OSError("interruption simulée")

        with patch.object(demo_update, "replace_file", side_effect=interrupt_after_copy):
            with self.assertRaisesRegex(OSError, "interruption simulée"):
                demo_update.update(self.new, self.target, self.private)
        with self.assertRaisesRegex(ValueError, "Relancer avec le même kit"):
            demo_update.update(self.old, self.target, self.private)
        demo_update.update(self.new, self.target, self.private)
        self.assertEqual(distribution.load(self.target, demo_images.REGISTRY), self.new_manifest)
        self.assertFalse((self.private / "kit-update.json").exists())

    def test_reprise_apres_publication_du_manifeste(self):
        publish = demo_update.replace_private

        def interrupt_after_manifest(*args, **kwargs):
            publish(*args, **kwargs)
            raise OSError("interruption avant retrait du journal")

        with patch.object(demo_update, "replace_private", side_effect=interrupt_after_manifest):
            with self.assertRaisesRegex(OSError, "interruption avant retrait du journal"):
                demo_update.update(self.new, self.target, self.private)
        self.assertEqual(distribution.load(self.target, demo_images.REGISTRY), self.new_manifest)
        self.assertTrue((self.private / "kit-update.json").is_file())
        demo_update.update(self.new, self.target, self.private)
        self.assertFalse((self.private / "kit-update.json").exists())
