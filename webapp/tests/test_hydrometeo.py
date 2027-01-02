"""Recette sans réseau du stockage, de la coordination et des adaptateurs."""
import json
from pathlib import Path
import sqlite3

import numpy as np
import pytest
from gemapi_webapp import weather, vigicrues
from gemapi_webapp.hydrometeo import models, observations, diagnostics, views
from gemapi_webapp.hydrometeo.analysis import Analysis, measures
from gemapi_webapp.hydrometeo.archive import Archive, WINDOW, scope, epoch, utc, unpack, CapacityError
from gemapi_webapp.hydrometeo.grids import grid, store_field, radar_valid
from gemapi_webapp.hydrometeo.runtime import Runtime, leader
from gemapi_webapp.hydrometeo.transport import Traffic, Failure
from gemapi_webapp.rain_cache import RainCache
from test_infoclimat import Clock, Provider, TERRITORY

AREA = scope(TERRITORY)
POINT = {"type":"Point","coordinates":[4.725,45.675]}
BASIN = {"type":"Polygon","coordinates":[[[4.7,45.65],[4.8,45.65],[4.8,45.7],[4.7,45.7],[4.7,45.65]]]}
H = 3600


@pytest.fixture
def store(tmp_path):
    return Archive(tmp_path,clock=Clock(),reserve=0)


def field(end,value=1,valid=True,h=1):
    values = np.array([[value,value+1]],"<f8")
    mask = np.array([[True,valid]])
    return (dict(grid=grid("EPSG:4326",4.7,45.7,.05,values.shape),start=end-h*H,unit="mm"),
            values.tobytes()+mask.tobytes(),mask)


def insert(store,run,h,v=1,valid=True,model="arome",duration=1):
    end = int(run+h*H)
    with store.connection(True) as db:
        return store_field(store,db,AREA,model,"PT1H" if duration==1 else "P1D",end,
                           field(end,v,valid,duration),run=run)


def test_analysis(store):
    analysis = Analysis(store)
    run = int(store.clock())
    def rain(h,geom=POINT,**kw):
        return analysis.rainfall(AREA,geom,"arome",run+h*H,run=run,hours=h,**kw)
    for h in range(1,49):
        if h!=2:
            insert(store,run,h,0,h!=3)
    insert(store,run,2,model="arpege")
    insert(store,run-H,3)
    assert rain(1)["value"]==0 and rain(3)["missing"]==[run+2*H]
    then = store.clock()
    store.clock.advance(30)
    assert insert(store,run,2,1)=="new"
    assert insert(store,run,2,1)=="duplicate"
    assert rain(3,at=then)["value"] is None
    assert sum(a["present"] for a in analysis.availability(AREA,"arome",at=then))==48
    assert not analysis.availability("ailleurs","arome")
    d = store.clock()
    for h in (2,3,6,12,48):
        result = rain(h)
        assert result["value"]==1 and result["known"]==d and len(result["inputs"])==h
    assert rain(24)["value"] is None
    insert(store,run,24,7,duration=24)
    insert(store,run,25,9,duration=24)
    assert rain(25)["value"]==1
    assert analysis.rainfall(AREA,POINT,"arome",run+25*H,run=run,hours=24)["value"]==9
    assert rain(24)["value"]==7 and rain(24)["origin"]=="P1D"
    b = rain(6,BASIN)
    assert .49<b["complete_surface"]<.51 and b["space_time"]>.91
    store.clock.advance(1)
    assert insert(store,run,2,2)=="revision"
    assert rain(3)["value"]==2 and rain(3,at=d)["value"]==1
    assert rain(3,{"type":"Point","coordinates":[2,45]})["value"] is None
    assert not store.rows("autre","arome")
    with pytest.raises(ValueError):
        rain(169)


def test_purge_rollback_restore(store,tmp_path):
    now = int(store.clock())
    with pytest.raises(RuntimeError):
        with store.connection(True) as db:
            store.save(db,AREA,"hubeau","Q",now,{"x":1})
            raise RuntimeError()
    assert not store.rows(AREA,"hubeau")
    with store.connection(True) as db:
        store.save(db,AREA,"hubeau","Q",now,{"x":2})
        store.save(db,AREA,"arome","PT1H",now+H,{},run=now,horizon=now+48*H)
    store.clock.advance(WINDOW+H)
    with store.connection() as reader:
        reader.execute("BEGIN")
        assert reader.execute("SELECT count(*) FROM sample").fetchone()[0]==2
        store.purge()
        assert reader.execute("SELECT count(*) FROM sample").fetchone()[0]==2
    assert not store.rows(AREA,"hubeau")
    assert len(store.rows(AREA,"arome",run=now,whole_run=True))==1
    copy = tmp_path/"copy"
    copy.mkdir()
    store.snapshot(copy/"native.sqlite3")
    with pytest.raises(FileExistsError):
        store.snapshot(copy/"native.sqlite3")
    with sqlite3.connect(copy/"native.sqlite3") as db:
        assert db.execute("PRAGMA integrity_check").fetchone()==("ok",)
        assert db.execute("SELECT count(*) FROM sample").fetchone()==(1,)
    store.clock.advance(47*H)
    store.purge()
    assert not store.rows(AREA,"arome",run=now,whole_run=True)
    store.budget=100
    with pytest.raises(CapacityError):
        store.guard()
    with store.connection(True) as db:
        db.execute("PRAGMA user_version=9")
    with pytest.raises(RuntimeError):
        Archive(tmp_path)


def test_timeline(store):
    run = int(store.clock())-3*H
    for h in (24,48,72,96):
        insert(store,run,h,h,model="arpege",duration=24)
    insert(store,run,24,5,duration=24)
    insert(store,run+H,48,4,duration=24)
    insert(store,run+H,24,4,model="arpege",duration=24)
    session = views.forecast(store,TERRITORY,steps=True)
    assert [s["model"] for s in session["forecast_steps"]]==["AROME"]+["ARPEGE"]*3
    assert views.forecast(store,TERRITORY)["cells"][0]["value_mm"]==5
    with pytest.raises(weather.WeatherDataUnavailableError):
        views.timeline(store,"autre")


def test_traffic_and_leader(store,tmp_path):
    clock = store.clock
    p = tmp_path/"common"
    a,b = [Traffic(p,clock=clock,sleep=clock.advance) for _ in range(2)]
    t = clock()
    for _ in range(10):
        for limiter in (a,b):
            limiter.call("arome",lambda:True)
    assert clock()-t==57 and a.stats("arome")["used"]==20
    assert b.stats("arpege")["used"]==0
    def fail():
        raise Failure(429,121)
    with pytest.raises(Failure):
        a.call("arome",fail)
    with pytest.raises(Failure) as err:
        b.call("arome",lambda:True)
    assert err.value.delay>=121
    with leader(tmp_path/"x") as one, leader(tmp_path/"x") as two:
        assert one and not two


def test_runtime_cold_and_redacted(store,tmp_path,monkeypatch):
    monkeypatch.delenv("RADAR_API_KEY",raising=False)
    monkeypatch.delenv("HYDROMETEO_SOURCES",raising=False)
    assert Runtime().tick(lambda:1/0)==60
    rt = Runtime(store=store,sources=["radar"])
    rt.tick(lambda:TERRITORY)
    job = store.get("jobs")["radar"]
    assert job["retry"]>=store.clock()+48*H
    assert rt.tick(lambda:1/0)>0
    assert str(tmp_path) not in json.dumps(diagnostics.summary(rt))


def test_hourly(store,tmp_path,monkeypatch):
    monkeypatch.setenv("INFOCLIMAT_API_KEY","fake-test")
    monkeypatch.setenv("INFOCLIMAT_LICENSES","1")
    clock=store.clock
    provider=Provider(clock)
    cache=RainCache(tmp_path/"rain",clock=clock,sleep=clock.advance,provider=provider)
    cache.archive=store
    for _ in range(6):
        result=cache.read(TERRITORY,interval=H)
    assert not result["more"]
    calls=provider.calls[1:]
    assert len(calls)==5 and all((c[3]-c[2]).days<=6 for c in calls)
    assert calls[0][3]==utc(clock()).date()
    def data(**kw):
        return list(measures(store,AREA,"infoclimat","001","pluie_1h",licenses=[1],**kw))
    before=clock()
    assert len(data())==5
    assert not list(measures(store,AREA,"infoclimat","001","pluie_1h"))
    provider.value=0
    clock.advance(H)
    cache.read(TERRITORY,interval=H)
    assert data()[-1]["native"]["value"]==0 and data(at=before)[0]["native"]["value"]==2
    provider.calls.clear()
    cache.read(TERRITORY,acquire=False)
    assert not provider.calls


def test_pages(monkeypatch):
    client=observations.RiverClient(None)
    link=vigicrues.HUBEAU_OBSERVATIONS_URL+"?cursor=X"
    pages=iter([dict(count=2,data=[1],next=link),dict(count=2,data=[2],next=link)])
    calls=[]
    def fake(*args,params,**kw):
        calls.append(params)
        return next(pages)
    monkeypatch.setattr(client,"_get_json",fake)
    assert client.batch(["S"]*20,0,10)==[1,2]
    assert calls[1]["cursor"]=="X" and "timestep" not in calls[0] and "grandeur_hydro" not in calls[0]
    pages=iter([dict(count=3,data=[1],next=link)]*2)
    with pytest.raises(ValueError):
        client.batch(["S"],0,10)


def test_radar_codes_and_holes(store):
    values=np.array([[0,65535,65534,42]],"<u2")
    quality=np.array([[1,255,254,0]],"u1")
    mask=radar_valid(values,quality)
    assert mask.tolist()==[[True,False,False,False]]
    now=int(store.clock())
    with store.connection(True) as db:
        for t in (now-600,now):
            meta=dict(grid=grid("EPSG:4326",4.7,45.7,.05,values.shape),start=t-300,unit="mm")
            store_field(store,db,AREA,"radar","ACRR",t,(meta,values.tobytes()+quality.tobytes(),mask))
    analysis=Analysis(store)
    rows=list(analysis.radar(AREA,POINT,now-900,now))
    assert [r["value"] for r in rows]==[0,None,0] and rows[1]["missing"]==[now-300]
    censored=list(analysis.radar(AREA,dict(POINT,coordinates=[4.825,45.675]),now-300,now))
    assert censored[0]["state"]=="sous-détection" and censored[0]["value"] is None


def test_scheduled_models_and_axes(store,monkeypatch):
    run=int(store.clock())-30*H
    ids=[weather.PRODUCT+"___"+utc(run).strftime("%Y-%m-%dT%H.%M.%SZ_")+p
         for p in ("PT1H","PT3H","PT6H","P1D")]
    calls=[]
    class Service:
        late=False

        def get_capabilities(self):
            return ("<xml>"+"".join("<CoverageId>"+name+"</CoverageId>" for name in ids)+"</xml>").encode()

        def describe_coverage(self,name):
            values="3600 7200" if self.late else "3600"
            if name.endswith("_P1D"):
                values="86400"
            return (f'<xml><CoverageId>{name}</CoverageId><uom code="kg m-2"/>'
                    '<GeneralGridAxis><gridAxesSpanned>time</gridAxesSpanned>'
                    f'<coefficients>{values}</coefficients></GeneralGridAxis></xml>').encode()

        def download_coverage(self,name,t,bbox,path):
            calls.append((name,t.timestamp()))
    service=Service()
    monkeypatch.setattr(models,"model_field",lambda path,source,cov,end,bbox:
                        field(end,h=1 if cov.period=="PT1H" else 24))
    for model in ("arome","arpege"):
        calls.clear()
        service.late=False
        for _ in range(7):
            models.model_step(store,model,AREA,TERRITORY,service,H)
        assert sorted(calls)==sorted([(ids[0],run+H),(ids[3],run+24*H)])
        service.late=True
        store.clock.advance(610)
        for _ in range(4):
            models.model_step(store,model,AREA,TERRITORY,service,H)
        assert calls[-1]==(ids[0],run+2*H) and len(calls)==3
    with pytest.raises(weather.WeatherDataUnavailableError):
        weather.parse_description(service.describe_coverage(ids[0]).replace(b"kg m-2",b"rate"),
                                  utc(run),require_amount=True)


def test_hydro_and_forecasts(store,monkeypatch):
    now=int(store.clock())
    client=observations.RiverClient(None)
    station=dict(code_station="S",in_service=True,altimetric_reference={"valid_from":"1999-01-01"})
    catalog=dict(sites=[dict(stations=[station])])
    monkeypatch.setattr(observations,"references",lambda *args:catalog)
    values=[-20,500,40]
    def batch(*args):
        return [dict(code_station="S",date_obs=utc(now-10+i).isoformat(),resultat_obs=v,
                     code_site="site",code_systeme_alti_serie=31,date_debut_serie=origin,
                     code_qualification_obs=16,grandeur_hydro=q)
                for q in "HQ" for origin in ("a","b") for i,v in enumerate(values)]
    monkeypatch.setattr(client,"batch",batch)
    observations.river_step(store,AREA,TERRITORY,client,300)
    series=list(measures(store,AREA,"hubeau","S","H"))
    assert [r["native"]["raw"]["resultat_obs"] for r in series]==values*2
    assert len({r["origin"] for r in series})==2
    values[1]=750
    store.clock.advance(301)
    observations.river_step(store,AREA,TERRITORY,client,300)
    assert len(list(measures(store,AREA,"hubeau","S","Q",at=now)))==6
    seen=[]
    produced=now
    def get(url,params,allowed_urls):
        q=params["GrdSimul"]
        header=dict(CdEntVigiCru="S",TypEntVigiCru="7",DtProdSimul=utc(produced).isoformat())
        if "CdEntVigiCru" not in params:
            return dict(ListEntVigiCru=[header] if q=="H" else [])
        seen.append(q)
        return dict(Simul=dict(header,GrdSimul=q,CommentSimul="Tendance",
                    Prevs=[dict(DtPrev=utc(now+H).isoformat(),ResMinPrev=0,ResMoyPrev=1,ResMaxPrev=2)]))
    monkeypatch.setattr(client,"_get_json",get)
    for _ in range(2):
        observations.flood_step(store,AREA,TERRITORY,client,300)
        store.clock.advance(301)
    assert seen==["H"]
    produced+=600
    observations.flood_step(store,AREA,TERRITORY,client,300)
    forecasts=list(measures(store,AREA,"vigicrues","S","H"))
    assert len(forecasts)==2 and forecasts[-1]["native"]["comment"]=="Tendance"
    assert forecasts[0]["native"]["points"][0]["mean"]==1


def test_radar_shared_race(store,tmp_path,monkeypatch):
    monkeypatch.setenv("RADAR_API_KEY","fake-test")
    clock=store.clock
    other=Archive(tmp_path/"other",clock=clock,reserve=0)
    end=int(clock())
    calls=[]
    def fetch(url,params,headers,maximum):
        calls.append(url)
        if params:
            return b"\x89HDF"
        return json.dumps(dict(links=[dict(href="?maille=500",validity_time=utc(end-300).isoformat())])).encode()
    def read(path,areas):
        yield next(iter(areas)),end,field(end)
    monkeypatch.setattr(observations,"radar_windows",read)
    for s,area in ((store,AREA),(other,"B")):
        traffic=Traffic(tmp_path/"common",clock=clock,sleep=clock.advance,fetch=fetch)
        observations.radar_step(s,area,TERRITORY,traffic,120,True)
        assert s.get("radar")["races"]==1
        assert s.rows(area,"radar")[0]["end"]==end
    assert len(calls)==2 and not other.rows(AREA,"radar")


def test_active_model_offline_witnesses(store,tmp_path):
    """Validation complémentaire si les témoins locaux sont présents."""
    base=Path(__file__).resolve().parents[2]/"audits"
    old=base/"GEMAPI-HYDROMETEO-03"/"sondes"
    radar=base/"GEMAPI-HYDROMETEO-04A"/"sondes"/"temoin.h5"
    if not radar.exists() or not old.exists():
        pytest.skip("Témoins ignorés absents")
    for quantity in "HQ":
        payload=json.loads((old/("hem-"+quantity+".json")).read_text())
        result=vigicrues.parse_forecast(payload)
        assert result["station_code"] and result["produced_at"] and result["points"]
        assert result["points"][0]["mean"]==payload["Simul"]["Prevs"][0]["ResMoyPrev"]
    shapes={"M":BASIN,"C":json.loads((old/"epci.json").read_text())["geometry"]}
    windows=list(observations.radar_windows(radar,shapes))
    assert len(windows)==2 and windows[0][1]==epoch("2027-01-01T23:10:00Z")
    assert windows[0][2][2].shape!=windows[1][2][2].shape
    run=epoch("2027-01-01T00:00:00Z")
    for source in ("arome","arpege"):
        path=old/(source.upper()+"_M_2027-01-01T00_P1D_24.tif")
        c=weather.Coverage("test",utc(run),"P1D")
        bbox=[4.5,45.46,5.02,45.82]
        info,data,mask=models.model_field(path,source,c,run+24*H,bbox)
        assert info["unit"]=="mm" and 1<np.frombuffer(data,"<f8",mask.size).max()<10
        with pytest.raises(ValueError):
            models.model_field(path,source,c,run+23*H,bbox)


def test_configuration_contract():
    root=Path(__file__).resolve().parents[2]
    env=(root/".env.example").read_text()
    assert env.splitlines().count("RADAR_API_KEY=")==1 and "HYDROMETEO_SOURCES=\n" in env
    compose=(root/"compose.yaml").read_text()
    assert compose.count("RADAR_API_KEY: ")==1 and "RADAR_API_KEY" not in compose.split("\n  basemap:")[1]
    assert '"RADAR_API_KEY"' in (root/"scripts/demo_env.py").read_text()


def test_private_storage_and_schema(tmp_path,monkeypatch):
    monkeypatch.setenv("HYDROMETEO_ROOT",str(tmp_path))
    monkeypatch.setenv("FIELD_INSTANCE_ID","premiere")
    runtime=Runtime(sources=["arome"])
    runtime.open()
    runtime.store.set("private","data")
    Runtime(sources=["arome"]).open()
    monkeypatch.setenv("FIELD_INSTANCE_ID","autre")
    with pytest.raises(PermissionError):
        Runtime(sources=["arome"]).open()
    foreign=tmp_path/"foreign"
    foreign.mkdir()
    with sqlite3.connect(foreign/"native.sqlite3") as db:
        db.execute("CREATE TABLE unrelated(a INTEGER)")
    with pytest.raises(RuntimeError):
        Archive(foreign)
    assert runtime.store.get("private")=="data"


def test_vigicrues_overlapping_window(store):
    run=int(store.clock())
    meta=dict(points=[dict(forecast_time=utc(run+h*H).isoformat()) for h in (1,3)])
    with store.connection(True) as db:
        store.save(db,AREA,"vigicrues","H",run,meta,station="S",run=run,horizon=run+3*H)
    store.clock.advance(WINDOW+H)
    store.purge()
    page=list(measures(store,AREA,"vigicrues","S","H"))
    assert page[0]["native"]["points"]==meta["points"][1:]
    store.clock.advance(2*H)
    store.purge()
    assert not list(measures(store,AREA,"vigicrues","S","H"))


def test_rejected_validity_does_not_block_next(store,monkeypatch):
    run=int(store.clock())
    identifier=weather.PRODUCT+"___"+utc(run).strftime("%Y-%m-%dT%H.%M.%SZ_PT1H")
    store.set("queue:arome",dict(area=AREA,turn=0,refresh=run+H,
              axes={identifier:dict(run=run,horizon=run+51*H,next=run+H,
                                    times=[run+H,run+2*H],done=[])}))
    class Client:
        def download_coverage(self,name,t,bbox,path):
            if t.timestamp()==run+H:
                raise Failure(404)
    monkeypatch.setattr(models,"model_field",lambda path,source,cov,end,bbox:field(end))
    with pytest.raises(Failure):
        models.model_step(store,"arome",AREA,TERRITORY,Client(),H)
    models.model_step(store,"arome",AREA,TERRITORY,Client(),H)
    assert [r["end"] for r in store.rows(AREA,"arome")]==[run+2*H]
    assert models.model_step(store,"arome",AREA,TERRITORY,Client(),H)==300


def test_restore_in_isolation_and_as_of(store,tmp_path):
    run=int(store.clock())
    insert(store,run,1,v=3)
    store.clock.advance(60)
    insert(store,run,1,v=4)
    for folder in ("backup","restored"):
        (tmp_path/folder).mkdir()
    store.snapshot(tmp_path/"backup/native.sqlite3")
    backup=Archive(tmp_path/"backup",clock=store.clock,reserve=0)
    backup.snapshot(tmp_path/"restored/native.sqlite3",restore=True)
    restored=Archive(tmp_path/"restored",clock=store.clock,reserve=0)
    assert restored.get("restore")==store.clock()
    for at,v in [(run,3),(store.clock(),4)]:
        assert Analysis(restored).rainfall(AREA,POINT,"arome",run+H,run=run,at=at)["value"]==v


def test_transport_infoclimat_retry_after(tmp_path,store):
    from gemapi_webapp.infoclimat import ProviderError
    traffic=Traffic(tmp_path/"quota",clock=store.clock,sleep=store.clock.advance)
    def limited():
        raise ProviderError("indisponible",130,429)
    with pytest.raises(ProviderError):
        traffic.call("infoclimat",limited)
    with pytest.raises(Failure) as failure:
        traffic.call("infoclimat",lambda:pytest.fail("Appel prématuré"))
    assert failure.value.delay==130 and traffic.totals["infoclimat"]["limited"]==1
