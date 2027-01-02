"""Un seul appel WCS par tour et par modèle. File déduite des axes annoncés."""
from pathlib import Path
from tempfile import TemporaryDirectory
import math
import os
import requests

from .. import weather
from ..vigicrues import territory_bbox
from .archive import put, utc
from .grids import DURATIONS, model_field, store_field, check
from .transport import Failure


class WCS(weather.MeteoFranceWcsClient):
    def __init__(self,source,traffic):
        key = os.environ[source.upper()+"_API_KEY"]
        super().__init__(key,endpoint=weather.AROME_WCS_ENDPOINT if source=="arome" else weather.WCS_ENDPOINT,
                         model=source.upper())
        self.traffic = traffic

    def _request(self,operation,params,*,stream,context=None):
        response = requests.Response()
        response.status_code = 200
        response._content = self.traffic.get(self.model.lower(),self._endpoint+"/"+operation,params,
            key=self._headers["apikey"],shared=0 if stream else 120,maximum=12000000 if stream else weather.MAX_XML_BYTES)
        response._content_consumed = True
        return response


def model_bbox(territory,source):
    scale = 100 if source=="arome" else 10
    bounds = [fn(v*scale)/scale for fn,v in zip((math.floor,math.floor,math.ceil,math.ceil),
                                                territory_bbox(territory))]
    check((bounds[2]-bounds[0])*scale*(bounds[3]-bounds[1])*scale<250000)
    return weather.TerritoryBbox(*bounds)


def model_step(store,source,area,territory,client,interval):
    key = "queue:"+source
    now = int(store.clock())
    state = store.get(key,{})
    if state.get("area")!=area:
        state = dict(area=area,axes={},refresh=0,turn=0)
    axes = state["axes"]
    if now>=state["refresh"]:
        items = weather.parse_capabilities(client.get_capabilities(),periods=DURATIONS)
        available = {c.coverage_id:int(c.run.timestamp()) for c in items
                     if now-5*86400<=c.run.timestamp()<=now}
        check(0<len(available)<=128)
        state["axes"] = {name:axes.get(name,dict(run=t,times=[],done=[],next=0))
                         for name,t in available.items()}
        state["refresh"] = now+interval
        store.set(key,state)
        return 1
    # Une place sur cinq pour la dette la plus ancienne encore publiée.
    state["turn"] += 1
    oldest = state["turn"]%5==0
    names = sorted(axes,key=lambda name:axes[name]["run"],reverse=not oldest)
    jobs = []
    for name in names:
        axis = axes[name]
        if axis.get("pause",0)>now:
            continue
        if axis["next"]<=now:
            jobs.append((name,None))
        else:
            waiting = axis.get("waiting",{})
            remaining = {t for t in set(axis["times"])-set(axis["done"])
                         if waiting.get(str(t),0)<=now}
            # Frise P1D d'abord, puis validités les plus proches.
            if remaining:
                ordered = sorted(remaining,key=lambda t:(not (name.endswith("_P1D") and
                    (t-axis["run"])//3600 in weather.DAILY_TARGET_LEAD_HOURS),t))
                jobs.append((name,ordered[0]))
    if not jobs:
        wake = [state["refresh"]]
        for a in axes.values():
            wake.append(max(a["next"],a.get("pause",0)))
            wake.extend(t for t in a.get("waiting",{}).values() if t>now)
        return max(1,min(wake)-now)
    # Priorité aux axes de la production choisie avant son premier champ.
    priority = axes[jobs[0][0]]["run"]
    name,end = min((j for j in jobs if axes[j[0]]["run"]==priority),
                   key=lambda j:(j[1] is not None, j[1] or 0))
    axis = axes[name]
    cov = weather.parse_coverage_id(name)
    run = axis["run"]
    try:
        if end is None:
            desc = weather.parse_description(client.describe_coverage(name),cov.run,require_amount=True)
            times = sorted({int(t.timestamp()) for t in desc.times})
            hours = DURATIONS[cov.period]
            check(desc.coverage_id==name and 0<len(times)<=168 and
                  all(hours*3600<=t-run<=168*3600 and (t-run)%3600==0 for t in times))
            # Seul l'axe est autorité pour les demandes. Profil pour la reprise/purge.
            expected = 51 if source=="arome" else (114 if cov.run.hour==12 else 102)
            if not axis["times"]:
                with store.connection() as db:
                    axis["done"] = [r[0] for r in db.execute("""SELECT end FROM sample JOIN series a
                        ON sample.series=a.id WHERE area=? AND source=? AND product=? AND run=?
                        AND retired IS NULL""",(area,source,cov.period,run))]
            axis.update(times=times,horizon=max(times[-1],run+expected*3600))
            complete = len(times)>=expected-hours+1
            axis["next"] = run+6*86400 if complete else now+min(7200,600*2**min(4,axis.get("checks",0)))
            axis["checks"] = axis.get("checks",0)+1
            # Contrôle unique d'une échéance sentinelle après publication.
            if complete and not axis.get("verified"):
                axis["next"] = now+7200
                if axis["checks"]>1 and times[0] in axis["done"]:
                    axis["done"].remove(times[0])
                    axis["verified"] = True
            store.set(key,state)
        else:
            bbox = model_bbox(territory,source)
            with TemporaryDirectory(dir=store.path.parent) as tmp:
                path = Path(tmp)/"coverage.tif"
                client.download_coverage(name,utc(end),bbox,path)
                received = store.clock()
                field = model_field(path,source,cov,end,bbox.as_tuple())
            axis.get("waiting",{}).pop(str(end),None)
            axis["done"].append(end)
            axis["received"] = received
            with store.connection(True) as db:
                result = store_field(store,db,area,source,cov.period,end,field,run=run,
                                     horizon=axis["horizon"],received=received)
                if result=="revision" and axis.get("verified") and not axis.get("rechecked"):
                    axis.update(done=[end],rechecked=True)
                put(db,key,state)
    except (Failure,ValueError,KeyError,RuntimeError,AttributeError) as exc:
        if isinstance(exc,Failure) and exc.status in (401,403,429):
            raise
        # Une validité absente ou non conforme ne bloque pas la suite de l'axe.
        # Relire l'état durable pour ne pas avancer après un échec d'écriture.
        state = store.get(key)
        axis = state["axes"][name]
        delay = max(300,getattr(exc,"delay",0))
        if end is None:
            axis["pause"] = now+delay
        else:
            axis.setdefault("waiting",{})[str(end)] = now+delay
        store.set(key,state)
        raise
    return 1
