"""Seules les copies éphémères préparées pour le worker PDF sont lisibles."""

import os
from pathlib import Path
import re


def resolve_photo(reference):
    root = os.environ.get("GEMAPI_PDF_PHOTOS")
    name = str(reference or "")
    if not root or not re.fullmatch(r"[a-f0-9]{32}\.(?:jpg|jpeg|png|webp)", name):
        return None
    folder = Path(root)
    if not folder.is_absolute():
        return None
    try:
        candidate = folder / name
        return candidate if candidate.is_file() and not candidate.is_symlink() else None
    except OSError:
        return None
