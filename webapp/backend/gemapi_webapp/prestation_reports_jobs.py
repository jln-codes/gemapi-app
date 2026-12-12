"""Registre éphémère des générations privées de rapports métier."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import logging
from threading import Event, Lock
from time import monotonic
from uuid import UUID, uuid4

from .map_reads import fail

LOGGER = logging.getLogger(__name__)
MAX_ACTIVE = 2
MAX_DOCUMENTS = 6
MAX_BYTES = 32 * 1024 * 1024
RENDER_SECONDS = 240
RETENTION_SECONDS = 300


class RenderStopped(Exception):
    pass


@dataclass
class ReportJob:
    owner: str
    query: object
    revision: str
    kind: str
    id: UUID = field(default_factory=uuid4)
    deadline: float = field(default_factory=lambda: monotonic() + RENDER_SECONDS)
    cancel: Event = field(default_factory=Event, repr=False)
    state: str = "attente"
    stage: str = "Préparation des données"
    done: int = 0
    total: int = 0
    active: bool = True
    content: bytes | None = field(default=None, repr=False)
    message: str | None = None

    def status(self):
        return {"id": self.id, "etat": self.state, "etape": self.stage,
                "faits": self.done, "total": self.total, "message": self.message}


class ReportJobs:
    def __init__(self, owner_active):
        self.owner_active = owner_active
        self.lock = Lock()
        self.entries = {}
        self.pool = None

    def reap(self):
        with self.lock:
            self._reap()

    def _reap(self):
        for identifier, job in list(self.entries.items()):
            if job.deadline <= monotonic() or not self.owner_active(job.owner):
                job.cancel.set()
                if not job.active:
                    del self.entries[identifier]

    def reserve(self, owner, query, revision, kind):
        with self.lock:
            self._reap()
            if any(job.owner == owner and job.active for job in self.entries.values()):
                fail(429, "Une génération est déjà en cours pour cette session.")
            if sum(job.active for job in self.entries.values()) >= MAX_ACTIVE:
                fail(429, "Les générateurs sont occupés. Réessayez dans quelques instants.")
            # Seul le dernier document disponible par session est conservé.
            for identifier, job in list(self.entries.items()):
                if job.owner == owner:
                    del self.entries[identifier]
            if len(self.entries) >= MAX_DOCUMENTS:
                oldest = min((job for job in self.entries.values() if not job.active), key=lambda job: job.deadline)
                del self.entries[oldest.id]
            job = ReportJob(owner, query, revision, kind)
            self.entries[job.id] = job
            return job

    def abandon(self, job):
        with self.lock:
            self.entries.pop(job.id, None)

    def start(self, job, renderer):
        with self.lock:
            if self.pool is None:
                self.pool = ThreadPoolExecutor(max_workers=MAX_ACTIVE, thread_name_prefix="gemapi-rapports")
            self.pool.submit(self._render, job, renderer)
            return job.status()

    def _render(self, job, renderer):
        def progress(done, total, stage):
            with self.lock:
                if job.cancel.is_set() or monotonic() >= job.deadline or not self.owner_active(job.owner):
                    raise RenderStopped
                job.state, job.stage, job.done, job.total = "encours", stage, done, total

        try:
            progress(0, 0, "Composition du rapport")
            content = renderer(progress)
            if len(content) > MAX_BYTES:
                self._finish(job, "echec", message="PDF trop volumineux. Réduisez la sélection.")
            else:
                self._finish(job, "termine", content=content)
        except RenderStopped:
            self._finish(job, "annule")
        except Exception as error:
            # Aucun intitulé, chemin média ni contenu métier dans le journal.
            LOGGER.warning("Échec du rendu d’un rapport métier (%s)", type(error).__name__)
            self._finish(job, "echec", message="La composition du PDF a échoué.")

    def _finish(self, job, state, *, content=None, message=None):
        with self.lock:
            job.active = False
            if not self.owner_active(job.owner):
                self.entries.pop(job.id, None)
                return
            if job.cancel.is_set() or monotonic() >= job.deadline:
                state, content, message = "annule", None, None
            job.state = state
            job.stage = {"annule": "Génération annulée", "echec": "Échec de la génération",
                         "termine": "PDF disponible"}[state]
            job.content, job.message = content, message
            job.deadline = monotonic() + RETENTION_SECONDS

    def _owned(self, owner, identifier, query_type):
        self._reap()
        job = self.entries.get(identifier)
        if not job or job.owner != owner or (query_type and not isinstance(job.query, query_type)):
            fail(404, "Rapport introuvable ou expiré.")
        return job

    def status(self, owner, identifier, *, cancel=False, query_type=None):
        with self.lock:
            job = self._owned(owner, identifier, query_type)
            if cancel:
                job.cancel.set()
                job.content = None
                job.state, job.stage = "annule", "Génération annulée"
            return job.status()

    def document(self, owner, identifier, *, query_type=None):
        with self.lock:
            job = self._owned(owner, identifier, query_type)
            if job.state != "termine" or job.content is None:
                fail(425, "Le PDF est indisponible.")
            return job.query, job.revision, job.kind, job.content

    def close(self):
        with self.lock:
            for job in self.entries.values():
                job.cancel.set()
            self.entries.clear()
            pool, self.pool = self.pool, None
        if pool:
            pool.shutdown(wait=True, cancel_futures=True)
