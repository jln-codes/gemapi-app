"""Adaptation HTTP des formulaires de Carte et Base aux mutations individuelles."""

from contextlib import contextmanager
import hashlib
import hmac
import secrets
from uuid import UUID
from typing import Literal

import psycopg
from fastapi import Depends, Path, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .territorial_routes import register_territorial_routes
from .edit_media import register_media_routes
from . import axis_reference, editing, field_scope
from .map_reads import FAMILIES, MapReader, fail
from .protected_routes import PROTECTED_ROUTES


class LinkChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["ajouter", "retirer"]
    id: UUID
    champ: str | None = None
    cible: UUID | None = None
    revision: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")


class FirstReference(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    riviere_id: UUID
    rive: Literal["G", "D"]
    debut_fraction: float
    fin_fraction: float
    signature: str = Field(pattern="^[0-9a-f]{32}$")


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    champs: dict = Field(max_length=64)
    liens: list[LinkChange] | None = Field(default=None, max_length=200)
    repere: FirstReference | None = None
    creation_id: UUID | None = None
    references: dict[str, dict[str, str]] = Field(default_factory=dict, max_length=64)
    signature: str | None = Field(default=None, max_length=32)


def detail_path(key):
    return editing.path(key) + "/{" + FAMILIES[key].parameter + "}"


OPEN_WRITES = (
    {("POST", editing.path(k)) for k in editing.FIELDS if k != "digues_reperes"}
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
    def access(request, readonly=False):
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
        except (
            psycopg.errors.SerializationFailure,
            psycopg.errors.DeadlockDetected,
            psycopg.errors.LockNotAvailable,
        ):
            fail(409, "Écriture concurrente. Rechargez la fiche avant de réessayer.")
        except psycopg.errors.QueryCanceled:
            fail(503, "Le délai SQL est dépassé.")
        except psycopg.errors.InsufficientPrivilege:
            fail(403, "Les droits PostgreSQL ne permettent pas cette opération.")
        except (psycopg.errors.ForeignKeyViolation, psycopg.errors.UniqueViolation):
            fail(409, "Rattachement absent, objet référencé ou identité déjà utilisée.")
        except (psycopg.IntegrityError, psycopg.DataError, psycopg.errors.RaiseException):
            fail(
                422,
                "Les valeurs, les dates, la géométrie ou les rattachements sont incompatibles avec le modèle.",
            )
        except psycopg.errors.InternalError_:
            fail(422, "PostGIS ne peut pas traiter cette géométrie.")

    register_territorial_routes(app, access, origin)
    register_media_routes(app, access, origin)

    @app.get("/api/terrain/identite")
    def edition_terrain_identite(request: Request):
        with access(request, True) as db:
            return field_scope.identity(db)

    @app.get("/api/terrain/preparation/{famille}/{id}")
    def edition_terrain_preparation(request: Request, famille: str, id: UUID):
        with access(request, True) as db:
            return field_scope.prepare(db, famille, id)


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

    @app.get("/api/edition/troncons/{identifier}/axe")
    def axe_troncon(identifier: UUID, request: Request,
                    origine: Literal["debut", "fin"] | None = None,
                    distance: float | None = Query(None, ge=0, allow_inf_nan=False),
                    origine_fin: Literal["debut", "fin"] | None = None,
                    distance_fin: float | None = Query(None, ge=0, allow_inf_nan=False),
                    signature: str | None = Query(None, pattern="^[0-9a-f]{32}$")):
        with access(request, True) as db:
            return axis_reference.axis_position(db, identifier, signature, origine, distance, origine_fin, distance_fin)

    @app.get("/api/edition/reference/{riviere}/apercu")
    def edition_reference(riviere: UUID, request: Request):
        with access(request, True) as db:
            rows = axis_reference.river_preview(db, riviere)
            if not rows:
                fail(422, "Ce cours d’eau ne fournit pas de référence admissible.")
            return rows[0]

    def mutate(request, key, body, identifier=None):
        with access(request) as db:
            allowed = editing.capabilities(db)[key]
            if not allowed["edition" if identifier else "creation"]:
                fail(403, "Droits insuffisants sur cette famille.")
            if request.headers.get("X-Gemapi-Terrain") is not None:
                field_scope.check_references(db, key, body)
            if (
                key == "ah_sections"
                and identifier is None
                or key in ("ah_sections", "digues_reperes")
                and {
                    "rive",
                    "ah_id",
                    "cours_eau_id",
                    "riviere_id",
                    "debut_fraction",
                    "fin_fraction",
                }.intersection(body.champs)
            ):
                column = "cours_eau_id" if key == "ah_sections" else "riviere_id"
                river = body.champs.get(column)
                if not river and identifier:
                    river = editing.snapshot(db, key, identifier, lock=True)["champs"][column]
                editing.verify_river(db, river, body.signature)
            return editing.save(
                db,
                key,
                identifier,
                body.champs,
                request.headers.get("if-match"),
                repere=body.repere.model_dump() if body.repere else None,
                liens=body.liens,
                creation_id=body.creation_id,
            )

    async def changes(request):
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            fail(415, "Le formulaire attend un document JSON.")
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 4 * 1024 * 1024:
                fail(413, "La saisie dépasse 4 Mio.")
            data.extend(chunk)
        try:
            return Changes.model_validate_json(data)
        except ValidationError:
            fail(422, "Format de saisie invalide.")

    def create(key):
        async def edition_create(request: Request):
            return await run_in_threadpool(mutate, request, key, await changes(request))

        return edition_create

    def update(key):
        async def edition_update(request: Request, identifier: UUID = Path(alias=FAMILIES[key].parameter)):
            return await run_in_threadpool(mutate, request, key, await changes(request), identifier)

        return edition_update

    for key in editing.FIELDS:
        if key != "digues_reperes":
            app.add_api_route(
                editing.path(key),
                create(key),
                methods=["POST"],
                dependencies=[Depends(origin)],
                name="edition_creer_" + key,
                status_code=201,
            )
        app.add_api_route(
            detail_path(key),
            update(key),
            methods=["PUT"],
            dependencies=[Depends(origin)],
            name="edition_modifier_" + key,
        )

    @app.delete("/api/prestations/{identifier}", dependencies=[Depends(origin)])
    def edition_supprimer_prestation(request: Request, identifier: UUID):
        with access(request) as db:
            if not editing.capabilities(db)["prestations"]["suppression"]:
                fail(403, "Suppression non autorisée.")
            editing.require_revision(
                request.headers.get("if-match"), editing.snapshot(db, "prestations", identifier, True)
            )
            files = db.rows(
                f"SELECT photo_1,photo_2 FROM {db.schema}.prestations WHERE id=%s", (identifier,)
            )[0]
            if any(files.values()):
                fail(409, "Conservez la prestation jusqu’au rapprochement de ses médias.")
            db.db.execute(f"DELETE FROM {db.schema}.prestations WHERE id=%s", (identifier,))
            return {"id": identifier, "supprime": True}

    @app.delete("/api/photos/{photo_id}", dependencies=[Depends(origin)])
    def edition_supprimer_photo(request: Request, photo_id: UUID):
        with access(request) as db:
            if not editing.capabilities(db)["photos"]["suppression"]:
                fail(403, "Suppression non autorisée.")
            editing.require_revision(
                request.headers.get("if-match"), editing.snapshot(db, "photos", photo_id, True)
            )
            if db.rows(f"SELECT storage_key FROM {db.schema}.photos WHERE id=%s", (photo_id,))[0][
                "storage_key"
            ]:
                fail(409, "Détachez explicitement le média avant de supprimer cette fiche.")
            db.db.execute(f"DELETE FROM {db.schema}.photos WHERE id=%s", (photo_id,))
            return {"id": photo_id, "supprime": True}

    @app.delete("/api/digues/{digue_id}", dependencies=[Depends(origin)])
    def edition_supprimer_digue(request: Request, digue_id: UUID, repere: UUID, revision: int = Query(ge=1)):
        with access(request) as db:
            if not editing.capabilities(db)["digues"]["suppression"]:
                fail(403, "Suppression non autorisée.")
            state = editing.snapshot(db, "digues", digue_id, True)
            editing.require_revision(request.headers.get("if-match"), state)
            if not db.rows(
                f"SELECT 1 FROM {db.schema}.digues_reperes WHERE id=%s AND digue_id=%s FOR UPDATE",
                (repere, digue_id),
            ):
                fail(409, "Le repère a changé.")
            db.db.execute(
                f"SELECT {db.schema}.digue_supprimer(%s,%s,%s)",
                (repere, revision, state["date_modification"]),
            )
            return {"id": digue_id, "supprime": True}
