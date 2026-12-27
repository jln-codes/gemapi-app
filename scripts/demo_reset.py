"""Contrôles de destination et remise à zéro du contenu d'une démonstration installée."""
import json
import re
import subprocess

from import_demo import dataset
from install import identifier, literal, references, trusted_path


def media_target(compose, docker_env, root, project):
    """Retrouver le volume local ordinaire exclusivement monté par cette application."""
    def docker(*args):
        return subprocess.check_output(["docker", *args], env=docker_env, text=True).strip()

    app = compose("ps", "--all", "--quiet", "app", capture_output=True, text=True).stdout.strip()
    if not re.fullmatch(r"[a-f0-9]{12,64}", app):
        raise ValueError("Conteneur applicatif de démonstration absent. Reprendre l’installation avant la remise à zéro.")
    # Ne lire que les métadonnées nécessaires, jamais Config.Env.
    def inspect(fmt):
        return docker("inspect", "-f", fmt, app)
    if (inspect('{{index .Config.Labels "com.docker.compose.project.working_dir"}}') != str(root)
            or inspect('{{index .Config.Labels "com.docker.compose.project"}}') != project):
        raise ValueError("Le conteneur appartient à une autre installation.")
    mounts = json.loads(inspect("{{json .Mounts}}"))
    target = "/var/lib/gemapi/media"
    media = [m for m in mounts if m["Destination"] == target or m["Destination"].startswith(target + "/")]
    if len(media) != 1 or media[0]["Type"] != "volume" or not media[0]["RW"]:
        raise ValueError("Montage média incompatible.")
    name = media[0]["Name"]
    volume, = json.loads(docker("volume", "inspect", name))
    labels = volume.get("Labels") or {}
    users = docker("ps", "-aq", "--no-trunc", "--filter", f"volume={name}").splitlines()
    if (labels.get("com.docker.compose.project") != project or labels.get("com.docker.compose.volume") != "media"
            or volume["Driver"] != "local" or volume.get("Options") or users != [inspect("{{.Id}}")]):
        raise ValueError("Le volume média doit être local et exclusivement réservé à cette démonstration.")
    return name


def reset_body():
    # Le reset ne touche qu'au contrat PostgreSQL reconnu de cette démo. Les reçus et
    # compteurs de la webapp restent associés à leur génération d'origine.
    tables = (
        "ah", "ah_ouvrage", "ah_sections", "ah_stockage", "bassin_hydrographique", "categories_desordre",
        "cheminements", "communes", "contour_administratif", "cotes", "cours_eau", "desordres", "digues",
        "equipements_mesure", "familles_vegetation", "fonctions_structure", "materiaux_structure",
        "observations", "ouvrages_hydrauliques", "ouvrages_particuliers", "parties_physiques", "photos",
        "positions", "prestataires", "prestations", "prestations_categorie", "rives", "milieux_naturels",
        "natures_reseau", "services_reseau", "implantations_reseau", "reseaux_equipements", "prestations_objets", "statuts_prestations", "structures_constitutives", "suites_apporter",
        "systemes", "techniciens", "troncons_virtuels", "types_cheminement", "types_desordre",
        "types_equipement_mesure", "types_ouvrage_hydraulique", "types_ouvrage_particulier",
        "types_partie_physique", "types_prestations", "types_structure",
        "urgences", "vegetation", "_verrous_traces", "_verrous_chronologie", "_reclassement", "_compositions",
    )
    expected = ", ".join(map(literal, sorted(tables)))
    targets = ", ".join("ONLY gemapi." + identifier(name) for name in tables)
    return trusted_path("gemapi") + f"""
DO $$ BEGIN
    IF (SELECT array_agg(relname::text ORDER BY relname::text COLLATE "C")
        FROM pg_class WHERE relnamespace='gemapi'::regnamespace AND relkind IN ('r','p','f')
          AND relname NOT IN ('web_revisions','web_recus','web_imports'))
        IS DISTINCT FROM ARRAY[{expected}]
        OR to_regclass('gemapi.web_imports') IS NULL
        OR Find_SRID('gemapi','communes','geom') <> 2154
    THEN RAISE EXCEPTION 'Structure incompatible avec la démonstration'; END IF;
END $$;
TRUNCATE {targets} RESTART IDENTITY RESTRICT;
""" + references("gemapi") + dataset("gemapi")


def restore_media(docker_env, volume, image, source, script):
    # Le programme éphémère ne reçoit aucun .env ni accès réseau. Son seul
    # montage inscriptible est le volume dont la provenance a été vérifiée.
    subprocess.run([
        "docker", "run", "--rm", "--pull=never", "--network=none", "--read-only",
        "--user", "10001:10001", "--entrypoint", "python",
        "--mount", f"type=volume,source={volume},target=/media",
        "--mount", f"type=bind,source={source},target=/mnt/montagny/photos,readonly",
        "--mount", f"type=bind,source={source.parent / 'data/photos_montagny.json'},target=/mnt/montagny/data/photos_montagny.json,readonly",
        "--mount", f"type=bind,source={script},target=/mnt/demo-runtime.py,readonly",
        image, "/mnt/demo-runtime.py", "reset-media",
    ], check=True, env=docker_env)
