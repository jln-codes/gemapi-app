"""Publication des originaux privés et association révisée à une photographie."""

import hashlib
import os
import re
from uuid import UUID

from fastapi import Depends, Request
from fastapi.concurrency import run_in_threadpool

from . import editing, field_scope, photo_records
from .map_reads import fail
from .media_storage import get_media_storage, validate_image

LIMIT = 16 * 1024 * 1024
MANAGED = re.compile(r"^[a-f0-9-]{36}-original-[a-f0-9]{64}\.(jpg|png|webp)$")
FORMATS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def register_media_routes(app, access, write_sql, origin):
    def authorized(db, identifier):
        if not editing.capabilities(db)["photos"]["edition"]:
            fail(403, "Écriture de photographie non autorisée.")
        photo_records.require_access(db, identifier, "UPDATE")

    def associate(request, identifier, reference, intent, publish=None):
        context = request.headers.get("x-gemapi-saisie")
        if context not in (None, "bureau", "terrain"):
            fail(422, "Contexte photographique invalide.")
        review = request.headers.get("x-gemapi-reverifier")
        if review not in (None, "1"):
            fail(422, "Choix de vérification invalide.")
        if context or review:
            intent.update(contexte=context, reverifier=review)

        def write(db):
            authorized(db, identifier)

            def apply():
                state = editing.snapshot(db, "photos", identifier, lock=True)
                editing.require_revision(request.headers.get("if-match"), state)
                if publish:
                    publish()
                changed = db.db.execute(f"""UPDATE {db.schema}.photos
                    SET storage_key=%s, valid=CASE WHEN %s AND storage_key IS DISTINCT FROM %s
                    THEN false ELSE valid END WHERE id=%s RETURNING id""",
                    (reference, context == "terrain" or review == "1", reference, identifier)).fetchone()
                if not changed:
                    fail(403, "Association photographique non autorisée.")
                return {**editing.snapshot(db, "photos", identifier), "contexte": context}

            return field_scope.with_receipt(db, request, "photos", identifier, intent, apply)

        return write_sql(request, write)

    @app.put("/api/edition/photos/{id}/medias/original", dependencies=[Depends(origin)])
    async def edition_media(request: Request, id: UUID):
        def preflight():
            with access(request, True) as db:
                authorized(db, id)
                if not request.headers.get("operation-id"):
                    editing.require_revision(request.headers.get("if-match"), editing.snapshot(db, "photos", id))

        await run_in_threadpool(preflight)
        media_type = request.headers.get("content-type", "").lower()
        expected = request.headers.get("x-content-sha256", "")
        if media_type not in FORMATS or not re.fullmatch("[a-f0-9]{64}", expected):
            fail(422, "Original JPEG, PNG ou WebP avec empreinte SHA-256 attendu.")
        storage = get_media_storage()
        name = f"{id}-original-{expected}.{FORMATS[media_type]}"
        try:
            with storage.incoming(named=True) as (stream, temporary):
                size = 0
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > LIMIT:
                        fail(413, "Photographie limitée à 16 Mio.")
                    await run_in_threadpool(stream.write, chunk)
                await run_in_threadpool(validate_image, stream, name, media_type, expected)

                def publish():
                    stream.flush()
                    os.fsync(stream.fileno())
                    directory = storage._dir("photos")
                    dest = directory / name
                    try:
                        os.link(temporary, dest)
                    except FileExistsError:
                        from gemapi.media_ingestion import open_private_file

                        with os.fdopen(open_private_file(dest), "rb") as existing:
                            if hashlib.file_digest(existing, "sha256").hexdigest() != expected:
                                fail(409, "Un original différent occupe cet emplacement.")
                    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
                    try:
                        os.fsync(fd)
                    finally:
                        os.close(fd)

                intent = {"media": "original", "sha256": expected, "format": media_type, "taille": size}
                return await run_in_threadpool(associate, request, id, "photos/" + name, intent, publish)
        except OSError:
            fail(503, "Le stockage photographique est indisponible.")

    @app.delete("/api/edition/photos/{id}/medias/original", dependencies=[Depends(origin)])
    def edition_detacher_media(request: Request, id: UUID):
        return associate(request, id, None, {"media": "original", "detacher": True})
