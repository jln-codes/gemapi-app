"""Signal transactionnel partagé par les sessions du processus FastAPI."""
import asyncio
import json
from contextlib import suppress

import psycopg
from fastapi import Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from psycopg import sql

from . import sessions, session_database



class ChangeStream:
    def __init__(self):
        self.wakeup = asyncio.Event()
        self.listener = None

    async def close(self):
        if self.listener:
            self.listener.cancel()
            with suppress(asyncio.CancelledError):
                await self.listener
            self.listener = None

    async def listen(self, sessions):
        # Un seul emprunt bref de connexion inactive par cycle pour le processus.
        # Aucun identifiant SQL supplémentaire ni transaction ouverte pendant l’attente.
        while True:
            try:
                if await run_in_threadpool(sessions.poll_changes):
                    self.signal()
            except psycopg.Error:
                self.signal()
                await asyncio.sleep(2)
            await asyncio.sleep(0.25)

    def signal(self):
        previous, self.wakeup = self.wakeup, asyncio.Event()
        previous.set()

    def register(self, app, auth):
        @app.get("/api/consultation/modifications")
        async def modifications(request: Request):
            token = auth.token(request)
            context = request.headers.get("X-Gemapi-Context", "")

            def snapshot():
                with auth.sessions.transaction(token, expected=context, readonly=True) as session:
                    query = sql.SQL("SELECT famille, revision::text FROM {}.web_revisions").format(
                        sql.Identifier(session.schema))
                    return dict(session.connection.execute(query).fetchall())

            if self.listener is None or self.listener.done():
                self.listener = asyncio.create_task(self.listen(auth.sessions))
            wake = self.wakeup
            first = await run_in_threadpool(snapshot)

            async def events():
                pending, current, previous = wake, first, None
                while True:
                    if current != previous:
                        yield "data: " + json.dumps(current, separators=(",", ":")) + "\n\n"
                        previous = current
                    else:
                        yield ": veille\n\n"
                    try:
                        await asyncio.wait_for(pending.wait(), 20)
                    except TimeoutError:
                        pass
                    # Prendre le prochain signal AVANT la relecture. Le délai
                    # borne le rattrapage même si LISTEN est déconnecté.
                    pending = self.wakeup
                    try:
                        current = await run_in_threadpool(snapshot)
                    except (sessions.NoSession, sessions.WrongContext, sessions.Capacity,
                            session_database.AccessDenied, session_database.DatabaseUnavailable, psycopg.Error):
                        # Le flux est déjà ouvert. Le reconnect soumettra à nouveau
                        # le cookie et le contexte à l'admission avant les en-têtes.
                        return

            return StreamingResponse(events(), media_type="text/event-stream",
                                     headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
