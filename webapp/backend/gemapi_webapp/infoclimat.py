"""Contrat Open Data Infoclimat v2. Les erreurs publiques ne contiennent aucune URL."""
import hashlib
import http.client
import json
import math
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
from urllib.parse import quote_plus, urlencode

from osgeo import ogr, osr

HOST = "www.infoclimat.fr"
CATALOG = "/opendata/stations_xhr.php?format=geojson"
DURATIONS = (1, 3, 7, 15)
DAY = timedelta(days=1)


class ProviderError(Exception):
    def __init__(self, code, retry=0, status=0):
        super().__init__(code)
        self.code, self.retry = code, retry
        self.status = status or (403 if code=="authentification" else 0)


def encoded(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def fingerprint(value):
    return hashlib.sha256(encoded(value).encode()).hexdigest()


def retry_delay(value):
    try:
        return max(0, int(value))
    except (ValueError, TypeError):
        try:
            return max(0, math.ceil(parsedate_to_datetime(value).timestamp() - datetime.now().timestamp()))
        except (ValueError, TypeError, OverflowError):
            return 0


def request(path):
    # http.client ne journalise pas les URL. Aucun suivi de redirection ni proxy.
    conn = http.client.HTTPSConnection(HOST, timeout=45)
    try:
        conn.request("GET", path, headers={"Accept": "application/json"})
        response = conn.getresponse()
        if response.status in (401, 403):
            raise ProviderError("authentification", retry_delay(response.getheader("Retry-After")), response.status)
        if response.status != 200:
            raise ProviderError("indisponible", retry_delay(response.getheader("Retry-After")), response.status)
        raw = response.read(64 * 1024 * 1024 + 1)
        if b"could not authenticate" in raw[:512].lower():
            raise ProviderError("authentification")
        if len(raw) > 64 * 1024 * 1024 or "json" not in response.getheader("Content-Type", "").lower():
            raise ProviderError("reponse_invalide")
        return json.loads(raw)
    except (OSError, http.client.HTTPException, ValueError):
        pass
    finally:
        conn.close()
    raise ProviderError("indisponible")


def catalogue():
    data = request(CATALOG)
    try:
        if data["type"] != "FeatureCollection" or not data["features"]:
            raise ValueError()
        ids = set()
        for feature in data["features"]:
            p = feature["properties"]
            sid = p["id"]
            lon, lat = feature["geometry"]["coordinates"]
            if (not isinstance(sid, str) or not sid or sid in ids or feature["geometry"]["type"] != "Point"
                    or not (-180 <= lon <= 180 and -90 <= lat <= 90)
                    or not isinstance(p["license"], dict) or not isinstance(p["name"], str)):
                raise ValueError()
            ids.add(sid)
        return data
    except (KeyError, ValueError, TypeError):
        raise ProviderError("catalogue_invalide") from None


def measurement_path(ids, start, end, key):
    if not ids or not 0 <= (end-start).days < 7:
        raise ValueError("Lot de dates ou de stations invalide.")
    query = urlencode(dict(version=2, method="get", format="json", **{"stations[]": ids},
                           start=start, end=end, token=key), doseq=True)
    return "/opendata/?" + query


def measurements(ids, start, end, key):
    return parse_measurements(request(measurement_path(ids, start, end, key)), ids, start, end, key)


def parse_measurements(data, ids, start, end, key):
    if not isinstance(data, dict):
        raise ProviderError("reponse_invalide")
    if data.get("status") != "OK" or data.get("errors") != []:
        if "authenticat" in str(data.get("errors", "")).lower():
            raise ProviderError("authentification")
        raise ProviderError("avertissement")
    try:
        descriptors = {s["id"]: s for s in data["stations"]}
        # Certains services répercutent la requête dans leurs métadonnées.
        for descriptor in descriptors.values():
            metadata = encoded(descriptor.get("license", {}))
            if key and (key in metadata or quote_plus(key) in metadata):
                raise ProviderError("reponse_invalide")
        series = data["hourly"]
        if set(ids) != descriptors.keys() or not isinstance(series, dict) or set(series)-set(ids)-{"_params"}:
            raise ProviderError("reponse_partielle")
        normalized = {}
        for sid in ids:
            rows = series.get(sid, [])
            if not isinstance(rows, list):
                raise ProviderError("reponse_partielle")
            normalized[sid] = (descriptors[sid], normalize(sid, rows, start, end))
        return normalized
    except (ValueError, TypeError, KeyError, OverflowError):
        raise ProviderError("reponse_invalide") from None


def normalize(sid, rows, start, end):
    hours = {}
    for row in rows:
        t = datetime.fromisoformat(row["dh_utc"])
        if t.tzinfo:
            t = t.astimezone(timezone.utc)
        if row["id_station"] != sid or not start <= t.date() <= end:
            raise ProviderError("reponse_partielle")
        if t.minute or t.second or t.microsecond:
            continue
        v = row.get("pluie_1h")
        if v is None and "pluie_1h" in row:
            item = ("null", None)
        elif type(v) in (float, int) and math.isfinite(v) and v >= 0:
            item = ("valide", v)
        else:
            item = ("invalide", None)
        hour = t.strftime("%Y-%m-%dT%H:00:00Z")
        hours[hour] = ("conflit", None) if hour in hours and hours[hour] != item else item
    return hours


def windows(start, end):
    while start <= end:
        stop = min(start + 6*DAY, end)
        yield start, stop
        start = stop + DAY


def midnight(day):
    return day.isoformat() + "T00:00:00Z"


def totals(hours, end):
    result = {}
    for n in DURATIONS:
        start = end - n*DAY
        lo, hi = midnight(start), midnight(end)
        slots = [item for stamp, item in hours.items() if lo < stamp <= hi]
        counts = Counter(state for state, _ in slots)
        valid, expected = counts["valide"], 24*n
        state = ("complet" if valid == expected else "partiel" if 5*valid >= 4*expected
                 else "insuffisant" if valid else "indisponible")
        result[str(n)] = dict(start=midnight(start), end=midnight(end), valid=valid, expected=expected,
                              percent=round(100*valid/expected, 2), state=state,
                              mm=round(math.fsum(v for k,v in slots if k == "valide"), 6) if valid else None,
                              absent=expected-len(slots), null=counts["null"], invalid=counts["invalide"],
                              conflicts=counts["conflit"])
    return result


def transform(source, target):
    refs = []
    for epsg in (source, target):
        ref = osr.SpatialReference()
        ref.ImportFromEPSG(epsg)
        ref.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        refs.append(ref)
    return osr.CoordinateTransformation(*refs)


def metric_shape(shape):
    polygon = ogr.CreateGeometryFromJson(encoded(shape))
    if polygon is None or polygon.Transform(transform(4326, 2154)) != 0:
        raise ValueError("Contour territorial invalide.")
    return polygon


@lru_cache(maxsize=8)
def selection(structure, shape, margin, licenses):
    polygon = metric_shape(json.loads(shape))
    xmin,xmax,ymin,ymax = polygon.GetEnvelope()
    projection = transform(4326, 2154)
    selected = []
    for feature in json.loads(structure):
        props = feature["properties"]
        if props["license"].get("code") not in licenses:
            continue
        lon,lat = feature["geometry"]["coordinates"]
        x,y,_ = projection.TransformPoint(lon,lat)
        if xmin-margin <= x <= xmax+margin and ymin-margin <= y <= ymax+margin:
            point = ogr.Geometry(ogr.wkbPoint)
            point.AddPoint_2D(x,y)
            if 0 <= polygon.Distance(point) <= margin:
                selected.append(props["id"])
    return tuple(sorted(selected))
