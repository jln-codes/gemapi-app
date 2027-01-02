"""Lecture et écriture privées réutilisables ; politique de récupération de la démonstration."""
import os
from pathlib import Path
import re
import stat
from tempfile import NamedTemporaryFile


# Valeurs neutres acceptées avant la première installation. Une destination,
# une identité ou un secret déjà attribués ne sont jamais repris d'un autre site.
INITIAL = {
    "COMPOSE_FILE": "", "COMPOSE_PROJECT_NAME": "", "GEMAPI_PG_SOCKET": "", "GEMAPI_TLS_PROJECT": "",
    "GEMAPI_PORT": "8080", "AUTH_ORIGIN": "", "DATABASE_URL": "",
    "DATABASE_SCHEMA": "gemapi", "AUTH_READER_GROUP": "milieux_consultation",
    "AUTH_DEPLOYMENT": "", "AUTH_DEMO_PREFILL": "0", "AUTH_DEMO_LOGIN": "",
    "AUTH_DEMO_PASSWORD": "", "FIELD_INSTANCE_ID": "", "FIELD_DATA_EPOCH": "",
}
EMPTY_ONLY = {"DATABASE_READONLY_URL", "DATABASE_AI_READONLY_URL"}

# Une affectation littérale par ligne. Les lignes opérateur sont remises telles
# quelles à Compose. Le pilote ne développe ni variables ni commandes shell.
ASSIGNMENT = re.compile(
    r"""[ \t]*(?P<key>[A-Z][A-Z_0-9]*)[ \t]*=[ \t]*"""
    r"""(?P<literal>'(?P<single>(?:\\.|[^'\\])*)'|"(?P<double>(?:\\.|[^"\\])*)"|(?P<bare>[^'"\\]*?))"""
    r"""(?:[ \t]+\#.*)?[ \t]*"""
)


def read_private(path):
    if not os.path.lexists(path):
        return None
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.getuid():
        raise ValueError(f"{path.name} doit être un fichier ordinaire personnel sans lien.")
    try:
        return path.read_bytes().decode("utf-8")
    except UnicodeError:
        raise ValueError(f"{path.name} doit utiliser UTF-8.") from None


PROVIDERS = {
    "MISTRAL_API_KEY", "RADAR_API_KEY", "AROME_API_KEY", "ARPEGE_API_KEY",
    "LEGIFRANCE_ENV", "LEGIFRANCE_CLIENT_ID", "LEGIFRANCE_CLIENT_SECRET", "INFOCLIMAT_API_KEY",
}


# Préférences d’exploitation indépendantes de la destination et des identités.
RECOVERABLE = PROVIDERS | {
    "HYDROMETEO_SOURCES",
    "HYDROMETEO_MODEL_RPM",
    "HYDROMETEO_BUDGET_MB",
    "HYDROMETEO_RESERVE_MB",
    "HYDROMETEO_AROME_SECONDS",
    "HYDROMETEO_ARPEGE_SECONDS",
    "HYDROMETEO_RADAR_SECONDS",
    "HYDROMETEO_HUBEAU_SECONDS",
    "HYDROMETEO_VIGICRUES_SECONDS",
    "HYDROMETEO_INFOCLIMAT_SECONDS",

    "INFOCLIMAT_MARGIN_KM", "INFOCLIMAT_BATCH_SIZE", "INFOCLIMAT_LICENSES",
    "AUTH_MAX_SESSIONS", "AUTH_TECHNICAL_RESERVE", "AUTH_CONNECTION_BUDGET", "AUTH_PER_ACCOUNT",
    "AUTH_MAX_HANDSHAKES", "AUTH_IDLE_SECONDS", "AUTH_ABSOLUTE_SECONDS", "AUTH_ATTEMPTS_PER_MINUTE",
    "AUTH_GLOBAL_ATTEMPTS_PER_MINUTE", "AUTH_DEMO_PER_ACCOUNT", "BASEMAP_CACHE_GENERATION",
    "LIDAR_PROTOTYPE_ENABLED", "GEMAPI_ENVIRONMENT",
}


def assignments(content, allowed=None, *, literal_keys=None):
    """Lire les affectations selon les noms admis par l’appelant, sans exécution."""
    values = {}
    lines = {}
    for index, line in enumerate(content.replace("\r\n", "\n").split("\n")):
        if any(ord(char) < 32 and char != "\t" for char in line):
            raise ValueError(f"Caractère de contrôle interdit dans .env à la ligne {index + 1}.")
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = ASSIGNMENT.fullmatch(line)
        if not match:
            raise ValueError(f"Syntaxe .env incompatible à la ligne {index + 1}. Utiliser une valeur littérale sur une ligne.")
        key = match["key"]
        value = next(match[k] for k in ("single", "double", "bare") if match[k] is not None)
        literal_required = literal_keys is None or key in literal_keys
        if literal_required and match["single"] is None and ("$" in value or "\\" in value):
            raise ValueError(f"{key} doit être littéral à la ligne {index + 1}. Utiliser des apostrophes.")
        if allowed is not None and key not in allowed:
            raise ValueError(f"Paramètre .env inconnu à la ligne {index + 1} ({key}).")
        if key in values:
            raise ValueError(f"Paramètre .env répété à la ligne {index + 1} ({key}).")
        values[key] = value
        lines[index] = key
    return values, lines


def configuration(root, path, expected=None):
    """Renvoie le texte initial et les lignes utilisateur, ou refuse avant toute opération."""
    template = (root / ".env.example").read_text()
    original = read_private(path)
    source = template if original is None else original
    allowed = set(re.findall(r"(?m)^([A-Z][A-Z_0-9]*)=", template)) | INITIAL.keys()
    values, lines = assignments(source, allowed | {"GEMAPI_LOCAL_POSTGRES_PASSWORD"})
    if "GEMAPI_LOCAL_POSTGRES_PASSWORD" in values:
        raise ValueError("GEMAPI_LOCAL_POSTGRES_PASSWORD appartient à une ancienne installation. Utiliser --recover-env.")
    if expected is not None and original is None:
        raise ValueError(f"{path.name} manque à l’installation enregistrée. Restaurer la configuration privée.")
    for key in EMPTY_ONLY:
        if values.get(key):
            raise ValueError(f"{key} doit rester vide dans cette installation de démonstration.")
    if values.get("GEMAPI_ENVIRONMENT", "").lower() == "production":
        raise ValueError("GEMAPI_ENVIRONMENT désigne une installation de production.")
    for key, neutral in INITIAL.items():
        if expected is None:
            if values.get(key, "") not in ("", neutral):
                raise ValueError(f"{key} est incompatible avec une nouvelle installation de démonstration. Fichier conservé.")
        elif values.get(key) != expected.get(key):
            raise ValueError(f"{key} diffère de la configuration technique enregistrée. Fichier conservé.")
    return original, source, lines


def rendered(source, lines, literals, remove=()):
    """Remplacer uniquement la valeur ; garder les commentaires, l’ordre et la mise en forme."""
    pending = literals.copy()
    result = []
    for index, original in enumerate(source.splitlines(keepends=True)):
        line = original.rstrip("\r\n")
        key = lines.get(index)
        if key in pending:
            start, end = ASSIGNMENT.fullmatch(line).span("literal")
            original = original[:start] + pending.pop(key) + original[end:]
        elif key in remove:
            continue
        result.append(original)
    if pending:
        newline = "\r\n" if "\r\n" in source else "\n"
        if result and not result[-1].endswith("\n"):
            result.append(newline)
        result.extend(f"{key}={literal}{newline}" for key, literal in pending.items())
    return "".join(result)


def write_configuration(path, original, source, lines, config):
    defaults, _ = assignments((path.parent / ".env.example").read_text())
    present = set(lines.values())
    literals = {k: v for k, v in defaults.items() if k not in present and k not in INITIAL}
    literals.update({key: f"'{value}'" for key, value in config.items()})
    content = rendered(source, lines, literals, remove=INITIAL.keys() - config.keys())
    replace_private(path, original, content, staging=path.parent / ".gemapi-demo")


def replace_private(path, original, content, *, staging):
    # Ne pas écraser une édition effectuée pendant la préparation de PostgreSQL.
    with NamedTemporaryFile(dir=staging, delete=False) as out:
        temporary = Path(out.name)
        try:
            out.write(content.encode())
            out.flush()
            os.fsync(out.fileno())
            if original is None:
                os.link(temporary, path)
            else:
                if read_private(path) != original:
                    raise ValueError(f"{path.name} modifié pendant la préparation. Relancer l’installation.")
                os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def recovery_plan(root, source):
    """Préparer le nouveau texte sans toucher aux fichiers ni interpréter le donneur."""
    target = root / ".env"
    legacy = read_private(source)
    if legacy is None:
        raise ValueError("Le fichier source de récupération est absent.")
    values, lines = assignments(legacy, literal_keys=RECOVERABLE | {"AUTH_DEPLOYMENT", "GEMAPI_ENVIRONMENT", "COMPOSE_FILE"})
    in_place = source.resolve() == target.resolve()
    original = legacy if in_place else read_private(target)
    example = (root / ".env.example").read_text()
    defaults, positions = assignments(example, None)
    if in_place:
        mode = values.get("AUTH_DEPLOYMENT", "").strip().lower()
        demo = mode == "demo" or ".gemapi-demo/compose.yaml" in values.get("COMPOSE_FILE", "").split(":")
        if mode not in ("", "demo") or values.get("GEMAPI_ENVIRONMENT", "").strip().lower() == "production":
            raise ValueError("Configuration de production ou de déploiement inconnu. Utiliser un clone distinct.")
        if not demo:
            configuration(root, target)  # Seul un fichier initial ordinaire est admissible sans marqueur de démo.
    elif original is not None:
        configuration(root, target)
        current, _ = assignments(original, defaults.keys() | INITIAL.keys())
        if any(value != defaults.get(key, "") for key, value in current.items()):
            raise ValueError("Le .env de destination contient déjà des réglages personnels. Utiliser un clone distinct.")

    if in_place and values.keys() <= defaults.keys() | INITIAL.keys():
        # Fichier de la génération actuelle : conserver la disposition de l’opérateur.
        reset = {key: value for key, value in defaults.items() if key not in RECOVERABLE or key not in values}
        return legacy, original, rendered(legacy, lines, reset, remove=INITIAL.keys() - defaults.keys())

    replacements = {}
    source_lines = legacy.replace("\r\n", "\n").split("\n")
    for index, key in lines.items():
        if key in RECOVERABLE and values[key]:
            if key == "GEMAPI_ENVIRONMENT" and values[key].strip().lower() == "production":
                continue
            replacements[key] = ASSIGNMENT.fullmatch(source_lines[index])["literal"]
    if not replacements:
        raise ValueError("Aucun paramètre utilisateur reconnu et renseigné dans la source.")
    return legacy, original, rendered(example, positions, replacements)
