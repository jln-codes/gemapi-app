"""Fail-closed target selection for every real PostgreSQL integration test.

Only a PostgreSQL cluster started under its own user-owned temporary directory
is accepted. Merely naming a database ``*_test`` or using localhost is not a
proof that the server is disposable. No application setting is read here.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
from tempfile import mkdtemp
import unittest

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import tuple_row




_SOURCE = Path(__file__).resolve().parents[1]
# An archived RC source is nested under audits/rc-gates/<run>/source. Keep
# sockets at the checkout's audits root; data and logs stay in the archive.
def _audits_root(source: Path) -> Path:
    return (source.parents[2] if source.name == "source"
            and source.parent.parent.name == "rc-gates" else source / "audits")


_AUDITS = _audits_root(_SOURCE)
TEST_TEMP_ROOT = _SOURCE / "audits" / "tmp"
TEST_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
TEST_SOCKET_ROOT = _AUDITS / "s"
_DATA_CLUSTER = re.compile(re.escape(str(TEST_TEMP_ROOT)) + r"/gemapi-test-[A-Za-z0-9_-]+\Z")
_SOCKET_CLUSTER = re.compile(re.escape(str(TEST_SOCKET_ROOT)) + r"/gemapi-test-[A-Za-z0-9_-]+\Z")
_BUSINESS = re.compile(r"gemapi_(?:occ|multi)_test_[A-Za-z0-9_]+\Z")
_CONTROL = re.compile(r"gemapi_control_test_[A-Za-z0-9_]+\Z")
_FORBIDDEN_OPTIONS = frozenset({"hostaddr", "service", "servicefile", "passfile"})


class UnsafeTestDatabase(ValueError):
    """The dedicated test variable does not identify a disposable cluster."""


class DisposableCluster:
    """Own one private disposable data tree and one short Unix socket directory."""

    def __init__(self, source: Path = _SOURCE):
        temp_root = source / "audits" / "tmp"
        audits = _audits_root(source)
        socket_root = audits / "s"
        if audits.is_symlink() or temp_root.is_symlink():
            raise UnsafeTestDatabase("Répertoire d'audit de test redirigé")
        temp_root.mkdir(mode=0o700, parents=True, exist_ok=True)
        socket_root.mkdir(mode=0o700, parents=True, exist_ok=True)
        if (socket_root.is_symlink() or socket_root.stat().st_uid != os.getuid()
                or socket_root.stat().st_mode & 0o077):
            raise UnsafeTestDatabase("Racine des sockets de test non privée")
        self.root = Path(mkdtemp(prefix="gemapi-test-", dir=temp_root))
        try:
            self.socket_dir = Path(mkdtemp(prefix="gemapi-test-", dir=socket_root))
            self.data = self.root / "pgdata"
            self.log = self.root / "postgres.log"
            socket_path = self.socket_dir / ".s.PGSQL.65535"
            if len(os.fsencode(socket_path)) >= 108:
                raise UnsafeTestDatabase(f"Chemin de socket Unix trop long : {socket_path}")
            marker = self.socket_dir / "cluster.json"
            marker.write_text(json.dumps({"data": str(self.data),
                                          "run_id": os.environ.get("GEMAPI_RC_RUN_ID", "")}),
                              encoding="utf-8")
            marker.chmod(0o600)
            self._binary = None
            self._started = False
        except BaseException:
            if hasattr(self, "socket_dir"):
                shutil.rmtree(self.socket_dir)
            shutil.rmtree(self.root)
            raise

    def start(self, binary: Path, *, port: int):
        self._binary = binary
        subprocess.run([str(binary / "pg_ctl"), "-D", str(self.data), "-l", str(self.log),
                        "-o", f"-k {self.socket_dir} -p {port} -h ''", "-w", "start"],
                       check=True, capture_output=True)
        self._started = True

    def stop(self):
        if self._binary is not None and (self._started or (self.data / "postmaster.pid").exists()):
            subprocess.run([str(self._binary / "pg_ctl"), "-D", str(self.data),
                            "-m", "fast", "-w", "stop"], check=True, capture_output=True)
            self._started = False

    def cleanup(self):
        # A failed stop leaves both owned paths intact for diagnosis. Never
        # remove a live postmaster's data or socket directory.
        self.stop()
        if self.socket_dir.exists():
            shutil.rmtree(self.socket_dir)
        if self.root.exists():
            shutil.rmtree(self.root)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.cleanup()


def require_test_dsn(variable: str, *, kind: str = "business") -> str:
    """Read only a dedicated opt-in variable; skip if it is absent.

    The postmaster PID file and Unix socket are checked before libpq is called.
    This protects even tests that immediately execute DDL in autocommit mode.
    """
    if not variable.startswith("GEMAPI_") or (not variable.endswith("_TEST_DSN") and variable != "GEMAPI_MULTIBASE_TEST_ADMIN_DSN"):
        raise UnsafeTestDatabase("Variable de test dédiée obligatoire.")
    dsn = os.environ.get(variable, "").strip()
    if not dsn:
        raise unittest.SkipTest(f"{variable} : cluster PostgreSQL jetable non configuré")
    try:
        params = conninfo_to_dict(dsn)
    except Exception as exc:
        raise UnsafeTestDatabase(f"{variable} : DSN de test invalide") from exc
    host, name, port, user = (params.get(key, "") for key in ("host", "dbname", "port", "user"))
    expected = {"business": _BUSINESS, "control": _CONTROL, "admin": re.compile(r"postgres\Z")}
    if kind not in expected:
        raise ValueError("Type de cible de test inconnu")
    if (not _SOCKET_CLUSTER.fullmatch(host) or not expected[kind].fullmatch(name)
            or not user or not port.isdecimal() or not 1 <= int(port) <= 65535
            or any(params.get(option) for option in _FORBIDDEN_OPTIONS)
            or any("," in params.get(option, "") for option in ("host", "port", "dbname", "user"))
            or any(os.environ.get(option) for option in ("PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"))):
        raise UnsafeTestDatabase(f"{variable} : cible de test locale jetable obligatoire")
    folder = Path(host)
    marker = folder / "cluster.json"
    socket = folder / f".s.PGSQL.{port}"
    try:
        if (folder.is_symlink() or marker.is_symlink() or socket.is_symlink()
                or folder.resolve() != folder
                or marker.stat().st_uid != os.getuid() or marker.stat().st_mode & 0o077
                or not stat.S_ISREG(marker.stat().st_mode)):
            raise UnsafeTestDatabase(f"{variable} : cluster temporaire non privé")
        details = json.loads(marker.read_text(encoding="utf-8"))
        data = Path(details["data"])
        pid_file = data / "postmaster.pid"
        rc_run_id = os.environ.get("GEMAPI_RC_RUN_ID")
        if (not _DATA_CLUSTER.fullmatch(str(data.parent)) or data.name != "pgdata"
                or (rc_run_id and details.get("run_id") != rc_run_id)
                or data.parent.is_symlink() or data.is_symlink() or pid_file.is_symlink()
                or data.parent.resolve() != data.parent
                or not folder.is_dir() or not data.is_dir()
                or folder.stat().st_uid != os.getuid() or data.stat().st_uid != os.getuid()
                or data.parent.stat().st_uid != os.getuid()
                or folder.stat().st_mode & 0o077 or data.stat().st_mode & 0o077
                or data.parent.stat().st_mode & 0o077
                or not stat.S_ISSOCK(socket.stat().st_mode)):
            raise UnsafeTestDatabase(f"{variable} : cluster temporaire non privé")
        lines = pid_file.read_text(encoding="ascii").splitlines()
        if (Path(lines[1]) != data or lines[3] != port or lines[4] != host
                or int(lines[0]) <= 1 or not (data / "PG_VERSION").is_file()):
            raise UnsafeTestDatabase(f"{variable} : postmaster local incohérent")
        os.kill(int(lines[0]), 0)
    except (OSError, IndexError, KeyError, TypeError, ValueError) as exc:
        raise UnsafeTestDatabase(f"{variable} : cluster jetable actif non démontré") from exc
    return dsn


def connect_test_database(variable: str, *, kind: str = "business", **kwargs):
    """Connect with an opt-in DSN and verify the actual transport before writes."""
    if set(kwargs) - {"autocommit", "row_factory"}:
        raise UnsafeTestDatabase("Les paramètres de routage libpq ne peuvent pas remplacer la DSN de test.")
    dsn = require_test_dsn(variable, kind=kind)
    params = conninfo_to_dict(dsn)
    connection = psycopg.connect(dsn, connect_timeout=3, **kwargs)
    try:
        with connection.cursor(row_factory=tuple_row) as cursor:
            cursor.execute("SELECT inet_server_addr()")
            server_address = cursor.fetchone()[0]
        if (connection.info.dbname != params["dbname"]
                or connection.info.host != params["host"]
                or server_address is not None):
            raise UnsafeTestDatabase(f"{variable} : connexion obtenue hors cluster local")
    except BaseException:
        connection.close()
        raise
    return connection
