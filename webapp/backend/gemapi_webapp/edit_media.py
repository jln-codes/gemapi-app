"""Publication privée des originaux v0.8.0, lisibles avec les chemins relatifs du QGZ."""

import hashlib
import os
import re
from uuid import UUID

from fastapi import Depends, Request
from fastapi.concurrency import run_in_threadpool

from . import editing
from .map_reads import fail
from .media_storage import get_media_storage, validate_image

LIMIT = 16 * 1024 * 1024
MANAGED = re.compile(r"^[a-f0-9-]{36}-(original|photo_[12])-[a-f0-9]{64}\.(jpg|png|webp)$")
MEDIA_FIELDS = {
    "photos": {"original": "storage_key"},
    "prestations": {"photo_1": "photo_1", "photo_2": "photo_2"},
}
FORMATS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def register_media_routes(app, access, origin):
    def target(family, slot):
        field = MEDIA_FIELDS.get(family, {}).get(slot)
        if not field:
            fail(404, "Emplacement photographique inconnu.")
        return field

    def check(db, family, identifier, revision, lock):
        if not editing.capabilities(db)[family]["edition"]:
            fail(403, "Écriture de photographie non autorisée.")
        editing.require_revision(revision, editing.snapshot(db, family, identifier, lock))

    def attach(request, family, identifier, field, reference):
        with access(request) as db:
            check(db, family, identifier, request.headers.get("if-match"), True)
            db.db.execute(f"UPDATE {db.schema}.{family} SET {field}=%s WHERE id=%s", (reference, identifier))
            return editing.snapshot(db, family, identifier)

    @app.put("/api/edition/{famille}/{id}/medias/{slot}", dependencies=[Depends(origin)])
    async def edition_media(request: Request, famille: str, id: UUID, slot: str):
        field = target(famille, slot)

        def preflight():
            with access(request, True) as db:
                check(db, famille, id, request.headers.get("if-match"), False)

        await run_in_threadpool(preflight)
        media_type = request.headers.get("content-type", "").lower()
        expected = request.headers.get("x-content-sha256", "")
        if media_type not in FORMATS or not re.fullmatch("[a-f0-9]{64}", expected):
            fail(422, "Original JPEG, PNG ou WebP avec empreinte SHA-256 attendu.")
        storage = get_media_storage()
        name = f"{id}-{slot}-{expected}.{FORMATS[media_type]}"
        try:
            with storage.incoming(named=True) as (stream, temporary):
                size = 0
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > LIMIT:
                        fail(413, "Photographie limitée à 16 Mio.")
                    await run_in_threadpool(stream.write, chunk)

                def publish():
                    validate_image(stream, name, media_type, expected)
                    stream.flush()
                    os.fsync(stream.fileno())
                    directory = storage._dir("photos")
                    dest = directory / name
                    # Publication complète et immuable. Une reprise peut retrouver le même original.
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

                await run_in_threadpool(publish)
            return await run_in_threadpool(attach, request, famille, id, field, "photos/" + name)
        except OSError:
            fail(503, "Le stockage photographique est indisponible.")

    @app.delete("/api/edition/{famille}/{id}/medias/{slot}", dependencies=[Depends(origin)])
    def edition_detacher_media(request: Request, famille: str, id: UUID, slot: str):
        return attach(request, famille, id, target(famille, slot), None)
