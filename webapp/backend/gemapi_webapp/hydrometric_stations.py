"""Stations du territoire et dernières mesures Hub'Eau utilisées par la carte et l'IA."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from functools import lru_cache

from typing import Any
from .environment_tools import (EnvironmentToolError, _find_site, _validate_period, _point_limit, _selected_variables,
                                _observation_series, _forecast_series, _partial_errors, _format_utc as optional_utc)
from .hydrometry import (
    build_observation_dataset, build_forecast_dataset,
    ACTIVITY_LOOKBACK, HydrometryClient, HydrometryDataError, HydrometryServiceUnavailableError,
    _site_coordinates, _station_coordinates, _territory_identity, build_reference_sites, resolve_site_series,
)
from .vigicrues import (
    VigicruesDataError, VigicruesServiceUnavailableError, _clean_string,
    _format_utc, _territory_geometry, point_in_territory, territory_bbox,
)


MEASUREMENT_PAGE_SIZE = 20


@lru_cache(maxsize=8)
def _public_references(bbox: tuple, day: date):
    """Seules les deux réponses publiques sont partagées, par bbox et jour UTC."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        stations = pool.submit(HydrometryClient().reference_stations, bbox)
        sites = pool.submit(HydrometryClient().reference_sites, bbox)
        try:
            return stations.result(), sites.result()
        except VigicruesDataError as exc:
            raise HydrometryDataError("Référentiel Hub’Eau invalide.") from exc
        except VigicruesServiceUnavailableError as exc:
            raise HydrometryServiceUnavailableError("Référentiel Hub’Eau indisponible.") from exc


def station_catalog(territory, *, references=None):
    geometry = _territory_geometry(territory)
    bbox = territory_bbox(territory)
    identifier, label, fingerprint = _territory_identity(territory, bbox)
    now = datetime.now(timezone.utc)
    station_rows, site_rows = references or _public_references(bbox, now.date())

    def inside(position):
        return position is not None and point_in_territory(*position, geometry)

    stations = [row for row in station_rows if inside(_station_coordinates(row))]
    references = {code: row for row in site_rows if (code := _clean_string(row.get("code_site")))}
    coordinates = {code: _site_coordinates(row) for code, row in references.items()}
    local_sites = {code for code, point in coordinates.items() if inside(point)}
    member_codes = {_clean_string(row.get("code_site")) for row in stations}
    local_refs = [row for code, row in references.items() if code in local_sites or code in member_codes]
    sites = build_reference_sites(stations, local_refs, None, include_sites_without_stations=True)
    for code, site in sites.items():
        site["site_coordinates"] = coordinates.get(code)
        if code in local_sites:
            site["position_source"] = "site"
        else:
            station = site["stations"][0]
            site["position"] = station["position"]
            site["position_source"] = station["code_station"]
        site.pop("inside_territory")
        # Activity is unknown until the observations are actually requested.
        for station in site["stations"]:
            station.pop("recent_quantities")
    return {
        "territoire": {"id": identifier, "label": label, "fingerprint": fingerprint},
        "cache_date": now.date().isoformat(), "generated_at": _format_utc(now),
        "sites": list(sites.values()),
    }


def fetch_hydrometric_sites(territory, *, local=None):
    catalog = local.catalog if local else station_catalog(territory)
    features = []
    for site in catalog["sites"]:
        position = site["position"]
        features.append({
            "type": "Feature", "id": site["code_site"],
            "geometry": {"type": "Point", "coordinates": [position["longitude"], position["latitude"]]},
            "properties": {**site, "station_codes": [s["code_station"] for s in site["stations"]]},
        })
    return {"type": "FeatureCollection", "features": features, "cache_date": catalog["cache_date"],
            "territory_fingerprint": catalog["territoire"]["fingerprint"]}


def latest_measurements(sites, client=None):
    codes = [s["code_station"] for site in sites for s in site["stations"] if s["in_service"]]
    now = datetime.now(timezone.utc)
    client = client or HydrometryClient()
    activity = client.recent_activity(codes, start_time=now - ACTIVITY_LOOKBACK, end_time=now)
    by_site = {}
    for site in sites:
        station_codes = [s["code_station"] for s in site["stations"] if s["in_service"]]
        latest, resolutions, station_series = {}, {}, {}
        for quantity, api_quantity in (("height", "H"), ("discharge", "Q")):
            values = {code: activity[code][api_quantity] for code in station_codes
                      if activity[code][api_quantity] is not None}
            resolution = resolve_site_series([{"station_code": code, "state": "active"} for code in values])
            if any((code, api_quantity) in client.unavailable_series for code in station_codes):
                resolution.update(status="partial", selected_station_code=None)
            resolutions[quantity] = resolution
            latest[quantity] = values.get(resolution["selected_station_code"])
            if resolution["status"] in ("multiple_unresolved", "partial"):
                station_series[quantity] = list(values.values())
        by_site[site["code_site"]] = {"latest": latest, "series_resolution": resolutions, "station_series": station_series}
    return {"source": "Hub'Eau Hydrométrie", "retrieved_at": _format_utc(now), "sites": by_site}


def fetch_hydrometric_latest(territory, offset: int = 0, *, local=None):
    catalog = local.catalog if local else station_catalog(territory)
    sites = sorted(catalog["sites"], key=lambda site: site["code_site"])
    end = offset + MEASUREMENT_PAGE_SIZE
    return {
        **(latest_measurements(sites[offset:end],local) if local else latest_measurements(sites[offset:end])),
        "territory_fingerprint": catalog["territoire"]["fingerprint"],
        "next_offset": end if end < len(sites) else None,
    }


def site_details(territory,
    *,
    station: Any,
    kind: Any,
    variable: Any = "both",
    start_time: Any = None,
    end_time: Any = None,
    max_points: Any = None,
    local=None,
) -> dict[str, Any]:
    if kind not in {"observation", "forecast"}:
        raise EnvironmentToolError("kind doit valoir observation ou forecast.")
    variables = _selected_variables(variable)
    start, end = _validate_period(start_time, end_time)
    limit = _point_limit(max_points)
    dataset = local.catalog if local else station_catalog(territory)
    selected = _find_site(dataset, station)
    subset = {"sites": [selected], "identity": dataset["territoire"]["fingerprint"]}
    client = local or HydrometryClient()
    if kind == "observation":
        details = build_observation_dataset(subset, client, datetime.now(timezone.utc).date())
        observations = details["sites"][selected["code_site"]]
        series = _observation_series({"observations": observations}, variables, start, end, limit)
        source = "Hub'Eau Hydrométrie"
    else:
        details = build_forecast_dataset(subset, client)
        series = _forecast_series({"forecasts": details["sites"][selected["code_site"]]}, variables, start, end, limit)
        source = "Vigicrues"
    site_identity = {
        "code_site": selected.get("code_site"),
        "name": selected.get("name"),
        "river": (selected.get("watercourse") or {}).get("name"),
        "station_codes": [
            item.get("code_station") for item in selected.get("stations", [])
        ],
    }
    return {
        "ok": True,
        "source": source,
        "cache_date": dataset.get("cache_date"),
        "retrieved_at": dataset.get("generated_at"),
        "site": site_identity,
        "period": {
            "start_time": optional_utc(start),
            "end_time": optional_utc(end),
        },
        "series": series,
        "data_available": any(item["data_available"] for item in series),
        "partial_errors": _partial_errors(details.get("errors")),
        "dataset_errors": _partial_errors(details.get("errors")),
    }
