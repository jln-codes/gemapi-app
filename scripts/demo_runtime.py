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


PHOTO_BYTES_MAX = 8_000_000
PHOTO_COUNT = 36


def photo_files(source):
    files = sorted(source.iterdir())
    if not files or any(
        item.is_symlink() or not item.is_file() or item.suffix != ".jpg" for item in files
    ):
        raise ValueError("Le répertoire des photographies de démonstration est incomplet ou invalide.")
    if sum(item.stat().st_size for item in files) > PHOTO_BYTES_MAX:
        raise ValueError("Le plafond de 8 000 000 octets des JPEG originaux est dépassé.")
    return files


def verified_photos(source):
    """Contrôler le contenu distribuable avant toute restauration de volume."""
    expected = {
        "D01A-erosion-berge-constat.jpg": "e1dcd29481e8e73f9cab89cc633bb5a05d6097995bc48a62a9a8e1e03eb620ed",
        "D01B-erosion-berge-extension.jpg": "801e348c34f10e9820aadf88506ad04a5422852b9cc904f7cd5882936502fc4e",
        "D02A-fissure-longitudinale-constat.jpg": "63193f00c86d02567a9ccfdc94274c18447eecd36a8a7e01e5e77179c5191f20",
        "D02B-fissure-longitudinale-controle.jpg": "4d11ebcbaa0c7c50a6320274f9037b644606f03d6aff2f11bf750fbe3ea69040",
        "D03A-pietinement-talus-constat.jpg": "b05461c9563ad3f1c5aca3b1edccfb85746e90a9075d14f2f6ac164c217862f9",
        "D03B-pietinement-talus-controle.jpg": "417a06f9468afacce65468c41fff88dac3cbad4b9a7f2333be5927dea76c1420",
        "D04A-corps-etranger-crete-constat.jpg": "a69dc6f89488ad3d2dd9f16f2d4729ef613330d9ff199951e94ac88767ba94a8",
        "D04B-corps-etranger-crete-controle.jpg": "b1420d717437602c5294237484ef9dfb2f6eee6c01f9c59b024362e9ed22ca87",
        "D05-affaissement-localise.jpg": "785867736be82884b5effd61d4aadd188a61453687f15c5ef781a62bcb24e6ac",
        "D06-affaissement-crete-repare.jpg": "353889cb1ff9e31480c9142bd7249f16852c3f1284d08bf29d1ea0881be9effc",
        "D07-ravinement-pluie.jpg": "b4a20e634b1fa5f7cc84f3a9a54ba143ee4173b477f9e64697e7d8894b8f2bd6",
        "I01-fauche-digue.jpg": "3f1bc48dac0fe32213e8b970b6cd2a5eaae1bda0b57f09858d5b88b6b399d341",
        "I03-debroussaillage-fourre.jpg": "ca52cb6f72316a39ee23751d3112e80d22b8fd1119b0b421e55735ff9bc031f9",
        "I05-curage-fosse.jpg": "eb4abe183f4545f55757fcb7072d6b4d2a1cd4039772a9040e3833c6fbc93034",
        "I06-retrait-embacle.jpg": "77dcc06814cf6d18e3fc5c376b174fd393c0ccbddb39e7355c2e7b29ce89da87",
        "I08-plantation-berge.jpg": "6a1d7cfb9184d3dd46717b9d7e8032f84099b1730e00db254499de5addd67dda",
        "I09-inventaire-terrain.jpg": "0e08da56db183eae1aeba549656824080cfaa63b42a03da0515076557c238784",
        "P03-bassin-remblai-rc.jpg": "a9f0854703f80787873f65ff5433d94402cdba3dc5d6c9770c96e2d8ea9420b9",
        "P06-seuil-regulation.jpg": "db01b8b0efea9f51134503441f7175a6cfe79f9059905dd6e8e5393cf0d25872",
        "P07-section-stockage-zec.jpg": "1285fb9e052f9432871c451d01acd22446c20838fa16b48feca13728a172f216",
        "P08-roseliere.jpg": "7bfdb141703fb88bd92d42c20ee1172968568f3e2320256e3931ee2b40e8068b",
        "P10-friche-voie-entretien.jpg": "5ef8b9fc120a9fe4ade49893b6aa04276d264e02f5ae9a3ef023796a72202458",
        "P11-parc-arbore-elagage.jpg": "efbb7a5607b95898fc993d9919c3ad211deed1f2155da3734acdbaa90c749de0",
        "P12-escalier-visite.jpg": "d5bba168c7384729ace74cbbd6f5850acfe1fbf1366d9fd789c18d82b2132773",
        "P13-panneau-observation.jpg": "c4dc0957faaba8510cf5b30e91cce3332c2ccbb891614b2e36f2d2bb16ba2f58",
        "P14-echelle-limnimetrique.jpg": "7245620ab5183b580df0496101497ad355c8243f1811bfd0363aaac17e0144d9",
        "P15-vanne-regulation.jpg": "61dcc93b1fc2a5515f64c46ded3236af49f98c047198cc5b5f0d72b79f54b0e9",
        "P16-candelabre-regard.jpg": "8b5bf578c3ce5ebf42a91b63c4362ea29925d3c840ca1cc1d09465bd6ee64fb7",
        "P17-perre-pied-digue.jpg": "b364bfa055117c3eb037cd0a9ec4dc6718cb7824d6cdeb6e84ea7c147ab54a32",
        "P18-enrochement-confortement.jpg": "cd7990c1ea7d5d022ab213510a5c7c9529712d4881252f9dabb9e05aa9ee85cf",
        "P19-gabions-bassin.jpg": "326c0fe98f5621e029f1c10db0cdb3a4da8a6074f8f0310c56673ad9fc786fb8",
        "photo_16x9.jpg": "af43f136aeda644e4acf1c1be48967850f70fec71667029f287b712eeffe0f6d",
        "photo_1x1.jpg": "c5829e110681e383fafe2dfe4cf9e3169afc30680d561d3851fe9de78ed35e3b",
        "photo_3x4.jpg": "8582b54f3a3113d3a9dfb14bcec016f1b53fa391c471834ebb34efde52d1f9ff",
        "photo_4x3.jpg": "58e8d9b0c57b9796c6fcba311844bfb20106ee87bc0499c8b8ea60ee9b4c3f98",
        "photo_9x16.jpg": "6f15a19d0dec1cf479b69378a2a6e9a8e605d6a6df27ec2195353d996399ba85",
    }
    files = photo_files(source)
    if len(files) != PHOTO_COUNT or {item.name for item in files} != expected.keys():
        raise ValueError("Les 36 JPEG originaux qualifiés de Montagny sont requis.")
    for item in files:
        with item.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected[item.name]:
                raise ValueError(f"Photographie de Montagny altérée : {item.name}")
    return files


def photo_plan(source):
    """Associer les clés du scénario aux originaux vérifiés ou à une absence attendue."""
    originals = {item.name: item for item in verified_photos(source)}
    manifest = source.parent / "data/photos_montagny.json"
    if manifest.is_symlink() or not manifest.is_file():
        raise ValueError("Inventaire photographique de Montagny absent ou incompatible.")
    content = manifest.read_bytes()
    if hashlib.sha256(content).hexdigest() != "34de747eaa814d84c9f3d26ce1b8267d0f933bf3f2db3468d03de9c06cab77bf":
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
