"""Adaptateurs locaux des contrats Carte. Jamais de demande HTTP de secours."""
from collections import defaultdict

from .. import weather, hydrometry, vigicrues
from .archive import scope, unpack, utc, epoch
from .grids import decode


def timeline(store,area,at=None,*,sources=("arome","arpege")):
    now = store.clock()
    when = now if at is None else at
    if not now-720*3600<=when<=now:
        raise ValueError("Date indisponible")
    with store.connection() as db:
        rows = db.execute("""SELECT s.id,end,run,source,known FROM series a JOIN sample s ON a.id=s.series
                WHERE area=? AND product='P1D' AND known<=? AND (retired IS NULL OR retired>?)
                AND end>? ORDER BY run DESC,known DESC""",(area,when,when,when-86400)).fetchall()
    by_run = defaultdict(dict)
    arome = {}
    for row in rows:
        if row["source"] not in sources:
            continue
        if row["source"]=="arome":
            arome.setdefault(row["end"],row)
        elif row["source"]=="arpege":
            by_run[row["run"]].setdefault(row["end"],row)
    for run,candidates in by_run.items():
        desc = weather.CoverageDescription("",tuple(map(utc,candidates)))
        try:
            steps = weather.select_daily_forecast_steps(desc,utc(run))
        except weather.WeatherDataUnavailableError:
            continue
        if len(steps)==4:
            result = []
            for step in steps:
                t = int(step.valid_time.timestamp())
                row = arome.get(t,candidates[t])
                result.append((row["id"],dict(index=step.index,label=step.label,
                     valid_time=weather._format_utc(utc(t)),model=row["source"].upper(),
                     run=weather._format_utc(utc(row["run"])),lead_hours=(t-row["run"])/3600,
                     accumulation_hours=24,unit="mm",status="ready",known=row["known"],
                     stale=run<when-86400 or run<max(by_run))))
            return result
    raise weather.WeatherDataUnavailableError("Frise non acquise")


def forecast(store,territory,*,steps=False,valid_time=None,sources=("arome","arpege")):
    area = scope(territory)
    selected = timeline(store,area,sources=sources)
    if not steps and valid_time:
        try:
            selected = [(k,s) for k,s in selected if epoch(s["valid_time"])==epoch(valid_time)]
        except ValueError:
            selected = []
        if not selected:
            raise weather.InvalidWeatherStepError()
    items = [s for _,s in selected]
    base = dict(cache_date=utc(store.clock()).date().isoformat(),product="P1D",unit="mm",accumulation_hours=24)
    if steps:
        models = {s["model"] for s in items}
        runs = {s["run"] for s in items}
        return dict(base,forecast_steps=items,model=items[0]["model"] if len(models)==1 else "MIXED",
                    run=items[0]["run"] if len(models)==len(runs)==1 else None)
    with store.connection() as db:
        row = db.execute("""SELECT s.*,source FROM sample s JOIN series a ON a.id=s.series
                            WHERE s.id=? AND area=?""",(selected[0][0],area)).fetchone()
    if not row:
        raise weather.WeatherDataUnavailableError()
    info,values,mask,_ = decode(row)
    x,step,_,y,_,dy = info["grid"]["transform"]
    h,w = values.shape
    cells = [dict(bounds=[[y+(j+1)*dy,x+i*step],[y+j*dy,x+(i+1)*step]],
                  value_mm=float(values[j,i]) if mask[j,i] else None) for j in range(h) for i in range(w)]
    return dict(base,**items[0],cells=cells,bbox=[x,y+h*dy,x+w*step,y],
                requested_bbox=list(vigicrues.territory_bbox(territory)),resolution=[step,-dy])


class LocalRivers:
    def __init__(self,store,territory):
        self.store,self.area = store,scope(territory)
        refs = store.get("references",{})
        if refs.get("area")!=self.area:
            raise vigicrues.VigicruesDataError()
        self.catalog = refs["catalog"]
        self.unavailable_series = set()

    def observation_series(self,sid,q,*,start_time,end_time):
        rows = self.store.rows(self.area,"hubeau",product=q,station=sid,
                               start=start_time.timestamp(),end=end_time.timestamp())
        if len(set(r["end"] for r in rows))!=len(rows) or len(rows)==10000:
            self.unavailable_series.add((sid,q))
            raise hydrometry.HydrometryDataError("Séries concurrentes ou à paginer")
        points = []
        for r in rows:
            point = hydrometry.parse_hubeau_measurement(unpack(r)[0]["raw"],q)
            if point:
                points.append(point)
        return sorted(points,key=lambda p:p["source_time"])

    def recent_activity(self,codes,**period):
        def latest(code,q):
            try:
                return (self.observation_series(code,q,**period) or [None])[-1]
            except hydrometry.HydrometryDataError:
                return None
        return {code:{q:latest(code,q) for q in "HQ"} for code in codes}

    def forecast_catalog(self,q):
        catalog = self.store.get("flood",{})
        if catalog.get("area")!=self.area:
            raise vigicrues.VigicruesDataError()
        return {k[1:] for k in catalog["available"] if k.startswith(q)}

    def forecast(self,sid,q):
        if q+sid in self.store.get("flood",{}).get("pending",{}):
            raise vigicrues.VigicruesDataError()
        rows = self.store.rows(self.area,"vigicrues",station=sid,product=q)
        if not rows:
            raise vigicrues.VigicruesDataError()
        return unpack(max(rows,key=lambda r:r["run"]))[0]
