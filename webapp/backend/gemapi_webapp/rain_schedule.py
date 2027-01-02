"""Acquisition territoriale indépendante des consultations de Carte."""
import asyncio
from contextlib import asynccontextmanager, closing
from datetime import datetime, timedelta, timezone
import logging
import os
from .hydrometeo.runtime import Runtime
from types import SimpleNamespace

import psycopg
from fastapi import HTTPException
from psycopg.conninfo import conninfo_to_dict

from . import database
from . import session_database
from .map_reads import MapReader

log = logging.getLogger("uvicorn.error")


def seconds_until_update(now):
    target = now.replace(hour=2, minute=0, second=0, microsecond=0)
    if now >= target:
        target += timedelta(days=1)
    return (target-now).total_seconds()


def service_territory(read_territory):
    if os.getenv("AUTH_DEPLOYMENT") == "demo" and os.getenv("AUTH_DEMO_LOGIN") and os.getenv("AUTH_DEMO_PASSWORD"):
        login = os.environ["AUTH_DEMO_LOGIN"]
        conn,schema = session_database.open_individual(login, os.environ["AUTH_DEMO_PASSWORD"], 60)
        manager = closing(conn)
    else:
        config = database.PostgreSQLConfig.from_env()
        login = conninfo_to_dict(config.dsn).get("user")
        if not login:
            return
        schema = config.schema
        manager = database.open_read_connection()
    with manager as conn, conn.transaction():
        session_database.check_admission(conn, login, schema)
        territory = read_territory(MapReader(SimpleNamespace(connection=conn,schema=schema)))
    return territory


def scheduled_update(cache, read_territory):
    # La démonstration a un login public individuel déjà configuré.
    # En production, seule une identité de lecture explicite et admise peut servir ce travail.
    if not os.getenv("INFOCLIMAT_API_KEY"):
        return
    try:
        territory = service_territory(read_territory)
        if territory is None:
            return
        cache.read(territory)
    except HTTPException as error:
        if error.status_code != 422:
            log.warning("Infoclimat : lecture territoriale planifiée indisponible.")
    except (database.WebDatabaseError, session_database.AccessDenied, session_database.DatabaseUnavailable,
            session_database.BadCredentials, psycopg.Error):
        log.warning("Infoclimat : connexion de lecture planifiée indisponible.")


def register_schedule(app, cache, read_territory):
    runtime = app.state.hydrometeo = Runtime(cache)
    previous = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application):
        async with previous(application):
            stop = asyncio.Event()
            async def daily():
                while not stop.is_set():
                    try:
                        await asyncio.wait_for(stop.wait(),seconds_until_update(datetime.now(timezone.utc)))
                    except TimeoutError:
                        try:
                            await asyncio.to_thread(scheduled_update,cache,read_territory)
                        except Exception:
                            # Une erreur locale de cache ne doit ni arrêter le planificateur ni exposer de DSN.
                            log.error("Infoclimat : actualisation planifiée interrompue.")
            async def collect():
                while not stop.is_set():
                    try:
                        runtime.error = None
                        delay = await asyncio.to_thread(runtime.tick,lambda: service_territory(read_territory))
                    except Exception:
                        runtime.error = "territoire ou stockage indisponible"
                        delay = 60
                    try:
                        await asyncio.wait_for(stop.wait(),max(.1,delay))
                    except TimeoutError:
                        pass
            tasks = []
            if "infoclimat" not in runtime.sources:
                tasks.append(asyncio.create_task(daily()))
            if runtime.sources:
                tasks.append(asyncio.create_task(collect()))
            try:
                yield
            finally:
                stop.set()
                await asyncio.gather(*tasks)
    app.router.lifespan_context = lifespan
