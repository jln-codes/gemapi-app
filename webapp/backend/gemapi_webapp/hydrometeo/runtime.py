"""Le planificateur et les commandes locales passent par le même tour borné."""
from contextlib import contextmanager
import fcntl
import os
from threading import Lock
from pathlib import Path

from ..rain_cache import RainCache
from .archive import Archive, CapacityError, scope, digest, read, put
from .models import WCS, model_step
from .observations import RiverClient, flood_step, radar_step, river_step
from .transport import Traffic, Failure, backoff

from .cadence import INTERVALS, effective, reschedule, setting


def enabled():
    selected = os.getenv("HYDROMETEO_SOURCES","").lower().split(",")
    return set(s.strip() for s in selected) & INTERVALS.keys()


@contextmanager
def leader(path):
    with path.open("a+b") as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
        else:
            yield True


class Runtime:
    def __init__(self,cache=None,*,store=None,traffic=None,sources=None):
        self.cache = cache or RainCache()
        self.sources = enabled() if sources is None else set(sources)
        self._init_lock = Lock()
        self.store = store
        self.traffic = traffic
        self.territory = None
        self.refresh = 0
        self.error = None
        self.share = bool(os.getenv("HYDROMETEO_PUBLIC_ROOT"))

    def storage(self):
        with self._init_lock:
            return self._storage()

    def _storage(self):
        if not self.store:
            root = os.getenv("HYDROMETEO_ROOT") or Path.home()/".local/share/gemapi/hydrometeo"
            storage = Archive(root,budget=setting("BUDGET_MB",1500,100,100000)*1000000,
                                 reserve=setting("RESERVE_MB",10000,100,1000000)*1000000)
            identity = os.getenv("FIELD_INSTANCE_ID")
            if not identity:
                raise ValueError("Identité d’instance requise")
            with storage.connection(True) as db:
                if read(db,"owner",digest(identity))!=digest(identity):
                    raise PermissionError("Stockage d’une autre instance")
                put(db,"owner",digest(identity))
            self.store = storage
        return self.store

    def open(self):
        self.storage()
        if not self.traffic:
            self.traffic = Traffic(os.getenv("HYDROMETEO_PUBLIC_ROOT") or self.store.path.parent/"limits",
                                   rpm=setting("MODEL_RPM",20,1,80))
        if "infoclimat" in self.sources:
            self.cache.archive,self.cache.traffic = self.store,self.traffic

    def execute(self,source,area,interval):
        if source in ("arome","arpege","radar","infoclimat") and not os.getenv(source.upper()+"_API_KEY"):
            raise Failure(401)
        if source in ("arome","arpege"):
            return model_step(self.store,source,area,self.territory,WCS(source,self.traffic),interval)
        if source=="radar":
            return radar_step(self.store,area,self.territory,self.traffic,interval,self.share)
        if source=="infoclimat":
            outcome = self.cache.read(self.territory,interval=interval)
            if outcome["status"]=="ok":
                self.store.set("rain",dict(area=area,stations=[r["id"] for r in outcome["stations"]],
                                           pending=outcome["more"]))
            if outcome["status"]!="ok":
                raise Failure(403 if outcome["status"]=="authentification" else 0)
            return 30 if outcome["more"] else interval-self.store.clock()%interval
        return (river_step if source=="hubeau" else flood_step)(
            self.store,area,self.territory,RiverClient(self.traffic),interval)

    def tick(self,territory_reader):
        if not self.sources:
            return 60
        self.open()
        s = self.store
        with leader(s.path.with_suffix(".lock")) as acquired:
            if not acquired:
                return 2
            now = s.clock()
            if now>=self.refresh:
                self.territory = territory_reader()
                self.refresh = now+300
            area = scope(self.territory)
            if now-s.get("purge",0)>=3600:
                s.purge()
            jobs = s.get("jobs",{})
            seconds = effective(s.get("cadence"))["seconds"]
            reschedule(s, jobs, seconds, now)
            due = []
            for source in INTERVALS:
                if source not in self.sources:
                    continue
                if seconds[source] is None:
                    self.error = "fréquence invalide : " + source
                    continue
                job = jobs.setdefault(source,{})
                if job.get("area")!=area:
                    job.clear()
                    job.update(area=area, interval=seconds[source])
                due.append((job.get("next",0),source))
            if not due:
                return 60
            available = [item for item in due if item[0]<=now]
            if not available:
                return min(30,min(due)[0]-now)
            # Une seule opération bornée par tour. Priorité au créneau non rejouable.
            _,source = min(available,key=lambda item:(item[1]!="radar",item[0]))
            job = jobs[source]
            if job.get("running"):
                job["interruptions_count"] = job.get("interruptions_count",0)+1
            try:
                s.guard()
            except CapacityError:
                self.error = "capacité de stockage insuffisante"
                return 120
            job.update(attempt=now,running=True)
            s.set("jobs",jobs)
            counts = self.traffic.totals
            before = {k:v.copy() for k,v in counts.items()}
            try:
                delay = self.execute(source,area,seconds[source])
                job.update(success=s.clock(),failures=0,error=None,retry=None)
            except Exception as exc:
                failure = exc if isinstance(exc,Failure) else Failure()
                delay = backoff(job.get("failures",0),failure)
                job.update(failures=job.get("failures",0)+1,retry=s.clock()+delay,
                           error="clé absente" if failure.status==401 and not os.getenv(source.upper()+"_API_KEY") else
                           "disque" if isinstance(exc,CapacityError) else
                           f"HTTP {failure.status}" if failure.status else "acquisition ou validation")
            for api,metrics in counts.items():
                target = jobs.setdefault(api,{})
                for k,v in metrics.items():
                    target[k] = target.get(k,0)+v-before.get(api,{}).get(k,0)
            job.update(running=False,next=s.clock()+delay)
            if job.get("error"):
                job["errors"] = job.get("errors",0)+1
            s.set("jobs",jobs)
            return .1
