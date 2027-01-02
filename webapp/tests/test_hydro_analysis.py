"""Contrats de lecture des graphiques et de la couche, sans fournisseur."""
import base64
from io import BytesIO
from types import SimpleNamespace

import numpy as np
from PIL import Image
import pytest

from gemapi_webapp.hydrometeo import consultation as api
from gemapi_webapp.hydrometeo.runtime import Runtime
from gemapi_webapp.hydrometeo.archive import Archive, utc
from gemapi_webapp.hydrometeo.grids import grid, store_field, radar_valid
from test_hydrometeo import AREA, TERRITORY, H, Clock, insert

T = {"features": [dict(TERRITORY["features"][0], properties={"libelle":"bassin"})]}


@pytest.fixture
def service(tmp_path):
    store = Archive(tmp_path, clock=Clock(), reserve=0)
    return Runtime(store=store, sources=set(api.CREDITS)-{"infoclimat"})


def read(service, source, **params):
    now = int(service.store.clock())
    return api.page(service, T, **(dict(source=source, start=now-H, end=now, at=now,
                                      lon=4.725, lat=45.675, area=AREA) | params))


def test_access_and_versions(service):
    assert not api.catalogue(Runtime(sources=[]), T)["active"]
    assert api.radar_image(Runtime(sources=[]), T)["state"] == "désactivé"
    now = int(service.store.clock())
    for kwargs in (dict(area="autre"), dict(lon=0), dict(start=now-H*25), dict(at=now+1), dict(hours=5)):
        with pytest.raises(ValueError):
            read(service, "radar", **kwargs)
    run = now-24*H
    for h in range(19, 25):
        insert(service.store, run, h)
    insert(service.store, run, 24, 21, duration=24)
    assert len(api.catalogue(service,T)["runs"]) == 2
    assert read(service,"arome",run=run,hours=24)["totals"][0]["value"] == 21
    service.store.clock.advance(30)
    insert(service.store,run,24,7)
    assert read(service,"arome",run=run,hours=6,at=now)["totals"][0]["value"] == 6
    assert read(service,"arome",run=run)["totals"][0]["value"] == 9
    assert not read(service,"arpege",run=run)["points"][0]["value"]


def test_radar_support(service):
    now = int(service.store.clock())
    def save(i, code):
        end = now-300*i
        values = np.array([[0,code],[3,65535]],"<u2")
        q = np.array([[90,80],[0,255]],"u1")
        field = (dict(grid=grid("EPSG:4326",4.7,45.7,.05,values.shape),start=end-300,unit="mm"),
                 values.tobytes()+q.tobytes(),radar_valid(values,q))
        with service.store.connection(True) as db:
            store_field(service.store,db,AREA,"radar","ACRR",end,field)
    for i in range(11):
        save(i,65534 if i == 2 else 1)
    assert read(service,"radar")["points"][0]["value"] is None
    save(11,1)
    assert read(service,"radar")["points"][0]["value"] == 0
    assert read(service,"radar",lon=4.775)["native"][-3]["state"] == "sous-détection"
    p = read(service,"radar",support="basin")["points"][0]
    assert 0 < p["complete_surface"] < p["space_time"] < .51
    png = api.radar_image(service,T)
    assert png["end"] == now
    image = Image.open(BytesIO(base64.b64decode(png["png"])))
    assert image.getpixel((40,40))[-1] == 0
    assert image.getpixel((190,300))[-1] == 145


def test_gauge_licence_and_weights(service):
    service.sources.add("infoclimat")
    def local(t, *, acquire, catalogue_only):
        assert not acquire and catalogue_only
        return dict(stations=[dict(id=str(n),name="Test",coordinates=[x,45.65],license=dict(code=n))
                              for n,x in enumerate((4.725,4.775))])
    service.cache = SimpleNamespace(read=local)
    now = int(service.store.clock())
    with service.store.connection(True) as db:
        for i in range(3):
            service.store.save(db,AREA,"infoclimat","pluie_1h",now-H*i,
                               dict(value=1,state="valide",start=now-(i+1)*H,license=dict(code=0)),station="0")
    assert read(service,"infoclimat",gauge="0")["totals"][0]["value"] == 3
    page = read(service,"infoclimat",support="basin")
    assert not page["export"] and .49 < page["points"][0]["complete_surface"] < .51
    with pytest.raises(ValueError):
        read(service,"infoclimat",gauge="ailleurs")
    with pytest.raises(ValueError):
        read(service,"radar",gauge="0",catalogue="ancienne-version")


def test_origins_and_envelopes(service, monkeypatch):
    s = service.store
    s.set("references",dict(area=AREA,catalog=dict(sites=[dict(code_site="A",stations=[dict(code_station="B")])])))
    now = int(s.clock())
    with s.connection(True) as db:
        for code, value in (("x",-400),("y",2000)):
            raw = dict(code_station="B",date_obs=utc(now).isoformat(),resultat_obs=value)
            s.save(db,AREA,"hubeau","H",now,dict(raw=raw),station="B",origin=code)
        s.save(db,AREA,"vigicrues","Q",now-H,dict(comment="test",points=[
            dict(forecast_time=utc(now).isoformat(),mean=None,minimum=1,maximum=2)]),
            station="B",run=now-H,horizon=now)
    monkeypatch.setattr(api,"PAGE",1)
    first = read(service,"hubeau",station="B",product="H")
    second = read(service,"hubeau",station="B",product="H",after=first["after"])
    assert [first["points"][0]["value"],second["points"][0]["value"]] == [-.4,2]
    flood = read(service,"vigicrues",station="B",product="Q",run=now-H)
    assert flood["comment"] == "test" and flood["points"][0]["low"] == 1
    assert flood["points"][0]["value"] is None


def test_no_cross_instance_cache_or_future_revision(service, tmp_path):
    other = Runtime(store=Archive(tmp_path/"second", clock=Clock(), reserve=0), sources={"radar"})
    end = int(service.store.clock())
    def replay(target, amount):
        values = np.array([[amount]], "<u2")
        q = np.array([[90]],"u1")
        with target.store.connection(True) as db:
            for i in range(12):
                t = end-300*i
                field = (dict(grid=grid("EPSG:4326",4.7,45.7,.1,values.shape),start=t-300,unit="mm"),
                         values.tobytes()+q.tobytes(),radar_valid(values,q))
                store_field(target.store,db,AREA,"radar","ACRR",t,field)
    replay(service,100)
    replay(other,200)
    assert read(service,"radar")["points"][0]["value"] == 12
    assert read(other,"radar")["points"][0]["value"] == 24
    service.store.clock.advance(1)
    replay(service,300)
    assert read(service,"radar",at=end)["points"][0]["value"] == 12
    assert read(service,"radar")["points"][0]["value"] == 36
    administrative = {"features":[dict(T["features"][0],properties={"libelle":"administratif"})]}
    assert api.catalogue(service,administrative)["basin"] is None
    with pytest.raises(ValueError):
        api.page(service,administrative,area=AREA,source="radar",start=end-H,end=end,at=end,support="basin")
