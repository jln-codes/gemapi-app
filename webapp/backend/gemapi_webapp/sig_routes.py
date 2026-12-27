"""Parcours SIG privé et reçu PostgreSQL transactionnel."""

from dataclasses import dataclass
from hashlib import sha256
import os
from pathlib import PurePath
from threading import Lock
from time import monotonic
from uuid import UUID, uuid4

from fastapi import HTTPException, Request
from psycopg.types.json import Jsonb
from starlette.concurrency import run_in_threadpool

from . import sig_import, sig_source
from .map_reads import fail
from .territoire_import import (
    MAX_TERRITORY_UPLOAD_BYTES, TerritoireImportConfigurationError,
    TerritoireImportError, TerritoryTooLarge, read_limited_body,
)

ROOT = "/api/import-sig"
MAX_SESSIONS = 4
KEEP_SECONDS = 900


@dataclass
class Source:
    id: UUID
    filename: str
    format: str
    payload: bytes
    digest: str
    deadline: float


@dataclass
class Plan:
    operation: UUID
    source: Source
    intention: str
    preview: dict
    rows: list
    revision: list


def register_sig_routes(app, access, origin):
    # Un seul fichier et un seul lot prévalidé par contexte, renouvelés ensemble.
    sources, plans = {}, {}
    guard = Lock()

    def reap():
        now = monotonic()
        for context, item in list(sources.items()):
            if item.deadline <= now:
                sources.pop(context,None)
                plans.pop(context,None)

    def decode(operation,*args):
        try:
            with sig_source.private_diagnostics():
                return operation(*args)
        except TerritoireImportConfigurationError:
            fail(503,"Le moteur SIG est indisponible.")
        except TerritoireImportError as error:
            fail(422,str(error))

    def receipt(db,operation):
        return db.rows(f"""SELECT resultat FROM {db.schema}.web_imports WHERE operation=%s
                           AND source->>'generation' IS NOT DISTINCT FROM %s""",
                       (operation,os.getenv("FIELD_DATA_EPOCH")))

    @app.get(ROOT + "/cibles")
    def carte_sig_targets(request: Request):
        with access(request,True) as db:
            return {"familles":sig_import.catalogue(db),"scr":db.crs.srid}

    @app.get(ROOT + "/cibles/{famille}")
    def carte_sig_fields(famille: str, request: Request):
        with access(request,True) as db:
            fields, geom, shapes = sig_import.descriptor(db,famille)
            return {"champs":fields,"geometrie":geom,"types":shapes,"geometrie_facultative":famille in ("systemes","ah")}

    @app.post(ROOT + "/source")
    async def edition_sig_source(request: Request, fichier: str):
        origin(request)
        def admit():
            with access(request,True) as db:
                if not any(item["autorise"] for item in sig_import.catalogue(db)):
                    fail(403,"Le compte ne dispose d’aucun droit d’import SIG.")
        await run_in_threadpool(admit)
        format_source = PurePath(fichier).suffix.lower().removeprefix(".")
        if len(fichier)>160 or format_source not in {"gpkg", "zip"} or any(ord(c)<32 for c in fichier):
            fail(422,"Choisissez un GeoPackage ou une archive Shapefile territoriale.")
        try:
            payload = bytes(await read_limited_body(request,limit=MAX_TERRITORY_UPLOAD_BYTES))
        except TerritoryTooLarge as error:
            fail(413,str(error))
        layers = await run_in_threadpool(decode,sig_source.inventory,payload) if format_source == "gpkg" else []
        context = request.headers["X-Gemapi-Context"]
        item = Source(uuid4(),PurePath(fichier.replace("\\","/")).name,format_source,payload,
                      sha256(payload).hexdigest(),monotonic()+KEEP_SECONDS)
        with guard:
            reap()
            if context not in sources and len(sources)>=MAX_SESSIONS:
                fail(429,"Les espaces de préparation SIG sont occupés. Réessayez plus tard.")
            sources[context] = item
            plans.pop(context,None)
        return {"source":item.id,"couches":layers,"format":format_source}

    @app.post(ROOT + "/source/{identifier}/prevalider")
    def edition_sig_preview(identifier: UUID, body: sig_import.Selection, request: Request):
        origin(request)
        context = request.headers["X-Gemapi-Context"]
        with access(request,True) as db:
            with guard:
                reap()
                item = sources.get(context)
                if item is None or item.id!=identifier:
                    sig_import.conflict("La source a changé ou a expiré. Rechargez le fichier SIG.")
                plans.pop(context,None)
            preview, rows, rev = decode(sig_import.validate,db,item.payload,body,item.format)
            if preview["erreurs"]:
                return preview
            intent = sha256((item.digest+body.model_dump_json()).encode()).hexdigest()
            plan = Plan(uuid4(),item,intent,preview,rows,rev)
            with guard:
                if sources.get(context) is not item:
                    sig_import.conflict("La source de ce lot a changé.")
                plans[context] = plan
            return {**preview,"operation":plan.operation}

    @app.post(ROOT + "/operations/{operation}/confirmer")
    def edition_sig_confirm(operation: UUID, request: Request):
        origin(request)
        context = request.headers["X-Gemapi-Context"]
        with access(request,import_conflicts=True) as db:
            # L'admission et le reçu utilisent la même identité que les écritures.
            db.db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",
                          ("gemapi-import/"+db.schema+"/"+str(operation),))
            previous = receipt(db,operation)
            if previous:
                result = previous[0]["resultat"]
                if not sig_import.privileges(db,result["famille"]):
                    fail(403,"Le compte ne dispose plus des droits requis.")
                return result
            with guard:
                reap()
                plan = plans.get(context)
                if plan is None or plan.operation!=operation:
                    sig_import.conflict("Prévalidation absente ou expirée. Relisez le lot.")
            family = plan.preview["famille"]
            # Sérialise le lot avec les écritures directes dans la cible.
            db.db.execute(f"LOCK TABLE {sig_import.table(db,family)} IN SHARE ROW EXCLUSIVE MODE")
            try:
                result = sig_import.apply(db,plan.preview,plan.rows,plan.revision)
            except HTTPException as error:
                if error.status_code == 409 and isinstance(error.detail,str):
                    sig_import.conflict(error.detail)
                raise
            # Une modification concurrente du périmètre de référence annule le lot.
            refs = [(name,rev) for name,rev in plan.revision if name!=family]
            if sig_import.revision(db,[name for name,_ in refs]) != refs:
                sig_import.conflict("Une référence a changé pendant l’import.")
            result.update(famille=family,operation=str(operation))
            db.db.execute(f"""INSERT INTO {db.schema}.web_imports(operation,intention,source,famille,resultat)
                VALUES (%s,%s,%s,%s,%s)""",(operation,plan.intention,Jsonb({
                    "fichier":plan.source.filename,"empreinte_sha256":plan.source.digest,
                    "couche":plan.preview["couche"],"scr_source":plan.preview["scr_source"],"scr_cible":plan.preview["scr"],
                    "generation":os.getenv("FIELD_DATA_EPOCH"),
                }),family,Jsonb(result)))
        with guard:
            if plans.get(context) is plan:
                plans.pop(context,None)
        return result

    @app.get(ROOT + "/operations/{operation}")
    def carte_sig_receipt(operation: UUID, request: Request):
        with access(request,True) as db:
            rows = receipt(db,operation)
            if not rows:
                fail(404,"Aucun reçu d’import disponible pour cette opération.")
            result = rows[0]["resultat"]
            if not sig_import.privileges(db,result["famille"]):
                fail(403,"Le compte ne dispose plus des droits requis.")
            return result
