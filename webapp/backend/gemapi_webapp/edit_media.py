"""Publication des originaux privés et association révisée à une photographie."""

import hashlib
import os
import re
from uuid import UUID, uuid5

from fastapi import Depends, Request
from fastapi.concurrency import run_in_threadpool

from . import editing, field_scope, photo_records
from .heritage import MANAGEMENT_PARENTS
from .map_reads import fail
from .media_storage import get_media_storage, validate_image

LIMIT = 16 * 1024 * 1024
MANAGED = re.compile(r"^[a-f0-9-]{36}\.(jpg|png|webp)$")
FORMATS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def media_branch(db, fields):
    """Les parents exclusifs issus du catalogue déterminent le chemin à l’acquisition."""
    family = "photos"
    parts = []
    while True:
        links = [(table, UUID(str(fields[key]))) for key, table in MANAGEMENT_PARENTS[family].items()
                 if fields.get(key)]
        if len(links) != 1:
            fail(409, "Filiation photographique incomplète.")
        family, identifier = links[0]
        if family not in {"observations", "prestations", "desordres"}:
            parts[0:0] = [family, str(identifier)]
        if family in {"digues", "ah", "milieux_naturels", "cours_eau"}:
            return parts
        keys = ",".join(MANAGEMENT_PARENTS[family])
        rows = db.rows(f"SELECT {keys} FROM {db.schema}.{family} WHERE id=%s", (identifier,))
        if not rows:
            fail(409, "Rattachement photographique introuvable.")
        fields = rows[0]


def publish_original(storage, parts, temporary, name, expected):
    flags = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
    fd = os.open(storage._dir("medias"), flags)
    try:
        for part in parts:
            try:
                os.mkdir(part, mode=0o700, dir_fd=fd)
                os.fsync(fd)
            except FileExistsError:
                pass
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        try:
            os.link(temporary, name, dst_dir_fd=fd)
        except FileExistsError:
            with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), "rb") as existing:
                if hashlib.file_digest(existing, "sha256").hexdigest() != expected:
                    fail(409, "Un original différent occupe cet emplacement.")
        os.fsync(fd)
    finally:
        os.close(fd)
    return "/".join(["medias", *parts, name])


def register_media_routes(app, access, write_sql, origin):
    def authorized(db, identifier):
        if not editing.capabilities(db)["photos"]["edition"]:
            fail(403, "Écriture de photographie non autorisée.")
        photo_records.require_access(db, identifier, "UPDATE")

    def media_intent(request, intent):
        context = request.headers.get("x-gemapi-saisie")
        if context not in (None, "bureau", "terrain"):
            fail(422, "Contexte photographique invalide.")
        review = request.headers.get("x-gemapi-reverifier")
        if review not in (None, "1"):
            fail(422, "Choix de vérification invalide.")
        if context or review:
            intent.update(contexte=context, reverifier=review)
        return context, review

    def associate(request, identifier, intent, publish=None):
        context, review = media_intent(request, intent)

        def write(db):
            authorized(db, identifier)

            def apply():
                state = editing.snapshot(db, "photos", identifier, lock=True)
                editing.require_revision(request.headers.get("if-match"), state)
                reference = publish(db, state) if publish else None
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
        version = request.headers.get("if-match", "")
        name = f"{uuid5(id, version + expected)}.{FORMATS[media_type]}"
        try:
            with storage.incoming(named=True) as (stream, temporary):
                size = 0
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > LIMIT:
                        fail(413, "Photographie limitée à 16 Mio.")
                    await run_in_threadpool(stream.write, chunk)
                await run_in_threadpool(validate_image, stream, name, media_type, expected)

                def publish(db, state):
                    stream.flush()
                    os.fsync(stream.fileno())
                    return publish_original(storage, media_branch(db, state["champs"]), temporary, name, expected)

                intent = {"media": "original", "sha256": expected, "format": media_type, "taille": size}
                return await run_in_threadpool(associate, request, id, intent, publish)
        except OSError:
            fail(503, "Le stockage photographique est indisponible.")

    @app.get("/api/edition/photos/{id}/medias/original/recu")
    def edition_recu_media(request: Request, id: UUID, format: str, taille: int):
        expected = request.headers.get("x-content-sha256", "")
        if format not in FORMATS or not 0 < taille <= LIMIT or not re.fullmatch("[a-f0-9]{64}", expected):
            fail(422, "Identification de l’original incomplète.")
        if not request.headers.get("x-gemapi-terrain") or not request.headers.get("operation-id"):
            fail(428, "Identité d’intention terrain requise.")
        with access(request, True) as db:
            authorized(db, id)
            intent = {"media":"original", "sha256":expected, "format":format, "taille":taille}
            media_intent(request, intent)
            key = field_scope.receipt_identity(db, request, "photos", id, intent, method="PUT")
            return {"recu":field_scope.read_receipt(db, request, "photos", id, intent, key, method="PUT")}

    @app.delete("/api/edition/photos/{id}/medias/original", dependencies=[Depends(origin)])
    def edition_detacher_media(request: Request, id: UUID):
        return associate(request, id, {"media": "original", "detacher": True})
