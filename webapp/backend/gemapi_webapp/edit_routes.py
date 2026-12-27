"""Adaptation HTTP des formulaires de Carte et Base aux mutations individuelles."""

from contextlib import contextmanager
import hashlib
import hmac
import json
import secrets
from datetime import date
from decimal import Decimal, InvalidOperation
from uuid import UUID
from typing import Literal

import psycopg
from fastapi import Depends, Path, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import Field, StrictBool, ValidationError

from .territorial_routes import register_territorial_routes
from .sig_routes import register_sig_routes
from .edit_media import register_media_routes
from . import composition, reorganisation
from .composition import Composition
from . import axis_reference, editing, field_perimeter, field_scope, photo_records
from .map_reads import FAMILIES, MapReader, fail
from .map_routes import proximity_query
from .protected_routes import PROTECTED_ROUTES


class GeometrySource(composition.Contract):
    famille: Literal["digues", "desordres", "observations", "prestations"]
    id: UUID
    geometry: dict | None = None
    signature: str | None = Field(default=None, pattern="^[0-9a-f]{32}$")


class CreationChild(composition.Contract):
    creation_id: UUID
    champs: dict = Field(max_length=64)
    references: dict[str, dict[str, str]] = Field(default_factory=dict, max_length=64)


class Changes(composition.Contract):
    champs: dict = Field(max_length=64)
    contexte: Literal["bureau", "terrain", "reprise"] | None = None
    composition: Composition | None = None
    categorie_prestation: UUID | None = None
    revision_trace: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    revision_troncons: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    heriter_parent: StrictBool = False
    revalider_decoupage: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    creation_id: UUID | None = None
    references: dict[str, dict[str, str]] = Field(default_factory=dict, max_length=64)
    source_geometrique: GeometrySource | None = None
    observation_initiale: CreationChild | None = None
    photographies: list[CreationChild] = Field(default_factory=list)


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
        except psycopg.errors.DatatypeMismatch:
            fail(422, "Type de donnée incompatible.")
        except psycopg.errors.NoDataFound:
            conflict("L’objet ou une dépendance n’est plus disponible.")
        except psycopg.errors.CheckViolation as exc:
            message = exc.diag.message_primary
            if exc.diag.constraint_name == "observation_date_desordre":
                fail(422, message)
            if exc.diag.constraint_name and exc.diag.constraint_name.endswith("_periode"):
                fail(422, "La date de fin doit être supérieure ou égale à la date de début.")
            if message.startswith("Conservation explicite requise"):
                fail(422, "Confirmez la conservation des valeurs spécifiques dans le commentaire.")
            if message in {
                "Retirer les composants avant de changer de principal", "Une prestation associative exige un contributeur",
                "Rôle contributif incompatible avec le mode PARENT",
                "Acquérez explicitement un dessin propre avant reclassement", "Le composant doit relever directement du principal",
                "La géométrie capturée diffère du patrimoine sélectionné", "Tracé plus court que le découpage",
                "Première borne obligatoire à zéro", "Début hors tracé", "Ordre ou origine du découpage modifié",
            }:
                fail(422, message)
            fail(422, "Valeurs, géométrie ou filiation incompatibles avec le modèle.")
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

    @app.get("/api/terrain/reclassement/{famille}/{id}")
    def edition_terrain_reclassement(request: Request, famille: str, id: UUID):
        with access(request, True) as db:
            return field_scope.reclassified(db, famille, id)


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
                if famille == "prestations":
                    links = result["objet"]["associations"]["liens"]
                    result["objets"] = composition.label_objects(db, [dict(item) for item in links])
                if famille in composition.TARGET_KEYS:
                    result["associations"] = reorganisation.related(db, famille, id)
            return result

    @app.get("/api/edition/{famille}/options/{champ}")
    def edition_options(
        famille: str,
        champ: str,
        request: Request,
        q: str = Query("", max_length=128),
        offset: int = Query(0, ge=0),
        id: str | None = Query(None, max_length=128),
        categorie: str | None = Query(None, max_length=128),
        proximity=Depends(proximity_query),
    ):
        with access(request, True) as db:
            items = editing.options(db, famille, champ, q, offset, id, category=categorie, proximity=proximity)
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

    @app.get("/api/edition/prestations/categories")
    def categories(request: Request):
        with access(request, True) as db:
            return db.rows(f"SELECT id,libelle FROM {db.schema}.prestations_categorie ORDER BY ordre,id")

    @app.get("/api/edition/prestations/candidats/{famille}")
    def candidates(request: Request, famille: str, principal: str | None = None, id: UUID | None = None,
                   debut: date | None = None, fin: date | None = None, sans_date: bool = False,
                   q: str = Query("", max_length=128), offset: int = Query(0, ge=0)):
        with access(request, True) as db:
            return composition.candidates(db, famille, principal, id, debut, fin, sans_date, q, offset)

    def plan(request, key, identifier, intent, evidence, preview):
        payload = [request.headers.get("x-gemapi-context"), key, identifier,
                   request.headers.get("if-match"), intent, evidence]
        token = hmac.new(draft_key, composition.digest(payload).encode(), hashlib.sha256).hexdigest()
        if not preview and not hmac.compare_digest(token.encode(), request.headers.get("if-plan", "").encode()):
            fail(409, "Plan périmé ou modifié. Vérifiez à nouveau les conséquences.")
        return token

    def execute(db, request, key, identifier, intent, apply, preview, required):
        if preview:
            with db.db.transaction(force_rollback=True):
                return apply()
        if required and not request.headers.get("operation-id"):
            fail(428, "Identifiant d’opération requis.")
        return field_scope.with_receipt(db, request, key, identifier, intent, apply)

    @app.get("/api/edition/{famille}/{identifier}/reclassement")
    def destinations(request: Request, famille: str, identifier: UUID):
        with access(request, True) as db:
            reorganisation.require_rights(db, famille)
            return reorganisation.inspect(db, famille, identifier)

    @app.post("/api/edition/{famille}/{identifier}/reclassement", dependencies=[Depends(origin)])
    async def reclassify(request: Request, famille: str, identifier: UUID,
                         action: Literal["previsualiser", "confirmer"]):
        if "x-gemapi-terrain" in request.headers:
            fail(403, "Le reclassement est réservé au bureau connecté.")
        body = await changes(request, famille, reorganisation.Reclassification)
        preview = action == "previsualiser"
        intent = {"reclassement": body.model_dump(mode="json")}

        def write():
            with access(request) as db:
                reorganisation.require_rights(db, famille, body.destination)

                def apply():
                    def confirm(evidence):
                        return plan(request, famille, identifier, intent, evidence, preview)

                    result = reorganisation.reclassify(db, famille, identifier, body, confirm)
                    if not preview:
                        del result["avant"], result["plan"]
                    return result

                return execute(db, request, famille, identifier, intent, apply, preview, True)

        return await run_in_threadpool(write)

    def composite(db, key, body, identifier, rights):
        """Décrire les enfants de création et vérifier leurs habilitations avant le reçu."""
        observation = body.observation_initiale
        photos = body.photographies
        if not observation and not photos:
            return []
        if identifier or not body.creation_id:
            fail(422, "La création composite exige une nouvelle identité.")
        children = []
        photo_parent = key
        photo_parent_id = body.creation_id
        if observation:
            fk = next((name for name, family in editing.MANAGEMENT_PARENTS["observations"].items()
                       if family == key), None)
            if not fk or key in ("observations", "prestations", "photos"):
                fail(422, "Ce parent ne porte pas de première observation.")
            if not rights["observations"]["creation"]:
                fail(403, "Droits insuffisants pour créer l’observation.")
            children.append(("observations", observation, fk, body.creation_id))
            photo_parent = "observations"
            photo_parent_id = observation.creation_id
        if photos:
            if photo_parent not in photo_records.PARENT_COLUMNS:
                fail(422, "Une photographie exige une observation ou une prestation.")
            if photo_parent not in rights["photos"]["parents"]:
                fail(403, "Droits insuffisants pour les photographies de ce parent.")
            children.extend(("photos", photo, photo_records.PARENT_COLUMNS[photo_parent], photo_parent_id)
                            for photo in photos)
        ids = {body.creation_id}
        for family, child, _, _ in children:
            if child.creation_id in ids or child.champs.keys() & editing.PARENTS[family].keys():
                fail(422, "Identité ou rattachement enfant incompatible avec la création composite.")
            ids.add(child.creation_id)
        return children

    def mutate(request, key, body, identifier=None, *, preview=False):
        if key not in editing.FIELDS:
            fail(404, "Famille inconnue.")
        intent = body.model_dump(mode="json", exclude_unset=True)
        target = identifier or body.creation_id
        transfer = bool(identifier and key in composition.COMPONENTS and body.champs.keys() & editing.PARENTS[key].keys())
        terrain = "x-gemapi-terrain" in request.headers
        if terrain and body.composition and body.composition.preuves is None:
            fail(428, "Préparez les dépendances de la composition terrain.")
        planned = (body.composition is not None and not terrain) or "if-plan" in request.headers
        if planned and not preview and not request.headers.get("if-plan"):
            fail(428, "Prévisualisez la composition avant confirmation.")
        if body.composition and not target:
            fail(422, "UUID de création requis pour composer la prestation.")

        def write(db):
            rights = editing.capabilities(db)
            allowed = rights[key]
            if not allowed["edition" if identifier else "creation"]:
                fail(403, "Droits insuffisants sur cette famille.")
            if key == "photos" and identifier:
                photo_records.require_access(db, identifier, "UPDATE")
            children = composite(db, key, body, identifier, rights)

            def apply():
                if terrain:
                    field_scope.check_references(db, key, body)
                native_copy = None
                if body.source_geometrique is not None:
                    source = body.source_geometrique
                    native = field_scope.check_geometry(db, source.model_dump(mode="json", exclude_unset=True))
                    field = "geometry" if key in ("desordres", "observations") else "geom"
                    if (source.famille == key and source.id == identifier and source.geometry is not None
                            and body.champs.get(field) == source.geometry):
                        native_copy = native
                evidence = {}
                result = editing.save(db, key, identifier, body, request.headers.get("if-match"), evidence=evidence, native_copy=native_copy)
                if children:
                    saved = {}
                    for family, child, fk, parent_id in children:
                        command = Changes(champs=child.champs, contexte=body.contexte,
                                          creation_id=child.creation_id, references=child.references)
                        if terrain:
                            # Le rattachement généré dans cette transaction n'est pas une
                            # référence à un objet préparé avant la saisie.
                            field_scope.check_references(db, family, command)
                        command.champs = {**command.champs, fk: str(parent_id)}
                        saved[str(child.creation_id)] = editing.save(db, family, None, command, None, evidence={})
                    if body.observation_initiale:
                        uid = body.observation_initiale.creation_id
                        saved[str(uid)] = editing.snapshot(db, "observations", uid)
                    result = editing.snapshot(db, key, target)
                    result["enfants"] = saved
                if transfer:
                    result["associations"] = reorganisation.transfer(db, key, identifier, result["champs"], evidence)
                if preview or planned:
                    token = plan(request, key, target, intent, evidence, preview)
                    if preview:
                        result["plan"] = token
                if body.contexte:
                    result["contexte"] = body.contexte
                return result

            return execute(db, request, key, target, intent, apply, preview,
                           planned or transfer or key == "troncons_virtuels" or bool(body.revalider_decoupage) or bool(children))

        return write_sql(request, write)

    @app.post("/api/edition/{famille}/previsualisation", dependencies=[Depends(origin)])
    async def preview(request: Request, famille: str, id: UUID | None = None):
        if famille not in {"prestations", "digues", "troncons_virtuels", *composition.COMPONENTS}:
            fail(422, "Famille sans prévisualisation.")
        return await run_in_threadpool(mutate, request, famille, await changes(request, famille), id, preview=True)

    async def changes(request, key, model=Changes):
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            fail(415, "Le formulaire attend un document JSON.")
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 4 * 1024 * 1024:
                fail(413, "La saisie dépasse 4 Mio.")
            data.extend(chunk)
        try:
            body = model.model_validate_json(data)
            # Y compris les valeurs libres de champs et de qualification.
            json.dumps(body.champs if model is Changes else body.qualification, allow_nan=False)
            if model is not Changes:
                return body
            json.dumps([body.observation_initiale.model_dump(mode="json") if body.observation_initiale else None,
                        [p.model_dump(mode="json") for p in body.photographies]], allow_nan=False)
            if body.source_geometrique:
                json.dumps(body.source_geometrique.model_dump(mode="json"), allow_nan=False)
            quantity = body.champs.get("quantite")
            if key == "prestations" and isinstance(quantity, float):
                # Un client HTTP peut envoyer un littéral décimal au lieu du
                # texte utilisé par le formulaire. Retrouver ses chiffres si
                # le premier décodage les a arrondis avant la transaction.
                literal = json.loads(data, parse_float=str, parse_int=str)["champs"]["quantite"]
                if isinstance(literal, str) and Decimal(literal) != Decimal(str(quantity)):
                    body.champs["quantite"] = literal
            return body
        except (ValueError, InvalidOperation):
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

    def remove(request, family, identifier, *, entire=False):
        if entire and (family != "troncons_virtuels" or "x-gemapi-terrain" in request.headers):
            fail(422, "Le retrait du découpage nécessite une digue et une connexion.")
        def write(db):
            if family not in editing.FIELDS:
                fail(404, "Famille inconnue.")
            if not editing.capabilities(db)[family]["suppression"]:
                fail(403, "Suppression non autorisée.")

            if family == "photos":
                photo_records.require_access(db, identifier, "DELETE")

            intent = {"suppression": True}
            if family == "troncons_virtuels":
                if not request.headers.get("operation-id"):
                    fail(428, "Identifiant d’opération requis.")
                intent.update(trace=request.headers.get("if-trace"), troncons=request.headers.get("if-troncons"))
                if entire:
                    intent["decoupage"] = True

            def apply():
                if family == "troncons_virtuels":
                    parent = editing.segment_parent(db, identifier)
                    editing.check_division(db, parent, intent["trace"], intent["troncons"])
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
                if entire:
                    # Le verrou de la digue et la révision couvrent tous les intervalles.
                    # Retirer la borne zéro en dernier, sans état intermédiaire publié.
                    for (segment,) in db.db.execute(f"""SELECT id FROM {db.schema}.troncons_virtuels
                            WHERE digue_id=%s ORDER BY debut_m DESC""", (parent,)).fetchall():
                        db.db.execute(f"DELETE FROM {db.schema}.troncons_virtuels WHERE id=%s", (segment,))
                else:
                    db.db.execute(f"DELETE FROM {db.schema}.{family} WHERE id=%s", (identifier,))
                db.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
                result = {"id": identifier, "supprime": True, "revision": state["revision"]}
                if family == "troncons_virtuels":
                    result["digue"] = editing.snapshot(db, "digues", parent)
                return result

            return field_scope.with_receipt(db, request, family, identifier, intent, apply)

        return write_sql(request, write)

    @app.delete("/api/edition/{famille}/{identifier}", dependencies=[Depends(origin)])
    def edition_supprimer(request: Request, famille: str, identifier: UUID,
                          portee: Literal["fiche", "decoupage"] = "fiche"):
        return remove(request, famille, identifier, entire=portee == "decoupage")

    @app.delete("/api/prestations/{identifier}", dependencies=[Depends(origin)])
    def edition_supprimer_prestation(request: Request, identifier: UUID):
        return remove(request, "prestations", identifier)

    @app.delete("/api/photos/{photo_id}", dependencies=[Depends(origin)])
    def edition_supprimer_photo(request: Request, photo_id: UUID):
        return remove(request, "photos", photo_id)

    @app.delete("/api/digues/{digue_id}", dependencies=[Depends(origin)])
    def edition_supprimer_digue(request: Request, digue_id: UUID):
        return remove(request, "digues", digue_id)
