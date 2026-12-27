"""Lectures privées de Carte sur la connexion du demandeur."""

from contextlib import contextmanager
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path as FilePath
from stat import S_ISREG
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import Depends, Path, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import Response
from PIL import Image, ImageOps, UnidentifiedImageError

from .map_reads import FAMILIES, LAYERS, HeritageScope, MapReader, bounds, fail


def proximity_query(
    longitude: float | None = Query(None, ge=-180, le=180),
    latitude: float | None = Query(None, ge=-90, le=90),
    rayon_m: float | None = Query(None, ge=500, le=50_000),
):
    scope = (longitude, latitude, rayon_m)
    if all(value is None for value in scope):
        return None
    if any(value is None for value in scope):
        fail(422, "Renseignez une position et un rayon de recherche.")
    return scope


PRIVATE = {"Cache-Control": "private, no-store"}
# Le chemin historique /api/systemes-endiguement reste celui de l’arbre.
# Les nouvelles couches racines utilisent les collections génériques de Carte.
COLLECTIONS = {key: "/api/" + spec.path for key, spec in FAMILIES.items()
               if spec.path and key in LAYERS and key not in ("systemes", "ah")}
DETAILS = {key: f"/api/{spec.path}/{{{spec.parameter}}}" for key, spec in FAMILIES.items() if spec.path}
SPECIAL = {
    "/api/systemes-endiguement",
    "/api/desordres/search",
    "/api/desordres/selection",
    "/api/territoire-administratif",
    "/api/photos/{photo_id}/content",
}
OPEN_HISTORICAL = {("GET", path) for path in [*COLLECTIONS.values(), *DETAILS.values(), *SPECIAL]}


def geojson_response(collection):
    # Les coordonnées de PostGIS sont déjà des nombres JSON. Réserver la
    # conversion FastAPI aux attributs SQL comme les UUID, dates et Decimal.
    content = json.dumps(collection, ensure_ascii=False, allow_nan=False,
                         separators=(",", ":"), default=jsonable_encoder)
    return Response(content, media_type="application/json")


def register_map_routes(app, auth):
    def reader(request: Request):
        if request.method == "POST":
            auth.same_origin(request)
        try:
            with auth.sessions.transaction(
                auth.token(request), expected=request.headers.get("X-Gemapi-Context", ""), readonly=True
            ) as session:
                yield MapReader(session)
        except psycopg.errors.InsufficientPrivilege:
            fail(403, "Lecture non autorisée.")
        except psycopg.errors.QueryCanceled:
            fail(503, "Le délai de lecture est dépassé. Réduisez la sélection.")

    @app.middleware("http")
    async def private_reads(request, call_next):
        response = await call_next(request)
        if getattr(request.scope.get("route"), "name", "").startswith(("carte_", "base_", "edition_")):
            response.headers.update(PRIVATE)
        return response

    read = Depends(reader, scope="function")

    @app.get("/api/consultation/catalogue-carte")
    def carte_catalogue(db=read):
        return [
            {
                "famille": key,
                "titre": spec.title,
                "initial": key in LAYERS and key not in {"communes", "prestations"},
                "couche": (
                    COLLECTIONS.get(key, "/api/consultation/couches/" + key) if key in LAYERS else None
                ),
                "fiche": DETAILS.get(key, "/api/consultation/" + key + "/{id}").split("{")[0],
            }
            for key, spec in FAMILIES.items()
        ]

    @app.get("/api/consultation/emprise-initiale")
    def carte_emprise_initiale(db=read):
        return db.initial_view()

    def collection(key):
        def carte_collection(
            bbox: str | None = None,
            commune: list[str] = Query(default=[]),
            archives: bool = False,
            curseur: UUID | None = None,
            limite: int = Query(500, ge=1, le=2000),
            db=read,
        ):
            return geojson_response(db.features(key, bounds(bbox), commune, archives, curseur, limite))

        return carte_collection

    for key, path in COLLECTIONS.items():
        app.add_api_route(path, collection(key), methods=["GET"], name="carte_couche_" + key)

    @app.get("/api/consultation/couches/{famille}")
    def carte_couche(
        famille: str,
        bbox: str | None = None,
        commune: list[str] = Query(default=[]),
        archives: bool = False,
        curseur: UUID | None = None,
        limite: int = Query(500, ge=1, le=2000),
        db=read,
    ):
        if famille in COLLECTIONS:
            fail(404, "Utilisez le chemin de collection du catalogue.")
        return geojson_response(db.features(famille, bounds(bbox), commune, archives, curseur, limite))

    @app.post("/api/consultation/couches/{famille}")
    def carte_couche_filtree(famille: str, body: HeritageScope, bbox: str | None = None,
                             commune: list[str] = Query(default=[]), archives: bool = False,
                             curseur: UUID | None = None, limite: int = Query(500, ge=1, le=2000), db=read):
        return geojson_response(db.features(famille, bounds(bbox), commune, archives, curseur, limite, body))

    @app.get("/api/systemes-endiguement")
    def carte_patrimoine(db=read):
        return db.hierarchy()

    @app.get("/api/territoire-administratif")
    def carte_communes(q: str = Query("", max_length=128), offset: int = Query(0, ge=0), db=read):
        return db.rows(
            f"""SELECT id,insee,nom FROM {db.schema}.communes
                         WHERE strpos(lower(nom),lower(%s))>0 OR insee=%s ORDER BY nom,insee OFFSET %s LIMIT 100""",
            (q, q, offset),
        )

    @app.get("/api/consultation/recherche")
    def carte_recherche(
        q: str = Query("", max_length=128),
        famille: str | None = None,
        commune: list[str] = Query(default=[]),
        archives: bool = False,
        offset: int = Query(0, ge=0),
        limite: int = Query(40, ge=1, le=100),
        proximity=Depends(proximity_query),
        db=read,
    ):
        if famille is not None and famille not in FAMILIES:
            fail(404, "Famille inconnue.")
        return db.search([famille] if famille else FAMILIES, q, commune, archives, offset, limite, proximity)

    @app.get("/api/desordres/search")
    def carte_recherche_desordres(
        q: str = Query("", max_length=128),
        commune: list[str] = Query(default=[]),
        archives: bool = False,
        offset: int = Query(0, ge=0),
        limit: int = Query(50, ge=1, le=100),
        db=read,
    ):
        return db.search(["desordres"], q, commune, archives, offset, limit)

    @app.get("/api/desordres/selection")
    def carte_selection(ids: list[UUID] = Query(..., max_length=100), db=read):
        rows = db.rows(
            f"SELECT id,designation AS libelle,date_fin FROM {db.schema}.desordres WHERE id=ANY(%s)", (ids,)
        )
        found = {r["id"]: r for r in rows}
        return {
            "items": [found[i] for i in dict.fromkeys(ids) if i in found],
            "missing_ids": [i for i in dict.fromkeys(ids) if i not in found],
        }

    @app.get("/api/consultation/{famille}/{id}/relations")
    def carte_relations(
        famille: str, id: UUID, offset: int = Query(0, ge=0), limite: int = Query(50, ge=1, le=200),
        chronologie: bool = False, db=read
    ):
        if famille not in FAMILIES:
            fail(404, "Famille inconnue.")
        return db.relations(famille, id, offset, limite, chronological=chronologie)

    @app.get("/api/consultation/cartographie/{famille}")
    def carte_print_roots(famille: str, db=read):
        return db.print_roots(famille)

    @app.get("/api/consultation/cartographie/{famille}/{id}")
    def carte_print_scope(famille: str, id: UUID, db=read):
        return geojson_response(db.print_scope(famille, id))

    @app.get("/api/consultation/{famille}/{id}/descendants")
    def carte_descendants(famille: str, id: UUID, db=read):
        return db.descendants(famille, id)

    @app.get("/api/consultation/{famille}/{id}/emprise")
    def carte_emprise(famille: str, id: UUID, db=read):
        if famille not in FAMILIES:
            fail(404, "Famille inconnue.")
        rows = db.extent(famille, id)
        return {"bbox": rows[0]["bbox"] if rows else None}

    @app.get("/api/photos/{photo_id}/content")
    def carte_photo(photo_id: UUID, miniature: bool = False,
                    variant: Literal["original", "preview", "thumbnail"] = "original", db=read):
        rows = db.rows(f"SELECT storage_key FROM {db.schema}.photos WHERE id=%s", (photo_id,))
        if not rows or not rows[0]["storage_key"]:
            fail(404, "Photographie indisponible.")
        return photo_content(rows[0]["storage_key"], "thumbnail" if miniature else variant)

    def detail(key):
        param = FAMILIES[key].parameter

        def carte_detail(identifier: UUID = Path(alias=param), db=read):
            return db.detail(key, identifier)

        return carte_detail

    for key, path in DETAILS.items():
        app.add_api_route(path, detail(key), methods=["GET"], name="carte_fiche_" + key)

    @app.get("/api/consultation/{famille}/{id}")
    def carte_fiche(famille: str, id: UUID, db=read):
        if famille not in FAMILIES or famille in DETAILS:
            fail(404, "Fiche inconnue.")
        return db.detail(famille, id)

    return contextmanager(reader)


def photo_path(key):
    configured = os.getenv("MEDIA_ROOT")
    if not configured or os.getenv("MEDIA_BACKEND") != "filesystem":
        fail(404, "Photographie indisponible.")
    # Seules les clés relatives du magasin photos de l'instance sont distribuables.
    relative = FilePath(key)
    from .heritage import MANAGEMENT_PARENTS
    from .edit_media import MANAGED

    parts = relative.parts
    if not parts or relative.is_absolute() or ".." in parts or relative.as_posix() != key:
        fail(404, "Photographie indisponible.")
    if parts[0] == "medias":
        if len(parts) not in (4, 6, 8) or not MANAGED.fullmatch(relative.name):
            fail(404, "Photographie indisponible.")
        parent = None
        for family, identifier in zip(parts[1:-1:2], parts[2:-1:2]):
            if family == "sites_terrestres" and parent is None:
                # Clé photographique déjà enregistrée, conservée telle quelle.
                family = "milieux_naturels"
            if (family not in MANAGEMENT_PARENTS or
                    (parent is None and family not in {"digues","ah","milieux_naturels","cours_eau"}) or
                    (parent and parent not in MANAGEMENT_PARENTS[family].values())):
                fail(404, "Photographie indisponible.")
            try:
                UUID(identifier)
            except ValueError:
                fail(404, "Photographie indisponible.")
            parent = family
    elif len(parts) != 2 or parts[0] != "photos":
        fail(404, "Photographie indisponible.")
    path = FilePath(configured) / relative
    types = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
    if path.suffix.lower() not in types:
        fail(404, "Photographie indisponible.")
    return path, types[path.suffix.lower()]


PHOTO_LIMIT = 16 * 1024 * 1024


def photo_file_version(info):
    change = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    return '"' + hashlib.sha256(repr(change).encode()).hexdigest() + '"'


@contextmanager
def photo_original(key):
    path, media_type = photo_path(key)
    try:
        from gemapi.media_ingestion import open_private_file
        fd = open_private_file(path)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            if not S_ISREG(info.st_mode):
                fail(404, "Photographie indisponible.")
            if info.st_size > PHOTO_LIMIT:
                fail(413, "Photographie trop volumineuse.")
            yield stream, info, media_type
    except OSError:
        fail(404, "Photographie indisponible.")


def photo_original_metadata(key):
    with photo_original(key) as (_, info, _):
        return {"octets": info.st_size, "version": photo_file_version(info)}


def photo_content(key, variant="original"):
    original_headers = {}
    with photo_original(key) as (stream, info, media_type):
        data = stream.read(PHOTO_LIMIT + 1)
        if variant == "original":
            version = photo_file_version(info)
            if version == photo_file_version(os.fstat(stream.fileno())):
                original_headers["ETag"] = version
    if len(data) > PHOTO_LIMIT:
        fail(413, "Photographie trop volumineuse.")
    if variant != "original":
        size = (256, 256) if variant == "thumbnail" else (960, 960)
        try:
            with Image.open(BytesIO(data)) as image:
                if image.width * image.height > 25_000_000:
                    fail(413, "Photographie trop volumineuse.")
                image.draft("RGB", size)
                image = ImageOps.exif_transpose(image)
                image.thumbnail(size)
                thumbnail = BytesIO()
                image.convert("RGB").save(thumbnail, "JPEG")
                data = thumbnail.getvalue()
                media_type = "image/jpeg"
        except (UnidentifiedImageError, Image.DecompressionBombError, OSError):
            fail(404, "Photographie indisponible.")
    return Response(
        data,
        media_type=media_type,
        headers={**PRIVATE, **original_headers, "X-Content-Type-Options": "nosniff"},
    )
