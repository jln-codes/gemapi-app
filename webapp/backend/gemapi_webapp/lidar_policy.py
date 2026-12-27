"""Paramètre commun aux couvertures LiDAR et cartographiques de haute précision."""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import tempfile
from threading import RLock

from fastapi import HTTPException

from .rain_cache import RainCache

DEFAULT_BUFFER_M = 25
FIRST_POLICY_VERSION = 3
_lock = RLock()


def valid_radius(radius):
    return type(radius) in (int, float) and 0 <= radius <= 100 and math.isfinite(radius)


def _path():
    root = RainCache().root.absolute()
    path = root / "lidar-policy.json"
    if any(part.is_symlink() for part in (path, root, *root.parents)):
        raise OSError("Emplacement de configuration invalide.")
    return path


def policy():
    """Lire la valeur persistante, avec un défaut unique lors d'une installation neuve."""
    with _lock:
        try:
            with _path().open("rb") as stream:
                raw = stream.read(4097)
            if len(raw) > 4096:
                raise ValueError("Configuration trop volumineuse.")
            result = json.loads(raw)
            if (result["contract_version"] != 1
                    or type(result["policy_version"]) is not int
                    or not FIRST_POLICY_VERSION <= result["policy_version"] < 2**53-1
                    or not valid_radius(result["buffer_m"])):
                raise ValueError("Configuration incompatible.")
            return {key: result[key] for key in ("contract_version", "policy_version", "buffer_m")}
        except FileNotFoundError:
            return {"contract_version": 1, "policy_version": FIRST_POLICY_VERSION, "buffer_m": DEFAULT_BUFFER_M}
        except (OSError, ValueError, KeyError, TypeError):
            raise HTTPException(503, "Configuration du tampon LiDAR indisponible.") from None


def set_buffer(radius):
    if not valid_radius(radius):
        raise HTTPException(422, "Le tampon doit être compris entre 0 et 100 mètres.")
    with _lock:
        current = policy()
        if current["buffer_m"] == radius:
            return current
        result = {**current, "buffer_m": radius, "policy_version": current["policy_version"] + 1}
        try:
            path = _path()
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            fd, temporary = tempfile.mkstemp(prefix=".lidar-policy-", dir=path.parent)
            try:
                with os.fdopen(fd, "w") as stream:
                    json.dump(result, stream)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, path)
            finally:
                Path(temporary).unlink(missing_ok=True)
        except OSError:
            raise HTTPException(503, "Enregistrement du tampon indisponible.") from None
        return result
