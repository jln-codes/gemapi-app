"""Distribution QGIS de la destination validée par la session individuelle."""
import hashlib
from io import BytesIO
from pathlib import Path
from uuid import UUID
from zipfile import ZipFile
import os

from fastapi import HTTPException, Request
from fastapi.responses import Response

from .database import read_business_crs
from .resources import frontend_directory


PRODUCTION_ARCHIVES = Path("/run/gemapi-qgis")


def register_qgis(app, auth):
    @app.get("/api/qgis/archive")
    def archive(request: Request):
        context = request.headers.get("X-Gemapi-Context", "")
        with auth.sessions.transaction(auth.token(request), expected=context, readonly=True) as session:
            if session.schema != "gemapi":
                raise HTTPException(404, "Ce schéma ne dispose pas de projet QGIS qualifié.")
            if auth.demo:
                folder = frontend_directory() / "qgis"
                output = BytesIO()
                try:
                    with ZipFile(output, "w") as bundle:
                        for name in ("prestations_demo.qgz", "gemapi-app.zip"):
                            bundle.write(folder / name, name)
                except FileNotFoundError:
                    raise HTTPException(503, "Distribution QGIS de démonstration absente.") from None
                content = output.getvalue()
            else:
                srid = read_business_crs(session.connection, session.schema).srid
                instance = UUID(os.environ["FIELD_INSTANCE_ID"])
                path = PRODUCTION_ARCHIVES / f"{instance}-{srid}.zip"
                try:
                    content = path.read_bytes()
                except FileNotFoundError:
                    raise HTTPException(503, "Archive QGIS de production non installée.") from None
                if hashlib.sha256(content).hexdigest() != os.getenv("GEMAPI_QGIS_SHA256"):
                    raise HTTPException(503, "Empreinte de l’archive QGIS incompatible.")
        return Response(content, media_type="application/zip", headers={
            "Content-Disposition": 'attachment; filename="gemapi-qgis.zip"',
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
