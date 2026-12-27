"""FastAPI and PostgreSQL adapters for the reusable media ingestion core."""
from __future__ import annotations

import os

from fastapi import HTTPException
from .resources import frontend_directory

from gemapi import media_ingestion as core
from gemapi.media_ingestion import (
    MediaError,
    MediaPublicationError,
    MediaStorage,
    MediaValidationError,
)


def fail(status, code, message):
    raise HTTPException(status, {"code": code, "message": message})


_VALIDATION_HTTP_STATUS = {
    "file-name-invalid": 422,
    "file-empty": 422,
    "file-too-large": 413,
    "file-hash-mismatch": 422,
    "file-type-forbidden": 415,
    "file-dimensions": 413,
    "file-type-mismatch": 415,
    "file-invalid": 415,
}


def _raise_http_media_error(error: MediaError) -> None:
    if isinstance(error, MediaValidationError):
        status = _VALIDATION_HTTP_STATUS[error.code]
    elif isinstance(error, MediaPublicationError):
        status = 409
    else:  # Scope errors are handled explicitly by their calling endpoint.
        status = 503
    fail(status, error.code, error.message)


def validate_image(stream, filename, content_type, expected_hash):
    """HTTP-compatible adapter preserving the established error responses."""
    try:
        return core.validate_image(stream, filename, content_type, expected_hash)
    except MediaValidationError as error:
        _raise_http_media_error(error)


class FilesystemMediaStorage(core.FilesystemMediaStorage):
    """Web adapter: forbid public roots and translate upload collisions to HTTP."""

    def __init__(self, root, *, business_database_id=None, media_namespace=None):
        frontend = frontend_directory()
        super().__init__(
            root,
            business_database_id=business_database_id,
            media_namespace=media_namespace,
            forbidden_roots=(frontend,),
        )

    def prepare(self, stream, photo_id, observation_id, filename, variant):
        try:
            return super().prepare(
                stream, photo_id, observation_id, filename, variant
            )
        except MediaPublicationError as error:
            _raise_http_media_error(error)


def get_media_storage(required=True) -> MediaStorage | None:
    """Resolve an authorized web target; there is no implicit legacy fallback."""
    root = os.getenv("MEDIA_ROOT")
    backend = os.getenv("MEDIA_BACKEND", "disabled")
    if backend == "disabled" or not root:
        if required:
            fail(503, "media-unconfigured", "Le stockage des photos n’est pas configuré.")
        return None
    if backend != "filesystem":
        fail(
            503,
            "media-backend-unavailable",
            "Le backend média configuré n’est pas disponible.",
        )
    try:
        return FilesystemMediaStorage(root)
    except (OSError, ValueError):
        fail(
            503,
            "media-configuration-invalid",
            "La configuration du stockage privé est invalide.",
        )
