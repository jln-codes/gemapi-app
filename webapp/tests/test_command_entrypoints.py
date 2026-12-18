"""Contrat déclaratif des commandes installées, sans opération métier réelle."""

import os
from pathlib import Path
import tomllib
import unittest
from unittest.mock import patch

from gemapi_webapp.knowledge import indexer


ROOT = Path(__file__).resolve().parents[1]


class CommandEntrypointTest(unittest.TestCase):
    def test_webapp_declares_the_complete_business_package_as_a_dependency(self):
        config = tomllib.loads((ROOT / "pyproject.toml").read_text())
        self.assertIn("gemapi-app==0.1.0", config["project"]["dependencies"])
        self.assertNotIn("packages", config["tool"]["setuptools"])

    def test_no_multibase_cleanup_command_is_installed(self):
        project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
        self.assertNotIn("gemapi-webapp-clean-media", project.get("scripts", {}))

    def test_indexer_reads_the_canonical_repository_root_without_indexing_real_data(self):
        report = indexer.IndexReport(0, 0, 0, 0)
        with patch.dict(os.environ, {"GEMAPI_REPOSITORY_ROOT": "/synthetic/checkout"}, clear=True), \
                patch.object(indexer, "open_write_connection") as opened, \
                patch.object(indexer, "KnowledgeRepository") as repository, \
                patch.object(indexer, "index_repository", return_value=report) as command, \
                patch("builtins.print"):
            self.assertEqual(indexer.main(), 0)
        connection = opened.return_value.__enter__.return_value
        repository.assert_called_once_with(connection)
        command.assert_called_once_with(Path("/synthetic/checkout"), repository.return_value)
