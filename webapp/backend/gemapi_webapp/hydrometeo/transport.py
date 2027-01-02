"""Régulation commune par API, sans dépendance aux sessions HTTP utilisateur."""
from contextlib import closing
from io import BytesIO
from pathlib import Path
import random
import sqlite3
import time
import requests

from ..infoclimat import retry_delay
from ..rain_cache import cache_lock
from .archive import digest


class Failure(Exception):
    def __init__(self, status=0, delay=0):
        self.status, self.delay = status, delay
        super().__init__("Acquisition indisponible")


def backoff(attempt, error):
    if error.status in (401,403):
        return max(48*3600,error.delay)
    return max(error.delay, min(3600, 30*2**min(7,attempt)) + random.uniform(0,15))


def download(url, params, headers, maximum):
    with requests.Session() as session:
        session.trust_env = False
        with session.get(url, params=params, headers=headers, allow_redirects=False,
                         timeout=(5,15),stream=True) as response:
            if response.status_code not in (200,206):
                raise Failure(response.status_code,retry_delay(response.headers.get("Retry-After")))
            buf = BytesIO()
            deadline = time.monotonic()+35
            for part in response.iter_content(65536):
                if buf.tell()+len(part)>maximum or time.monotonic()>deadline:
                    raise Failure()
                buf.write(part)
            return buf.getvalue()


class Traffic:
    """Répertoire privé par défaut. Partage explicite sur même hôte et même contrat."""
    def __init__(self, root, *, clock=time.time, sleep=time.sleep, fetch=download, rpm=20):
        self.clock,self.sleep,self.fetch = clock,sleep,fetch
        self.root = Path(root)
        self.root.mkdir(mode=0o700,parents=True,exist_ok=True)
        self.periods = dict(arome=60/rpm,arpege=60/rpm,radar=1,hubeau=1,vigicrues=1,infoclimat=5)
        self.totals = {}
        self.path = self.root/"traffic.sqlite3"
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("PRAGMA secure_delete=ON")
            db.executescript("""
              CREATE TABLE IF NOT EXISTS gate(api TEXT PRIMARY KEY,ready REAL,blocked REAL);
              CREATE TABLE IF NOT EXISTS calls(api TEXT,t REAL);
              CREATE TABLE IF NOT EXISTS public(id TEXT PRIMARY KEY,expires REAL,body BLOB);
            """)

    def stats(self, api):
        with closing(sqlite3.connect(self.path)) as db:
            window = 300 if api=="radar" else 60
            used = db.execute("SELECT count(*) FROM calls WHERE api=? AND t>?",
                              (api,self.clock()-window)).fetchone()[0]
        return dict(window=window,used=used,spacing=self.periods[api])

    def call(self,api,operation,*,public=None,ttl=0):
        """Une réservation survit à la mort du processus. Aucun verrou sur l'archive."""
        totals = self.totals.setdefault(api,dict(calls=0,hits=0,failed=0,limited=0))
        with cache_lock(self.root/(api+".lock")), closing(sqlite3.connect(self.path)) as db:
            now = self.clock()
            with db:
                db.execute("DELETE FROM calls WHERE t<=?", (now-300,))
                db.execute("DELETE FROM public WHERE expires<=?",(now,))
            if public:
                cached = db.execute("SELECT body FROM public WHERE id=?", (public,)).fetchone()
                if cached:
                    totals["hits"] += 1
                    return cached[0]
            ready,blocked = db.execute("SELECT ready,blocked FROM gate WHERE api=?", (api,)).fetchone() or (0,0)
            if blocked>now:
                raise Failure(0,blocked-now)
            if ready>now:
                self.sleep(ready-now)
            now = self.clock()
            with db:
                db.execute("INSERT OR REPLACE INTO gate VALUES (?,?,0)",(api,now+self.periods[api]))
                db.execute("INSERT INTO calls VALUES (?,?)",(api,now))
            totals["calls"] += 1
            try:
                result = operation()
            except Exception as exc:
                totals["failed"] += 1
                status = getattr(exc,"status",0)
                delay = getattr(exc,"delay",getattr(exc,"retry",0))
                if status==429:
                    totals["limited"] += 1
                    delay = max(delay,60)
                if status in (401,403):
                    delay = max(delay,48*3600)
                if delay:
                    with db:
                        db.execute("UPDATE gate SET blocked=? WHERE api=?", (self.clock()+delay,api))
                raise
            if public:
                with db:
                    db.execute("INSERT OR REPLACE INTO public VALUES (?,?,?)",(public,self.clock()+ttl,result))
            return result

    def get(self,api,url,params,*,shared=0,key=None,maximum=25000000,version=None):
        headers = {"apikey":key} if key else {}
        cache_id = digest([api,url,params,version]) if shared else None
        def request():
            body = self.fetch(url,params,headers,maximum)
            if not body or len(body)>maximum or (key and key.encode() in body):
                raise Failure()
            return body
        return self.call(api,request,public=cache_id,ttl=shared)
