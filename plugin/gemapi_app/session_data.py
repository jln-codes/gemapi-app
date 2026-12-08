"""Per-QGIS-session lookup data, scoped to one PostgreSQL connection and role."""

import hashlib
import os
from time import perf_counter

from qgis.core import QgsDataSourceUri, QgsProject, QgsProviderRegistry

from .perf import ENABLED as PERF_ENABLED, connect, cache_event, profiled
from .record import TARGETS
from .postgres_901 import Connection901, inspect


CACHE_ENABLED = os.environ.get("SIG_PRESTATIONS_CACHE", "1").strip().lower() not in (
    "0", "false", "no")


def destination(project):
    anchors = {"prestations", "prestations_fiches"}
    has_anchor = False
    destinations = set()
    for layer in project.mapLayers().values():
        if not layer.isValid() or layer.providerType() != "postgres":
            continue
        uri = QgsDataSourceUri(layer.source())
        if uri.table() not in anchors and uri.table() not in TARGETS:
            continue
        has_anchor |= uri.table() in anchors
        destinations.add((uri.connectionInfo(False), uri.schema()))
    if len(destinations) > 1:
        raise ValueError("Plusieurs destinations PostgreSQL métier sont présentes dans le projet.")
    if not has_anchor:
        raise ValueError("Ouvrez un projet PostgreSQL contenant les prestations GEMAPI 901.")
    info, schema = destinations.pop()
    if not schema:
        raise ValueError("Le schéma PostgreSQL des prestations est absent.")
    return info, schema


def _connection_info(project):
    return destination(project)[0]


def installed_srid(connection):
    """Un seul SRID sur les types géométriques du schéma, même sans données."""
    if isinstance(connection, Connection901):
        return connection.srid
    _, schema = destination(QgsProject.instance())
    return inspect(connection, schema).srid


def connection_login(project):
    """Return the configured PostgreSQL login from the active prestations connection."""
    return QgsDataSourceUri(_connection_info(project)).username().strip()


def _open(connection_info):
    metadata = QgsProviderRegistry.instance().providerMetadata("postgres")
    if metadata is None:
        raise ValueError("Le fournisseur PostgreSQL de QGIS est indisponible.")
    return connect(metadata, connection_info)


@profiled("manager.connection")
def connection_from_project():
    info, schema = destination(QgsProject.instance())
    return inspect(_open(info), schema)


class SessionData:
    """Keep only read-only UI options; never cache prestation rows or write checks."""

    def __init__(self, project=None):
        self.project = project or QgsProject.instance()
        self._connection = None
        self._source_digest = None
        self._identity = None
        self._values = {}
        self._media = None
        self.scope_generation = 0
        self.prestations_generation = 0
        for signal in (self.project.cleared, self.project.readProject,
                       self.project.fileNameChanged):
            signal.connect(self._project_changed)

    def _project_changed(self, *_):
        self.clear("project")

    def connection(self):
        info, schema = destination(self.project)
        digest = hashlib.sha256((info + "\0" + schema).encode("utf-8")).digest()
        if self._connection is not None and digest == self._source_digest:
            return self._connection
        self.clear("connection")
        connection = inspect(_open(info), schema)
        self._connection = connection
        self._source_digest = digest
        self._identity = connection.login
        return connection

    def media(self, parent):
        from qgis.PyQt.QtWidgets import QInputDialog, QLineEdit
        from .media_http import configured_origin, MediaError, MediaSession

        db = self.connection()
        origin = configured_origin()
        if self._media is not None and self._media.verified and self._media.origin == origin:
            return self._media
        if self._media is not None:
            self._media.close()
        client = MediaSession()
        client.verify_origin()
        password, ok = QInputDialog.getText(parent, "Photographies de la webapp",
                                            f"Mot de passe PostgreSQL de {db.login} pour {origin}",
                                            QLineEdit.Password)
        if not ok or not password:
            raise MediaError("Connexion aux photographies annulée.")
        client.login(db, password)
        self._media = client
        return client

    def get(self, key, loader, avoided_queries=1):
        self.connection()  # Detect a changed project or connection before every hit.
        started = perf_counter() if PERF_ENABLED else None
        if CACHE_ENABLED and key in self._values:
            cache_event("hit", key, started, avoided_queries)
            return self._values[key]
        value = loader()
        if CACHE_ENABLED:
            self._values[key] = value
        cache_event("miss", key, started, 0)
        return value

    def invalidate_prestations(self):
        self.prestations_generation += 1
        self._values.pop("filters.years", None)
        cache_event("invalidate", "prestations")

    def invalidate_family(self, table):
        keys = [f"family.layer.{table}", f"family.options.{table}"]
        if table == "cours_eau":
            keys.extend(("family.hydro_options", "family.hydro_catalogue"))
        for key in keys:
            self._values.pop(key, None)
        cache_event("invalidate", "family")

    def invalidate_options(self, tables):
        aliases = {
            "prestations": ("filters.years",),
            "techniciens": ("reference.technicians", "filters.technicians"),
            "prestataires": ("reference.providers", "filters.providers"),
            "types_prestations": ("reference.type_hierarchy", "filters.types"),
            "prestations_categorie": ("reference.type_hierarchy",),
            "statuts_prestations": ("reference.statuses", "filters.statuses", "filters.years"),
            "sites_terrestres": ("filters.site_terrestre",),
            "ah": ("filters.ah_sections", "filters.ah_stockage", "filters.ah_ouvrage"),
        }
        self.prestations_generation += 1
        for table in tables:
            self.invalidate_family(table)
            for key in (f"filters.{table}", f"reference.{table}", *aliases.get(table, ())):
                self._values.pop(key, None)

    def clear(self, reason="manual"):
        if self._media is not None:
            self._media.close()
            self._media = None
        self._values.clear()
        self._connection = None
        self._source_digest = None
        self._identity = None
        self.scope_generation += 1
        self.prestations_generation += 1
        cache_event("invalidate", reason)

    def close(self):
        for signal in (self.project.cleared, self.project.readProject,
                       self.project.fileNameChanged):
            signal.disconnect(self._project_changed)
        self.clear("unload")
