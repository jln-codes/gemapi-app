"""Adaptation HTTP des formulaires de Carte et Base aux mutations individuelles."""

from contextlib import contextmanager
import hashlib
import hmac
import json
import secrets
from decimal import Decimal, InvalidOperation
from uuid import UUID
from typing import Literal

import psycopg
from fastapi import Depends, Path, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .territorial_routes import register_territorial_routes
from .sig_routes import register_sig_routes
from .edit_media import register_media_routes
from . import axis_reference, editing, field_perimeter, field_scope, photo_records
from .map_reads import FAMILIES, MapReader, fail
from .protected_routes import PROTECTED_ROUTES


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    champs: dict = Field(max_length=64)
    capture_parent: bool = False
    revalider_decoupage: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    creation_id: UUID | None = None
    references: dict[str, dict[str, str]] = Field(default_factory=dict, max_length=64)


def detail_path(key):
    return editing.path(key) + "/{" + FAMILIES[key].parameter + "}"


OPEN_WRITES = (
    {("POST", editing.path(k)) for k in editing.FIELDS}
    | {("PUT", detail_path(k)) for k in editing.FIELDS}
) & PROTECTED_ROUTES.keys()


def register_edit_routes(app, auth):
    draft_key = secrets.token_bytes(32)

    @app.get("/api/edition/brouillons/proprietaire")
    def edition_proprietaire(request: Request):
        with access(request, True) as db:
            row = db.rows(
                """SELECT r.rolname, jsonb_build_array(r.oid, d.oid, n.oid,
                extract(epoch FROM pg_postmaster_start_time()))::text AS scope
                FROM pg_roles r, pg_database d, pg_namespace n
                WHERE r.rolname=session_user AND d.datname=current_database() AND n.oid=%s::regnamespace""",
                (db.schema,),
            )[0]
            scope = row["scope"]
            if row["rolname"] == auth.demo_login:
                scope += "/" + request.headers["X-Gemapi-Context"]
            return {"proprietaire": hmac.new(draft_key, scope.encode(), hashlib.sha256).hexdigest()}

    def origin(request: Request):
        auth.same_origin(request)

    @contextmanager
    def access(request, readonly=False, *, retry_serialization=False, import_conflicts=False):
        def conflict(message):
            if import_conflicts:
                fail(409,{"code":"revision_obsolete","message":message})
            fail(409,message)
        try:
            with auth.sessions.transaction(
                auth.token(request),
                expected=request.headers.get("X-Gemapi-Context", ""),
                readonly=readonly,
                serializable=not readonly and "x-gemapi-terrain" in request.headers,
                activity=True,
            ) as session:
                reader = MapReader(session)
                if "x-gemapi-terrain" in request.headers:
                    field_scope.check_replay(reader, request)
                yield reader
        except psycopg.errors.SerializationFailure:
            if retry_serialization:
                raise
            conflict("Écriture concurrente. Rechargez la fiche avant de réessayer.")
        except (psycopg.errors.DeadlockDetected, psycopg.errors.LockNotAvailable):
            conflict("Écriture concurrente. Rechargez la fiche avant de réessayer.")
        except psycopg.errors.QueryCanceled:
            fail(503, "Le délai SQL est dépassé.")
        except psycopg.errors.InsufficientPrivilege:
            fail(403, "Les droits PostgreSQL ne permettent pas cette opération.")
        except (psycopg.errors.ForeignKeyViolation, psycopg.errors.UniqueViolation):
            conflict("Rattachement absent, objet référencé ou identité déjà utilisée.")
        except (psycopg.IntegrityError, psycopg.DataError, psycopg.errors.RaiseException):
            fail(
                422,
                "Les valeurs, les dates, la géométrie ou les rattachements sont incompatibles avec le modèle.",
            )
        except psycopg.errors.InternalError_:
            fail(422, "PostGIS ne peut pas traiter cette géométrie.")

    def write_sql(request, operation):
        # 40001 garantit que la transaction entière a été annulée. Reprendre
        # aussi l'admission, les preuves du dossier et le contrôle de révision.
        # Les octets de média ont déjà été reçus et leur publication est répétable.
        for attempt in range(3):
            try:
                with access(request, retry_serialization=attempt < 2) as db:
                    return operation(db)
            except psycopg.errors.SerializationFailure:
                continue

    register_territorial_routes(app, access, origin)
    register_sig_routes(app, access, origin)
    register_media_routes(app, access, write_sql, origin)

    @app.get("/api/terrain/identite")
    def edition_terrain_identite(request: Request):
        with access(request, True) as db:
            return field_scope.identity(db)

    @app.get("/api/terrain/preparation/{famille}/{id}")
    def edition_terrain_preparation(request: Request, famille: str, id: UUID):
        with access(request, True) as db:
            return field_scope.prepare(db, famille, id)


    @app.post("/api/terrain/perimetre")
    async def edition_terrain_perimetre(request: Request):
        origin(request)
        payload = bytearray()
        async for chunk in request.stream():
            if len(payload) + len(chunk) > 32 * 1024:
                fail(413, "Sélection de périmètre trop volumineuse.")
            payload.extend(chunk)
        try:
            selection = field_perimeter.PerimeterRequest.model_validate_json(payload)
        except ValidationError:
            fail(422, "Sélection de périmètre invalide.")

        def read():
            with access(request, True) as db:
                return field_perimeter.load(db, selection)

        return JSONResponse(jsonable_encoder(await run_in_threadpool(read)),
                            headers={"Cache-Control": "private, no-store"})

    @app.get("/api/edition/capacites")
    def edition_capacites(request: Request):
        with access(request, True) as db:
            return editing.capabilities(db)

    @app.get("/api/edition/{famille}/formulaire")
    def edition_formulaire(famille: str, request: Request, id: UUID | None = None):
        with access(request, True) as db:
            result = {"champs": editing.describe(db, famille), "srid": db.crs.srid}
            if id:
                result["objet"] = editing.snapshot(db, famille, id)
            return result

    @app.get("/api/edition/{famille}/options/{champ}")
    def edition_options(
        famille: str,
        champ: str,
        request: Request,
        q: str = Query("", max_length=128),
        offset: int = Query(0, ge=0),
        id: str | None = Query(None, max_length=128),
    ):
        with access(request, True) as db:
            items = editing.options(db, famille, champ, q, offset, id)
            return {"items": items[:50], "suite": offset + 50 if len(items) > 50 else None}

    @app.get("/api/edition/digues/{identifier}/axe")
    def axe_digue(identifier: UUID, request: Request,
                    origine: Literal["debut", "fin"] | None = None,
                    distance: float | None = Query(None, ge=0, allow_inf_nan=False),
                    origine_fin: Literal["debut", "fin"] | None = None,
                    distance_fin: float | None = Query(None, ge=0, allow_inf_nan=False),
                    signature: str | None = Query(None, pattern="^[0-9a-f]{32}$")):
        with access(request, True) as db:
            return axis_reference.axis_position(db, identifier, signature, origine, distance, origine_fin, distance_fin)

    def mutate(request, key, body, identifier=None):
        def write(db):
            allowed = editing.capabilities(db)[key]
            if not allowed["edition" if identifier else "creation"]:
                fail(403, "Droits insuffisants sur cette famille.")
            if key == "photos" and identifier:
                photo_records.require_access(db, identifier, "UPDATE")

            def apply():
                if request.headers.get("X-Gemapi-Terrain") is not None:
                    field_scope.check_references(db, key, body)
                return editing.save(db, key, identifier, body.champs, request.headers.get("if-match"),
                                    capture_parent=body.capture_parent, creation_id=body.creation_id,
                                    revalider_decoupage=body.revalider_decoupage)

            return field_scope.with_receipt(db, request, key, identifier or body.creation_id,
                                            body.model_dump(mode="json", exclude_unset=True), apply)

        return write_sql(request, write)

    async def changes(request, key):
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            fail(415, "Le formulaire attend un document JSON.")
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 4 * 1024 * 1024:
                fail(413, "La saisie dépasse 4 Mio.")
            data.extend(chunk)
        try:
            body = Changes.model_validate_json(data)
            quantity = body.champs.get("quantite")
            if key == "prestations" and isinstance(quantity, float):
                # Un client HTTP peut envoyer un littéral décimal au lieu du
                # texte utilisé par le formulaire. Retrouver ses chiffres si
                # le premier décodage les a arrondis avant la transaction.
                literal = json.loads(data, parse_float=str, parse_int=str)["champs"]["quantite"]
                if isinstance(literal, str) and Decimal(literal) != Decimal(str(quantity)):
                    body.champs["quantite"] = literal
            return body
        except (ValidationError, InvalidOperation, json.JSONDecodeError):
            fail(422, "Format de saisie invalide.")

    def create(key):
        async def edition_create(request: Request):
            return await run_in_threadpool(mutate, request, key, await changes(request, key))

        return edition_create

    def update(key):
        async def edition_update(request: Request, identifier: UUID = Path(alias=FAMILIES[key].parameter)):
            return await run_in_threadpool(mutate, request, key, await changes(request, key), identifier)

        return edition_update

    for key in editing.FIELDS:
        app.add_api_route(
            editing.path(key), create(key), methods=["POST"], dependencies=[Depends(origin)],
            name="edition_creer_" + key, status_code=201,
        )
        app.add_api_route(
            detail_path(key),
            update(key),
            methods=["PUT"],
            dependencies=[Depends(origin)],
            name="edition_modifier_" + key,
        )

    def remove(request, family, identifier):
        def write(db):
            if family not in editing.FIELDS:
                fail(404, "Famille inconnue.")
            if not editing.capabilities(db)[family]["suppression"]:
                fail(403, "Suppression non autorisée.")

            if family == "photos":
                photo_records.require_access(db, identifier, "DELETE")

            def apply():
                revision = request.headers.get("if-match")
                if family == "photos":
                    # Le DELETE révisé prend son propre verrou. Un droit UPDATE sur
                    # le parent photographique n’est pas requis pour cette opération.
                    state = editing.snapshot(db, family, identifier)
                    editing.require_revision(revision, state)
                    deleted = db.db.execute(f"""DELETE FROM {db.schema}.photos p WHERE p.id=%s
                        AND encode(sha256(record_send(p) || xidsend(p.xmin)),'hex')=%s RETURNING p.id""",
                        (identifier, state["revision"])).fetchone()
                    if not deleted:
                        fail(409, "La photographie a changé depuis sa lecture.")
                    return {"id": identifier, "supprime": True, "revision": state["revision"],
                            "champs": {fk: state["champs"][fk] for fk in photo_records.PARENT_COLUMNS.values()}}
                state = editing.snapshot(db, family, identifier, True)
                editing.require_revision(revision, state)
                db.db.execute(f"DELETE FROM {db.schema}.{family} WHERE id=%s", (identifier,))
                return {"id": identifier, "supprime": True, "revision": state["revision"]}

            return field_scope.with_receipt(db, request, family, identifier, {"suppression": True}, apply)

        return write_sql(request, write)

    @app.delete("/api/edition/{famille}/{identifier}", dependencies=[Depends(origin)])
    def edition_supprimer(request: Request, famille: str, identifier: UUID):
        return remove(request, famille, identifier)

    @app.delete("/api/prestations/{identifier}", dependencies=[Depends(origin)])
    def edition_supprimer_prestation(request: Request, identifier: UUID):
        return remove(request, "prestations", identifier)

    @app.delete("/api/photos/{photo_id}", dependencies=[Depends(origin)])
    def edition_supprimer_photo(request: Request, photo_id: UUID):
        return remove(request, "photos", photo_id)

    @app.delete("/api/digues/{digue_id}", dependencies=[Depends(origin)])
    def edition_supprimer_digue(request: Request, digue_id: UUID):
        return remove(request, "digues", digue_id)
