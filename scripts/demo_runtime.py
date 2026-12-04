"""Vérifications de la démo depuis l’image, puis depuis le client HTTP."""
from http.client import HTTPException
from http.cookiejar import CookieJar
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


def install_photos(source, destination, *, seed):
    if destination.is_symlink() or (destination.exists() and not destination.is_dir()):
        raise ValueError("Le volume contient un répertoire photos incompatible.")

    def matches(original, copy):
        return not copy.is_symlink() and copy.is_file() and original.read_bytes() == copy.read_bytes()

    missing = []
    for original in photo_files(source):
        copy = destination / original.name
        if not copy.exists() and not copy.is_symlink():
            missing.append(original)
        elif not matches(original, copy):
            raise ValueError(f"Photographie différente dans le volume : {original.name}")
    if missing and not seed:
        raise ValueError(f"{len(missing)} photographies de démonstration manquent dans le volume.")
    if missing:
        destination.mkdir(mode=0o700, exist_ok=True)
    for original in missing:
        copy = destination / original.name
        with original.open("rb") as image, NamedTemporaryFile(dir=destination) as temporary:
            shutil.copyfileobj(image, temporary)
            temporary.flush()
            os.fsync(temporary.fileno())
            try:
                os.link(temporary.name, copy)
            except FileExistsError:
                if not matches(original, copy):
                    raise ValueError(f"Photographie différente dans le volume : {original.name}")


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
        source = Path("/mnt/montagny")
        sample_ids = connection.execute(
            f"SELECT id FROM {quote_identifier(schema)}.photos WHERE storage_key = %s ORDER BY id LIMIT 1",
            ("photos/" + photo_files(source)[0].name,),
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


if __name__ == "__main__":
    if sys.argv[1:] == ["reset-media"]:
        source, destination = Path("/mnt/montagny"), Path("/media")
        if not any(line.split()[4] == str(destination) for line in Path("/proc/self/mountinfo").read_text().splitlines()):
            sys.exit("Volume média dédié absent.")
        photo_files(source)
        for item in destination.iterdir():
            if item.is_symlink() or not item.is_dir():
                item.unlink()
            else:
                shutil.rmtree(item)
        install_photos(source, destination / "photos", seed=True)
        sys.exit(0)
    seed, marker, patrimoine = sys.argv[1:]
    try:
        check_container(marker, patrimoine, seed=seed == "seed")
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))
    except Exception as exc:
        sys.exit(f"Connexion PostgreSQL depuis Docker refusée ({type(exc).__name__}). "
                 "Vérifier TCP, certificat verify-full, HBA SCRAM et droits.")
