"""Web integration suites must skip before opening an application DSN."""

import os
import unittest
from unittest.mock import patch

from webapp.tests import test_knowledge


class WebTestTargetSafetyTest(unittest.TestCase):
    def test_knowledge_integration_needs_explicit_test_target(self):
        remote = {
            "DATABASE_URL": "postgresql://writer@remote.invalid/business",
            "CONTROL_DATABASE_URL": "postgresql://admin@remote.invalid/control",
            "DATABASE_READONLY_URL": "postgresql://reader@remote.invalid/business",
        }
        with patch.dict(os.environ, remote, clear=True), patch("psycopg.connect") as connect, patch("dotenv.load_dotenv"):
            with self.assertRaises(unittest.SkipTest):
                test_knowledge.KnowledgePostgreSQLIntegrationTest.setUpClass()
            connect.assert_not_called()
