"""Lance le catalogue sur une démonstration Montagny jetable sur boucle locale."""

import argparse
from contextlib import closing
import os
import signal
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[2]


def wait_ready(server, origin):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline and server.poll() is None:
        try:
            with urlopen(origin + "/api/health", timeout=3):
                return
        except OSError:
            time.sleep(.2)
    raise RuntimeError("La démonstration locale n’a pas démarré.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="Dossier du catalogue sous audits/")
    parser.add_argument("--comparator", action="store_true", help="Générer le comparateur de maquettes")
    parser.add_argument("--all-families", action="store_true", help="Inclure les familles disponibles")
    parser.add_argument("--witness", help="UUID du témoin pour --family")
    parser.add_argument("--references", help="Manifeste catalogue.json figurant sous audits/")
    parser.add_argument("--basemap-url", help="Origine HTTP du service cartographique local de recette")
    parser.add_argument("--family", help="Identifiant de la famille")
    parser.add_argument("--mode", choices=("creation", "consultation", "edition", "all"))
    parser.add_argument("--interface", choices=("base", "carte", "pwa-portrait", "pwa-paysage"))
    parser.add_argument("--update", action="store_true", help="Actualiser le dossier existant")
    args = parser.parse_args()
    if (args.witness or args.references or args.all_families or args.mode == "all") and not args.comparator:
        parser.error("--witness, --references, --all-families et --mode all exigent --comparator")
    if args.all_families and args.family:
        parser.error("Choisir --all-families ou --family")
    if args.witness and not args.family:
        parser.error("--witness exige --family")
    output = Path(args.output).absolute()
    options = ["--output", str(output)]
    for name in ("family", "mode", "interface", "basemap_url", "witness", "references"):
        if (value := getattr(args, name)) is not None:
            options.extend(("--" + name.replace("_", "-"), value))
    if args.update:
        options.append("--update")
    if args.all_families:
        options.append("--all-families")

    # Même démonstration, rôles et originaux fictifs que les tests intégrés.
    sys.path.insert(0, str(ROOT / "tests" / "model"))
    from test_map_consultation import DisposableDemo
    from unittest import TestCase

    class Demo(DisposableDemo, TestCase):
        pass

    try:
        Demo.setUpClass()
        with closing(socket.socket()) as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
            env = dict(os.environ, AUTH_ORIGIN=origin, AUTH_DEMO_LOGIN="patrimoine",
                       AUTH_DEMO_PASSWORD=Demo.password, AUTH_DEMO_PREFILL="1")
            server = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "gemapi_webapp.app:app",
                 "--fd", str(listener.fileno()), "--no-access-log"],
                cwd=ROOT, env=env, pass_fds=(listener.fileno(),),
            )
            try:
                wait_ready(server, origin)
                generator = "comparator.cjs" if args.comparator else "catalogue.cjs"
                return subprocess.run(
                    ["node", str(ROOT / "scripts/form-snapshots" / generator), "--url", origin, *options],
                    cwd=ROOT, env=dict(os.environ, GEMAPI_CATALOGUE_MONTAGNY="1"), check=False,
                ).returncode
            finally:
                server.terminate()
                try:
                    server.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
    finally:
        Demo.doClassCleanups()


def interrupted(_signal, _frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
