"""Planification et réglages par instance, sans réseau."""
from concurrent.futures import ThreadPoolExecutor

import pytest

from gemapi_webapp.hydrometeo import cadence
from gemapi_webapp.hydrometeo.archive import Archive, scope
from gemapi_webapp.hydrometeo.runtime import Runtime
from test_infoclimat import Clock, TERRITORY


def change(store, seconds):
    current = cadence.effective(store.get("cadence"))
    return cadence.save(store, dict.fromkeys(cadence.EDITABLE, seconds), current["revision"])


def test_settings(tmp_path, monkeypatch):
    store = Archive(tmp_path / "a")
    monkeypatch.setenv("HYDROMETEO_HUBEAU_SECONDS", "600")
    assert cadence.effective(None)["seconds"]["hubeau"] is None
    for invalid in [True, "300", 300.0, 0, 240, 1500, 3700]:
        with pytest.raises(ValueError):
            change(store, invalid)
    monkeypatch.setenv("HYDROMETEO_HUBEAU_SECONDS", "1800")
    assert cadence.effective(None)["seconds"]["hubeau"] == 1800
    for value in (300, 900, 1800, 3600, 900):
        data = change(store, value)
        assert data == cadence.effective(Archive(tmp_path / "a").get("cadence"))
        assert data["seconds"] == cadence.INTERVALS | dict.fromkeys(cadence.EDITABLE, value)
    assert "hubeau" in data["warnings"]
    assert Archive(tmp_path / "b").get("cadence") is None
    def race(n):
        try:
            cadence.save(store, dict.fromkeys(cadence.EDITABLE, n), data["revision"])
            return True
        except cadence.Conflict:
            return False
    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(race, (300, 3600))) == 1


@pytest.mark.parametrize("source,key", [("hubeau", "river"), ("vigicrues", "flood")])
def test_tick(tmp_path, monkeypatch, source, key):
    store = Archive(tmp_path, clock=Clock(), reserve=0)
    first = store.clock()
    calls = []
    def tick():
        return Runtime(store=store, sources=[source]).tick(lambda: TERRITORY)
    def execute(self, api, area, interval):
        calls.append((api, interval))
        state = dict(last=store.clock(), next=store.clock()+interval)
        store.set(key, dict(lots=[state]) if key=="river" else state)
        if len(calls)==1:
            change(store, 1800)  # sauvegarde pendant une acquisition
            assert tick() == 2  # verrou déjà tenu
        return interval
    monkeypatch.setattr(Runtime, "execute", execute)
    tick()
    assert calls == [(source, 900)]
    tick()
    assert store.get("jobs")[source]["next"] == first+1800
    store.clock.advance(1000)
    change(store, 300)
    assert tick() == 30
    assert len(calls) == 1
    store.clock.advance(30)
    tick()
    assert calls[-1] == (source, 300)
    jobs = store.get("jobs")
    jobs[source].update(next=first+5000, retry=first+5000)
    store.set("jobs", jobs)
    change(store, 900)
    tick()
    assert store.get("jobs")[source]["next"] == first+5000
    assert len(calls) == 2


def test_pending_work(tmp_path):
    store = Archive(tmp_path, clock=Clock(), reserve=0)
    now = store.clock()
    jobs = {s:dict(interval=300, success=now, next=now+10, area=scope(TERRITORY))
            for s in cadence.EDITABLE}
    store.set("river", dict(lots=[dict(last=now,next=now+300,before=now-7200)]))
    store.set("flood", dict(last=now,next=now+300,pending={"H1":"revision"}))
    cadence.reschedule(store, jobs, cadence.INTERVALS, now)
    assert store.get("river")["lots"] == [dict(last=now,next=now+900,before=now-7200)]
    assert store.get("flood")["pending"] == {"H1":"revision"}
    assert all(j["next"]==now+10 for j in store.get("jobs").values())
