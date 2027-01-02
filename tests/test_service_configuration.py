"""Distribution des paramètres privés des services externes dans le Compose actif."""
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import unittest


class ServicesComposeTest(unittest.TestCase):
    def test_documented_active_options_have_a_compose_consumer(self):
        root = Path(__file__).resolve().parents[1]
        options = set(re.findall(r"^([A-Z][A-Z_0-9]*)=", (root / ".env.example").read_text(), re.M))
        inputs = set(re.findall(r"\$\{([A-Z][A-Z_0-9]*)", (root / "compose.yaml").read_text()))
        # Le kit suspendu reste configuré par les surcharges dédiées.
        self.assertEqual(options - inputs, {"GEMAPI_QGIS_SHA256"})
        for mode in ("demo-qgis", "production"):
            overlay = (root / f"docker/compose.{mode}.yaml").read_text()
            self.assertIn("GEMAPI_QGIS_SHA256: ${GEMAPI_QGIS_SHA256:-}", overlay)
        self.assertEqual(inputs - options, {"AUTH_ORIGIN"})

    def test_only_the_application_receives_provider_keys(self):
        if not shutil.which("docker") or subprocess.run(["docker","compose","version"],capture_output=True).returncode:
            self.skipTest("Docker Compose absent")
        providers = ("INFOCLIMAT_API_KEY","MISTRAL_API_KEY","ARPEGE_API_KEY","AROME_API_KEY","RADAR_API_KEY","LEGIFRANCE_CLIENT_ID","LEGIFRANCE_CLIENT_SECRET")
        sentinel = {k:"synthetic-"+k for k in providers}
        environment = {"PATH":os.environ["PATH"],**sentinel,"LIDAR_INTERNAL_TOKEN":"synthetic-interservice",
                       "SSH_PASSWORD":"private-sentinel","POSTGRES_PASSWORD":"private-sentinel"}
        raw = subprocess.check_output(["docker","compose","--env-file","/dev/null","-f","compose.yaml","config","--format","json"],
                                      cwd=Path(__file__).resolve().parents[1],env=environment)
        services = json.loads(raw)["services"]
        self.assertEqual(set(services),{"app","basemap","caddy"})
        for name, service in services.items():
            env = service.get("environment",{})
            self.assertNotIn("SSH_PASSWORD",env)
            self.assertNotIn("POSTGRES_PASSWORD",env)
            for key in providers:
                if name=="app":
                    self.assertEqual(env[key],sentinel[key])
                else:
                    self.assertNotIn(key,env)
            if name in ("app","basemap"):
                self.assertEqual(env["LIDAR_INTERNAL_TOKEN"],"synthetic-interservice")
            else:
                self.assertNotIn("LIDAR_INTERNAL_TOKEN",env)
