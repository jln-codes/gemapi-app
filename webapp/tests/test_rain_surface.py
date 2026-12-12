import base64
import io
import math

import numpy as np
import pytest
from PIL import Image, ImageColor
from osgeo import ogr
from gemapi_webapp import infoclimat as ic
from gemapi_webapp import rain_surface as rs
from gemapi_webapp.rain_classes import classify


def box(x,y,w):
    return [[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]]

SHAPE = dict(type="MultiPolygon", coordinates=[
    [box(4.6,45.6,.12),box(4.64,45.64,.01)[::-1]],
    [box(4.76,45.6,.02)]])


def station(sid,lon,mm=2,partial=False):
    return dict(id=sid,name=sid,coordinates=[lon,45.65],license={"code":1},sources=[],
                periods={"1":dict(mm=mm,state="partiel" if partial else "complet",valid=20 if partial else 24,
                                  expected=24)})


def product(stations,method="thiessen"):
    return rs.calculate(rs.VERSION,method,ic.encoded(SHAPE),ic.encoded(rs.sites_from(stations,1,method)),"2026-12-03",1)


def test_cells_clip_holes_and_trace_coincident_stations():
    data=product([station("01",4.58),station("02",4.69,4,True),station("03",4.69,6)])
    assert len(data["sites"])==len(data["features"])==2
    coincident=data["sites"][1]
    assert coincident["partial"] and coincident["mm"]==5
    assert [r["id"] for r in coincident["members"]]==["02","03"]
    original=ic.metric_shape(SHAPE)
    cells=[ic.metric_shape(f["geometry"]) for f in data["features"]]
    # Les segments projetés sont rectilignes, hormis l'arrondi du GeoJSON.
    assert abs(sum(c.GetArea() for c in cells)-original.GetArea())<1
    assert cells[0].Intersection(cells[1]).GetArea()<1
    assert cells[0].Union(cells[1]).SymDifference(original).GetArea()<1


def test_distribution_and_cache_key():
    assert classify([])==[]
    assert classify([0,0])==[{"max":0,"color":"#e0f1fc"}]
    assert 0 < classify([0,0,.01,1000])[0]["max"] < 1000
    assert len(classify([0]*80+[300])) >= 2
    assert len(classify([24,24.1,24.2]))==1
    assert classify([.01,.5,2])!=classify([4,30,122])
    series=[station("a",4.65,0),station("b",4.70,0)]
    a=product(series)
    assert len(a["classes"])==1 and all(f["properties"]["mm"]==0 for f in a["features"])
    assert product(series) is a
    assert product(series[::-1]) is a
    series[0]["periods"]["1"]["mm"]=3
    assert product(series) is not a
    assert product(series[:1])["features"][0]["properties"]["mm"]==3


@pytest.mark.parametrize("method", ["thiessen", "idw"])
def test_absence_de_station_ne_produit_pas_de_surface(method):
    empty = product([], method)
    assert empty["reason"] and empty["classes"] == []
    assert empty["features"] == [] and empty["grid"] is None


def test_stable_cells_and_mixed_coincidence():
    stations=[station("a",4.58),station("b",4.69,4),station("c",4.69,9),station("d",4.78)]
    original=product(stations)
    stations[1]["periods"]["1"].update(state="insuffisant",valid=15)
    stations[-1]["periods"]["1"].update(state="indisponible",valid=0,mm=None)
    changed=product(stations)
    assert [f["geometry"] for f in original["features"]]==[f["geometry"] for f in changed["features"]]
    assert [f["properties"]["mm"] for f in changed["features"]]==[2,None,None]
    mixed=changed["sites"][1]["members"]
    assert [(m["id"],m["mm"],m["state"]) for m in mixed]==[("b",4,"insuffisant"),("c",9,"complet")]
    for item in stations:
        item["periods"]["1"].update(state="indisponible",valid=0,mm=None)
    assert all(f["properties"]["mm"] is None for f in product(stations)["features"])


def test_idw_raster_mask_samples_and_common_scale():
    stations=[station("a",4.58,0),station("b",4.70,10,True),station("c",4.67,4),station("d",4.67,900)]
    stations[2]["coordinates"][1]=stations[3]["coordinates"][1]=45.68
    stations[-1]["periods"]["1"].update(valid=1,state="insuffisant")
    d=product(stations,"idw")
    assert d["classes"]==product(stations)["classes"]
    assert sorted(m["id"] for s in d["sites"] for m in s["members"])==["a","b","c"]
    blocked=product(stations[:2],"idw")
    assert blocked["reason"] and blocked["features"]==[] and blocked["grid"] is None
    assert not d["features"]
    grid=d["grid"]
    w,h=grid["width"],grid["height"]
    assert 128<=max(w,h)<=321
    values=np.frombuffer(base64.b64decode(grid["values"]),dtype="<f4").reshape(h,w)
    png=np.asarray(Image.open(io.BytesIO(base64.b64decode(grid["png"]))))
    mask=np.isfinite(values)
    assert np.array_equal(mask,png[:,:,3]>0) and mask.sum()==grid["cells"]
    coverage=np.unpackbits(np.frombuffer(base64.b64decode(grid["coverage"]),dtype="u1"))[:w*h].reshape(h,w)
    assert set(coverage[mask])=={0,1}
    projection=ic.transform(3857,2154)
    for row,col in np.argwhere(mask)[::87]:
        x,y,_=projection.TransformPoint(grid["west"]+(col+.5)*grid["pixel_3857"],
                                        grid["north"]-(row+.5)*grid["pixel_3857"])
        weights=[math.dist((s["x"],s["y"]),(x,y))**-2 for s in d["sites"]]
        expected=sum(weight*s["mm"] for weight,s in zip(weights,d["sites"]))/sum(weights)
        assert values[row,col]==pytest.approx(expected,abs=1e-6)
    for lon,lat,in_territory in [(4.645,45.645,False),(4.74,45.61,False),(4.77,45.61,True)]:
        x,y,_=ic.transform(4326,3857).TransformPoint(lon,lat)
        assert mask[int((grid["north"]-y)/grid["pixel_3857"]),int((x-grid["west"])/grid["pixel_3857"])]==in_territory
    for s in stations: s["periods"]["1"]["mm"]=0
    dry=product(stations,"idw")
    pixels=np.asarray(Image.open(io.BytesIO(base64.b64decode(dry["grid"]["png"]))))
    assert np.all(pixels[mask]==(*ImageColor.getrgb(dry["classes"][0]["color"]),255))


@pytest.mark.parametrize("method", ["thiessen", "idw"])
def test_persistent_product_from_identical_source(tmp_path,monkeypatch,method):
    from gemapi_webapp.rain_cache import RainCache
    cache=RainCache(tmp_path)
    data={"end":"2026-12-03T00:00:00Z","stations":[station("01",4.58),station("02",4.70)]}
    data["stations"].append(station("03",4.66))
    data["stations"][-1]["coordinates"][1]=45.62
    def cached(self,territory,*,acquire):
        assert not acquire
        return data
    monkeypatch.setattr(RainCache,"read",cached)
    territory={"features":[{"geometry":SHAPE}]}
    # Un ancien produit illisible doit rester inaccessible aux deux méthodes.
    shape=ic.encoded(SHAPE)
    sites=ic.encoded(rs.sites_from(data["stations"],1,method))
    old_key=ic.fingerprint([3,method,shape,sites,data["end"],1])
    with cache.connection() as db:
        db.execute("INSERT INTO product VALUES (?,?,?)",(old_key,data["end"],b"obsolete"))
    first=rs.surface(cache,territory,1,method)
    rs.calculate.cache_clear()
    assert rs.surface(RainCache(tmp_path),territory,1,method)==first
    assert rs.calculate.cache_info().misses==0
    excluded=station("04",4.64)
    excluded["periods"]["1"].update(state="insuffisant",valid=1)
    data["stations"].append(excluded)
    revised=rs.surface(cache,territory,1,method)
    if method=="idw":
        assert revised==first and rs.calculate.cache_info().misses==0
    else:
        assert revised!=first and rs.calculate.cache_info().misses==1
    misses=rs.calculate.cache_info().misses
    data["stations"][0]["periods"]["1"]["mm"]=3
    assert rs.surface(cache,territory,1,method)!=first
    assert rs.calculate.cache_info().misses==misses+1
