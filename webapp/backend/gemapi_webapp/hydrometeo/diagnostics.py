"""Inventaire local, sans sonde active ni URL, identifiant de compte ou chemin."""
from .archive import WINDOW
from .runtime import INTERVALS


def summary(runtime):
    sources = {api:dict(status="initialisation" if api in runtime.sources else "désactivé")
               for api in INTERVALS}
    result = dict(sources=sources,error=runtime.error)
    store = runtime.store
    if not store or not runtime.sources:
        return result
    now = store.clock()
    jobs = store.get("jobs",{})
    result.update(storage=store.usage(),purge=store.get("purge"),backup=store.get("backup"),
                  restore=store.get("restore"))
    for source in runtime.sources:
        job = jobs.get(source,{})
        area = job.get("area")
        info = sources[source]
        info.update({k:v for k,v in job.items() if k!="area"})
        if runtime.traffic:
            info.update(quota=runtime.traffic.stats(source))
        with store.connection() as db:
            stats = db.execute("""SELECT count(*) AS present,max(nullif(run,0)) AS run,
                max(CASE WHEN source='vigicrues' THEN horizon ELSE end END) AS valid,
                max(known) AS known,sum(invalid) AS invalid,sum(cells) AS cells
                FROM sample JOIN series a ON a.id=sample.series
                WHERE area=? AND source=? AND retired IS NULL""",(area,source)).fetchone()
            info.update(dict(stats))
            info["revisions"] = db.execute("""SELECT count(*) FROM sample JOIN series a
                ON a.id=sample.series WHERE area=? AND source=? AND retired IS NOT NULL""",
                (area,source)).fetchone()[0]
            if source=="radar":
                ends = {r[0] for r in db.execute("""SELECT end FROM sample JOIN series a ON a.id=sample.series
                    WHERE area=? AND source='radar' AND retired IS NULL AND end>?""",(area,now-WINDOW))}
                missing = sorted(set(range(int(now//300-8639)*300,int(now)+1,300))-ends)
                info.update(expected=8640,missing=len(missing),first_gap=missing[0] if missing else None,
                            **{k:v for k,v in store.get("radar",{}).items() if k!="marker"})
            if source=="infoclimat":
                info["stations"] = [dict(r) for r in db.execute("""SELECT station,max(end) AS valid,
                    count(*) AS present,720-count(*) AS missing,sum(invalid) AS invalid
                    FROM series a JOIN sample s ON a.id=s.series WHERE area=? AND source=?
                    AND retired IS NULL AND end>? GROUP BY station""",(area,source,now-WINDOW))]
                rain = store.get("rain",{})
                if rain.get("area")==area:
                    known = {item["station"] for item in info["stations"]}
                    info["stations"].extend(dict(station=s,valid=None,present=0,missing=720,invalid=0)
                                            for s in rain["stations"] if s not in known)
                    info["pending"] = rain["pending"]
            last = db.execute("""SELECT received,end,run FROM sample JOIN series a ON a.id=sample.series
                WHERE area=? AND source=? AND retired IS NULL ORDER BY sample.id DESC LIMIT 1""",
                (area,source)).fetchone()
            if last:
                info["observed_delay"] = int(last["received"]-(last["run"] or last["end"]))
                info["received"] = last["received"]
        if source in ("arome","arpege"):
            axes = store.get("queue:"+source,{}).get("axes",{})
            info.update(deferred=sum(len(a.get("waiting",{})) for a in axes.values()),
                        axes=len(axes),undiscovered=sum(not a["times"] for a in axes.values()),
                        advertised=sum(len(a["times"]) for a in axes.values()),
                        debt=sum(len(set(a["times"])-set(a["done"])) for a in axes.values()))
        if source=="hubeau":
            state = store.get("river",{})
            info.update(lots=len(state.get("lots",[])),duplicate=state.get("duplicate",0),
                        debt=sum(b["before"]>now-WINDOW for b in state.get("lots",[])))
        if source=="vigicrues":
            state = store.get("flood",{})
            info.update(debt=len(state.get("pending",{})),interruptions=state.get("gaps",[]),
                        available=len(state.get("available",{})))
        if info.get("cells"):
            info["usable_fraction"] = 1-info["invalid"]/info["cells"]
        if info.get("success"):
            info["age"] = int(now-info["success"])
        if info["known"]:
            info["data_age"] = int(now-info["known"])
        if info.get("error"):
            info["status"] = info["error"]
        elif source=="hubeau" and info.get("success") and not info["lots"]:
            info["status"] = "aucune station en service"
        elif source=="vigicrues" and info.get("success") and not info["available"]:
            info["status"] = "sans prévision"
        elif info["present"]:
            t = info["run"] or info["valid"]
            tolerance = {"arome":21600,"arpege":43200,"radar":900,"hubeau":86400,
                         "vigicrues":86400,"infoclimat":10800}
            info["status"] = "ancien" if now-t>tolerance[source] else "acquis"
        elif info.get("success"):
            info["status"] = "pas encore acquis"
    return result


_METRICS = ("attempt", "success", "retry", "present", "run", "valid", "received", "invalid",
            "missing", "revisions", "debt", "calls", "hits", "limited")
_STATES = {"initialisation", "désactivé", "aucune station en service", "sans prévision", "ancien",
           "acquis", "pas encore acquis", "clé absente", "disque", "acquisition ou validation"}
_HTTP_STATES = {f"HTTP {code}" for code in (400, 401, 403, 404, 429, 500, 502, 503, 504)}


def instance_summary(runtime):
    """Projection consultable. Ne publie ni les stations, ni les quotas partagés."""
    data = summary(runtime)
    sources = {}
    for source, info in data["sources"].items():
        sources[source] = {key: info[key] for key in _METRICS if type(info.get(key)) in (int, float)}
        for key in ("status", "error"):
            if info.get(key):
                sources[source][key] = info[key] if info[key] in _STATES | _HTTP_STATES else "erreur"
        sources[source]["running"] = info.get("running") is True
    result = {"sources": sources, "error": "Collecte indisponible" if data.get("error") else None}
    for key in ("purge", "backup", "restore"):
        if type(data.get(key)) in (int, float):
            result[key] = data[key]
    if "storage" in data:
        result["storage"] = {key: data["storage"][key] for key in
                             ("native", "wal", "headroom", "free", "budget", "reserve")}
    return result
