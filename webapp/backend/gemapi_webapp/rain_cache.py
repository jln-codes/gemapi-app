"""Cache régénérable de l'instance. SQLite WAL et verrou fournisseur interprocessus."""
from collections import defaultdict
from contextlib import closing, contextmanager
from datetime import datetime, date, timezone
import fcntl
import json
import math
import os
from pathlib import Path
import sqlite3
import time

from . import infoclimat as ic

PROVIDER = "infoclimat"
FIELD = "pluie_1h"
AUTH_RECHECK_SECONDS = 48 * 3600
SQLITE_TIMEOUT_SECONDS = 60
CACHE_TABLES = {"meta", "station", "sample", "product", "staging"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS station (
 id TEXT PRIMARY KEY, through_day TEXT, success TEXT, provenance TEXT, anomaly TEXT);
CREATE TABLE IF NOT EXISTS sample (
 provider TEXT, station TEXT, end_utc TEXT, field TEXT, state TEXT NOT NULL, value REAL,
 PRIMARY KEY(provider,station,field,end_utc)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS product (signature TEXT PRIMARY KEY, end_utc TEXT, payload BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS staging (
 job TEXT PRIMARY KEY, day TEXT, payload TEXT NOT NULL);
"""


def stamp(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def get(db, key, default=None):
    row = db.execute("SELECT value FROM meta WHERE name=?", (key,)).fetchone()
    return json.loads(row[0]) if row else default


def put(db, key, value):
    db.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, ic.encoded(value)))


def structural(catalog):
    return sorted((dict(geometry=f["geometry"], properties={
        k:v for k,v in f["properties"].items() if k != "last_activity"})
        for f in catalog["features"]), key=lambda f:f["properties"]["id"])


@contextmanager
def cache_lock(path):
    with path.open("a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


class RainCache:
    def __init__(self, root=None, *, clock=time.time, sleep=time.sleep, provider=ic):
        local_cache = Path(os.getenv("XDG_CACHE_HOME") or Path.home()/".cache")/"gemapi"/"environment"
        self.root = Path(root or os.getenv("ENVIRONMENT_CACHE_ROOT") or local_cache)
        self.clock, self.sleep, self.provider = clock, sleep, provider
        self.archive = self.traffic = None

    def connection(self):
        self.root.mkdir(parents=True, exist_ok=True)
        # Le passage en WAL exige un verrou exclusif SQLite. Sérialiser
        # l'ouverture initiale entre threads et processus avant toute connexion.
        # Ce verrou est distinct de celui des acquisitions du fournisseur.
        with cache_lock(self.root/"environment-init.lock"):
            db = sqlite3.connect(self.root/"environment.sqlite3", timeout=SQLITE_TIMEOUT_SECONDS)
            try:
                db.row_factory = sqlite3.Row
                mode = db.execute("PRAGMA journal_mode").fetchone()[0]
                if mode != "wal":
                    mode = db.execute("PRAGMA journal_mode=WAL").fetchone()[0]
                    if mode != "wal":
                        raise sqlite3.OperationalError("Le mode WAL du cache Infoclimat est indisponible.")
                tables = {row[0] for row in db.execute(
                    "SELECT name FROM sqlite_schema WHERE type='table'")}
                if not CACHE_TABLES.issubset(tables):
                    db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA + "\nCOMMIT;")
                return db
            except BaseException:
                db.close()
                raise

    def call(self, db, operation, *args):
        self.sleep(max(0, get(db, "next_request", 0) - self.clock()))
        with db:
            put(db, "checked", stamp(self.clock()))
            put(db, "next_request", self.clock()+5)
        try:
            if self.traffic:
                return self.traffic.call(PROVIDER, lambda: operation(*args))
            return operation(*args)
        finally:
            with db:
                put(db, "next_request", self.clock()+5)

    def update_catalog(self, db):
        catalog = self.call(db, self.provider.catalogue)
        features = structural(catalog)
        signature = ic.fingerprint(features)
        with db:
            if signature != get(db, "structure_hash"):
                old = {f["properties"]["id"]:f for f in get(db, "structure", [])}
                new = {f["properties"]["id"]:f for f in features}
                for sid, feature in old.items():
                    replacement = new.get(sid)
                    if (not replacement or feature["properties"]["license"] != replacement["properties"]["license"]
                            or feature["geometry"] != replacement["geometry"]):
                        db.execute("DELETE FROM sample WHERE provider=? AND station=?", (PROVIDER,sid))
                        db.execute("DELETE FROM station WHERE id=?", (sid,))
                db.execute("DELETE FROM staging")
                put(db, "structure", features)
                put(db, "structure_hash", signature)
            put(db, "catalogue", catalog)
            put(db, "catalogue_hash", ic.fingerprint(catalog))
            put(db, "catalogue_time", self.clock())

    def acquire(self, db, group, start, target, licenses, *, area=None, slot=None):
        """Les tranches réussies restent en attente jusqu'à la validation du lot entier."""
        pending = []
        for lo,hi in ic.windows(start, target):
            job = ic.fingerprint([group, str(lo), str(hi), str(target), licenses, slot])
            saved = db.execute("SELECT payload FROM staging WHERE job=?", (job,)).fetchone()
            if not saved:
                received = self.call(db, self.provider.measurements, group, lo, hi, os.environ["INFOCLIMAT_API_KEY"])
                payload = {}
                for sid, (desc, hours) in received.items():
                    lic = desc.get("license")
                    if not isinstance(lic, dict) or type(lic.get("code")) is not int or (area and lic["code"] not in licenses):
                        raise ic.ProviderError("licence_inconnue")
                    payload[sid] = dict(license=lic, network=desc.get("type"), hours=hours)
                with db:
                    db.execute("INSERT OR REPLACE INTO staging VALUES (?,?,?)", (job,str(target),ic.encoded(payload)))
            pending.append(job)
        # Le journal natif précède le cache. Une panne entre les deux commits
        # laisse le staging rejouable, avec déduplication par contenu.
        ceiling = stamp(self.clock()) if area else ic.midnight(target)
        if area:
            from .hydrometeo.archive import epoch
            with self.archive.connection(True) as journal:
                for job in pending:
                    staged = db.execute("SELECT payload FROM staging WHERE job=?", (job,)).fetchone()
                    for sid, series in json.loads(staged[0]).items():
                        for t,(state,value) in series["hours"].items():
                            if t <= ceiling:
                                meta = dict(state=state,value=value,unit="mm",license=series["license"],
                                            network=series["network"],field=FIELD,start=epoch(t)-3600)
                                self.archive.save(journal,area,PROVIDER,FIELD,epoch(t),meta,
                                                  station=sid,invalid=int(state!="valide"))
        with db:
            anomalies = defaultdict(set)
            provenances = defaultdict(list)
            seen = defaultdict(set)
            for job in pending:
                payload = json.loads(db.execute("SELECT payload FROM staging WHERE job=?", (job,)).fetchone()[0])
                for sid, series in payload.items():
                    seen[sid].update(series["hours"])
                    licence = series["license"]
                    if licence not in provenances[sid]:
                        provenances[sid].append(licence)
                    db.executemany("""INSERT INTO sample VALUES (?,?,?,?,?,?)
                        ON CONFLICT(provider,station,field,end_utc) DO UPDATE SET state=excluded.state,value=excluded.value
                        WHERE state IS NOT excluded.state OR value IS NOT excluded.value""",
                        ((PROVIDER,sid,t,FIELD,state,v) for t,(state,v) in series["hours"].items()
                         if t <= ceiling))
                    anomalies[sid].update(state for state,_ in series["hours"].values() if state in ("conflit","invalide"))
                db.execute("DELETE FROM staging WHERE job=?", (job,))
            for sid in group:
                previous = db.execute("SELECT end_utc FROM sample WHERE provider=? AND station=? AND field=? AND end_utc>=? AND end_utc<=?",
                                      (PROVIDER,sid,FIELD,ic.midnight(start),ic.midnight(target)))
                if any(r[0] not in seen[sid] for r in previous):
                    anomalies[sid].add("reponse_partielle")
                if not seen[sid]:
                    anomalies[sid].add("sans_observations")
                old = db.execute("SELECT provenance,through_day FROM station WHERE id=?", (sid,)).fetchone()
                history = json.loads(old[0]) if old and old[0] else []
                for lic in provenances[sid]:
                    if lic not in history:
                        history.append(lic)
                db.execute("INSERT OR REPLACE INTO station VALUES (?,?,?,?,?)",
                           (sid,max(str(target),old[1] if old else ""),stamp(self.clock()),ic.encoded(history),",".join(sorted(anomalies[sid]))))

    def sync(self, db, ids, target, batch, licenses):
        groups = defaultdict(list)
        previous = {r["id"]:date.fromisoformat(r["through_day"]) for r in db.execute("SELECT * FROM station")}
        for sid in ids:
            last = previous.get(sid)
            if last is None or last < target:
                first = target - 15*ic.DAY
                groups[max(first,last-ic.DAY) if last else first].append(sid)
        for start, stations in groups.items():
            for offset in range(0,len(stations),batch):
                self.acquire(db, stations[offset:offset+batch], start, target, licenses)

    def hourly(self, db, territory, ids, target, batch, licenses, interval):
        from .hydrometeo.archive import scope
        area = scope(territory)
        # Un lot par tour, tête de série prioritaire sur les tranches anciennes.
        slot = int(self.clock()//interval)
        pending = []
        for offset in range(0,len(ids),batch):
            group = ids[offset:offset+batch]
            key = ic.fingerprint([area,group,licenses])
            cursor = get(db,"hourly:"+key,{})
            if cursor.get("slot")!=slot or cursor.get("day")!=str(target):
                start = target-(6 if not cursor else 1)*ic.DAY
                self.acquire(db,group,start,target,licenses,area=area,slot=slot)
                with db:
                    if not cursor or date.fromisoformat(cursor["day"]) < start:
                        cursor["before"] = str(start-ic.DAY)
                    cursor.update(slot=slot,day=str(target))
                    put(db,"hourly:"+key,cursor)
                return True
            before = date.fromisoformat(cursor["before"])
            if before >= target-30*ic.DAY:
                pending.append((key,group,cursor,before))
        if pending:
            key,group,cursor,before = pending[0]
            start = max(target-30*ic.DAY,before-6*ic.DAY)
            self.acquire(db,group,start,before,licenses,area=area,slot=slot)
            cursor["before"] = str(start-ic.DAY)
            with db:
                put(db,"hourly:"+key,cursor)
            return True
        return False

    def read(self, territory, *, acquire=True, interval=None, catalogue_only=False):
        shape = territory["features"][0]["geometry"]
        now = datetime.fromtimestamp(self.clock(), timezone.utc)
        end = now.date()
        target = end if interval or now.hour >= 2 else end-ic.DAY
        more = False
        key = os.getenv("INFOCLIMAT_API_KEY", "")
        try:
            margin = float(os.getenv("INFOCLIMAT_MARGIN_KM", "10")) * 1000
            batch = int(os.getenv("INFOCLIMAT_BATCH_SIZE", "26"))
            default = "0,1,2" if os.getenv("AUTH_DEPLOYMENT") == "demo" else "0,1"
            licenses = tuple(sorted({int(i) for i in (os.getenv("INFOCLIMAT_LICENSES") or default).split(",")}))
            if not math.isfinite(margin) or not 0 <= margin <= 1000000 or not 1 <= batch <= 250 or set(licenses)-{0,1,2}:
                raise ValueError()
        except ValueError:
            return {"status":"configuration", "stations":[], "end":ic.midnight(end)}
        self.root.mkdir(parents=True, exist_ok=True)
        # Fréquentation de Carte : les vues à jour utilisent une transaction de
        # lecture WAL. Aucun verrou fournisseur ni écriture de maintenance.
        if not acquire or not interval and (self.root/"environment.sqlite3").exists():
            with closing(self.connection()) as db:
                db.execute("BEGIN")
                ids = ic.selection(ic.encoded(get(db,"structure",[])), ic.encoded(shape), margin, licenses)
                if not acquire:
                    status = "ok" if key else "configuration"
                    if self.archive and key:
                        if get(db,"failures",0):
                            status = get(db,"error","indisponible")
                        elif not get(db,"catalogue_time"):
                            status = "indisponible"
                    return self.snapshot(db, ids, licenses, status, end, catalogue_only=catalogue_only)
                if (key and get(db,"pruned_day")==str(end) and not get(db,"failures",0)
                        and self.clock() < get(db,"catalogue_time",0)+7*86400):
                    ready = {r[0] for r in db.execute("SELECT id FROM station WHERE through_day>=?", (str(target),))}
                    if ready.issuperset(ids):
                        return self.snapshot(db, ids, licenses, "ok", end)
        with cache_lock(self.root/"infoclimat.lock"), closing(self.connection()) as db:
            blocked = get(db, "auth_block")
            key_id = ic.fingerprint(key) if key else None
            blocked_now = blocked == key_id and self.clock() < get(db, "auth_block_until", 0)
            status = "configuration" if not key else "authentification" if blocked_now else "ok"
            if status == "ok" and self.clock() < get(db,"retry",0):
                status = get(db,"error","indisponible")
            with db:
                db.execute("DELETE FROM sample WHERE provider=? AND end_utc<=?", (PROVIDER,ic.midnight(end-30*ic.DAY)))
                db.execute("DELETE FROM product WHERE end_utc<=?", (ic.midnight(end-30*ic.DAY),))
                db.execute("DELETE FROM staging WHERE day<>?", (str(target),))
                put(db, "pruned_day", str(end))
            ids = ()
            try:
                if status == "ok" and self.clock() >= get(db,"catalogue_time",0)+7*86400:
                    self.update_catalog(db)
                structure = get(db,"structure",[])
                ids = ic.selection(ic.encoded(structure), ic.encoded(shape), margin, licenses)
                if status == "ok":
                    if interval:
                        more = self.hourly(db,territory,ids,target,batch,licenses,interval)
                    else:
                        self.sync(db, ids, target, batch, licenses)
                    if get(db, "failures", 0):
                        with db:
                            put(db, "failures", 0)
                            put(db, "auth_block", None)
                            put(db, "auth_block_until", 0)
            except ic.ProviderError as exc:
                status = exc.code
                with db:
                    failures = get(db, "failures", 0)+1
                    put(db, "failures", failures)
                    put(db, "error", status)
                    put(db, "retry", self.clock()+max(exc.retry, min(86400, 60*2**min(failures-1,11))))
                    if status == "authentification":
                        put(db, "auth_block", key_id)
                        put(db, "auth_block_until", self.clock() + max(exc.retry, AUTH_RECHECK_SECONDS))
                structure = get(db,"structure",[])
                ids = ic.selection(ic.encoded(structure), ic.encoded(shape), margin, licenses)
            return dict(self.snapshot(db, ids, licenses, status, end),more=more)

    def snapshot(self, db, ids, licenses, status, end, *, catalogue_only=False):
        selected = set(ids)
        series = defaultdict(dict)
        if not catalogue_only:
            for row in db.execute("SELECT * FROM sample WHERE provider=? AND field=? AND end_utc>? AND end_utc<=?",
                                  (PROVIDER, FIELD, ic.midnight(end-15*ic.DAY), ic.midnight(end))):
                if row["station"] in selected:
                    series[row["station"]][row["end_utc"]] = (row["state"],row["value"])
        acquired = {r["id"]:r for r in db.execute("SELECT * FROM station")}
        stations = []
        for f in get(db,"catalogue",{"features":[]})["features"]:
            p = f["properties"]
            sid = p["id"]
            if sid not in selected:
                continue
            row = acquired.get(sid)
            sources = json.loads(row["provenance"]) if row else []
            if any(lic.get("code") not in licenses for lic in sources):
                continue
            stations.append(dict(id=sid,name=p["name"],coordinates=f["geometry"]["coordinates"],
                                 elevation=p.get("elevation"),license=p["license"],sources=sources,
                                 last_activity=p.get("last_activity"), success=row["success"] if row else None,
                                 through=row["through_day"] if row else None, anomaly=row["anomaly"] if row else None,
                                 periods={} if catalogue_only else ic.totals(series[sid], end)))
        return dict(stations=stations,status=status,end=ic.midnight(end),checked=get(db,"checked"),
                    stale=any(s["through"] != str(end) for s in stations) or status!="ok",
                    catalogue_checked=get(db,"catalogue_time"))
