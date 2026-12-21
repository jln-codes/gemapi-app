"""Présélection et génération privée de rapports depuis Base."""

from typing import Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator

from gemapi.reports.disorder_pdf import render_disorder_report
from gemapi.reports.prestation_pdf import render_report

from . import disorder_reports_data, prestation_reports_data
from .base_routes import require_body_filters
from .map_reads import fail
from .map_routes import photo_content
from .resources import frontend_directory

ROOT_PRESTATIONS = "/api/base/rapports-prestations"
ROOT_DESORDRES = "/api/base/rapports-desordres"
OPEN_REPORTS = {
    (method, root + suffix) for root in (ROOT_PRESTATIONS, ROOT_DESORDRES)
    for method, suffix in (("GET", "/options"), ("POST", "/compter"), ("POST", "/taches"),
                           ("GET", "/taches/{identifier}"), ("DELETE", "/taches/{identifier}"),
                           ("GET", "/taches/{identifier}/pdf"))
}
OPEN_REPORTS.add(("POST", ROOT_DESORDRES + "/catalogue"))
MAX_SHEETS = 300


class GenerationSettings(BaseModel):
    type: Literal["fiches", "synthese"]
    fond: Literal["sans", "epure", "orthophoto"]
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")


class GenerationRequest(prestation_reports_data.ReportQuery, GenerationSettings):
    photo_count: Literal[0, 1, 2] = 2

    @model_validator(mode="after")
    def detailed_without_groups(self):
        if self.type == "fiches" and self.regroupements:
            raise ValueError("Les regroupements sont réservés au rapport synthétique.")
        return self


class DisorderGenerationRequest(disorder_reports_data.ReportQuery, GenerationSettings):
    photo_mode: Literal["none", "recent", "ends", "all"] = "all"
    photo_count: int = Field(default=2, ge=1, le=disorder_reports_data.MAX_PHOTOS)

    @model_validator(mode="after")
    def detailed_without_groups(self):
        if self.type == "fiches" and self.regroupements:
            raise ValueError("Les regroupements sont réservés au rapport synthétique.")
        return self


def revision_obsolete():
    fail(409, {"code": "revision_obsolete",
               "message": "Les données ont changé depuis le comptage. Vérifiez le nouvel effectif."})


def report_photo(key):
    try:
        # L'instantané privé contient des références du schéma connecté. Le
        # service média applique le magasin, le format et les limites existants.
        return photo_content(key, "preview").body
    except HTTPException as error:
        if error.status_code not in (404, 413):
            raise
        return None


def register_reports(app, read, verify_origin, jobs):
    _register(app, read, verify_origin, jobs, ROOT_PRESTATIONS, prestation_reports_data, GenerationRequest,
              lambda snapshot, **settings: render_report(snapshot, **settings), "prestations")
    _register(app, read, verify_origin, jobs, ROOT_DESORDRES, disorder_reports_data, DisorderGenerationRequest,
              render_disorder_report, "désordres")


def _register(app, read, verify_origin, jobs, root, data, generation_model, render, family):
    query_model = data.ReportQuery
    task = root + "/taches/{identifier}"
    def csrf(request: Request):
        verify_origin(request)

    checks = [Depends(csrf), Depends(require_body_filters)]

    if root == ROOT_DESORDRES:
        @app.post(root + "/catalogue", dependencies=checks)
        def base_report_catalogue(body: query_model, request: Request):
            with read(request) as db:
                return data.catalogue(db, body)

    def owner(request):
        return request.headers.get("X-Gemapi-Context", "")

    @app.get(root + "/options")
    def base_report_options(request: Request):
        with read(request) as db:
            return data.options(db)

    @app.post(root + "/compter", dependencies=checks)
    def base_report_count(body: query_model, request: Request):
        with read(request) as db:
            return data.prepare(db, body)

    @app.post(root + "/taches", status_code=202, dependencies=checks)
    def base_report_start(body: generation_model, request: Request):
        query = query_model(filtres=body.filtres, regroupements=body.regroupements)
        job = None
        try:
            with read(request) as db:
                job = jobs.reserve(owner(request), query, body.revision, body.type)
                selection = data.prepare(db, query)
                if selection["revision"] != body.revision:
                    revision_obsolete()
                if not selection["effectif"]:
                    fail(422, "Cette sélection est vide.")
                if body.type == "fiches" and selection["effectif"] > MAX_SHEETS:
                    fail(413, f"Sélectionnez au plus {MAX_SHEETS} {family} pour les fiches.")
                settings = {"kind": body.type, "photo_count": body.photo_count}
                if isinstance(body, DisorderGenerationRequest):
                    settings["photo_mode"] = body.photo_mode
                snapshot = data.prepare(db, query, detail=True, **settings)
                snapshot["author"] = db.db.info.user
            logo = (frontend_directory() / "branding" / "cartouche.png").read_bytes()
            return jobs.start(job, lambda progress: render(snapshot, kind=body.type, basemap=body.fond,
                                                                   photo_loader=report_photo, progress=progress, logo=logo))
        except Exception:
            if job:
                jobs.abandon(job)
            raise

    @app.get(task)
    def base_report_status(identifier: UUID, request: Request):
        with read(request):
            return jobs.status(owner(request), identifier, query_type=query_model)

    @app.delete(task, dependencies=[Depends(csrf)])
    def base_report_cancel(identifier: UUID, request: Request):
        with read(request):
            return jobs.status(owner(request), identifier, cancel=True, query_type=query_model)

    @app.get(task + "/pdf")
    def base_report_pdf(identifier: UUID, request: Request):
        with read(request) as db:
            query, revision, kind, _ = jobs.document(owner(request), identifier, query_type=query_model)
            # Une autorisation ou une sélection modifiée après génération
            # invalide le document avant toute émission de ses octets.
            if data.prepare(db, query)["revision"] != revision:
                jobs.status(owner(request), identifier, cancel=True, query_type=query_model)
                revision_obsolete()
            _, _, _, content = jobs.document(owner(request), identifier, query_type=query_model)
        filename = f"{kind}-{root.rsplit('-',1)[1]}.pdf"
        if root == ROOT_DESORDRES and kind == "fiches":
            if len(query.filtres.objet) == 1:
                filename = "fiche-desordre.pdf"
            elif data.single_scope(query.filtres):
                filename = "catalogue-desordres.pdf"
        return Response(content, media_type="application/pdf", headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        })
