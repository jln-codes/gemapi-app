"""Configuration géographique dans la session PostgreSQL individuelle."""

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from .map_reads import fail
from .territoire import CONTOURS
from .territoire_import import (
    MAX_TERRITORY_UPLOAD_BYTES,
    TerritoireImportConfigurationError,
    TerritoireImportError,
    import_polygon_layer,
    validate_upload_metadata,
    read_limited_body,
    TerritoryTooLarge,
)

TABLES = {"communes": "communes", **CONTOURS}


def target(db, ensemble):
    if ensemble not in TABLES:
        fail(404, "Ensemble territorial inconnu.")
    relation = f"{db.schema}.{TABLES[ensemble]}"
    if db.db.execute("SELECT to_regclass(%s)", (relation,)).fetchone()[0] is None:
        fail(503, "Installation territoriale à effectuer par le DBA.")
    return relation


def state(db, relation, communes):
    privileges = ["INSERT", "UPDATE", "DELETE"] if communes else ["INSERT", "UPDATE"]
    return db.rows(
        f"""SELECT count(*) AS effectif,
        md5(coalesce(string_agg(id::text || '/' || xmin::text, ',' ORDER BY id),'')) AS revision,
        (SELECT bool_and(has_table_privilege(%s, p)) FROM unnest(%s::text[]) p) AS modifiable
        FROM {relation}""",
        (relation, privileges),
    )[0]


def replace(db, ensemble, records, revision, srid):
    relation = target(db, ensemble)
    communes = ensemble == "communes"
    db.db.execute(f"LOCK TABLE {relation} IN SHARE ROW EXCLUSIVE MODE")
    previous = state(db, relation, communes)
    if not previous["modifiable"]:
        fail(403, "Le remplacement requiert les droits PostgreSQL sur cet ensemble.")
    if revision != previous["revision"] or db.crs.srid != srid:
        fail(409, "Le périmètre a changé. Actualisez son état avant de remplacer.")
    geom = "ST_Multi(ST_SetSRID(ST_GeomFromWKB(wkb), %s))"
    if communes:
        codes, names, polygons = zip(*records)
        referenced = db.db.execute(
            """SELECT EXISTS (SELECT FROM pg_constraint WHERE
            contype='f' AND confrelid=%s::regclass)""",
            (relation,),
        ).fetchone()[0]
        if (
            referenced
            and db.db.execute(
                f"SELECT EXISTS(SELECT FROM {relation} WHERE NOT (insee=ANY(%s)))", (list(codes),)
            ).fetchone()[0]
        ):
            fail(409, "Des tables référencent les communes. Le retrait doit être examiné par le DBA.")
        db.db.execute(
            f"""INSERT INTO {relation} (insee,nom,geom)
            SELECT code,nom,{geom} FROM unnest(%s::text[],%s::text[],%s::bytea[]) AS s(code,nom,wkb)
            ON CONFLICT(insee) DO UPDATE SET nom=excluded.nom,geom=excluded.geom""",
            (srid, list(codes), list(names), [p.wkb for p in polygons]),
        )
        db.db.execute(f"DELETE FROM {relation} WHERE NOT(insee=ANY(%s))", (list(codes),))
    else:
        db.db.execute(
            f"""INSERT INTO {relation} (id,geom)
            VALUES (1,ST_Multi(ST_SetSRID(ST_GeomFromWKB(%s),%s)))
            ON CONFLICT(id) DO UPDATE SET geom=excluded.geom""",
            (records[0][2].wkb, srid),
        )
    return {
        **state(db, relation, communes),
        "precedent": previous["effectif"],
        "couche": records[0][2].source_layer,
    }


def register_territorial_routes(app, access, origin):
    @app.get("/api/territoires/{ensemble}")
    def carte_territoriale(ensemble: str, request: Request, geometrie: bool = False):
        with access(request, True) as db:
            relation = target(db, ensemble)
            result = state(db, relation, ensemble == "communes")
            if geometrie:
                props = (
                    "jsonb_build_object('insee',insee,'nom',nom)"
                    if ensemble == "communes"
                    else "'{}'::jsonb"
                )
                result["features"] = db.rows(
                    f"""SELECT 'Feature' AS type,id,{props} AS properties,
                    ST_AsGeoJSON(ST_Transform(geom,4326))::json AS geometry FROM {relation} ORDER BY id"""
                )
            return result

    @app.post("/api/territoires/{ensemble}")
    async def edition_territoriale(
        ensemble: str, request: Request, fichier: str, couche: str | None = None
    ):
        origin(request)
        revision = request.headers.get("if-match")
        if not revision:
            fail(428, "Relisez l’état avant le remplacement.")

        def admission():
            with access(request, True) as db:
                relation = target(db, ensemble)
                if not state(db, relation, ensemble == "communes")["modifiable"]:
                    fail(403, "Le remplacement requiert les droits PostgreSQL sur cet ensemble.")
                return db.crs

        crs = await run_in_threadpool(admission)
        mime = request.headers.get("content-type")
        try:
            validate_upload_metadata(fichier, mime)
            body = await read_limited_body(request, limit=MAX_TERRITORY_UPLOAD_BYTES)
            records = await run_in_threadpool(
                import_polygon_layer,
                bytes(body),
                business_crs=crs,
                filename=fichier,
                content_type=mime,
                ensemble=ensemble,
                layer_name=couche,
            )
        except TerritoryTooLarge as exc:
            fail(413, str(exc))
        except TerritoireImportError as exc:
            detail = str(exc)
            if exc.available_layers:
                detail += " Couches disponibles : " + ", ".join(exc.available_layers)
            fail(422, detail)
        except TerritoireImportConfigurationError:
            fail(503, "Le moteur SIG est indisponible.")

        def save():
            with access(request) as db:
                return replace(db, ensemble, records, revision, crs.srid)

        return await run_in_threadpool(save)
