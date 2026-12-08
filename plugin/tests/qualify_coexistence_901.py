"""Charger deux ZIP installables dans un profil vierge de QGIS Desktop sur Linux."""
import argparse
import configparser
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import traceback
from zipfile import ZipFile

POSTGRES = "gemapi_app"
SQLITE = "gemapi_qgis"
ROOT = Path(__file__).resolve().parents[2]


def install_package(archive, name, plugins):
    with ZipFile(archive) as package:
        members = package.namelist()
        assert all(path.startswith(name + "/") and ".." not in Path(path).parts for path in members)
        metadata = configparser.ConfigParser(interpolation=None)
        metadata.read_string(package.read(name + "/metadata.txt").decode("utf-8"))
        icon = package.read(name + "/" + metadata["general"]["icon"])
        package.extractall(plugins)
    return {"nom": metadata["general"]["name"], "version": metadata["general"]["version"],
            "sha256_zip": hashlib.sha256(archive.read_bytes()).hexdigest(),
            "sha256_icone": hashlib.sha256(icon).hexdigest()}


def desktop(profile, report, packages):
    from qgis import utils
    from qgis.core import Qgis, QgsApplication, QgsProject
    from qgis.PyQt.QtCore import QCoreApplication, QEvent, QTimer
    from qgis.PyQt.QtWidgets import QApplication, QPushButton

    iface = utils.iface
    result = {"qgis": Qgis.QGIS_VERSION, "paquets": packages, "controles": []}

    def submenu(widget):
        return next(action.menu() for action in iface.pluginMenu().actions()
                    if action.menu() and widget in action.menu().actions())

    def load(name):
        assert utils.loadPlugin(name), "Import " + name
        assert utils.startPlugin(name), "Activation " + name
        extension = utils.plugins[name]
        assert extension.__class__.__module__ == name + ".plugin"
        assert utils.pluginMetadata(name, "version") == packages[name]["version"]
        return extension

    def stop(name):
        assert utils.unloadPlugin(name), "Déchargement " + name
        QApplication.processEvents()
        QCoreApplication.sendPostedEvents(None, QEvent.DeferredDelete)
        assert name not in utils.plugins

    def run():
        try:
            assert Path(QgsApplication.qgisSettingsDirPath()).resolve() == profile
            assert not QgsProject.instance().mapLayers()
            assert POSTGRES not in utils.plugins and SQLITE not in utils.plugins
            utils.updateAvailablePlugins()
            pg, sqlite = load(POSTGRES), load(SQLITE)
            result["controles"].append("Paquets importés par leurs deux identifiants depuis le profil vierge")
            assert pg.toolbar.objectName() != sqlite.toolbar.objectName()
            assert pg.action in pg.toolbar.actions() and pg.action not in sqlite.toolbar.actions()
            assert sqlite.action in sqlite.toolbar.actions() and sqlite.action not in pg.toolbar.actions()
            if not iface.mapCanvas().isVisible():
                pg.menu_action.trigger()
                messages = [item.text() for item in iface.messageBar().items() if item.title() == "GEMAPI-App"]
                assert pg.home.statusLabel.text() and pg.home.statusLabel.text() in messages
                result["statut_sur_accueil_qgis"] = pg.home.statusLabel.text()
            # L'accueil d'un profil neuf masque le canevas. Les panneaux des deux
            # extensions sont attachés à ce canevas dans un projet QGIS ouvert.
            assert iface.newProject(False)
            QApplication.processEvents()
            assert iface.mapCanvas().isVisible(), "Le projet vide doit présenter un canevas visible"
            assert not QgsProject.instance().mapLayers()
            menus = {}
            for name, plugin, other in ((POSTGRES, pg, sqlite), (SQLITE, sqlite, pg)):
                menu = submenu(plugin.menu_action)
                assert plugin.report_action in menu.actions() and other.report_action not in menu.actions()
                menus[name] = menu.title().replace("&", "")
                plugin.menu_action.trigger()
                QApplication.processEvents()
                assert plugin.home.isVisible(), name + " : panneau du projet vide"
                assert plugin.home.grab().save(str(report.parent / (name + "-accueil.png")))
            assert menus[POSTGRES] != menus[SQLITE]
            assert pg.home.findChild(QPushButton, "demoButton") is None
            assert sqlite.home.findChild(QPushButton, "demoButton").isVisible()
            assert pg.home.statusLabel.isVisible() and not pg.home.createButton.isEnabled()
            assert pg.home.statusLabel.text().strip()
            result.update(menus=menus, barres={POSTGRES: pg.toolbar.objectName(), SQLITE: sqlite.toolbar.objectName()},
                          statut_postgresql_sans_projet=pg.home.statusLabel.text())
            result["controles"].append("Deux interfaces et menus distincts, PostgreSQL consulté sans projet")
            stop(POSTGRES)
            assert utils.plugins[SQLITE] is sqlite and sqlite.menu_action in submenu(sqlite.menu_action).actions()
            sqlite.menu_action.trigger()
            assert sqlite.home.isVisible()
            pg = load(POSTGRES)
            stop(SQLITE)
            assert utils.plugins[POSTGRES] is pg and pg.menu_action in submenu(pg.menu_action).actions()
            pg.menu_action.trigger()
            assert pg.home.isVisible()
            stop(POSTGRES)
            result["controles"].append("Déchargement indépendant des deux extensions et rechargement PostgreSQL")
            result["resultat"] = "réussi"
        except Exception:
            result.update(resultat="échec", erreur=traceback.format_exc())
        finally:
            report.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
            QApplication.instance().exit(0 if result["resultat"] == "réussi" else 1)

    QTimer.singleShot(1000, run)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres", required=True, type=Path)
    parser.add_argument("--sqlite", required=True, type=Path)
    parser.add_argument("--sortie", required=True, type=Path)
    args = parser.parse_args()
    output = args.sortie.resolve()
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="gemapi-coexistence-") as directory:
        temporary = Path(directory)
        runtime = temporary / "runtime"
        runtime.mkdir(mode=0o700)
        profile = temporary / "profiles" / "coexistence"
        plugins = profile / "python" / "plugins"
        plugins.mkdir(parents=True)
        packages = {POSTGRES: install_package(args.postgres, POSTGRES, plugins),
                    SQLITE: install_package(args.sqlite, SQLITE, plugins)}
        assert packages[POSTGRES]["sha256_icone"] == hashlib.sha256((ROOT / "branding/logo-seul.png").read_bytes()).hexdigest()
        assert packages[SQLITE]["sha256_icone"] != packages[POSTGRES]["sha256_icone"]
        startup = temporary / "demarrer.py"
        report = temporary / "resultat.json"
        startup.write_text("import sys\nfrom pathlib import Path\n"
                           f"sys.path.insert(0, {str(Path(__file__).resolve().parent)!r})\n"
                           "from qualify_coexistence_901 import desktop\n"
                           f"desktop(Path({str(profile)!r}), Path({str(report)!r}), {packages!r})\n")
        env = {key: value for key, value in os.environ.items()
               if not key.startswith(("PG", "QGIS_", "PYTHON"))}
        env.update(QT_QPA_PLATFORM="xcb", MESA_SHADER_CACHE_DISABLE="true", XDG_RUNTIME_DIR=str(runtime),
                   XDG_CACHE_HOME=str(temporary / "cache"),
                   XDG_CONFIG_HOME=str(temporary / "config"), XDG_DATA_HOME=str(temporary / "data"),
                   PYTHONDONTWRITEBYTECODE="1")
        command = ["dbus-run-session", "--", "xvfb-run", "-a", "-s", "-screen 0 1280x900x24 -nolisten tcp", "qgis",
                   "--nologo", "--noversioncheck", "--noplugins", "--profiles-path", str(temporary),
                   "--profile", "coexistence", "--code", str(startup)]
        with (output / "qgis.log").open("w") as log:
            process = subprocess.Popen(command, env=env, cwd=temporary, stdout=log,
                                       stderr=subprocess.STDOUT, start_new_session=True)
            try:
                process.wait(timeout=360)
            finally:
                # Fermer aussi le serveur X et le processus QGIS si le lanceur
                # a dépassé son délai ou si l'opérateur interrompt la recette.
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGTERM)
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait()
                for artifact in (report, temporary / "gemapi_app-accueil.png", temporary / "gemapi_qgis-accueil.png"):
                    if artifact.exists():
                        (output / artifact.name).write_bytes(artifact.read_bytes())
        assert report.exists(), "Le processus QGIS n’a produit aucun résultat"
        result = json.loads(report.read_text())
        assert result["resultat"] == "réussi" and process.returncode == 0, result
        print("Coexistence confirmée dans QGIS Desktop", result["qgis"])


if __name__ == "__main__":
    main()
