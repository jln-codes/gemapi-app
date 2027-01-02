"""Contrat réseau et persistance du déploiement Docker Compose."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
COMPOSE = (ROOT / "compose.yaml").read_text()


def yaml_block(source: str, name: str, indent: int) -> str:
    """Isole un bloc de la configuration versionnée pour les contrôles statiques."""
    lines = source.splitlines()
    marker = " " * indent + name + ":"
    start = next(i for i, line in enumerate(lines) if line == marker) + 1
    end = start
    while end < len(lines):
        line = lines[end]
        if line.strip() and not line.lstrip().startswith("#"):
            current_indent = len(line) - len(line.lstrip())
            if current_indent <= indent:
                break
        end += 1
    return "\n".join(lines[start:end])


class ComposeDeploymentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.services = yaml_block(COMPOSE, "services", 0)
        cls.caddy = yaml_block(cls.services, "caddy", 2)
        cls.app = yaml_block(cls.services, "app", 2)
        cls.basemap = yaml_block(cls.services, "basemap", 2)

    def test_only_local_caddy_publishes_application_ports(self):
        self.assertEqual(set(re.findall(r"^  ([a-z-]+):$", self.services, re.MULTILINE)),
                         {"app", "basemap", "caddy"})
        for service in (self.app, self.basemap):
            self.assertNotRegex(service, r"(?m)^    ports:")
        self.assertEqual(yaml_block(self.caddy, "ports", 4).strip(),
                         '- "127.0.0.1:${GEMAPI_PORT:-8080}:8080"')
        proxy = (ROOT / "docker/caddy/Caddyfile").read_text()
        self.assertIn("reverse_proxy app:8000", proxy)
        self.assertIn("reverse_proxy basemap:8788", proxy)
        self.assertIn("handle @private {\n\t\trespond 404", proxy)
        self.assertIn("/internal/* /basemap/internal /basemap/internal/*", proxy)

    def test_private_configuration_and_durable_volumes(self):
        for name in ("DATABASE_URL", "MISTRAL_API_KEY", "INFOCLIMAT_API_KEY",
                     "AROME_API_KEY", "ARPEGE_API_KEY", "RADAR_API_KEY", "LEGIFRANCE_CLIENT_SECRET"):
            self.assertIn(f"{name}: ${{{name}:-}}", self.app)
            self.assertNotIn(name, self.basemap + self.caddy)
        self.assertNotIn("env_file:", COMPOSE)
        self.assertNotIn("COUCHDB", COMPOSE)
        self.assertIn("media:/var/lib/gemapi/media", self.app)
        self.assertIn("environment-cache:/var/cache/gemapi/environment", self.app)
        self.assertIn("hydrometeo:/var/lib/gemapi/hydrometeo", self.app)
        self.assertIn("basemap-cache:/var/cache/gemapi/basemaps", self.basemap)
