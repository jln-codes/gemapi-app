"""Assistant de consultation avec source SQL fermée et sortie fournisseur typée."""
from datetime import datetime
import json
import threading
from uuid import UUID

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from . import ai, weather, hydrometric_stations as hydro
from .assistant_consultation import FAMILIES, consultation, safe_scalar, topics, words
from .environment_routes import PRIVATE, provider_territory, session_read
from .prompts import SYSTEM_PROMPT
from .vigicrues import VigicruesError, territory_bbox

CHAT = "/api/ai/chat"
OPEN_ASSISTANT = {("POST", CHAT)}
SLOTS = threading.BoundedSemaphore(4)


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    family: str = Field(max_length=64)
    id: UUID


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=1800)
    selection: Selection | None = None


def environmental_summary(kind, territory, runtime=None):
    from .hydrometeo import views
    active = runtime.sources if runtime else set()
    if active and not runtime.store:
        return {"disponible":False}
    if kind == "meteo":
        try:
            grid = (views.forecast(runtime.store,territory,sources=active) if active & {"arome","arpege"} else
                    weather.fetch_precipitations(bbox=weather.TerritoryBbox(*territory_bbox(territory))))
        except (weather.WeatherConfigurationError, weather.WeatherServiceUnavailableError, weather.WeatherDataUnavailableError):
            return {"disponible": False}
        values = [safe_scalar(c["value_mm"]) for c in grid["cells"] if c.get("value_mm") is not None]
        return {"modele":grid["model"] if grid["model"] in ("AROME","ARPEGE") else None,
                "echeance":datetime.fromisoformat(grid["valid_time"]).isoformat(),
                "cellules":len(values),"min_mm":min(values,default=None),"max_mm":max(values,default=None)}
    try:
        local = views.LocalRivers(runtime.store,territory) if "hubeau" in active else None
        catalog = local.catalog if local else hydro.station_catalog(territory)
        page = hydro.latest_measurements(catalog["sites"][:hydro.MEASUREMENT_PAGE_SIZE],local)
    except VigicruesError:
        return {"disponible": False}
    return {"sites":len(catalog["sites"]), "sites_interroges":len(page["sites"]),
            "hauteurs_m":[safe_scalar(s["latest"]["height"]["value"]) for s in page["sites"].values() if s["latest"]["height"]],
            "debits_m3_s":[safe_scalar(s["latest"]["discharge"]["value"]) for s in page["sites"].values() if s["latest"]["discharge"]]}


def answer(auth, request, question):
    tokens = words(question.message)
    names = topics(question.message)
    selected = question.selection
    if selected and selected.family not in FAMILIES:
        raise HTTPException(422, "Famille de sélection inconnue.")
    environment = []
    if tokens & {"meteo","pluie","precipitation"}:
        environment.append("meteo")
    if tokens & {"hydrometrie","hydrometrique","debit","vigicrue"}:
        environment.append("hydro")
    if not names and selected:
        names = [selected.family]
    history = session_read(auth, request, lambda turns: turns, reader=lambda session: session.assistant_history)
    if not names and not environment and history:
        names = list(history[-1][0])
    if not names and tokens & {"inventaire","patrimoine","famille"}:
        names = sorted(FAMILIES)
    examples = bool(selected or tokens & {"détail","detail","exemple","liste","lister","rattachement","relation"})
    def snapshot(db):
        facts, queries = consultation(db, names, selected, examples=examples)
        territory = None
        if environment:
            try:
                territory = provider_territory(db)
            except HTTPException as error:
                if error.status_code != 422:
                    raise
        return facts, queries, territory
    if tokens & {"technicien","observateur","photographe","auteur","validateur","prenom","login","motdepasse","sql"}:
        session_read(auth, request, lambda db: None)
        raise HTTPException(422, "Cette consultation est hors du périmètre de l’assistant.")
    if not names and not environment:
        session_read(auth, request, lambda db: None)
        return {"answer":"Quelle famille souhaitez-vous consulter ? Je peux présenter les effectifs, dates, mesures et rattachements.",
                "topics":[], "executed_queries":[]}
    if not SLOTS.acquire(blocking=False):
        raise HTTPException(429, "Assistant occupé. Réessayez dans un instant.")
    try:
        before = session_read(auth, request, snapshot)
        facts, queries, territory = before
        summaries = {k:environmental_summary(k, territory, request.app.state.hydrometeo) if territory else {"disponible":False} for k in environment}
        def verify():
            if session_read(auth, request, snapshot) != before:
                raise HTTPException(409, "Le contexte métier a changé. Renouvelez la consultation.")
        if environment:
            verify()
        # Le message libre, les UUID, les chaînes de la base, le SQL et l'historique
        # du navigateur ne franchissent pas cette frontière.
        if tokens & {"combien", "nombre", "effectif", "total"}:
            objective = "Donner les effectifs demandés pour chaque famille consultée."
        elif examples:
            objective = "Décrire les exemples, les dates, les mesures et les rattachements disponibles."
        else:
            objective = "Présenter les données métier et environnementales consultées."
        message = {"operation":objective,
                   "selection":selected.family if selected else None,"resultats":facts,"environnement":summaries,
                   "themes_precedents":[{"familles":turn[0],"services":turn[1]} for turn in history]}
        messages = [{"role":"system","content":SYSTEM_PROMPT +
                     "\nTu interviens à l’étape de restitution. Le backend a déjà exécuté les lectures PostgreSQL "
                     "autorisées. Le champ resultats de l’enveloppe JSON contient leurs résultats vérifiés. "
                     "Réponds en français à l’opération reformulée en t’appuyant sur ces données. "
                     "Pour un dénombrement, donne le nombre contenu dans effectif. Distingue les bornes des totaux. "
                     "Le statut des données environnementales s’apprécie séparément."},
                    {"role":"user","content":json.dumps(message,ensure_ascii=False, allow_nan=False)}]
        response = ai._completion(messages, api_key=ai._api_key(), tools=None, tool_choice=None)
        result = ai._answer_from_message(response)
        verify()
        def remember(session):
            if session.assistant_history != history:
                raise HTTPException(409, "La conversation a changé dans une autre fenêtre.")
            session.assistant_history = (*history, (tuple(names), tuple(environment)))[-4:]
        session_read(auth, request, remember, reader=lambda session: session)
        return {"answer":result,"executed_queries":queries,
                "consulted_sources":[{"title":"PostgreSQL métier","path":key} for key in names] +
                                     [{"title":"Météo-France" if k=="meteo" else "Hub’Eau","path":k} for k in environment]}
    except ai.AiServiceError as err:
        raise HTTPException(err.status_code,str(err), headers=PRIVATE) from None
    finally:
        SLOTS.release()


def register_assistant(app, auth):
    @app.post(CHAT)
    async def carte_assistant(request: Request):
        auth.same_origin(request)
        await run_in_threadpool(session_read, auth, request, lambda db: None)
        if request.headers.get("content-type","").split(";")[0].strip() != "application/json":
            raise HTTPException(415, "Un corps JSON est requis.")
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 10000:
                raise HTTPException(413, "Question trop longue.")
            body.extend(chunk)
        try:
            question = Question.model_validate_json(bytes(body))
        except ValidationError:
            raise HTTPException(422, "Question ou contexte invalide.") from None
        return await run_in_threadpool(answer, auth, request, question)
