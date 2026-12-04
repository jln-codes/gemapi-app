"""Contrôles de destination et remise à zéro du contenu d'une démonstration installée."""
import json
import re
import subprocess

from import_demo import dataset
from install import identifier, install, literal, trusted_path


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
    # L’installateur vérifie le SHA du DDL avant son rendu. Réutiliser ses
    # insertions de référentiels et uniquement les tables de cette version.
    ddl = install("gemapi", 2154)
    start = ddl.index('INSERT INTO "gemapi".prestations_categorie ')
    end = ddl.index('CREATE TABLE "gemapi".techniciens ', start)
    refs = ddl[start:end]
    tables = re.findall(r'^CREATE TABLE "gemapi"\.(\w+) ', ddl, flags=re.M)
    tables.extend(("contour_administratif", "bassin_hydrographique"))
    expected = ", ".join(map(literal, sorted(tables)))
    targets = ", ".join("ONLY gemapi." + identifier(name) for name in tables)
    return trusted_path("gemapi") + f"""
DO $$ BEGIN
    IF (SELECT array_agg(relname::text ORDER BY relname::text COLLATE "C")
        FROM pg_class WHERE relnamespace='gemapi'::regnamespace AND relkind IN ('r','p','f'))
        IS DISTINCT FROM ARRAY[{expected}]
        OR Find_SRID('gemapi','communes','geom') <> 2154
    THEN RAISE EXCEPTION 'Structure incompatible avec la démonstration'; END IF;
END $$;
TRUNCATE {targets} RESTART IDENTITY RESTRICT;
""" + refs + dataset("gemapi")


def restore_media(docker_env, volume, image, source, script):
    # Le programme éphémère ne reçoit aucun .env ni accès réseau. Son seul
    # montage inscriptible est le volume dont la provenance a été vérifiée.
    subprocess.run([
        "docker", "run", "--rm", "--pull=never", "--network=none", "--read-only",
        "--user", "10001:10001", "--entrypoint", "python",
        "--mount", f"type=volume,source={volume},target=/media",
        "--mount", f"type=bind,source={source},target=/mnt/montagny,readonly",
        "--mount", f"type=bind,source={script},target=/mnt/demo-runtime.py,readonly",
        image, "/mnt/demo-runtime.py", "reset-media",
    ], check=True, env=docker_env)
