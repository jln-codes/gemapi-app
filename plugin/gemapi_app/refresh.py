"""Actualiser les couches QGIS depuis les compteurs transactionnels de l'instance."""
from qgis.PyQt.QtCore import QTimer
from qgis.core import QgsApplication, QgsDataSourceUri, QgsProviderRegistry, QgsTask

from .postgres_901 import identifier, literal
from .session_data import destination


def snapshots(task, info, schema, load_dependencies):
    provider = QgsProviderRegistry.instance().providerMetadata("postgres")
    db = provider.createConnection(info, {})
    dependencies = {}
    if load_dependencies:
        # Inclure les vues qui lisent une autre vue du même catalogue.
        rows = db.executeSql(f"""
            WITH RECURSIVE sources(vue, source) AS (
                SELECT DISTINCT v.relname, s.relname
                FROM pg_catalog.pg_class v JOIN pg_catalog.pg_namespace n ON n.oid=v.relnamespace
                JOIN pg_catalog.pg_rewrite r ON r.ev_class=v.oid
                JOIN pg_catalog.pg_depend d ON d.classid='pg_catalog.pg_rewrite'::regclass
                    AND d.objid=r.oid AND d.refclassid='pg_catalog.pg_class'::regclass
                JOIN pg_catalog.pg_class s ON s.oid=d.refobjid AND s.relnamespace=v.relnamespace
                WHERE v.relkind='v' AND s.oid<>v.oid AND n.nspname={literal(schema)}
            ), dependances AS (
                SELECT * FROM sources UNION
                SELECT s.vue, d.source FROM sources s JOIN dependances d ON d.vue=s.source
            ) SELECT vue::text, source::text FROM dependances
        """)
        for view, table in rows:
            dependencies.setdefault(table, set()).add(view)
    if task.isCanceled():
        return None
    rows = db.executeSql(f"SELECT famille::text, revision::text FROM {identifier(schema)}.web_revisions")
    return dict(rows), dependencies


class ProjectRefresh:
    """Une lecture groupée en arrière-plan pour l'ensemble du projet actif."""

    def __init__(self, session, changed, interval=4000):
        self.session = session
        self.project = session.project
        self.changed = changed
        self.interval = interval
        self.timer = QTimer()
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self.poll)
        self.task = None
        self.closed = False
        self.source = None
        self.previous = None
        self.dependencies = {}
        self.deferred = set()
        self.project.readProject.connect(self.wake)
        self.project.layersAdded.connect(self.wake)
        self.wake()

    def wake(self, *_):
        if not self.closed and self.task is None:
            self.timer.start(0)

    def poll(self):
        if self.closed or self.task is not None:
            return
        try:
            info, schema = destination(self.project)
        except ValueError:
            self.source = None
            return
        if not QgsDataSourceUri(info).service():
            return
        try:
            self.session.connection()  # Contrat 901 contrôlé et réutilisé à destination constante.
            source = (info, schema, self.session.scope_generation)
            if self.source != source:
                self.previous = None
                self.dependencies.clear()
                self.deferred.clear()
                self.source = source
            self.task = QgsTask.fromFunction(
                "Actualisation GEMAPI", snapshots, info, schema, self.previous is None,
                on_finished=lambda error, result=None: self.finished(source, error, result),
                flags=QgsTask.CanCancel | QgsTask.Hidden)
            QgsApplication.taskManager().addTask(self.task)
        except Exception:
            self.source = None
            self.task = None
        finally:
            if self.task is None and not self.closed:
                self.timer.start(self.interval)

    def finished(self, source, error, result):
        self.task = None
        if self.closed:
            return
        try:
            if error or not result or source[2] != self.session.scope_generation:
                return
            if destination(self.project) != source[:2]:
                return
            counts, dependencies = result
            first = self.previous is None
            if first:
                self.dependencies = dependencies
                tables = {name for name, revision in counts.items() if revision != "0"}
            else:
                tables = {name for name, revision in counts.items() if self.previous.get(name) != revision}
            affected = tables | {v for table in tables for v in self.dependencies.get(table, ())}
            waiting = set()
            if affected or self.deferred:
                for layer in self.project.mapLayers().values():
                    if not layer.isValid() or layer.providerType() != "postgres":
                        continue
                    uri = QgsDataSourceUri(layer.source())
                    if (uri.schema() != source[1] or uri.connectionInfo(False) != source[0] or
                            (uri.table() not in affected and layer.id() not in self.deferred)):
                        continue
                    if layer.isEditable():
                        waiting.add(layer.id())
                    else:
                        layer.reload()
                        layer.triggerRepaint()
            self.previous = counts
            self.deferred = waiting
            if tables and not first:
                self.changed(tables, bool(waiting))
        finally:
            self.timer.start(self.interval)

    def close(self):
        self.closed = True
        self.timer.stop()
        self.project.readProject.disconnect(self.wake)
        self.project.layersAdded.disconnect(self.wake)
        if self.task is not None:
            self.task.cancel()
