"""Lames observées, stations natives et productions SPC visibles."""
import json
import os
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit, parse_qs

from .. import hydrometric_stations as stations, hydrometry as hydro, vigicrues as vig
from .archive import digest, epoch, utc, put, WINDOW
from .grids import radar_windows, store_field, check
from .transport import Failure

RADAR = "https://public-api.meteofrance.fr/public/DPRadar/v1/mosaiques/METROPOLE/observations/LAME_D_EAU"


def radar_product(catalog):
    links = catalog["links"]
    if not isinstance(links, list):
        raise ValueError("Catalogue radar invalide")
    for link in links:
        if link.get("validity_time") and parse_qs(urlsplit(link["href"]).query).get("maille") == ["500"]:
            epoch(link["validity_time"])
            return link
    return None


def radar_step(store, area, territory, traffic, interval, share=False):
    key = os.environ["RADAR_API_KEY"]
    catalog = json.loads(traffic.get("radar",RADAR,{},key=key,shared=60,maximum=200000))
    link = radar_product(catalog)
    if link is None:
        raise Failure()
    advertised = epoch(link["validity_time"])
    marker = digest([area,advertised,link.get("update_time"),link.get("etag")])
    state = store.get("radar",{})
    if marker==state.get("marker"):
        state["avoided"] = state.get("avoided",0)+1
        store.set("radar",state)
        return interval
    body = traffic.get("radar",RADAR+"/produit",{"maille":500},key=key,
                       maximum=15000000,shared=120 if share else 0,version=[advertised,link.get("update_time"),link.get("etag")])
    received = store.clock()
    check(body.startswith(b"\x89HDF"))
    with NamedTemporaryFile(dir=store.path.parent,suffix=".h5") as temp:
        temp.write(body)
        temp.flush()
        geometry = territory["features"][0]["geometry"]
        _,end,field = next(radar_windows(temp.name,{area:geometry}))
    check(received-WINDOW<end<=received)
    with store.connection(True) as db:
        result = store_field(store,db,area,"radar","ACRR",end,field,received=received)
        if end!=advertised:
            state["races"] = state.get("races",0)+1
        # Un catalogue en avance doit être revu, un corps plus récent fait foi.
        if end>=advertised:
            state["marker"] = digest([area,end,link.get("update_time"),link.get("etag")])
        state[result] = state.get(result,0)+1
        put(db,"radar",state)
    return interval


class RiverClient(hydro.HydrometryClient):
    def __init__(self,traffic):
        self.traffic = traffic

    def _get_json(self,url,*,params,allowed_urls):
        check(url in allowed_urls)
        forecast = url==vig.VIGICRUES_FORECASTS_URL
        api = "vigicrues" if forecast else "hubeau"
        shared = 120 if forecast and "CdEntVigiCru" not in params else 0
        return json.loads(self.traffic.get(api,url,params,shared=shared))

    def batch(self,codes,start,end,quantity=None):
        params = dict(code_entite=",".join(codes),date_debut_obs=vig._format_utc(utc(start)),
                      date_fin_obs=vig._format_utc(utc(end)),sort="asc",size=512)
        if quantity:
            params["grandeur_hydro"] = quantity
        result,seen,expected = [],set(),None
        url = vig.HUBEAU_OBSERVATIONS_URL
        for _ in range(20):
            page = self._get_json(url,params=dict(params),allowed_urls={url})
            rows,count = page["data"],page["count"]
            check(isinstance(rows,list) and isinstance(count,int) and len(rows)<=512
                  and expected in (None,count) and len(result)+len(rows)<=count)
            expected = count
            result.extend(rows)
            if len(result)==count:
                return result
            # Le référentiel renvoie parfois http. Ne suivre aucun lien, même
            # officiel. Extraire uniquement le curseur pour notre URL HTTPS fixe.
            link = page.get("next")
            if isinstance(link,str) and link.startswith(url.replace("https:","http:")+"?"):
                link = "https:"+link[5:]
            cursor = hydro._hubeau_next_cursor(link)
            check(rows and cursor and cursor not in seen)
            seen.add(cursor)
            params["cursor"] = cursor
        raise Failure()


def references(store,area,territory,client):
    saved = store.get("references",{})
    if saved.get("area")==area and saved["expires"]>store.clock():
        return saved["catalog"]
    bbox = vig.territory_bbox(territory)
    catalog = stations.station_catalog(territory,references=(
        client.reference_stations(bbox),client.reference_sites(bbox)))
    store.set("references",dict(area=area,expires=store.clock()+86400,catalog=catalog))
    return catalog


def river_step(store,area,territory,client,interval):
    catalog = references(store,area,territory,client)
    refs = {s["code_station"]:s for site in catalog["sites"] for s in site["stations"] if s["in_service"]}
    codes = sorted(refs)
    now = int(store.clock())
    state = store.get("river",{})
    identity = digest([area,codes])
    if state.get("identity")!=identity:
        state = dict(identity=identity,lots=[dict(next=0,before=now-7200,correction=now+86400) for _ in codes[::20]])
    # Un lot par tour, une fenêtre ancienne entre les passages récents.
    lots = state["lots"]
    current = [i for i,b in enumerate(lots) if b["next"]<=now]
    debt = [i for i,b in enumerate(lots) if b["before"]>now-WINDOW]
    corrections = [i for i,b in enumerate(lots) if b["correction"]<=now]
    if not current and not debt and not corrections:
        return min([interval]+[b["next"]-now for b in lots])
    i = current[0] if current else corrections[0] if corrections else max(debt,key=lambda j:lots[j]["before"])
    batch = codes[i*20:i*20+20]
    lot = lots[i]
    end = now if current else lot.get("until",now) if corrections else lot["before"]
    start = max(now-WINDOW,lot.get("last",now-6600)-600 if current else
                end-6*3600)
    # Une longue interruption est remboursée séparément de la tête de série.
    if current and start<now-6*3600:
        lot["before"] = now-7200
        start = now-7200
    try:
        if lot.get("split"):
            rows = [r for q in "HQ" for r in client.batch(batch,start,end,q)]
        else:
            rows = client.batch(batch,start,end)
    except Failure as exc:
        if exc.status!=400 or lot.get("split"):
            raise
        lot["split"] = True
        store.set("river",state)
        return 10
    if current:
        lot.update(next=now+interval,last=end)
    elif corrections:
        # À 5 min, 20 stations et deux grandeurs dépassent 20 pages par jour.
        # Consolider quatre tranches disjointes (bornes dupliquées idempotentes).
        lot["remaining"] = lot.get("remaining",4)-1
        lot["until"] = start
        if lot["remaining"]==0:
            lot["correction"] = now+86400
            del lot["remaining"],lot["until"]
    else:
        lot["before"] = start
    with store.connection(True) as db:
        for row in rows:
            sid,q = row["code_station"],row["grandeur_hydro"]
            t = epoch(row["date_obs"])
            check(sid in batch and q in ("H","Q") and start<=t<=end)
            segment = digest([row.get(k) for k in ("code_site","date_debut_serie","code_systeme_alti_serie",
                                                    "code_origine","code_station_origine")])
            meta = dict(raw=row,reference=refs[sid]["altimetric_reference"])
            outcome = store.save(db,area,"hubeau",q,t,meta,station=sid,origin=segment,
                                 invalid=int(hydro.parse_hubeau_measurement(row,q) is None))
            state[outcome] = state.get(outcome,0)+1
        put(db,"river",state)
    if len(current)>1:
        return 3
    return max(1,min(30 if debt or corrections else interval,min(b["next"]-now for b in lots)))


def flood_step(store,area,territory,client,interval):
    catalog = references(store,area,territory,client)
    codes = {s["code_station"] for site in catalog["sites"] for s in site["stations"]}
    state = store.get("flood",{})
    now = int(store.clock())
    if state.get("area")!=area:
        state = dict(area=area,next=0,seen={},pending={},gaps=[])
    if now>=state["next"]:
        available = {}
        for q in "HQ":
            url = vig.VIGICRUES_FORECASTS_URL
            payload = client._get_json(url,params={"GrdSimul":q,"FormatDate":"iso"},allowed_urls={url})
            eligible = vig.parse_forecast_catalog(payload) & codes
            for item in payload["ListEntVigiCru"]:
                sid = item.get("CdEntVigiCru")
                if sid in eligible:
                    key = q+sid
                    available[key] = digest({k:v for k,v in item.items() if k!="Link"})
                    if available[key]!=state["seen"].get(key):
                        state["pending"][key] = available[key]
        if state["next"] and now>state["next"]+interval:
            state["gaps"].append([state["next"],now])
        state["gaps"] = [gap for gap in state["gaps"] if gap[1]>now-WINDOW]
        state["pending"] = {k:v for k,v in state["pending"].items() if k in available}
        state["seen"] = {k:v for k,v in state["seen"].items() if k in available}
        state.update(last=now,next=now+interval,available=available)
        store.set("flood",state)
    if not state["pending"]:
        return max(1,state["next"]-now)
    candidates = sorted(state["pending"])
    key = next((k for k in candidates if k>state.get("order","")),candidates[0])
    marker = state["pending"].pop(key)
    q,sid = key[0],key[1:]
    try:
        result = client.forecast(sid,q)
    except Exception:
        # Une entité indisponible ne doit pas bloquer les autres SPC.
        state["pending"][key] = marker
        state["order"] = key
        store.set("flood",state)
        raise
    check(result.get("station_code")==sid and result["quantity"]==("height" if q=="H" else "discharge"))
    run = epoch(result["produced_at"])
    last = max(epoch(p["forecast_time"]) for p in result["points"])
    check(run<=now and last>=run)
    with store.connection(True) as db:
        # Une production forme un seul bloc. Une correction peut en retirer des échéances.
        store.save(db,area,"vigicrues",q,run,result,station=sid,run=run,horizon=last)
        state["seen"][key] = marker
        put(db,"flood",state)
    return 2 if state["pending"] else max(1,state["next"]-now)
