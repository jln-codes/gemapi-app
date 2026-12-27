"""Contrat des séries UTC et du cache sur fournisseurs locaux déterministes."""
import csv
import gzip
import json
import multiprocessing
import os
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest
from gemapi_webapp import infoclimat as ic
from gemapi_webapp import rain_cache
from gemapi_webapp.rain_cache import RainCache, structural, get, put

END = date(2026,12,3)
AUDIT = Path(__file__).resolve().parents[2]/"audits/infoclimat-01"
SHAPE = {"type":"Polygon","coordinates":[[[4.7,45.6],[4.8,45.6],[4.8,45.7],[4.7,45.7],[4.7,45.6]]]}
TERRITORY = {"features":[{"geometry":SHAPE}]}


def feature(sid, lon, license_code=1):
    return {"type":"Feature","geometry":{"type":"Point","coordinates":[lon,45.65]},
            "properties":{"id":sid,"name":sid,"license":{"code":license_code,"source":"témoin"}}}


class Clock:
    def __init__(self):
        self.now = datetime(2026,12,3,3,tzinfo=timezone.utc).timestamp()

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += seconds


class Provider:
    def __init__(self, clock):
        self.clock = clock
        self.calls = []
        self.failure = None
        self.value = 2
        self.features = [feature("001",4.74),feature("002",4.84,2),feature("003",6)]
        self.fail_on = None

    def catalogue(self):
        self.calls.append(("catalogue",self.clock()))
        return {"type":"FeatureCollection","features":self.features}

    def measurements(self, ids, lo, hi, key):
        self.calls.append((tuple(ids),self.clock(),lo,hi))
        if self.failure and (self.fail_on is None or self.fail_on == lo):
            raise ic.ProviderError(self.failure, 120)
        return {sid:({"license":{"code":1}}, {ic.midnight(hi):("valide",self.value)}) for sid in ids}


def test_normalization_and_threshold():
    base={"id_station":"001","dh_utc":"2026-12-03 00:00:00"}
    rows=[dict(base,pluie_1h=0),dict(base,pluie_1h=2),dict(base,dh_utc="2026-12-02 01:00:00",pluie_1h=None),
          dict(base,dh_utc="2026-12-02 01:10:00",pluie_1h=500),
          dict(base,dh_utc="2026-12-02 02:00:00",pluie_1h=-1)]
    hours=ic.normalize("001",rows,END-ic.DAY,END)
    v=ic.totals(hours,END)["1"]
    assert (v["absent"],v["null"],v["invalid"],v["conflicts"],v["mm"])==(21,1,1,1,None)
    slots={ic.midnight(END):("valide",0)}
    assert ic.totals(slots,END)["1"]["mm"]==0
    start=datetime(2026,11,18,0,tzinfo=timezone.utc)
    slots={(start+timedelta(hours=h)).strftime("%Y-%m-%dT%H:00:00Z"):("valide",0) for h in range(1,289)}
    assert ic.totals(slots,END)["15"]["state"]=="partiel"
    slots.pop(next(iter(slots)))
    assert ic.totals(slots,END)["15"]["state"]=="insuffisant"


def test_api(monkeypatch):
    from urllib.parse import parse_qs,urlsplit
    path=[]
    response={"status":"warning","errors":["synthétique"]}
    def get(p):
        path.append(p)
        return response
    monkeypatch.setattr(ic,"request",get)
    def call():
        return ic.measurements(["001","002"],END,END,"synthetic")
    with pytest.raises(ic.ProviderError,match="avertissement"): call()
    assert parse_qs(urlsplit(path[0]).query)["stations[]"]==["001","002"]
    response.update(status="OK",errors=[],stations=[{"id":"001"}],hourly={})
    with pytest.raises(ic.ProviderError,match="reponse_partielle"): call()
    response["stations"].append({"id":"002"})
    assert call()["001"][1]=={}


def test_text_error_on_http_200(monkeypatch):
    class Response:
        status=200
        def read(self, limit): return b"Could not authenticate request"
    class Connection:
        def __init__(self,*a,**kw): pass
        def request(self,*a,**kw): pass
        def getresponse(self): return Response()
        def close(self): pass
    monkeypatch.setattr(ic.http.client,"HTTPSConnection",Connection)
    with pytest.raises(ic.ProviderError,match="authentification"): ic.request("/synthetic")


def test_cache_lifecycle(tmp_path,monkeypatch):
    clock=Clock()
    provider=Provider(clock)
    monkeypatch.setenv("INFOCLIMAT_API_KEY","synthetic")
    monkeypatch.setenv("AUTH_DEPLOYMENT","demo")
    def read():
        return RainCache(tmp_path,clock=clock,sleep=clock.advance,provider=provider).read(TERRITORY)
    with ThreadPoolExecutor(max_workers=4) as pool:
        snapshots=list(pool.map(lambda _:read(), range(4)))
    assert all([s["id"] for s in x["stations"]]==["001","002"] for x in snapshots)
    assert [((c[3]-c[2]).days+1) for c in provider.calls[1:]]==[7,7,2]
    assert all(b[1]-a[1]>=5 for a,b in zip(provider.calls,provider.calls[1:]))
    clock.advance(86400)
    provider.failure="indisponible"
    old=read()
    assert old["stale"] and old["stations"][0]["success"]==snapshots[0]["stations"][0]["success"]
    assert read()==old and len(provider.calls)==5
    clock.advance(121)
    provider.failure=None
    read()
    assert provider.calls[-1][2:]==(END-ic.DAY,END+ic.DAY)
    clock.advance(86400)
    provider.failure="authentification"
    assert read()["status"]=="authentification"
    n=len(provider.calls)
    clock.advance(86400)
    assert read()["status"]=="authentification" and len(provider.calls)==n
    monkeypatch.setenv("INFOCLIMAT_LICENSES","1")
    assert [s["id"] for s in read()["stations"]]==["001"]
    # Une IP réautorisée peut reprendre avec la clé d'origine après le délai.
    clock.advance(86401)
    provider.failure=None
    assert read()["status"]=="ok" and len(provider.calls)>n


@pytest.mark.parametrize("iteration", range(50))
def test_concurrent_cache_connections(tmp_path, iteration):
    """Un cache neuf par essai, puis une lecture WAL durant les écritures."""
    cache = RainCache(tmp_path)

    def write_batch(prefix):
        start = threading.Barrier(8)

        def write(number):
            start.wait(timeout=10)
            # Des instances distinctes doivent partager le même verrou local.
            with closing(RainCache(tmp_path).connection()) as db, db:
                assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
                put(db, f"{prefix}-{number}", number)

        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(write, range(8)))

    write_batch("initial")
    with closing(cache.connection()) as reader:
        reader.execute("BEGIN")
        snapshot = reader.execute("SELECT * FROM meta ORDER BY name").fetchall()
        assert len(snapshot) == 8
        write_batch("renouvellement")
        assert reader.execute("SELECT * FROM meta ORDER BY name").fetchall() == snapshot
        reader.rollback()
        assert reader.execute("SELECT count(*) FROM meta").fetchone()[0] == 16
        assert reader.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_existing_cache_open_does_not_write(tmp_path, monkeypatch):
    cache = RainCache(tmp_path)
    with closing(cache.connection()) as writer, writer:
        put(writer, "saved", 42)

    statements = []
    connect = sqlite3.connect

    def traced_connect(*args, **kwargs):
        db = connect(*args, **kwargs)
        db.set_trace_callback(statements.append)
        return db

    monkeypatch.setattr(sqlite3, "connect", traced_connect)
    with closing(cache.connection()) as writer:
        writer.execute("BEGIN IMMEDIATE")
        put(writer, "saved", 43)
        statements.clear()
        with closing(RainCache(tmp_path).connection()) as reader:
            assert get(reader, "saved") == 42
        assert statements
        assert all(sql.startswith(("PRAGMA journal_mode", "SELECT ")) for sql in statements)
        assert "PRAGMA journal_mode=WAL" not in statements
        writer.commit()
    with closing(cache.connection()) as db:
        assert get(db, "saved") == 43


def _process_write(root, start, number, abort=False):
    start.wait(timeout=15)
    with closing(RainCache(root).connection()) as db, db:
        put(db, f"process-{number}", number)
        if abort:
            # Coupure brutale pendant une transaction ouverte.
            os._exit(0)


def test_cache_processes_and_interrupted_transaction(tmp_path):
    context = multiprocessing.get_context("spawn")
    start = context.Barrier(4)
    processes = [context.Process(target=_process_write,
                                 args=(tmp_path, start, n, n == 3))
                 for n in range(4)]
    try:
        for process in processes:
            process.start()
        for process in processes:
            process.join(timeout=20)
            assert process.exitcode == 0
    finally:
        for process in processes:
            if process.is_alive():
                process.terminate()
                process.join()
    with closing(RainCache(tmp_path).connection()) as db, db:
        assert [get(db, f"process-{n}") for n in range(4)] == [0, 1, 2, None]
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        put(db, "process-3", 3)
    with closing(RainCache(tmp_path).connection()) as db:
        assert get(db, "process-3") == 3


def test_initialization_locked_preserves_existing_data(tmp_path, monkeypatch):
    path = tmp_path/"environment.sqlite3"
    # Un cache existant en journal classique, verrouillé par une autre connexion.
    with closing(sqlite3.connect(path)) as holder:
        holder.executescript(rain_cache.SCHEMA)
        with holder:
            put(holder, "saved", 42)
        holder.execute("BEGIN EXCLUSIVE")
        monkeypatch.setattr(rain_cache, "SQLITE_TIMEOUT_SECONDS", 0.1)
        opened = []
        connect = sqlite3.connect

        def track_connect(*args, **kwargs):
            db = connect(*args, **kwargs)
            opened.append(db)
            return db

        monkeypatch.setattr(sqlite3, "connect", track_connect)
        with pytest.raises(sqlite3.OperationalError, match="database is locked"):
            RainCache(tmp_path).connection()
        assert len(opened) == 1
        with pytest.raises(sqlite3.ProgrammingError, match="closed database"):
            opened[0].execute("SELECT 1")
        holder.rollback()
    with closing(RainCache(tmp_path).connection()) as db:
        assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert get(db, "saved") == 42


def test_cache_expiration_after_reopening(tmp_path, monkeypatch):
    clock = Clock()
    provider = Provider(clock)
    monkeypatch.setenv("INFOCLIMAT_API_KEY", "synthetic")
    cache = RainCache(tmp_path, clock=clock, sleep=clock.advance, provider=provider)
    cache.read(TERRITORY)
    with closing(cache.connection()) as db, db:
        for signature, day in (("expire", END - 30*ic.DAY), ("recent", END)):
            db.execute("INSERT INTO product VALUES (?,?,?)", (signature, ic.midnight(day), b"test"))
        db.execute("INSERT INTO sample VALUES (?,?,?,?,?,?)",
                   ("infoclimat", "001", ic.midnight(END - 30*ic.DAY), "pluie_1h", "valide", 1))
    clock.advance(86400)
    reopened = RainCache(tmp_path, clock=clock, sleep=clock.advance, provider=provider)
    assert reopened.read(TERRITORY)["status"] == "ok"
    with closing(reopened.connection()) as db:
        assert [row[0] for row in db.execute("SELECT signature FROM product")] == ["recent"]
        assert db.execute("SELECT count(*) FROM sample WHERE end_utc<=?",
                          (ic.midnight(END - 30*ic.DAY),)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM sample WHERE station='001' AND end_utc=?",
                          (ic.midnight(END + ic.DAY),)).fetchone()[0] == 1


def test_catalog_activity_and_license():
    features=[feature("001",4.74)]
    before=structural({"features":features})
    features[0]["properties"]["last_activity"]="2026-12-03"
    assert structural({"features":features})==before
    features[0]["properties"]["license"]={"code":2}
    assert structural({"features":features})!=before


@pytest.mark.skipif(not (AUDIT/"veille.json.gz").exists(),reason="Instantané local facultatif")
def test_audit_all_stations():
    observed={}
    for label in ("semaine-ancienne","semaine-recente","veille","courant"):
        with gzip.open(AUDIT/(label+".json.gz"),"rt") as f:
            grouped={}
            for r in json.load(f): grouped.setdefault(r["id_station"],[]).append(r)
        for sid,rows in grouped.items():
            observed.setdefault(sid,{}).update(ic.normalize(sid,rows,END-15*ic.DAY,END))
    with (AUDIT/"completude.csv").open() as f:
        for r in csv.DictReader(f):
            v=ic.totals(observed.get(r["id"],{}),END)[r["jours"]]
            assert v["valid"]==int(r["disponibles"])
            assert v["mm"]==(float(r["cumul_observe_mm"]) if r["cumul_observe_mm"] else None)
    assert [v["mm"] for v in ic.totals(observed["000SP"],END).values()]==[0.2,0.6,2.8,39.2]


def test_atomic_checkpoint_and_late_correction(tmp_path,monkeypatch):
    clock=Clock()
    provider=Provider(clock)
    monkeypatch.setenv("INFOCLIMAT_API_KEY","synthetic")
    cache=RainCache(tmp_path,clock=clock,sleep=clock.advance,provider=provider)
    provider.fail_on=END-8*ic.DAY
    provider.failure="indisponible"
    first=cache.read(TERRITORY)
    assert first["stations"][0]["success"] is None
    clock.advance(130)
    provider.failure=None
    data=cache.read(TERRITORY)
    assert len(provider.calls)==5
    assert data["stations"][0]["periods"]["1"]["mm"]==2
    clock.advance(86400)
    def corrected(ids,lo,hi,key):
        return {s:({"license":{"code":1}}, {ic.midnight(END):("valide",3),ic.midnight(hi):("valide",4)}) for s in ids}
    provider.measurements=corrected
    assert cache.read(TERRITORY)["stations"][0]["periods"]["3"]["mm"]==7


def test_daily_clock_and_empty_territory(monkeypatch):
    from contextlib import nullcontext
    from types import SimpleNamespace
    from fastapi import HTTPException
    from gemapi_webapp import rain_schedule as scheduler
    assert scheduler.seconds_until_update(datetime(2026,12,3,1,59,59,tzinfo=timezone.utc))==1
    assert scheduler.seconds_until_update(datetime(2026,12,3,2,tzinfo=timezone.utc))==86400
    monkeypatch.setenv("INFOCLIMAT_API_KEY","synthetic")
    monkeypatch.setenv("AUTH_DEPLOYMENT","demo")
    monkeypatch.setenv("AUTH_DEMO_LOGIN","demo")
    monkeypatch.setenv("AUTH_DEMO_PASSWORD","synthetic")
    conn=SimpleNamespace(transaction=nullcontext,close=lambda:None)
    monkeypatch.setattr(scheduler.session_database,"open_individual",lambda *a:(conn,"gemapi"))
    monkeypatch.setattr(scheduler.session_database,"check_admission",lambda *a:None)
    calls=[]
    cache=SimpleNamespace(read=calls.append)
    def absent(db):
        raise HTTPException(422,"Aucun territoire")
    scheduler.scheduled_update(cache,absent)
    assert not calls
    scheduler.scheduled_update(cache,lambda db:TERRITORY)
    assert calls==[TERRITORY]


def test_catalogue_weekly_and_rights_rechecked(tmp_path,monkeypatch):
    clock=Clock()
    upstream=Provider(clock)
    cache=RainCache(tmp_path,clock=clock,sleep=clock.advance,provider=upstream)
    monkeypatch.setenv("INFOCLIMAT_API_KEY","synthetic")
    monkeypatch.setenv("INFOCLIMAT_LICENSES","1")
    assert [s["id"] for s in cache.read(TERRITORY)["stations"]]==["001"]
    clock.advance(6*86400)
    upstream.features[0]["properties"]["license"]["code"]=2
    assert len(cache.read(TERRITORY)["stations"])==1
    clock.advance(86400)
    assert not cache.read(TERRITORY)["stations"]
    assert sum(c[0]=="catalogue" for c in upstream.calls)==2
    from contextlib import closing
    with closing(cache.connection()) as db:
        assert db.execute("SELECT COUNT(*) FROM sample WHERE station='001'").fetchone()[0]==0
