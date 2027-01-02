"""Services environnementaux sur le territoire lisible par la session courante."""
from fastapi import HTTPException, Query, Request
from fastapi.responses import JSONResponse
import psycopg

from typing import Literal
from .hydrometeo import views
from . import weather, hydrometric_stations as hydro
from .vigicrues import VigicruesError
from .environment_tools import EnvironmentToolError
from .rain_schedule import register_schedule
from .rain_surface import surface
from .rain_cache import RainCache
from .map_reads import MapReader
from .vigicrues import territory_bbox

WEATHER = "/api/meteo/precipitations"
OPEN_ENVIRONMENT = {("GET", WEATHER), ("GET", WEATHER + "/echances")}
RAIN = "/api/environnement/pluviometrie"
OPEN_ENVIRONMENT.update({("GET", RAIN), ("GET", RAIN + "/surface")})
HYDRO = "/api/hydrometrie"
OPEN_ENVIRONMENT.update({("GET", HYDRO + path) for path in ("/sites", "/mesures", "/series")})
PRIVATE = {"Cache-Control": "private, no-store"}


def unavailable(code, message, status=503):
    return HTTPException(status, {"code": code, "message": message}, headers=PRIVATE)


def provider_territory(db):
    for key, table in (("bassin", "bassin_hydrographique"), ("administratif", "contour_administratif")):
        rows = db.rows(f"SELECT id, ST_AsGeoJSON(ST_Transform(geom,4326))::jsonb AS shape FROM {db.schema}.{table}")
        if rows:
            row = rows[0]
            return {"type": "FeatureCollection", "features": [{
                "type": "Feature", "id": row["id"], "geometry": row["shape"],
                "properties": {"id": row["id"], "libelle": key},
            }]}
    raise HTTPException(422, "Aucun bassin versant ni contour administratif configuré.", headers=PRIVATE)


def session_read(auth, request, operation, *, reader=MapReader):
    try:
        with auth.sessions.transaction(auth.token(request), expected=request.headers.get("X-Gemapi-Context", ""),
                                       readonly=True) as session:
            return operation(reader(session))
    except psycopg.errors.InsufficientPrivilege:
        raise HTTPException(403, "Lecture non autorisée.", headers=PRIVATE) from None


def territorial_service(auth, request, operation):
    territory = session_read(auth, request, provider_territory)
    result = operation(territory)
    if territory != session_read(auth, request, provider_territory):
        raise HTTPException(409, "Le territoire a changé pendant le chargement.", headers=PRIVATE)
    return result


def register_environment_routes(app, auth):
    cache = RainCache()
    register_schedule(app, cache, provider_territory)
    runtime = app.state.hydrometeo

    def rivers(territory,source):
        if source not in runtime.sources:
            return {}
        if not runtime.store:
            raise unavailable("initialisation","Données pas encore acquises.")
        return {"local":views.LocalRivers(runtime.store,territory)}

    @app.get(RAIN)
    def carte_pluviometres(request: Request):
        read = cache.read
        if "infoclimat" in runtime.sources:
            read = lambda territory: cache.read(territory,acquire=False)
        return JSONResponse(territorial_service(auth, request, read), headers=PRIVATE)

    @app.get(RAIN + "/surface")
    def carte_surface_pluie(request: Request, days: int = 1, method: Literal["thiessen","idw"] = "thiessen"):
        if days not in (1, 3, 7, 15):
            raise HTTPException(422, "Durée de cumul inconnue.", headers=PRIVATE)
        result = territorial_service(auth, request, lambda t: surface(cache, t, days, method))
        return JSONResponse(result, headers=PRIVATE)

    def forecast(request, fetch, **kwargs):
        try:
            if runtime.sources & {"arome","arpege"}:
                if not runtime.store:
                    raise unavailable("initialisation","Frise pas encore acquise.")
                return territorial_service(auth,request,lambda t: views.forecast(
                    runtime.store,t,sources=runtime.sources,steps=fetch is weather.fetch_precipitation_forecast_steps,**kwargs))
            return territorial_service(auth, request, lambda territory: fetch(
                bbox=weather.TerritoryBbox(*territory_bbox(territory)), **kwargs))
        except weather.InvalidWeatherStepError:
            raise unavailable("aucune", "Échéance indisponible.", 422) from None
        except weather.WeatherConfigurationError:
            raise unavailable("configuration", "Configuration manquante.") from None
        except weather.WeatherDataUnavailableError:
            raise unavailable("aucune", "Aucune donnée disponible.") from None
        except weather.WeatherServiceUnavailableError as error:
            if error.upstream_status in (401, 403):
                raise unavailable("authentification", "Accès refusé.") from None
            raise unavailable("indisponible", "Service indisponible.") from None

    @app.get(WEATHER + "/echances")
    def carte_prevision_echeances(request: Request):
        return forecast(request, weather.fetch_precipitation_forecast_steps)

    @app.get(WEATHER)
    def carte_prevision_pluie(request: Request, valid_time: str | None = Query(None, max_length=40)):
        return forecast(request, weather.fetch_precipitations, valid_time=valid_time)

    def hydrometric(request, operation):
        try:
            return territorial_service(auth, request, operation)
        except EnvironmentToolError:
            raise unavailable("aucune", "Site ou série indisponible dans le territoire.", 422) from None
        except VigicruesError:
            raise unavailable("indisponible", "Service indisponible.") from None

    @app.get(HYDRO + "/sites")
    def carte_sites_hydrometriques(request: Request):
        return hydrometric(request,lambda t: hydro.fetch_hydrometric_sites(
            t,**rivers(t,"hubeau" if "hubeau" in runtime.sources else "vigicrues")))

    @app.get(HYDRO + "/mesures")
    def carte_mesures_hydrometriques(request: Request, offset: int = Query(0, ge=0, le=100000)):
        return hydrometric(request, lambda territory: hydro.fetch_hydrometric_latest(territory, offset,**rivers(territory,"hubeau")))

    @app.get(HYDRO + "/series")
    def carte_series_hydrometriques(request: Request, station: str = Query(min_length=1, max_length=100),
                                    kind: Literal["observation", "forecast"] = "observation"):
        return hydrometric(request, lambda territory: hydro.site_details(territory, station=station, kind=kind,
            **rivers(territory,"hubeau" if kind=="observation" else "vigicrues")))
