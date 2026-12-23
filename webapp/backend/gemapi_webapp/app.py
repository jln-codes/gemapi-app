"""Entrée FastAPI du socle gemapi.app."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import httpx
import hashlib
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers, QueryParams
from starlette.staticfiles import NotModifiedResponse
from starlette.concurrency import run_in_threadpool

from .assistant_routes import OPEN_ASSISTANT, register_assistant
from .lidar_routes import OPEN_LIDAR, register_lidar_routes
from .diagnostic_routes import register_diagnostic
from .lidar_preload import Preload
from .environment_routes import OPEN_ENVIRONMENT, register_environment_routes
from .edit_routes import OPEN_WRITES, register_edit_routes
from .base_routes import OPEN_BASE, register_base_routes
from .map_routes import OPEN_HISTORICAL, register_map_routes
from .prestation_reports_jobs import ReportJobs
from .prestation_reports_routes import OPEN_REPORTS, register_reports
from .change_stream import ChangeStream
from .auth import Authentication
from .basemap_catalog import basemap_catalog_payload
from .protected_routes import register_closed_routes
from .qgis_distribution import register_qgis
from .qgis_media_session import register_qgis_media_session
from .resources import frontend_directory

FRONTEND_DIRECTORY = frontend_directory()
APP_VERSION = "0.1.0"
QGIS_ARCHIVE_ENABLED = False  # Suspension temporaire ARCHITECTURE-WEB-01.


def calculate_frontend_build_id(frontend_directory: Path) -> str:
    """Calcule un identifiant stable à partir des chemins et contenus frontend."""

    digest = hashlib.sha256()
    files = sorted(
        path for path in frontend_directory.rglob("*") if path.is_file()
    )
    for path in files:
        relative_path = (
            path.relative_to(frontend_directory).as_posix().encode("utf-8")
        )
        content = path.read_bytes()
        digest.update(len(relative_path).to_bytes(8, "big"))
        digest.update(relative_path)
        digest.update(len(content).to_bytes(8, "big"))
        digest.update(content)
    return digest.hexdigest()[:12]


# Le répertoire est parcouru une seule fois au chargement de l'application.
BUILD_ID = calculate_frontend_build_id(FRONTEND_DIRECTORY)


def require_build(version: str | None) -> None:
    if version is not None and version != BUILD_ID:
        raise HTTPException(409, "Version du shell indisponible.", headers={"Cache-Control": "no-cache"})


class ShellAsset(FileResponse):
    """Seul l’ETag versionné autorise à compléter un téléchargement interrompu."""

    def _should_use_range(self, http_if_range: str) -> bool:
        # Starlette consulte normalement aussi Last-Modified, volontairement
        # absent ici car deux générations peuvent avoir le même horodatage.
        return http_if_range == self.headers["etag"]


class ShellFiles(StaticFiles):
    async def get_response(self, path, scope):
        require_build(QueryParams(scope["query_string"]).get("v"))
        return await super().get_response(path, scope)

    def file_response(self, full_path, stat_result, scope, status_code=200):
        versioned = "v" in QueryParams(scope["query_string"])
        response = ShellAsset(full_path, status_code=status_code, stat_result=stat_result,
                                headers={"Cache-Control": "public, max-age=31536000, immutable" if versioned else "no-cache"})
        # Deux images successives peuvent livrer des ressources de même taille et mtime.
        resource_tag = response.headers["etag"].strip('"')
        response.headers["etag"] = f'"{BUILD_ID}-{resource_tag}"'
        del response.headers["last-modified"]
        if self.is_not_modified(response.headers, Headers(scope=scope)):
            return NotModifiedResponse(response.headers)
        return response


def shell_document(filename: str, version: str | None) -> FileResponse:
    require_build(version)
    return FileResponse(FRONTEND_DIRECTORY / filename, headers={"Cache-Control": "no-store"})


def create_app() -> FastAPI:
    auth = Authentication()
    changes = ChangeStream()
    reports = ReportJobs(auth.sessions.context_active)
    preload = Preload()

    async def reap_reports(stop):
        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=5)
            except TimeoutError:
                await run_in_threadpool(reports.reap)

    @asynccontextmanager
    async def lifespan(app):
        async with auth.lifespan(app), httpx.AsyncClient(timeout=45, trust_env=False, follow_redirects=False) as client:
            app.state.lidar_http_client = client
            stop_reports = asyncio.Event()
            report_cleanup = asyncio.create_task(reap_reports(stop_reports))
            try:
                yield
            finally:
                await preload.close()
                stop_reports.set()
                await report_cleanup
                await run_in_threadpool(reports.close)
                await changes.close()

    application = FastAPI(title="gemapi.app", version=APP_VERSION, lifespan=lifespan)
    auth.register(application)
    if QGIS_ARCHIVE_ENABLED:
        register_qgis(application, auth)
    register_qgis_media_session(application, auth)
    changes.register(application, auth)

    @application.get("/static/qgis/{artifact:path}", include_in_schema=False)
    def hide_demo_artifacts(artifact: str):
        raise HTTPException(404)

    @application.get("/", include_in_schema=False)
    def index():
        return FileResponse(FRONTEND_DIRECTORY / "login.html", headers={
            "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "default-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        })

    @application.get("/carte", include_in_schema=False)
    def map_page(v: str | None = None):
        return shell_document("map.html", v)

    @application.get("/dev/lidar", include_in_schema=False)
    def lidar_prototype_page():
        if (os.getenv("GEMAPI_ENVIRONMENT", "").lower() not in {"development", "local", "test"}
                or os.getenv("LIDAR_PROTOTYPE_ENABLED") != "1"):
            raise HTTPException(404, "Page introuvable.")
        return FileResponse(Path(__file__).with_name("lidar_prototype.html"),
                            headers={"Cache-Control": "no-store"})

    @application.get("/base", include_in_schema=False)
    def data_page(v: str | None = None):
        return shell_document("data.html", v)

    @application.get("/manifest.webmanifest", include_in_schema=False)
    def web_manifest():
        return RedirectResponse("/branding/site.webmanifest")

    @application.get("/branding/site.webmanifest", include_in_schema=False)
    def brand_manifest(v: str | None = None):
        require_build(v)
        return FileResponse(FRONTEND_DIRECTORY / "branding" / "site.webmanifest",
                            media_type="application/manifest+json", headers={"Cache-Control": "no-cache"})

    @application.get("/service-worker.js", include_in_schema=False)
    def service_worker(v: str | None = None):
        require_build(v)
        script = (FRONTEND_DIRECTORY / "service-worker.js").read_bytes()
        return Response(f'const GEMAPI_BUILD_ID = "{BUILD_ID}";\n'.encode() + script,
                        media_type="application/javascript", headers={"Cache-Control": "no-cache"})

    @application.get("/api/config")
    def frontend_config():
        return JSONResponse({"build_id": BUILD_ID, "app_version": APP_VERSION},
                            headers={"Cache-Control": "no-store"})

    @application.get("/api/basemaps")
    def basemap_catalog():
        return JSONResponse(basemap_catalog_payload(), headers={"Cache-Control": "no-store"})

    @application.get("/api/health")
    def health():
        return {"status": "ok"}

    register_closed_routes(application, OPEN_HISTORICAL | OPEN_BASE | OPEN_WRITES | OPEN_ENVIRONMENT |
                           OPEN_LIDAR | OPEN_ASSISTANT | OPEN_REPORTS)
    register_assistant(application, auth)
    register_lidar_routes(application, auth)
    register_diagnostic(application, auth, APP_VERSION, BUILD_ID, preload)
    register_environment_routes(application, auth)
    read = register_map_routes(application, auth)
    register_base_routes(application, read, auth.same_origin)
    register_reports(application, read, auth.same_origin, reports)
    register_edit_routes(application, auth)
    application.mount("/branding", ShellFiles(directory=FRONTEND_DIRECTORY / "branding"), name="branding")
    application.mount("/static", ShellFiles(directory=FRONTEND_DIRECTORY), name="static")
    return application


app = create_app()
