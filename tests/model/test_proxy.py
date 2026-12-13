"""Contrat de configuration du reverse proxy externe, sans cluster permanent."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import proxy


class ProxyTests(unittest.TestCase):
    def test_exact_origin(self):
        self.assertEqual(proxy.https_host("https://sig.exemple.fr"), "sig.exemple.fr")
        for value in ("http://sig.fr", "https://*.fr", "https://sig.fr:444", "https://sig.fr/",
                      "https://user@sig.fr", "https://sig.fr\n", "https://sig.fr?x", "https://a..fr"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                proxy.https_host(value)

    def test_separate_addresses_and_dynamic_pool(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "proxy.toml"
            def configure(edge="10.20.1.2", backend="10.20.2.0/29", name="sig-1"):
                path.write_text(f'network="{name}"\nfront="{edge}"\nbackend="{backend}"\n')
                return proxy.settings(path, "https://sig.exemple.fr")

            values = configure()
            self.assertEqual(values["GEMAPI_CADDY_ADDRESS"], "10.20.2.2")
            self.assertEqual(values["GEMAPI_WEB_POOL"], "10.20.2.4/30")
            for changes in (dict(edge="10.20.2.4"), dict(edge="127.0.0.1"), dict(edge="0.0.0.0"),
                            dict(backend="10.0.0.0/8"), dict(backend="8.8.8.0/29"), dict(name="../")):
                with self.subTest(changes=changes), self.assertRaises(ValueError):
                    configure(**changes)
