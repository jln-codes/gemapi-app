"""Attestation éphémère de la session PostgreSQL individuelle pour QGIS."""

import hashlib
import json
import re

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from .auth import NO_STORE


def register_qgis_media_session(app, auth):
    @app.post("/api/qgis/media-session")
    def qgis_media_session(request: Request):
        auth.same_origin(request)
        nonce = request.headers.get("X-Gemapi-Challenge", "")
        if not auth.secure:
            raise HTTPException(403, "L’accès QGIS aux médias exige HTTPS.", headers=NO_STORE)
        if not re.fullmatch(r"[a-f0-9]{64}", nonce):
            raise HTTPException(400, "Défi d’admission invalide.", headers=NO_STORE)
        with auth.sessions.transaction(auth.token(request), expected=request.headers.get("X-Gemapi-Context", ""),
                                       activity=True, readonly=True) as session:
            row = session.connection.execute("""
                SELECT a.pid, a.datid::text, n.oid::text, n.nspname, a.usename,
                       (extract(epoch FROM pg_catalog.pg_postmaster_start_time())*1000000)::bigint::text,
                       (extract(epoch FROM a.backend_start)*1000000)::bigint::text
                FROM pg_catalog.pg_stat_activity a CROSS JOIN pg_catalog.pg_namespace n
                WHERE a.pid=pg_catalog.pg_backend_pid() AND n.nspname=%s AND a.usename=session_user
                  AND a.datname=current_database() AND a.backend_start IS NOT NULL
            """, (session.schema,)).fetchone()
            if not row:
                raise HTTPException(403, "La session PostgreSQL ne peut pas être attestée.", headers=NO_STORE)
            identity = json.dumps([nonce, *row], ensure_ascii=False, separators=(",", ":")).encode()
            return JSONResponse({"pid": row[0], "proof": hashlib.sha256(identity).hexdigest()}, headers=NO_STORE)
