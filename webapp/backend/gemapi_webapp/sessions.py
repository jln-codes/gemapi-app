"""Volatile ownership of physical PostgreSQL connections in one HTTP worker."""
from collections import Counter, deque
from contextlib import contextmanager
from dataclasses import dataclass, field
from hashlib import md5, sha256
import os
import secrets
import threading
import time
from uuid import uuid4

import psycopg
from psycopg.pq import TransactionStatus
from psycopg import sql

from . import session_database as database


class Capacity(Exception):
    pass


class RateLimited(Exception):
    pass


class NoSession(Exception):
    pass


class WrongContext(Exception):
    pass


class RecoveryRequired(Exception):
    """Proposition éphémère, sans jeton de session ni connexion réservée."""
    def __init__(self, confirmation, idle_seconds):
        super().__init__()
        self.confirmation = confirmation
        self.idle_seconds = idle_seconds


def setting(name, default, minimum=1):
    value = int(os.getenv("AUTH_" + name, default))
    if value < minimum:
        raise ValueError(f"Configuration AUTH_{name} invalide")
    return value


@dataclass
class Session:
    login: str
    connection: object = field(repr=False)
    schema: str
    created: float
    touched: float
    context: str = field(default_factory=lambda: str(uuid4()))
    lock: object = field(default_factory=threading.Lock)
    revoked: bool = False
    recovery: str | None = field(default=None, repr=False)
    recovery_until: float = 0
    assistant_history: tuple = field(default=(), repr=False)

    def public(self):
        return {"login": self.login, "context": self.context}


def digest(token):
    return sha256(token.encode()).digest() if token and len(token) == 43 else None


class Sessions:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.limit = setting("MAX_SESSIONS", 20)
        reserve = setting("TECHNICAL_RESERVE", 1, 0)
        self.budget = setting("CONNECTION_BUDGET", self.limit + reserve)
        self.limit = min(self.limit, self.budget - reserve)
        if self.limit < 1:
            raise ValueError("Budget PostgreSQL insuffisant")
        self.per_login = setting("PER_ACCOUNT", 3)
        self.demo_limit = setting("DEMO_PER_ACCOUNT", self.per_login)
        self.handshakes = setting("MAX_HANDSHAKES", 3)
        self.lock_wait = setting("SESSION_WAIT_SECONDS", 8)
        self.idle = setting("IDLE_SECONDS", 7200)
        self.absolute = setting("ABSOLUTE_SECONDS", 43200)
        self.sql_idle_seconds = min(self.idle, self.absolute)
        self.per_minute = setting("ATTEMPTS_PER_MINUTE", 10)
        self.global_rate = setting("GLOBAL_ATTEMPTS_PER_MINUTE", 60)
        self.lock = threading.Lock()
        self.active = {}
        self.pending = Counter()
        self.recovering = False
        self.attempts = deque()
        self.stopped = False
        self.change_listener = None

    def attempt(self, address, login):
        now = self.clock()
        with self.lock:
            while self.attempts and self.attempts[0][0] <= now - 60:
                self.attempts.popleft()
            if (len(self.attempts) >= self.global_rate or
                    sum(ip == address or name == login for _, ip, name in self.attempts) >= self.per_minute):
                raise RateLimited
            self.attempts.append((now, address, login))

    @contextmanager
    def reservation(self, login, demo=False, *, previous=None, confirmation=None, authenticate=False):
        """Compter chaque ouverture SCRAM, y compris le remplacement à saturation."""
        with self.lock:
            pending = self.pending.total()
            total = len(self.active) + pending
            if self.stopped or pending >= self.handshakes or total >= self.budget:
                raise Capacity
            previous_key = digest(previous)
            current = self.active.get(previous_key)
            if current and current.login != login:
                # Un autre onglet a pu changer de compte depuis l'affichage du formulaire.
                raise WrongContext
            owned = [(k, s) for k, s in self.active.items() if s.login == login]
            quota = self.demo_limit if demo else self.per_login
            full = len(owned) >= quota
            replacing = full or total >= self.limit
            if confirmation and (not full or current or demo):
                raise WrongContext
            if len(owned) + self.pending[login] >= quota and not full:
                raise Capacity
            target = (previous_key, current) if current else None
            propose = False
            if replacing:
                if not authenticate or self.recovering:
                    raise Capacity
                if not current:
                    # Les visiteurs de la démo connaissent tous le même mot de passe.
                    if not full or demo:
                        raise Capacity
                    target = min(owned, key=lambda pair: pair[1].touched)
                    propose = not confirmation
                self.recovering = True
            self.pending[login] += 1
        try:
            yield target, propose
        finally:
            with self.lock:
                if replacing:
                    self.recovering = False
                self.pending[login] -= 1
                if not self.pending[login]:
                    del self.pending[login]

    def login(self, login, password, previous, demo=False, confirmation=None):
        with self.reservation(login, demo, previous=previous, confirmation=confirmation,
                              authenticate=True) as (target, propose):
            conn, schema = database.open_individual(login, password, self.sql_idle_seconds)
            try:
                token = secrets.token_urlsafe(32)
                now = self.clock()
                session = Session(login, conn, schema, now, now)
                if target:
                    self._replace(target, propose, confirmation, token, session)
                else:
                    with self.lock:
                        if self.stopped:
                            raise Capacity
                        self.active[digest(token)] = session
            except BaseException:
                conn.close()
                raise
        return token, session.public()

    def _replace(self, target, propose, confirmation, token, session):
        key, old = target
        # Ne jamais attendre une transaction métier sous le verrou du registre.
        if not old.lock.acquire(timeout=0 if confirmation or propose else self.lock_wait):
            raise Capacity
        try:
            with self.lock:
                if self.stopped or self.active.get(key) is not old or old.revoked:
                    raise WrongContext
                if propose or confirmation:
                    if old.login != session.login or self.expired(old):
                        raise WrongContext
                    now = self.clock()
                    if propose:
                        old.recovery = secrets.token_urlsafe(32)
                        old.recovery_until = now + 60
                        raise RecoveryRequired(old.recovery, int(now - old.touched))
                    if now >= old.recovery_until or not secrets.compare_digest(old.recovery or "", confirmation):
                        raise WrongContext
                old.revoked = True
            old.connection.close()
            with self.lock:
                self.active.pop(key, None)
                if self.stopped:
                    raise Capacity
                self.active[digest(token)] = session
        finally:
            old.lock.release()

    def expired(self, session):
        now = self.clock()
        return now - session.created >= self.absolute or now - session.touched >= self.idle

    def context_active(self, context):
        """Vérifier en mémoire que le contexte possède encore sa session."""
        with self.lock:
            return any(session.context == context and not session.revoked and
                       not session.connection.closed and not self.expired(session)
                       for session in self.active.values())

    def _close(self, key, session):
        # Caller has the session lock. Count the slot until the socket is closed.
        session.revoked = True
        session.connection.close()
        with self.lock:
            self.active.pop(key, None)

    def logout(self, token, expected=None):
        key = digest(token)
        with self.lock:
            session = self.active.get(key)
            if not session:
                return
            if expected is not None and expected != session.context:
                raise WrongContext
            session.revoked = True
        with session.lock:
            self._close(key, session)

    @contextmanager
    def transaction(self, token, *, expected=None, activity=False, readonly=False, serializable=False):
        key = digest(token)
        with self.lock:
            session = self.active.get(key)
        if not session:
            raise NoSession
        if not session.lock.acquire(timeout=self.lock_wait):
            raise Capacity
        try:
            if session.revoked or self.expired(session):
                self._close(key, session)
                raise NoSession
            if expected is not None and expected != session.context:
                raise WrongContext
            conn = session.connection
            try:
                if conn.info.transaction_status != TransactionStatus.IDLE:
                    raise database.DatabaseUnavailable
                with conn.transaction():
                    if readonly:
                        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    elif serializable:
                        conn.execute("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE")
                    database.check_admission(conn, session.login, session.schema)
                    yield session
                    if session.revoked or self.expired(session):
                        raise NoSession
                if activity:
                    session.touched = self.clock()
                    session.recovery = None
            except (database.AccessDenied, NoSession):
                self._close(key, session)
                raise
            except (psycopg.errors.QueryCanceled, psycopg.errors.SerializationFailure,
                    psycopg.errors.DeadlockDetected, psycopg.errors.LockNotAvailable):
                # Le bloc transactionnel a déjà restauré la connexion.
                raise
            except (database.DatabaseUnavailable, psycopg.OperationalError, psycopg.InterfaceError,
                    psycopg.errors.IdleInTransactionSessionTimeout):
                self._close(key, session)
                raise database.DatabaseUnavailable from None
            finally:
                if not conn.closed and conn.info.transaction_status != TransactionStatus.IDLE:
                    self._close(key, session)
                    raise database.DatabaseUnavailable
        finally:
            session.lock.release()

    def poll_changes(self):
        """Une session SCRAM existante reçoit uniquement les signaux du schéma."""
        with self.lock:
            current = self.change_listener
            if current is None or current.revoked or current.connection.closed:
                current = next((s for s in self.active.values()
                                if not s.revoked and not s.connection.closed), None)
        if current is None or not current.lock.acquire(blocking=False):
            return False
        try:
            if current.revoked or current.connection.closed or self.expired(current):
                return False
            if current is not self.change_listener:
                channel = "gemapi_" + md5(current.schema.encode(), usedforsecurity=False).hexdigest()
                current.connection.execute(sql.SQL("LISTEN {}").format(sql.Identifier(channel)))
                self.change_listener = current
                return True
            return bool(list(current.connection.notifies(timeout=0)))
        finally:
            current.lock.release()

    def clean(self, shutdown=False):
        with self.lock:
            if shutdown:
                self.stopped = True
            entries = list(self.active.items())
        for key, session in entries:
            if shutdown or self.expired(session):
                with session.lock:
                    if shutdown or self.expired(session):
                        self._close(key, session)
