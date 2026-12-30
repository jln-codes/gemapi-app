"""Lance le catalogue sur une démonstration Montagny jetable sur boucle locale."""

import argparse
from contextlib import closing
import json
import os
import signal
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[2]
WITNESSES = ROOT / "demo/data/temoins_montagny.json"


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
    parser.add_argument("--situation", action="append", help="Situation recensée dans la matrice des témoins Montagny")
    parser.add_argument("--followup", action="store_true", help="Comparer les panneaux de suivi B1 et B2")
    parser.add_argument("--followup-witness", action="append", help="Fiche liée supplémentaire famille:UUID")
    parser.add_argument("--followup-states", action="store_true", help="Capturer aussi les états interactifs du suivi")
    parser.add_argument("--references", help="Manifeste catalogue.json figurant sous audits/")
    parser.add_argument("--basemap-url", help="Origine HTTP du service cartographique local de recette")
    parser.add_argument("--family", help="Identifiant de la famille")
    parser.add_argument("--mode", choices=("creation", "consultation", "edition", "all"))
    parser.add_argument("--interface", choices=("base", "carte", "pwa-portrait", "pwa-paysage"))
    parser.add_argument("--update", action="store_true", help="Actualiser le dossier existant")
    args = parser.parse_args()
    parent = None
    witnesses = []
    if args.followup and (not args.comparator or args.mode not in (None, "consultation")
                          or not args.situation):
        parser.error("--followup exige --comparator, la consultation et au moins une --situation")
    if args.situation and len(args.situation) > 1 and not args.followup:
        parser.error("Plusieurs --situation exigent --followup")
    if args.situation:
        if args.witness or args.all_families or args.mode == "all":
            parser.error("--situation désigne un témoin et un seul mode")
        args.mode = args.mode or "consultation"
        matrix = json.loads(WITNESSES.read_text())
        for situation in args.situation:
            candidates = [row for row in matrix if situation in row["situations"]
                          and (args.mode == "creation" or args.family in (None, row["famille"]))]
            if len(candidates) != 1:
                parser.error(f"Situation inconnue ou ambiguë : {situation}. Consulter la matrice.")
            row, = candidates
            if args.mode == "creation":
                if not args.family:
                    parser.error("--family doit désigner la famille à créer dans le contexte du témoin")
                parent = f"{row['famille']}:{row['id']}"
            elif args.followup:
                witnesses.append(f"{row['famille']}:{row['id']}")
            else:
                args.family, args.witness = row["famille"], row["id"]
    if (args.references or args.all_families or args.mode == "all") and not args.comparator:
        parser.error("--references, --all-families et --mode all exigent --comparator")
    if args.all_families and args.family:
        parser.error("Choisir --all-families ou --family")
    if args.witness:
        if not args.family or args.mode in ("creation", "all"):
            parser.error("--witness exige --family en consultation ou édition")
        args.mode = args.mode or "consultation"
    output = Path(args.output).absolute()
    options = ["--output", str(output)]
    for name in ("family", "mode", "interface", "basemap_url", "witness", "references"):
        if (value := getattr(args, name)) is not None:
            options.extend(("--" + name.replace("_", "-"), value))
    if args.followup_witness:
        if not args.followup:
            parser.error("--followup-witness exige --followup")
        witnesses.extend(args.followup_witness)
    if args.followup_states:
        if not args.followup:
            parser.error("--followup-states exige --followup")
        options.append("--followup-states")
    if args.update:
        options.append("--update")
    if args.all_families:
        options.append("--all-families")
    if parent:
        options.extend(("--parent", parent))
    for witness in dict.fromkeys(witnesses):
        options.extend(("--followup-witness", witness))

    # Même démonstration, rôles et originaux fictifs que les tests intégrés.
    sys.path.insert(0, str(ROOT / "tests" / "model"))
    from test_map_consultation import DisposableDemo, SCHEMA
    from montagny_witnesses import check_witnesses
    from unittest import TestCase

    class Demo(DisposableDemo, TestCase):
        pass

    try:
        Demo.setUpClass()
        with Demo.admin.cursor() as cursor:
            check_witnesses(cursor, schema=SCHEMA)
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
