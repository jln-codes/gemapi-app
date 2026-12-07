"""Navigation centrale de Base sur DOM simulé, avec son catalogue et sa session 901."""

import subprocess
import unittest
from pathlib import Path


class DataNavigationTest(unittest.TestCase):
    def test_navigation_par_session(self):
        result = subprocess.run(
            ["node", str(Path(__file__).with_name("test_data_navigation.js"))],
            capture_output=True, text=True, timeout=40,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
