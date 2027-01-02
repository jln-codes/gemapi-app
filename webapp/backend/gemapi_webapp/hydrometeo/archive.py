"""Blocs natifs et chronologie de connaissance. Une base locale par instance."""
from contextlib import contextmanager, closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from tempfile import NamedTemporaryFile
from pathlib import Path
import shutil
import sqlite3
import time
import zlib

WINDOW = 720 * 3600
SCHEMA = """
CREATE TABLE state(name TEXT PRIMARY KEY, body BLOB NOT NULL);
CREATE TABLE series(id INTEGER PRIMARY KEY, area TEXT, source TEXT, product TEXT,
 station TEXT, origin TEXT, run INTEGER, grid TEXT, horizon INTEGER,
 UNIQUE(area,source,product,station,origin,run,grid));
CREATE INDEX by_run ON series(area,source,run);
CREATE INDEX expiry ON series(horizon);
CREATE TABLE sample(id INTEGER PRIMARY KEY AUTOINCREMENT, series INTEGER NOT NULL,
 end INTEGER NOT NULL, received REAL, known REAL NOT NULL, retired REAL,
 fingerprint BLOB NOT NULL, body BLOB NOT NULL, invalid INTEGER, cells INTEGER);
CREATE UNIQUE INDEX current ON sample(series,end) WHERE retired IS NULL;
CREATE INDEX history ON sample(series,end,known);
CREATE INDEX observations ON sample(end);
PRAGMA user_version=1;
"""


def utc(t):
    return datetime.fromtimestamp(t, timezone.utc)


def epoch(s):
    d = datetime.fromisoformat(s)
    if not d.tzinfo:
        raise ValueError("UTC requis")
    return int(d.timestamp())


def encode(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()


def digest(value):
    return sha256(encode(value)).hexdigest()


def scope(territory):
    return digest(territory["features"][0]["geometry"])


def read(db, key, default=None):
    row = db.execute("SELECT body FROM state WHERE name=?", (key,)).fetchone()
    return json.loads(zlib.decompress(row[0])) if row else default


def put(db, key, value):
    db.execute("INSERT OR REPLACE INTO state VALUES (?,?)", (key, zlib.compress(encode(value))))


def unpack(row):
    raw = zlib.decompress(row["body"])
    header, data = raw.split(b"\n", 1)
    return json.loads(header), data


class CapacityError(RuntimeError):
    pass


class Archive:
    def __init__(self, root, *, clock=time.time, budget=1500000000, reserve=10000000000):
        self.path = Path(root) / "native.sqlite3"
        self.clock, self.budget, self.reserve = clock, budget, reserve
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        from ..rain_cache import cache_lock
        with cache_lock(self.path.with_suffix(".init")), self.connection() as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
            if version not in (0,1) or (not version and tables) or (
                    version and not {"state","series","sample"}.issubset(tables)):
                raise RuntimeError("Version de stockage incompatible")
            if db.execute("PRAGMA journal_mode=WAL").fetchone()[0] != "wal":
                raise RuntimeError("WAL indisponible")
            if version == 0:
                db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA + "COMMIT;")


    @contextmanager
    def connection(self, write=False):
        with closing(sqlite3.connect(self.path, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA journal_size_limit=8388608")
            if write:
                db.execute("BEGIN IMMEDIATE")
            with db:
                yield db

    def usage(self):
        def size(path):
            try:
                return path.stat().st_size
            except FileNotFoundError:
                return 0
        base = size(self.path)
        wal = size(Path(str(self.path) + "-wal"))
        free = shutil.disk_usage(self.path.parent).free
        return dict(native=base, wal=wal, budget=self.budget, free=free, reserve=self.reserve,
                    temporary=sum(size(f) for f in self.path.parent.glob("*.h5")),
                    headroom=min(free - self.reserve, self.budget - base - wal))

    def guard(self):
        info = self.usage()
        if info["wal"] > 64000000 or info["headroom"] < 32000000:
            raise CapacityError()

    def get(self, name, default=None):
        with self.connection() as db:
            return read(db, name, default)

    def set(self, name, value):
        with self.connection(True) as db:
            put(db, name, value)

    def save(self, db, area, source, product, end, metadata, data=b"", *,
             station="", origin="", run=0, grid="", horizon=0, received=None,
             invalid=0, cells=1):
        """Le curseur peut être validé dans la même transaction que ses résultats."""
        now = self.clock()
        if not run and (end > now or end <= now - WINDOW):
            return "outside"
        if run and (run > now or max(horizon, end, run) <= now - WINDOW):
            return "outside"
        if source in ("arome", "arpege"):
            # Les deux durées ont la même rétention, y compris si un axe est partiel.
            horizon = max(horizon, end)
            db.execute("""UPDATE series SET horizon=max(horizon,?)
                          WHERE area=? AND source=? AND run=? AND horizon<?""", (horizon,area,source,run,horizon))
            horizon = db.execute("SELECT max(horizon) FROM series WHERE area=? AND source=? AND run=?",
                                 (area,source,run)).fetchone()[0] or horizon
        series = db.execute("""INSERT INTO series(area,source,product,station,origin,run,grid,horizon)
              VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET horizon=max(horizon,excluded.horizon)
              RETURNING id""", (area,source,product,station,origin,run,grid,
                                max(run,horizon,end) if run else 0)).fetchone()[0]
        raw = encode(metadata) + b"\n" + data
        fingerprint = sha256(raw).digest()
        old = db.execute("SELECT id, fingerprint, known FROM sample WHERE series=? AND end=? AND retired IS NULL",
                         (series,end)).fetchone()
        if old:
            if old["fingerprint"] == fingerprint:
                return "duplicate"
            if old["known"] > now:
                raise ValueError("Horloge non monotone")
            db.execute("UPDATE sample SET retired=? WHERE id=?", (now, old["id"]))
        db.execute("""INSERT INTO sample(series,end,received,known,fingerprint,body,invalid,cells)
                      VALUES(?,?,?,?,?,?,?,?)""",
                   (series,end,received if received is not None else now,now,fingerprint,
                    zlib.compress(raw),invalid,cells))
        return "revision" if old else "new"

    def rows(self, area, source, *, product=None, station=None, run=None, start=None,
             end=None, at=None, limit=10000, after=0, whole_run=False):
        """Fenêtre (début, fin]. Les versions sont filtrées avant toute sélection métier."""
        now = self.clock()
        when = now if at is None else at
        if not now-WINDOW <= when <= now or not 1 <= limit <= 10000:
            raise ValueError("Fenêtre non disponible")
        lo = now-WINDOW if start is None else max(start,now-WINDOW)
        if whole_run and run:
            lo = max(run-1, start if start is not None else run-1)
        # Vigicrues contient plusieurs validités dans le bloc d'une production.
        lower = "horizon" if source=="vigicrues" else "end"
        sql = f"""SELECT s.id,s.end,s.received,s.known,s.fingerprint,s.body,s.invalid,s.cells,
                       a.area,a.source,a.product,a.station,a.origin,a.run,a.grid FROM sample s JOIN series a ON a.id=s.series
            WHERE area=? AND source=? AND {lower}>? AND known<=? AND (retired IS NULL OR retired>?)
            AND s.id>?"""
        args = [area,source,lo,when,when,after]
        if whole_run:
            sql += " AND horizon>?"
            args.append(now-WINDOW)
        for field, value in (("product",product),("station",station),("run",run)):
            if value is not None:
                sql += f" AND {field}=?"
                args.append(value)
        if end is not None:
            sql += " AND end<=?"
            args.append(end)
        with self.connection() as db:
            return db.execute(sql+" ORDER BY s.id LIMIT ?", [*args,limit]).fetchall()

    def purge(self):
        now = self.clock()
        cutoff = now-WINDOW
        with self.connection(True) as db:
            expired = db.execute("SELECT id FROM series WHERE horizon BETWEEN 1 AND ?", (cutoff,)).fetchall()
            for row in expired:
                db.execute("DELETE FROM sample WHERE series=?", (row[0],))
                db.execute("DELETE FROM series WHERE id=?", (row[0],))
            db.execute("""DELETE FROM sample WHERE end<=? AND series IN
                          (SELECT id FROM series WHERE run=0)""", (cutoff,))
            db.execute("DELETE FROM series WHERE NOT EXISTS (SELECT 1 FROM sample WHERE series=series.id)")
            put(db,"purge",now)
        with self.connection() as db:
            db.execute("PRAGMA wal_checkpoint(PASSIVE)")

    def snapshot(self, destination, *, restore=False):
        """Copie SQLite en ligne vers un fichier neuf, jamais par-dessus une archive."""
        target = Path(destination)
        if shutil.disk_usage(target.parent).free < self.path.stat().st_size + self.reserve:
            raise CapacityError()
        if target.exists():
            raise FileExistsError()
        # Publier seulement après contrôle, sans écrasement même entre deux opérateurs.
        with NamedTemporaryFile(dir=target.parent) as temp:
            with self.connection() as src, closing(sqlite3.connect(temp.name)) as dst:
                src.backup(dst, pages=256)
                if dst.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise RuntimeError("Copie invalide")
                if restore:
                    with dst:
                        put(dst,"restore",self.clock())
                dst.execute("PRAGMA journal_mode=DELETE")
            os.link(temp.name,target)
        if not restore:
            self.set("backup",self.clock())
