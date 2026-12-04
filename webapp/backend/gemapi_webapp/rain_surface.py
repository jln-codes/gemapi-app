"""Surfaces de pluie dans le référentiel métrique métropolitain de GEMAPI."""
from collections import defaultdict
from contextlib import closing
from functools import lru_cache
import json
import statistics
from threading import Lock
import zlib

from osgeo import ogr
from . import infoclimat as ic

from .rain_classes import classify
from .rain_raster import idw

VERSION = 3
_calculation_lock = Lock()


def sites_from(stations, days, method):
    by_coord = defaultdict(list)
    for station in stations:
        p = station["periods"][str(days)]
        if method == "idw" and not admissible(p):
            continue
        by_coord[tuple(station["coordinates"])].append(dict(
            id=station["id"], name=station["name"], state=p["state"], mm=p["mm"],
            valid=p["valid"], expected=p["expected"], license=station["license"],
            sources=station["sources"]))
    projection = ic.transform(4326,2154)
    sites = []
    for (lon, lat), members in sorted(by_coord.items()):
        members.sort(key=lambda member: member["id"])
        x, y, _ = projection.TransformPoint(lon,lat)
        sites.append(site_at(x, y, members))
    return sites


def admissible(member):
    return member["state"] in ("complet", "partiel")


def site_at(x, y, members):
    # Une cellule commune ne peut qualifier une station dont le cumul est insuffisant.
    qualified = all(admissible(m) for m in members)
    return dict(x=x, y=y, members=members,
                mm=statistics.mean(m["mm"] for m in members) if qualified else None,
                partial=qualified and any(m["state"] == "partiel" for m in members))


def polygon(vertices):
    ring = ogr.Geometry(ogr.wkbLinearRing)
    for x,y in vertices:
        ring.AddPoint_2D(x,y)
    ring.CloseRings()
    geom = ogr.Geometry(ogr.wkbPolygon)
    geom.AddGeometry(ring)
    return geom


def half_plane(vertices, site, other):
    # Signe de la projection sur la normale à la médiatrice (repère local).
    dx,dy = other["x"]-site["x"],other["y"]-site["y"]
    mx,my = site["x"]+dx/2,site["y"]+dy/2
    clipped = []
    x,y = vertices[-1]
    a = (x-mx)*dx+(y-my)*dy
    for u,v in vertices:
        b = (u-mx)*dx+(v-my)*dy
        if (a<=0) != (b<=0):
            t = a/(a-b)
            clipped.append((x+t*(u-x),y+t*(v-y)))
        if b<=0:
            clipped.append((u,v))
        x,y,a = u,v,b
    return clipped


def geographic_feature(result, to_wgs, properties):
    if result is None or result.IsEmpty():
        return None
    # Une intersection sur le bord peut comporter un point ou une ligne isolée.
    polys = ogr.Geometry(ogr.wkbMultiPolygon)
    def collect(g):
        kind = g.GetGeometryName()
        if kind == "POLYGON":
            polys.AddGeometry(g)
        elif kind in ("GEOMETRYCOLLECTION","MULTIPOLYGON"):
            for i in range(g.GetGeometryCount()):
                collect(g.GetGeometryRef(i))
    collect(result)
    if not polys.GetGeometryCount():
        return None
    polys.Transform(to_wgs)
    return dict(type="Feature", geometry=json.loads(polys.ExportToJson()),properties=properties)


def thiessen(boundary, sites):
    xmin,xmax,ymin,ymax = boundary.GetEnvelope()
    features = []
    to_wgs = ic.transform(2154,4326)
    for index,site in enumerate(sites):
        vertices = [(xmin,ymin),(xmax,ymin),(xmax,ymax),(xmin,ymax)]
        for other in sites:
            if site is not other and vertices:
                vertices = half_plane(vertices,site,other)
        if len(vertices)>=3:
            feature = geographic_feature(boundary.Intersection(polygon(vertices)),to_wgs,
                                      dict(site=index,mm=site["mm"],partial=site["partial"]))
            if feature:
                features.append(feature)
    return features


def site_hull(sites):
    points = ogr.Geometry(ogr.wkbMultiPoint)
    for s in sites:
        point = ogr.Geometry(ogr.wkbPoint)
        point.AddPoint_2D(s["x"],s["y"])
        points.AddGeometry(point)
    return points.ConvexHull()


@lru_cache(maxsize=24)
def calculate(version, method, shape, observations, end, days):
    sites = json.loads(observations)
    # À un site mixte, Thiessen reste gris mais l'échelle inclut le cumul utilisé par IDW.
    values = []
    for site in sites:
        qualified = [m["mm"] for m in site["members"] if admissible(m)]
        if qualified:
            values.append(statistics.mean(qualified))
    classes = classify(values)
    boundary = ic.metric_shape(json.loads(shape))
    grid = None
    features = []
    reason = ""
    if method == "idw":
        hull = site_hull(sites) if len(sites) >= 3 else None
        if hull is None or hull.GetDimension() != 2:
            reason = "Interpolation indisponible · trois sites admissibles non alignés requis."
        else:
            grid = idw(boundary, sites, hull, classes)
    elif sites:
        features = thiessen(boundary, sites)
    else:
        reason = "Aucune station autorisée."
    if reason:
        features = [dict(type="Feature",geometry=json.loads(shape),properties={"mm":None,"partial":False})]
    return dict(type="FeatureCollection",features=features,sites=sites,classes=classes,reason=reason,
                method=method,end=end,days=days,grid=grid)


def surface(cache, territory, days, method):
    data = cache.read(territory, acquire=False)
    shape = ic.encoded(territory["features"][0]["geometry"])
    sites = ic.encoded(sites_from(data["stations"], days, method))
    key = ic.fingerprint([VERSION,method,shape,sites,data["end"],days])
    with _calculation_lock, closing(cache.connection()) as db:
        stored = db.execute("SELECT payload FROM product WHERE signature=?", (key,)).fetchone()
        if stored:
            return json.loads(zlib.decompress(stored[0]))
        result = calculate(VERSION,method,shape,sites,data["end"],days)
        with db:
            db.execute("INSERT OR REPLACE INTO product VALUES (?,?,?)",
                       (key,data["end"],zlib.compress(ic.encoded(result).encode(), 3)))
        return result
