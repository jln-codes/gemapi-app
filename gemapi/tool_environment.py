"""Explicit environment-file input for one-shot tools, never for HTTP services."""

import os
from pathlib import Path

from dotenv.main import DotEnv


def load_tool_environment(path: Path) -> None:
    """Load only a requested file, preserving exported values and interpolation.

    PYTHON_DOTENV_DISABLED disables automatic discovery in services/tests. It
    does not cancel this explicit tool input. No default path is discovered.
    """
    if not path.is_file():
        raise ValueError("Fichier de configuration explicite absent ou inaccessible.")
    try:
        values = DotEnv(path, override=False, encoding="utf-8").dict()
    except (OSError, UnicodeError):
        raise ValueError("Fichier de configuration explicite illisible.") from None
    for name, value in values.items():
        if value is not None:
            os.environ.setdefault(name, value)
