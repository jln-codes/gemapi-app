"""Contrats privés de Base, sur la même connexion de session que Carte."""

import csv
import io
from uuid import UUID

from fastapi import Depends, Path, Query, Request
from fastapi.responses import Response

from . import base_reads, base_reports, base_statistics
from .geopackage import DataGeoPackageError, build_geopackage
from .map_reads import PARENTS, HeritageScope, fail
from .resources import frontend_directory
from .surveillance import OBSERVATION_ORDER

REPORT_PATHS = {k: f"/api/{path}/{{{param}}}/desordres/catalogue"
                for k, (path, param) in base_reports.SCOPES.items()}
OPEN_BASE = {("GET", path) for path in ["/api/base-summary", "/api/data/view-catalog",
             "/api/desordres/{desordre_id}/pdf", "/api/help/documents", "/api/help/documents/{document_id}",
             *REPORT_PATHS.values(), *(p + "/pdf" for p in REPORT_PATHS.values())]}
OPEN_BASE.update(("POST", "/api/data/" + op) for op in ("view-query", "export-csv", "export-gpkg"))
OPEN_BASE.add(("POST", "/api/base/statistiques"))
OBSERVATION_PARENTS = {family: fk for fk, family in PARENTS["observations"].items()}


def csv_export_value(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def download(content, media_type, filename):
    return Response(content, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"',
                                                            "X-Content-Type-Options": "nosniff"})


def register_base_routes(app, read, verify_origin):
    def csrf(request: Request):
        verify_origin(request)

    @app.get("/api/base-summary")
    def base_summary(request: Request):
        with read(request) as db:
            return base_reads.summary(db, HeritageScope())

    @app.post("/api/base-summary", dependencies=[Depends(csrf)])
    def base_filtered_summary(body: HeritageScope, request: Request):
        with read(request) as db:
            return base_reads.summary(db, body)

    @app.post("/api/base/statistiques", dependencies=[Depends(csrf)])
    def base_statistics_summary(body: base_statistics.StatisticsRequest, request: Request):
        with read(request) as db:
            return base_statistics.statistics(db, body)

    @app.get("/api/base/digues/{id}/bilan-troncons-virtuels")
    def base_bilan_troncons(id: UUID, request: Request):
        with read(request) as db:
            return base_reports.sector_balance(db, id)

    @app.get("/api/data/view-catalog")
    def base_view_catalog(request: Request):
        with read(request):
            return {**base_reads.catalogue(), "observation_parents": OBSERVATION_PARENTS,
                    "parents_with_children": sorted({family for parents in PARENTS.values() for family in parents.values()})}

    @app.get("/api/base/suivi/{famille}/{id}")
    def base_followup(famille: str, id: UUID, request: Request, offset: int = Query(0, ge=0),
                      photographies: bool = False):
        with read(request) as db:
            if photographies or famille in ("observations", "prestations"):
                direct_parent = {"observations": "observation_id", "prestations": "prestation_id"}.get(famille)
                if direct_parent:
                    predicate = f"p.{direct_parent}=%s"
                    order = "ordre,id"
                else:
                    parent = OBSERVATION_PARENTS.get(famille)
                    if not parent:
                        fail(404, "Cette famille ne porte pas de photographies directes ou de suivi.")
                    predicate = f"o.{parent}=%s"
                    order = "coalesce(date_photo,date_observation) DESC,ordre,id"
                rows = db.rows(f"""WITH photos AS (
                    SELECT p.id,p.designation,p.ordre,p.date_photo,p.photographe,p.commentaire,p.prestation_id,
                        p.observation_id,o.date_observation,o.designation AS observation,p.storage_key IS NOT NULL AS media
                    FROM {db.schema}.photos p LEFT JOIN {db.schema}.observations o ON o.id=p.observation_id
                    WHERE {predicate})
                    SELECT total,page.* FROM (SELECT count(*) AS total FROM photos) n
                    LEFT JOIN (SELECT * FROM photos ORDER BY {order} LIMIT 20 OFFSET %s) page ON true
                    ORDER BY {order}""", (id, offset))
                total = rows[0]["total"]
                page = {"items": [{k: v for k, v in row.items() if k != "total"} for row in rows if row["id"]]}
                if photographies:
                    page["total"] = total
                else:
                    page["suite"] = offset + 20 if offset + 20 < total else None
                return page
            else:
                parent = OBSERVATION_PARENTS.get(famille)
                if not parent:
                    fail(404, "Cette famille ne porte pas d’observations directes.")
                sql = f"""SELECT o.id, o.designation, o.date_observation, o.observateur, o.evolution,
                    o.suite, o.nombre_desordres, o.valid, u.libelle AS urgence, s.libelle AS suite_apporter
                    FROM {db.schema}.observations o
                    LEFT JOIN {db.schema}.urgences u ON u.id=o.urgence_id
                    LEFT JOIN {db.schema}.suites_apporter s ON s.id=o.suite_apporter_id
                    WHERE o.{parent}=%s ORDER BY {OBSERVATION_ORDER}"""
            rows = db.rows(sql + " LIMIT 21 OFFSET %s", (id, offset))
            return {"items": rows[:20], "suite": offset + 20 if len(rows) > 20 else None}

    @app.post("/api/data/view-query", dependencies=[Depends(csrf)])
    def base_query(body: base_reads.ViewRequest, request: Request):
        with read(request) as db:
            return base_reads.view(db, body)

    @app.post("/api/data/export-csv", dependencies=[Depends(csrf)])
    def base_csv(body: base_reads.ViewRequest, request: Request):
        with read(request) as db:
            result = base_reads.view(db, body, export=True)
        output = io.StringIO(newline="")
        writer = csv.writer(output, delimiter=";")
        writer.writerow([*([] if body.axes else ["Identifiant racine"]), *(c["label"] for c in result["columns"])])
        for row in result["rows"]:
            writer.writerow([*([] if body.axes else [row["id"]]), *map(csv_export_value, row["values"])])
        with read(request):
            return download("\ufeff" + output.getvalue(), "text/csv; charset=utf-8", "gemapi-vue.csv")

    @app.post("/api/data/export-gpkg", dependencies=[Depends(csrf)])
    def base_gpkg(body: base_reads.ViewRequest, request: Request):
        with read(request) as db:
            result = base_reads.view(db, body, export=True, spatial=True)
            srid = db.crs.srid
        try:
            content = build_geopackage(result, [body.root], srid=srid, include_unlocated=True)
        except DataGeoPackageError as exc:
            fail(422, str(exc))
        with read(request):
            return download(content, "application/geopackage+sqlite3", "gemapi-vue.gpkg")

    @app.get("/api/desordres/{desordre_id}/pdf")
    def base_disorder_pdf(desordre_id: UUID, request: Request):
        with read(request) as db:
            sheets = base_reports.sheets(db, [{"id": desordre_id}])
        content = base_reports.render(sheets)
        with read(request):
            return download(content, "application/pdf", "fiche-desordre.pdf")

    def scoped(family, pdf):
        parameter = base_reports.SCOPES[family][1]

        def base_catalogue(request: Request, identifier: UUID = Path(alias=parameter)):
            with read(request) as db:
                payload = base_reports.catalog(db, family, identifier)
                if not pdf:
                    return payload
                sheets = base_reports.sheets(db, payload["items"])
            content = base_reports.render(sheets)
            with read(request):
                return download(content, "application/pdf", "catalogue-desordres.pdf")
        return base_catalogue

    for family, path in REPORT_PATHS.items():
        for pdf in (False, True):
            app.add_api_route(path + ("/pdf" if pdf else ""), scoped(family, pdf), methods=["GET"],
                              name=f"base_catalogue_{family}" + ("_pdf" if pdf else ""))

    guide = {"id": "6ac80af2c1260bd7", "path": "docs/consultation.md", "label": "Consulter le patrimoine dans Base"}

    @app.get("/api/help/documents")
    def base_help(request: Request):
        with read(request):
            return {"documents": [guide]}

    @app.get("/api/help/documents/{document_id}")
    def base_help_document(document_id: str, request: Request):
        with read(request):
            if document_id != guide["id"]:
                fail(404, "Document inconnu.")
        return {**guide, "content": (frontend_directory() / "consultation.md").read_text(encoding="utf-8")}
