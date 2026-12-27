"""Contrôles du contenu Git, exclusivement dans des dépôts jetables."""

import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/check_public_content.py"


class PublicContentTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.repo = Path(folder.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        self.git("init", "--quiet", "--template=")
        self.script = self.repo / "scripts/check_public_content.py"
        self.script.parent.mkdir()
        shutil.copyfile(SCRIPT, self.script)
        self.git("config", "user.name", "Qualification GEMAPI")
        self.git("config", "user.email", "test@example.invalid")
        self.write(".gitignore", (ROOT / ".gitignore").read_bytes())
        self.git("add", ".gitignore")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo, env=self.env)

    def write(self, name, data=b"Contenu fictif\n"):
        target = self.repo / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def stage(self, name, data=b"Contenu fictif\n", *, ignored=False):
        self.write(name, data)
        # Reproduire un ajout forcé dans le seul index du dépôt jetable.
        options = ("--force",) if ignored else ()
        self.git("add", *options, "--", name)

    def guard(self, *args):
        return subprocess.run([sys.executable, str(self.script), *args],
                              cwd=self.repo, env=self.env, capture_output=True, text=True)

    def test_legitimate_sources_and_nominated_resource(self):
        name = "demo/photos/photo_1x1.jpg"
        data = (ROOT / name).read_bytes()
        manifest = "# JPEG fictif de démonstration\n" + hashlib.sha256(data).hexdigest() + f"  {name}\n"
        self.stage("scripts/ressources-publiables.sha256", manifest.encode())
        self.stage(name, data)
        for path in (".env.example", "gemapi/reports/map.py", "model/references.sql"):
            self.stage(path)
        # Utiliser les seules exceptions qui correspondent au contenu de ce dépôt jetable.
        ignore = (self.repo / ".gitignore").read_text().splitlines()
        ignore = [line for line in ignore if not line.startswith("!/") or
                  line in {"!/.env.example", "!/" + name}]
        self.stage(".gitignore", ("\n".join(ignore) + "\n").encode())
        self.assertNotIn(name, self.git("ls-files", "-ci", "--exclude-standard").decode())
        self.write("audits/non-indexe.md")
        self.write(".gitignore", b"*.py\n")
        result = self.guard()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.stage(name, b"Image differente")
        result = self.guard()
        self.assertEqual(result.returncode, 1)
        self.assertIn("empreinte", result.stderr)

    def minimal_ignore(self):
        lines = (ROOT / ".gitignore").read_text().splitlines()
        data = "\n".join(line for line in lines if not line.startswith("!"))
        self.stage(".gitignore", (data + "\n").encode())

    def test_cartographic_contract_text_requires_exact_approved_path_and_hash(self):
        self.minimal_ignore()
        name = "gemapi/cartography/charter.json"
        data = b'{"version":"0.1.0"}'
        self.stage(name, data)
        self.assertIn("ressource sans approbation", self.guard().stderr)
        manifest = "# Contrat approuvé\n" + hashlib.sha256(data).hexdigest() + f"  {name}\n"
        self.stage("scripts/ressources-publiables.sha256", manifest.encode())
        self.assertEqual(self.guard().returncode, 0)
        self.stage(name, b"{}")
        self.assertIn("empreinte", self.guard().stderr)
        self.stage("scripts/ressources-publiables.sha256", manifest.replace(name,"other.json").encode())
        self.assertIn("entrée non nominative", self.guard().stderr)

    def test_forced_work_products_and_private_configuration(self):
        self.minimal_ignore()
        paths = (
            "tests/cas/audits/rapport.md", "outils/dist/candidate.tar.gz",
            "webapp/instance/.env.production", "tests/cas/debug.log", "outils/cas/outputs/essai.txt",
        )
        for path in paths:
            with self.subTest(path=path):
                self.stage(path, ignored=True)
                self.assertIn(path, self.git("ls-files", "-ci", "--exclude-standard").decode())
        result = self.guard()
        self.assertEqual(result.returncode, 1)
        for path in paths:
            self.assertIn(path, result.stderr)
        self.assertIn("chemin privé ou sensible", result.stderr)
        self.assertIn("chemin ignoré", result.stderr)

    def test_unapproved_override_and_hidden_binary(self):
        self.stage(".gitignore", b"*.png\n!*\n")
        self.stage("picture.txt", b"PK\x03\x04pseudo-archive")
        self.stage("services/.gitignore", b"!/.env.example\n")
        result = self.guard()
        self.assertEqual(result.returncode, 1)
        self.assertIn("exception de versionnement non approuvée", result.stderr)
        self.assertIn("services/.gitignore", result.stderr)
        self.assertIn("picture.txt", result.stderr)

    def test_secret_diagnostic_does_not_echo_content(self):
        self.minimal_ignore()
        token = b"ghp_" + b"A" * 36
        self.stage("script.py", b"# " + token)
        result = self.guard()
        self.assertEqual(result.returncode, 1)
        self.assertIn("signature de secret", result.stderr)
        self.assertNotIn(token.decode(), result.stderr + result.stdout)

    def test_revision_uses_committed_content(self):
        self.minimal_ignore()
        path = "model/ancien.pdf"
        self.stage(path, b"%PDF-ancien", ignored=True)
        self.git("commit", "-qm", "Révision contenant une ressource interdite")
        self.git("rm", "--cached", "--", path)
        staged = self.guard()
        self.assertEqual(staged.returncode, 0, staged.stderr)
        result = self.guard("--revision", "HEAD")
        self.assertEqual(result.returncode, 1)
        self.assertIn(path, result.stderr)


if __name__ == "__main__":
    unittest.main()
