"""Distribution QGIS de la destination validée par la session individuelle."""
from fastapi import HTTPException, Request


def register_qgis(app, auth):
    @app.get("/api/qgis/archive")
    def archive(request: Request):
        context = request.headers.get("X-Gemapi-Context", "")
        with auth.sessions.transaction(auth.token(request), expected=context, readonly=True):
            raise HTTPException(503, "Kit QGIS PostgreSQL 901 en attente de qualification.")
