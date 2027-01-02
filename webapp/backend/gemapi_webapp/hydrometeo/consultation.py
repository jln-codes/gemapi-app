"""Lecture de l'archive pour Carte. Aucun accès aux clients d'acquisition."""
from collections import defaultdict, deque
from functools import lru_cache
import base64
import io
import math
import time

import numpy as np
from osgeo import ogr
from PIL import Image

from .. import infoclimat as ic, rain_surface, rain_raster
from ..rain_cache import FIELD
from .analysis import Analysis, measures, CREDITS
from .archive import scope, WINDOW, epoch, encode, digest
from .grids import check, decode, weights, transform

H = 3600
PAGE = 512
MODELS = ("arome", "arpege")


def stations(store, area):
    refs = store.get("references", {})
    if refs.get("area") != area:
        return {}
    return {s["code_station"]: dict(site=site["code_site"], name=s.get("name") or site.get("name"),
                                  river=(site.get("watercourse") or {}).get("name"))
            for site in refs["catalog"]["sites"] for s in site["stations"]}


def gauges(runtime, territory):
    items = runtime.cache.read(territory, acquire=False, catalogue_only=True).get("stations", [])
    return {str(g["id"]): dict(name=g["name"], coordinates=g["coordinates"], license=g["license"]["code"],
                             credit=str(g["license"].get("source") or g["name"])[:120])
            for g in items}


def catalogue(runtime, territory, at=None):
    store = runtime.store
    now = store.clock() if store else time.time()
    when = now if at is None else at
    check(now-WINDOW <= when <= now)
    area = scope(territory)
    f = territory["features"][0]
    basin = None
    if f["properties"]["libelle"] == "bassin":
        basin = dict(name=f["properties"].get("nom") or "Bassin du territoire",
                     km2=ic.metric_shape(f["geometry"]).GetArea()/1e6)
    result = dict(area=area, now=now, at=when, basin=basin, active=sorted(runtime.sources),
                  stations={}, gauges={}, runs=[], ready=bool(store))
    if not store:
        return result
    if runtime.sources & {"hubeau", "vigicrues"}:
        result["stations"] = stations(store, area)
    if "infoclimat" in runtime.sources:
        result["gauges"] = gauges(runtime, territory)
        result["catalogue"] = digest(result["gauges"])
    with store.connection() as db:
        rows = db.execute("""SELECT source,product,station,run,min(end) AS first,max(end) AS last,
                         count(*) AS present FROM series a JOIN sample s ON a.id=s.series
                         WHERE area=? AND run>0 AND known<=? AND (retired IS NULL OR retired>?)
                         AND horizon>? GROUP BY source,product,station,run ORDER BY run DESC""",
                          (area, when, when, now-WINDOW))
        result["runs"] = [dict(r) for r in rows if r["source"] in runtime.sources
                          and (r["source"] in MODELS or r["station"] in result["stations"])]
    return result


def river(store, area, source, start, end, at, station, product, run, after):
    check(product in ("H", "Q") and station in stations(store, area))
    if source == "vigicrues":
        check(run and run <= at)
    records = list(measures(store, area, source, station, product, start=start, end=end, at=at,
                            run=run if source == "vigicrues" else 0, after=after, limit=PAGE+1))
    points = []
    comment = None
    for row in records[:PAGE]:
        meta = row["native"]
        version = dict(known=row["known"], received=row["received"], version=row["id"])
        if source == "hubeau":
            m, raw = meta["measurement"] or {}, meta["raw"]
            points.append(dict(version, end=row["end"], value=m.get("value"), segment=row["origin"],
                               origin=raw.get("code_origine"), continuity=raw.get("code_continuite"),
                               datum=raw.get("code_systeme_alti_serie"), method=m.get("method"),
                               quality=m.get("qualification"), status=m.get("status"), native=m.get("native_value")))
        else:
            comment = (meta.get("comment") or "")[:1500]
            for p in meta["points"]:
                points.append(dict(version, end=epoch(p["forecast_time"]), value=p["mean"],
                                   low=p["minimum"], high=p["maximum"]))
    return dict(points=points, unit="m" if product == "H" else "m³/s", comment=comment,
                after=records[PAGE-1]["id"] if len(records) > PAGE else None)


def cells(geometry, chosen):
    boundary = ic.metric_shape(geometry)
    grouped = defaultdict(list)
    project = ic.transform(4326, 2154)
    for sid, gauge in chosen.items():
        grouped[project.TransformPoint(*gauge["coordinates"][:2])[:2]].append(sid)
    sites = [dict(x=x, y=y, mm=None, partial=False) for x, y in grouped]
    groups = list(grouped.values())
    for f in rain_surface.thiessen(boundary, sites):
        fraction = ic.metric_shape(f["geometry"]).GetArea()/boundary.GetArea()
        if fraction > 0:
            yield groups[f["properties"]["site"]], fraction


def rainfall_stations(store, area, geometry, chosen, start, end, at, hours):
    check(0 < len(chosen) <= 128)
    parts = list(cells(geometry, chosen)) if geometry else [(list(chosen), 1.)]
    values = {}
    for sid, gauge in chosen.items():
        for r in measures(store, area, "infoclimat", sid, FIELD, start=start-hours*H, end=end,
                          at=at, licenses=(gauge["license"],), limit=50):
            values[sid, r["end"]] = r
    def total(t, n):
        weighted = fraction = coverage = 0.
        inputs = []
        states = set()
        for ids, weight in parts:
            amounts = []
            for stamp in range(t-(n-1)*H, t+1, H):
                group = [values.get((sid, stamp)) for sid in ids]
                states.update(r["native"]["state"] if r else "absent" for r in group)
                inputs.extend(r for r in group if r)
                if all(r and r["native"]["state"] == "valide" and r["native"]["start"] == stamp-H for r in group):
                    amounts.append(math.fsum(r["native"]["value"] for r in group)/len(group))
                    coverage += weight/n
            if len(amounts) == n:
                weighted += weight*math.fsum(amounts)
                fraction += weight
        return dict(start=t-n*H, end=t, value=weighted/fraction if fraction else None,
                    complete_surface=min(1., fraction), space_time=min(1., coverage),
                    version=[r["id"] for r in inputs], known=max((r["known"] for r in inputs), default=None),
                    state=", ".join(sorted(states)), origin="Thiessen" if geometry else FIELD)
    credits = sorted({g["credit"] for g in chosen.values()})
    ticks = range((start//H+1)*H, end+1, H)
    return dict(points=[total(t, 1) for t in ticks], totals=[total(t, hours) for t in ticks],
                weights=parts, attribution="Infoclimat · " + ", ".join(credits) + " · " +
                ", ".join(sorted({("Licence Ouverte", "CC BY", "CC BY-NC")[g["license"]] for g in chosen.values()})),
                export=all(g["license"] == 0 for g in chosen.values()))


def compact(result):
    return {k: result[k] for k in ("start", "end", "value", "known", "origin", "complete_surface",
                                    "space_time", "missing", "cell") if k in result} | {
        "version": [r["id"] for r in result["inputs"]],
        "grid_version": result["inputs"][0]["grid_version"] if result["inputs"] else None}


def models(store, area, geometry, source, run, start, end, at, hours):
    check(run and run <= at and run % H == 0)
    analysis = reader(store)
    def series(n):
        return [compact(analysis.rainfall(area, geometry, source, t, run=run, hours=n, at=at))
                for t in range(max((start//H+1)*H, run+n*H), end+1, H)]
    return dict(points=series(1), totals=series(hours))


@lru_cache(maxsize=2)
def reader(store):
    return Analysis(store)


def radar_series(store, area, geometry, start, end, at, hours):
    """Une passe par lame. Intersection des masques avant moyenne, y compris au changement de page."""
    # Rejeter une extension non qualifiée avant de matérialiser tous les blocs.
    with store.connection() as db:
        volume = db.execute("""SELECT coalesce(sum(cells),0) FROM series a JOIN sample s ON a.id=s.series
                WHERE area=? AND source='radar' AND end>? AND end<=? AND known<=?
                AND (retired IS NULL OR retired>?)""", (area, start-hours*H, end, at, at)).fetchone()[0]
        check(volume <= 6_000_000)
    rows = store.rows(area, "radar", product="ACRR", start=start-hours*H, end=end, at=at, limit=577)
    key = ("ACRR/v1", area, digest(geometry), start, end, hours,
           tuple((r["id"], r["fingerprint"]) for r in rows))
    return reader(store).cached(key, lambda: radar_window(rows, geometry, start, end, hours))


def radar_window(rows, geometry, start, end, hours):
    lookup = {r["end"]: r for r in rows}
    check(len(lookup) == len(rows) < 577)
    native, points, totals = [], [], []
    window = deque(maxlen=hours*12)
    grid = None
    encoded = encode(geometry)

    def total(t, n):
        slots = list(window)[-n*12:]
        usable = [s for s in slots if s is not None]
        item = dict(start=t-n*H, end=t, origin="somme ACRR", value=None, complete_surface=0.,
                    space_time=0., known=None, version=[s[0]["version"] for s in usable])
        if usable:
            item["space_time"] = min(1., math.fsum(s[0]["complete_surface"] for s in usable)/(n*12))
        if len(usable) == n*12 and len({s[1] for s in usable}) == 1:
            valid = np.logical_and.reduce([s[3] for s in usable])
            fraction = float(w[valid].sum())
            if fraction:
                amount = np.sum([s[2][valid] for s in usable], axis=0, dtype=np.float64)
                item.update(value=float(amount @ w[valid])/fraction, complete_surface=min(1., fraction),
                            known=max(s[0]["known"] for s in usable))
        return item

    for t in range((start//H+1-hours)*H+300, end+1, 300):
        row = lookup.get(t)
        if row is None:
            window.append(None)
        else:
            info, values, mask, quality = decode(row)
            check(info["start"] == t-300 and info["unit"] == "mm" and digest(info["grid"]) == row["grid"])
            if grid != row["grid"]:
                grid = row["grid"]
                all_weights = weights(encode(info["grid"]), encoded)
                selected = all_weights > 0
                w = all_weights[selected]
                if geometry["type"] == "Point" and w.size:
                    cell = np.argwhere(selected)[0].tolist()
            v, valid = values[selected], mask[selected]
            fraction = float(w[valid].sum())
            item = dict(start=t-300, end=t, known=row["known"], version=row["id"], origin="ACRR", grid_version=grid,
                        value=float(v[valid] @ w[valid])/fraction if fraction else None,
                        complete_surface=min(1., fraction))
            if not v.size:
                item["state"] = "hors grille"
            if geometry["type"] == "Point" and v.size:
                raw, q = round(float(v[0])*100), int(quality[selected][0])
                item.update(qind=q, acrr=raw, cell=cell, state="valide" if valid[0] else
                            "invalide" if q == 0 else "manquant" if raw == 65535 or q == 255 else
                            "sous-détection" if raw == 65534 or q == 254 else "invalide")
            if t > start:
                native.append(item)
            window.append((item, grid, v, valid))
        if t > start and t % H == 0:
            points.append(total(t, 1))
            totals.append(total(t, hours))
    return dict(points=points, totals=totals, native=native)


def page(runtime, territory, *, area, source, start, end, at, hours=3, support="point",
         lon=None, lat=None, gauge="", station="", product="", run=None, after=0, catalogue=None):
    store = runtime.store
    check(store and source in runtime.sources and area == scope(territory))
    now = store.clock()
    check(now-WINDOW <= at <= now and now-WINDOW-300 <= start < end <= now+168*H
          and end-start <= 24*H and hours in (3, 6, 24))
    result = dict(source=source, run=run, unit="mm", attribution=CREDITS[source], export=True)
    check(not run or 0 < run <= at)
    if source in ("hubeau", "vigicrues"):
        return result | river(store, area, source, start, end, at, station, product, run, after)
    f = territory["features"][0]
    boundary = f["geometry"]
    if source == "infoclimat" or gauge:
        check("infoclimat" in runtime.sources)
        admitted = gauges(runtime, territory)
        check(catalogue is None or catalogue == digest(admitted))
    if support == "basin":
        check(f["properties"]["libelle"] == "bassin")
        geometry = boundary
    else:
        if gauge:
            check(gauge in admitted)
            lon, lat = admitted[gauge]["coordinates"][:2]
        check(lon is not None and lat is not None and -180 <= lon <= 180 and -90 <= lat <= 90)
        geometry = dict(type="Point", coordinates=[lon, lat])
        if not gauge:
            check(ogr.CreateGeometryFromJson(ic.encoded(boundary)).Intersects(ogr.CreateGeometryFromJson(ic.encoded(geometry))))
    if source == "infoclimat":
        check(support == "basin" or gauge)
        chosen = admitted if support == "basin" else {gauge: admitted[gauge]}
        return result | rainfall_stations(store, area, boundary if support == "basin" else None,
                                         chosen, start, end, at, hours)
    if source == "radar":
        return result | radar_series(store, area, geometry, start, end, at, hours)
    return result | models(store, area, geometry, source, run, start, end, at, hours)


def radar_image(runtime, territory):
    """Image de visualisation bornée en Web Mercator, plus proche cellule native."""
    store = runtime.store
    if "radar" not in runtime.sources:
        return dict(state="désactivé")
    if not store:
        return dict(state="initialisation")
    now = store.clock()
    with store.connection() as db:
        row = db.execute("""SELECT s.*,a.source,a.grid FROM series a JOIN sample s ON a.id=s.series
                WHERE area=? AND source='radar' AND product='ACRR' AND retired IS NULL AND end>? AND end<=?
                ORDER BY end DESC LIMIT 1""", (scope(territory), now-WINDOW, now)).fetchone()
    if not row:
        return dict(state="pas encore acquis")
    info, values, valid, quality = decode(row)
    grid = info["grid"]
    check(info["start"] == row["end"]-300 and info["unit"] == "mm" and digest(grid) == row["grid"])
    boundary = ic.metric_shape(territory["features"][0]["geometry"])
    projected = boundary.Clone()
    projected.Transform(ic.transform(2154, 3857))
    west, east, south, north = projected.GetEnvelope()
    width, height = east-west, north-south
    step = max(width, height)/384
    nx, ny = math.ceil(width/step), math.ceil(height/step)
    inside = rain_raster.pixel_mask(boundary, nx, ny, [west, width/nx, 0, north, 0, -height/ny])
    y, x = np.where(inside)
    project = transform("EPSG:3857", grid["crs"])
    coords = np.array(project.TransformPoints(list(zip(west+(x+.5)*width/nx, north-(y+.5)*height/ny))))
    x0, dx, _, y0, _, dy = grid["transform"]
    i = np.floor((coords[:, 0]-x0)/dx).astype(int)
    j = np.floor((coords[:, 1]-y0)/dy).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < values.shape[1]) & (j < values.shape[0])
    rgba = np.zeros((ny, nx, 4), dtype=np.uint8)
    rgba[inside] = [95, 98, 109, 145]
    ij = j[ok], i[ok]
    amount, q = values[ij], quality[ij]
    palette = np.array([[255,255,255,0], [115,199,238,255], [19,120,190,255],
                        [34,59,135,255], [144,44,124,255], [212,184,129,200], [95,98,109,145]])
    codes = np.searchsorted([0, .2, 1, 3], amount)
    codes[~valid[ij]] = 6
    codes[((np.rint(amount*100) == 65534) | (q == 254)) & (q != 255) & (q != 0) & (amount < 655.35)] = 5
    rgba[y[ok], x[ok]] = palette[codes]
    out = io.BytesIO()
    Image.fromarray(rgba).save(out, format="PNG")
    geo = ic.transform(3857, 4326)
    return dict(state="ancienne" if now-row["end"] > 600 else "disponible", start=info["start"],
                end=row["end"], png=base64.b64encode(out.getvalue()).decode("ascii"),
                bounds=[geo.TransformPoint(x, y)[:2][::-1] for x, y in ((west, south), (east, north))])
