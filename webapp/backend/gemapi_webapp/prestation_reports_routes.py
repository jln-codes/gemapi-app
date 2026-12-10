"""Présélection et génération privée de rapports depuis Base."""

from typing import Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import Field

from gemapi.reports.prestation_pdf import render_report

from . import prestation_reports_data as data
from .map_reads import fail
from .map_routes import photo_content
from .resources import frontend_directory

ROOT = "/api/base/rapports-prestations"
TASK = ROOT + "/taches/{identifier}"
OPEN_PRESTATION_REPORTS = {
    ("GET", ROOT + "/options"), ("POST", ROOT + "/compter"), ("POST", ROOT + "/taches"),
    ("GET", TASK), ("DELETE", TASK), ("GET", TASK + "/pdf"),
}
MAX_SHEETS = 300


class GenerationRequest(data.ReportQuery):
    type: Literal["fiches", "synthese"]
    fond: Literal["sans", "epure", "orthophoto"]
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")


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


def register_prestation_reports(app, read, verify_origin, jobs):
    def csrf(request: Request):
        verify_origin(request)

    def owner(request):
        return request.headers.get("X-Gemapi-Context", "")

    @app.get(ROOT + "/options")
    def base_prestation_report_options(request: Request):
        with read(request) as db:
            return data.options(db)

    @app.post(ROOT + "/compter", dependencies=[Depends(csrf)])
    def base_prestation_report_count(body: data.ReportQuery, request: Request):
        with read(request) as db:
            return data.prepare(db, body)

    @app.post(ROOT + "/taches", status_code=202, dependencies=[Depends(csrf)])
    def base_prestation_report_start(body: GenerationRequest, request: Request):
        if body.type == "fiches" and body.regroupements:
            fail(422, "Les regroupements sont réservés au rapport synthétique.")
        query = data.ReportQuery(filtres=body.filtres, regroupements=body.regroupements)
        job = None
        try:
            with read(request) as db:
                job = jobs.reserve(owner(request), query, body.revision, body.type)
                selection = data.prepare(db, query)
                if selection["revision"] != body.revision:
                    revision_obsolete()
                if not selection["effectif"]:
                    fail(422, "Aucune prestation dans cette sélection.")
                if body.type == "fiches" and selection["effectif"] > MAX_SHEETS:
                    fail(413, f"Sélectionnez au plus {MAX_SHEETS} prestations pour les fiches.")
                snapshot = data.prepare(db, query, detail=True)
                snapshot["author"] = db.db.info.user
            logo = (frontend_directory() / "branding" / "cartouche.png").read_bytes()
            return jobs.start(job, lambda progress: render_report(snapshot, kind=body.type, basemap=body.fond,
                                                                   photo_loader=report_photo, progress=progress, logo=logo))
        except Exception:
            if job:
                jobs.abandon(job)
            raise

    @app.get(TASK)
    def base_prestation_report_status(identifier: UUID, request: Request):
        with read(request):
            return jobs.status(owner(request), identifier)

    @app.delete(TASK, dependencies=[Depends(csrf)])
    def base_prestation_report_cancel(identifier: UUID, request: Request):
        with read(request):
            return jobs.status(owner(request), identifier, cancel=True)

    @app.get(TASK + "/pdf")
    def base_prestation_report_pdf(identifier: UUID, request: Request):
        with read(request) as db:
            query, revision, kind, _ = jobs.document(owner(request), identifier)
            # Une autorisation ou une sélection modifiée après génération
            # invalide le document avant toute émission de ses octets.
            if data.prepare(db, query)["revision"] != revision:
                jobs.status(owner(request), identifier, cancel=True)
                revision_obsolete()
            _, _, _, content = jobs.document(owner(request), identifier)
        filename = "fiches-prestations.pdf" if kind == "fiches" else "synthese-prestations.pdf"
        return Response(content, media_type="application/pdf", headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        })
