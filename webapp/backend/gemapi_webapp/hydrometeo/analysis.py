"""Entrées internes réservées au serveur après contrôle de la géométrie autorisée."""
from collections import OrderedDict
from threading import Lock
import numpy as np

from ..hydrometry import parse_hubeau_measurement
from .archive import digest, encode, unpack, WINDOW, epoch
from .grids import decode, weights, check

CREDITS = {"arome":"Météo-France / Licence Ouverte", "arpege":"Météo-France / Licence Ouverte",
           "radar":"Météo-France / Licence Ouverte", "hubeau":"Hub’Eau Hydrométrie / Licence Ouverte",
           "vigicrues":"© VIGICRUES / Licence Ouverte", "infoclimat":"Infoclimat / licence station"}


def provenance(row):
    return dict(id=row["id"],sha256=row["fingerprint"].hex(),source=row["source"],
                attribution=CREDITS[row["source"]],area=row["area"],product=row["product"],
                station=row["station"],origin=row["origin"],run=row["run"] or None,
                end=row["end"],received=row["received"],known=row["known"],published=None,
                grid_version=row["grid"],invalid=row["invalid"],cells=row["cells"])


def measures(store,area,source,station,product,*,licenses=(),**selection):
    """Page native en ordre d'ingestion. Reclasser par date et segment pour les courbes."""
    check(source in ("hubeau","vigicrues","infoclimat") and station)
    for row in store.rows(area,source,station=station,product=product,**selection):
        meta,_ = unpack(row)
        if source=="infoclimat" and meta["license"]["code"] not in licenses:
            continue
        if source=="hubeau":
            meta["measurement"] = parse_hubeau_measurement(meta["raw"],product)
        if source=="vigicrues":
            start = max(store.clock()-WINDOW,selection.get("start") or 0)
            stop = selection.get("end")
            meta["points"] = [p for p in meta["points"] if epoch(p["forecast_time"])>start
                              and (stop is None or epoch(p["forecast_time"])<=stop)]
            if not meta["points"]:
                continue
        yield dict(provenance(row),native=meta,export=False)


def aggregate(rows, geometry, *, source, run, end, hours, geometry_json=None):
    radar = source=="radar"
    native = radar or hours in (1,24)
    step = 300 if radar else 3600*hours if native else 3600
    count = 1 if native else hours
    product = "ACRR" if radar else "P1D" if hours==24 else "PT1H"
    expected = range(end-(count-1)*step,end+1,step)
    check(len({r["grid"] for r in rows})<=1 and len({r["area"] for r in rows})<=1)
    check(len({r["end"] for r in rows})==len(rows))
    total = valid = w = None
    covered = 0.
    details = {}
    convention = None
    for row in sorted(rows,key=lambda r:r["end"]):
        info,values,mask,quality = decode(row)
        check(row["run"]==run and row["source"]==source and row["product"]==product
              and row["end"] in expected and info["start"]==row["end"]-step and info["unit"]=="mm"
              and digest(info["grid"])==row["grid"])
        signature = tuple(info.get(k) for k in ("parameter","encoding","source_unit","projection"))
        check(convention is None or signature==convention)
        convention = signature
        if w is None:
            w = weights(encode(info["grid"]),geometry_json or encode(geometry))
            valid = np.ones_like(mask)
            total = np.zeros_like(values,dtype=np.float64)
        valid &= mask
        total += np.where(mask,values,0)
        covered += w[mask].sum()
        if geometry["type"]=="Point" and w.any():
            j,i = map(int,np.argwhere(w)[0])
            details = dict(cell=[j,i],grid=info["grid"])
            if radar:
                raw,q = int(round(values[j,i]*100)),int(quality[j,i])
                details.update(acrr=raw,qind=q,state="valide" if mask[j,i] else
                               "manquant" if raw==65535 or q==255 else
                               "sous-détection" if raw==65534 or q==254 else "invalide")
    missing = sorted(set(expected)-{r["end"] for r in rows})
    fraction = float(w[valid].sum()) if not missing else 0
    return dict(source=source,run=run or None,start=end-step*count,end=end,unit="mm",
                origin=product if native else "dérivé de PT1H",algorithm="native" if native else "sum-f64/v1",
                value=float(np.sum(total[valid]*w[valid])/fraction) if fraction else None,
                complete_surface=min(1.,fraction),space_time=min(1.,float(covered/count)),
                mean_surface=min(1.,fraction),missing=missing,
                known=max(r["known"] for r in rows) if not missing else None,
                inputs=[provenance(r) for r in rows],**details)


class Analysis:
    """Cache LRU par archive. Une nouvelle révision change la clé sans invalider le passé."""
    def __init__(self,store):
        self.store = store
        self.cache = OrderedDict()
        self.lock = Lock()
        self.size = 0

    def _value(self,rows,geometry,source,run,end,hours,serialized=None):
        identity,raw = serialized or (digest(geometry),encode(geometry))
        key = (identity,source,run,end,hours,tuple((r["id"],r["fingerprint"]) for r in rows))
        return self.cached(key, lambda: aggregate(rows, geometry, geometry_json=raw, source=source,
                                                  run=run, end=end, hours=hours))

    def cached(self, key, calculate):
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key][0]
        result = calculate()
        size = len(encode(result))
        with self.lock:
            if key not in self.cache:
                self.cache[key] = result,size
                self.size += size
                while self.size>8000000 or len(self.cache)>9000:
                    self.size -= self.cache.popitem(last=False)[1][1]
        return result

    def availability(self, area, source, *, at=None, station=None):
        """Inventaire des objets connus à D. Aucune hypothèse de cadence pour H/Q."""
        now = self.store.clock()
        when = now if at is None else at
        check(source in CREDITS and now-WINDOW<=when<=now)
        # Pour les pluviomètres, utiliser measures avec la liste de licences
        # admises. On ne déduit aucun droit courant de l'ancien catalogue.
        check(source!="infoclimat")
        with self.store.connection() as db:
            rows = db.execute("""SELECT station,product,origin,grid,run,min(end) AS first,
                    max(end) AS last,max(known) AS known,count(*) AS present,
                    sum(invalid) AS invalid,sum(cells) AS cells
                FROM series a JOIN sample s ON a.id=s.series
                WHERE area=? AND source=? AND (? IS NULL OR station=?)
                  AND (end>? OR (source='vigicrues' AND horizon>?))
                  AND known<=? AND (retired IS NULL OR retired>?)
                GROUP BY a.id ORDER BY run DESC,station,product""",
                (area,source,station,station,now-WINDOW,now-WINDOW,when,when)).fetchall()
        return [dict(row) for row in rows]

    def rainfall(self,area,geometry,source,end,*,run,hours=1,at=None):
        check(source in ("arome","arpege") and type(hours) is int and 1<=hours<=168 and run
              and end-hours*3600>=run and end>self.store.clock()-WINDOW)
        rows = self.store.rows(area,source,product="P1D" if hours==24 else "PT1H",
                               run=run,start=end-(1 if hours==24 else hours*3600),end=end,at=at,limit=169,whole_run=True)
        return self._value(rows,geometry,source,run,end,hours)

    def radar(self,area,geometry,start,end,*,at=None):
        """Pages de 24 h maximum, avec lacunes matérialisées à 5 minutes."""
        check(0<end-start<=86400 and start>=self.store.clock()-WINDOW and end<=self.store.clock())
        rows = self.store.rows(area,"radar",start=start,end=end,at=at,limit=289)
        by_end = {r["end"]:r for r in rows}
        check(len(by_end)==len(rows))
        serialized = digest(geometry),encode(geometry)
        for t in range(int(start//300)*300+300,int(end)+1,300):
            yield self._value([by_end[t]] if t in by_end else [],geometry,"radar",0,t,0,serialized)
