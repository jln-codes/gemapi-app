"""Lecture HTTP des médias de l'instance attestée. Les accès restent en mémoire."""
import hashlib
from http import client, cookies
import json
import os
import re
import secrets
import ssl
import time
from urllib.parse import urlsplit
from uuid import UUID

from .postgres_901 import literal


CONNECT_TIMEOUT = 7
RESPONSE_TIMEOUT = 30


class MediaError(ValueError):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


def configured_origin():
    origin = os.environ.get("GEMAPI_WEB_ORIGIN", "")
    try:
        parts = urlsplit(origin)
        port = parts.port
    except ValueError:
        raise MediaError("Origine HTTPS de la webapp incorrecte.") from None
    if (parts.scheme != "https" or not parts.hostname or parts.username is not None
            or parts.password is not None or not re.fullmatch(r"[a-zA-Z0-9.\[\]:-]+", parts.netloc)
            or origin != "https://" + parts.netloc or port == 0):
        raise MediaError("Demandez à l’administrateur de configurer GEMAPI_WEB_ORIGIN avec l’origine HTTPS de la webapp.")
    return origin


class MediaSession:
    def __init__(self):
        self.origin = configured_origin()
        self.address = urlsplit(self.origin)
        self.tls = ssl.create_default_context()
        self.cookie = ""
        self.context = ""
        self.verified = False

    def verify_origin(self):
        connection = client.HTTPSConnection(self.address.hostname, self.address.port, timeout=CONNECT_TIMEOUT, context=self.tls)
        try:
            connection.connect()
        except (OSError, client.HTTPException):
            raise MediaError("L’identité HTTPS de la webapp n’a pas pu être vérifiée.") from None
        finally:
            connection.close()

    def _request(self, method, path, *, payload=None, headers=None, image=False):
        if self.origin != configured_origin():
            raise MediaError("L’origine HTTPS de l’instance a changé.")
        request_headers = {"Origin": self.origin, "X-Gemapi-CSRF": "1",
                           "X-Gemapi-Context": self.context, **(headers or {})}
        if self.cookie:
            request_headers["Cookie"] = self.cookie
        if payload is not None:
            request_headers["Content-Type"] = "application/json"
        connection = client.HTTPSConnection(self.address.hostname, self.address.port, timeout=CONNECT_TIMEOUT, context=self.tls)
        try:
            connection.connect()
            connection.sock.settimeout(RESPONSE_TIMEOUT)
            body = json.dumps(payload).encode() if payload is not None else None
            connection.request(method, path, body=body, headers=request_headers)
            with connection.getresponse() as response:
                if response.status != 200:
                    if response.status in (401, 403, 409):
                        self.verified = False
                    raise MediaError(f"Accès à la webapp refusé (HTTP {response.status}).", response.status)
                limit = 2 * 1024 * 1024 if image else 8192
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise MediaError("Réponse de la webapp trop volumineuse.")
                if image:
                    mime = response.getheader("Content-Type", "").partition(";")[0]
                    if mime != "image/jpeg" or not data.startswith(b"\xff\xd8\xff"):
                        raise MediaError("L’aperçu reçu n’est pas une photographie JPEG.")
                    return data
                if path == "/api/auth/login":
                    jar = cookies.SimpleCookie(response.getheader("Set-Cookie", ""))
                    item = jar.get("__Host-gemapi_session")
                    if not item or not item["secure"] or item["domain"] or item["path"] != "/" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", item.value):
                        raise MediaError("Cookie de session HTTPS non conforme.")
                    self.cookie = f"{item.key}={item.value}"
                return json.loads(data)
        except TimeoutError:
            raise MediaError("Le délai de réponse de la webapp a été dépassé.") from None
        except (OSError, client.HTTPException, UnicodeError, json.JSONDecodeError):
            raise MediaError("La connexion HTTPS à l’origine configurée a échoué.") from None
        finally:
            connection.close()

    def login(self, db, password):
        identity = self._request("POST", "/api/auth/login", payload={"login": db.login, "password": password})
        try:
            self.context = str(UUID(identity["context"]))
            if identity["login"] != db.login:
                raise MediaError("Le compte Web diffère du compte PostgreSQL.")
            nonce = secrets.token_hex(32)
            started = time.monotonic()
            reply = self._request("POST", "/api/qgis/media-session", headers={"X-Gemapi-Challenge": nonce})
            pid = int(reply["pid"])
            if not 0 < pid < 2**31:
                raise MediaError("Session PostgreSQL inconnue.")
            rows = db.executeSql(f"""
                SELECT a.pid, a.datid::text, n.oid::text, n.nspname, a.usename,
                       (extract(epoch FROM pg_catalog.pg_postmaster_start_time())*1000000)::bigint::text,
                       (extract(epoch FROM a.backend_start)*1000000)::bigint::text
                FROM pg_catalog.pg_stat_activity a CROSS JOIN pg_catalog.pg_namespace n
                WHERE a.pid={pid} AND a.datname=current_database() AND a.usename=session_user
                  AND n.nspname={literal(db.schema)} AND a.backend_start IS NOT NULL
            """)
            if len(rows) == 1:
                row = [int(rows[0][0]), *(str(value) for value in rows[0][1:])]
                identity = json.dumps([nonce, *row], ensure_ascii=False, separators=(",", ":")).encode()
                self.verified = (time.monotonic() - started <= 10 and
                                 secrets.compare_digest(hashlib.sha256(identity).hexdigest(), str(reply["proof"])))
            if not self.verified:
                raise MediaError("Le serveur PostgreSQL, le schéma ou le compte diffère entre la webapp et QGIS.")
        except Exception:
            self.close()
            raise

    def preview(self, uid, slot):
        if not self.verified or slot not in (1, 2):
            raise MediaError("Session médias non vérifiée.")
        return self._request("GET", f"/api/consultation/prestations/{UUID(str(uid))}/photos/{slot}?variant=preview", image=True)

    def visit_preview(self, uid):
        if not self.verified:
            raise MediaError("Session médias non vérifiée.")
        return self._request("GET", f"/api/photos/{UUID(str(uid))}/content?variant=preview", image=True)

    def close(self):
        try:
            if self.cookie and self.context:
                self._request("POST", "/api/auth/logout")
        except MediaError:
            pass
        finally:
            self.cookie = self.context = ""
            self.verified = False
