"""Vérifications de la démo depuis l’image, puis depuis le client HTTP."""
from http.client import HTTPException
from http.cookiejar import CookieJar
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import NamedTemporaryFile
import time
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener


def photo_files(source):
    files = sorted(source.iterdir())
    if not files or any(
        item.is_symlink() or not item.is_file() or item.suffix != ".jpg" for item in files
    ):
        raise ValueError("Le répertoire des photographies de démonstration est incomplet ou invalide.")
    return files


def verified_photos(source):
    """Contrôler le contenu distribuable avant toute restauration de volume."""
    expected = {
        "photo_16x9.jpg": "eed126c8a7052c8a0360732753bd1898d819435fe03101406aae07a39724245e",
        "photo_1x1.jpg": "5aa47d7a987a573150091288ae4888cee8bfdbdda6c51151b0332aa6d80912bf",
        "photo_3x4.jpg": "6eac21f17c62b9e42a0a172ce25c3ac1b7ed1e9dbd43dc24bc7de7c0235a50ae",
        "photo_4x3.jpg": "999b2b893621219db51c5192fd43a13404d28a13cd5282a7c67b6bd17826032a",
        "photo_9x16.jpg": "1e6269eee44a96b5bf7dbc5ee2fb2585c0863bdefa883d0634ad0c5f3e421938",
    }
    files = photo_files(source)
    if {item.name for item in files} != expected.keys():
        raise ValueError("Les cinq JPEG originaux de Montagny 901 sont requis.")
    for item in files:
        with item.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected[item.name]:
                raise ValueError(f"Photographie de Montagny altérée : {item.name}")
    return files


def photo_plan(source):
    """Associer les 110 clés du scénario aux cinq sources vérifiées ou à une absence attendue."""
    originals = {item.name: item for item in verified_photos(source)}
    manifest = source.parent / "data/photos_montagny.json"
    if manifest.is_symlink() or not manifest.is_file():
        raise ValueError("Inventaire photographique de Montagny absent ou incompatible.")
    content = manifest.read_bytes()
    if hashlib.sha256(content).hexdigest() != "42c19961644494969d19a3f697d38f0962701caa4cb5ce9c1f3966d47bc8a444":
        raise ValueError("Inventaire photographique de Montagny altéré.")
    return {key: originals[name] if name else None for key, name in json.loads(content).items()}


def install_photos(source, destination, *, seed):
    plan = photo_plan(source)
    if destination.is_symlink() or (destination.exists() and not destination.is_dir()):
        raise ValueError("Le volume contient un répertoire photos incompatible.")

    def matches(original, copy):
        return (not copy.is_symlink() and copy.is_file() and copy.stat().st_nlink == 1
                and original.read_bytes() == copy.read_bytes())

    missing = []
    for key, original in plan.items():
        copy = destination / Path(key).name
        exists = copy.exists() or copy.is_symlink()
        if original is None:
            if exists:
                raise ValueError(f"Le volume contient une photographie attendue absente : {copy.name}")
        elif not exists:
            missing.append((original, copy))
        elif not matches(original, copy):
            raise ValueError(f"Photographie différente ou liée dans le volume : {copy.name}")
    if missing and not seed:
        raise ValueError(f"{len(missing)} photographies de démonstration manquent dans le volume.")
    if missing:
        destination.mkdir(mode=0o700, exist_ok=True)
    for original, copy in missing:
        # Chaque fiche reçoit son propre inode. Le lien du temporaire publie sans
        # écraser une publication concurrente, puis sa fermeture retire ce lien.
        with original.open("rb") as image, NamedTemporaryFile(dir=destination) as temporary:
            shutil.copyfileobj(image, temporary)
            temporary.flush()
            os.fsync(temporary.fileno())
            try:
                os.link(temporary.name, copy)
            except FileExistsError:
                if not matches(original, copy):
                    raise ValueError(f"Photographie différente ou liée dans le volume : {copy.name}")


def check_container(marker, patrimoine, *, seed):
    from gemapi_webapp.database import quote_identifier
    from gemapi_webapp.session_database import open_individual

    login, password = (os.environ[key] for key in ("AUTH_DEMO_LOGIN", "AUTH_DEMO_PASSWORD"))
    connection, schema = open_individual(login, password, 60)
    with connection:
        comment, secure, unix = connection.execute("""
            SELECT shobj_description(oid, 'pg_database'),
                   (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()), inet_client_addr() IS NULL
            FROM pg_database WHERE datname=current_database()
        """).fetchone()
        if comment != marker or not (unix if "host=/run/gemapi-pg " in os.environ["DATABASE_URL"] else secure):
            raise ValueError("L’endpoint Docker ne désigne pas la base et le transport de cette installation.")
        can_manage = connection.execute("""
            SELECT pg_has_role(current_user, %s, 'USAGE')
               AND bool_and(has_table_privilege(%s, privilege))
              FROM unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p(privilege)
        """, (patrimoine, f"{quote_identifier(schema)}.systemes")).fetchone()[0]
        if not can_manage:
            raise ValueError("Le compte de démonstration doit disposer du profil Gestion du patrimoine.")
        source = Path("/mnt/montagny/photos")
        sample_ids = connection.execute(
            f"SELECT id FROM {quote_identifier(schema)}.photos WHERE storage_key = %s ORDER BY id LIMIT 1",
            (next(key for key, original in photo_plan(source).items() if original),),
        ).fetchall()
        if not sample_ids:
            raise ValueError("La photographie témoin manque dans la base de démonstration.")
    install_photos(source, Path(os.environ["MEDIA_ROOT"]) / "photos", seed=seed)
    print(sample_ids[0][0])


def verify_http(origin, credentials, sample_id):
    cookies = CookieJar()
    opener = build_opener(ProxyHandler({}), HTTPCookieProcessor(cookies))
    headers = {"Origin": origin, "X-Gemapi-CSRF": "1"}

    def request(path, body=None):
        data = None if body is None else json.dumps(body).encode()
        return opener.open(Request(
            origin + path, data=data, headers={**headers, "Content-Type": "application/json"}
        ), timeout=10)

    https = origin.startswith("https://")
    deadline = time.monotonic() + (240 if https else 45)
    while True:
        try:
            with request("/api/health") as response:
                if json.load(response) == {"status": "ok"}:
                    break
        except (OSError, HTTPException, json.JSONDecodeError):
            pass
        if time.monotonic() >= deadline:
            raise ValueError(f"Le proxy ou la webapp reste indisponible sur {origin}.")
        time.sleep(1)
    context = None
    try:
        with request("/api/auth/demo", {}) as response:
            if response.headers.get("Cache-Control") != "no-store" or json.load(response) != credentials:
                raise ValueError("Préremplissage absent ou incohérent. Vérifier l’admission PostgreSQL.")
        with request("/api/auth/login", credentials) as response:
            identity = json.load(response)
        context = identity["context"]
        if https and not any(
            cookie.name == "__Host-gemapi_session" and cookie.secure and cookie.path == "/"
            and not cookie.domain_specified and cookie.has_nonstandard_attr("HttpOnly")
            and cookie.get_nonstandard_attr("SameSite", "").lower() == "strict"
            for cookie in cookies
        ):
            raise ValueError("Le cookie de session HTTPS ne présente pas les protections attendues.")
        if identity["login"] != credentials["login"]:
            raise ValueError("L’identité de la session web est inattendue.")
        headers["X-Gemapi-Context"] = context
        with request("/api/systemes-endiguement") as response:
            if not json.load(response).get("systemes"):
                raise ValueError("Carte ne renvoie aucun système d’endiguement.")
        with request(f"/api/photos/{sample_id}/content") as response:
            if response.headers.get_content_type() != "image/jpeg" or response.read(2) != b"\xff\xd8":
                raise ValueError("La photographie témoin n’est pas servie en JPEG par l’application.")
    except HTTPError as exc:
        raise ValueError(f"La vérification HTTP a échoué ({exc.code}, {exc.url}).") from None
    finally:
        if context:
            failed = sys.exception() is not None
            try:
                with request("/api/auth/logout", {}):
                    pass
            except (OSError, HTTPException):
                if not failed:
                    raise


def is_mounted(destination):
    return any(line.split()[4] == str(destination) for line in Path("/proc/self/mountinfo").read_text().splitlines())


def reset_media(source, destination):
    if destination.is_symlink() or not is_mounted(destination):
        raise ValueError("Volume média dédié absent.")
    photo_plan(source)
    for item in destination.iterdir():
        if item.is_symlink() or not item.is_dir():
            item.unlink()
        else:
            shutil.rmtree(item)
    install_photos(source, destination / "photos", seed=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["reset-media"]:
        try:
            reset_media(Path("/mnt/montagny/photos"), Path("/media"))
        except (OSError, ValueError) as error:
            sys.exit(str(error))
        sys.exit(0)
    seed, marker, patrimoine = sys.argv[1:]
    try:
        check_container(marker, patrimoine, seed=seed == "seed")
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))
    except Exception as exc:
        sys.exit(f"Connexion PostgreSQL depuis Docker refusée ({type(exc).__name__}). "
                 "Vérifier TCP, certificat verify-full, HBA SCRAM et droits.")
