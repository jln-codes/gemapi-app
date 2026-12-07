"""Concurrence de l'éditeur natif sur un service libpq en lecture seule par défaut."""
from uuid import UUID, uuid4

from qgis.PyQt.QtCore import QTimer
from qgis.core import Qgis, QgsDataSourceUri, QgsFeatureRequest, QgsTransaction

from .postgres_901 import granted, identifier, literal
from .session_data import destination


class NativeEditError(ValueError):
    """Message métier présentable, sans URI ni résultat du fournisseur."""


def transaction(info):
    tx = QgsTransaction.create(info, "postgres")
    if tx is None:
        raise NativeEditError("Le fournisseur PostgreSQL ne peut pas ouvrir de transaction.")
    return tx


def execute(tx, statement):
    ok, detail = tx.executeSql(statement)
    if not ok:
        if "GEMAPI_CONFLIT" in detail:
            raise NativeEditError("GEMAPI_CONFLIT")
        raise NativeEditError("La transaction PostgreSQL a été refusée.")


def write_one(db, statement):
    """Effectuer une mutation conditionnée par UUID et révision, même sur le service SIG protégé."""
    tx = transaction(db.provider.uri())
    if not tx.begin()[0]:
        raise ValueError("Transaction PostgreSQL indisponible.")
    try:
        execute(tx, "SET TRANSACTION READ WRITE")
        tag = "$gemapi_" + uuid4().hex + "$"
        execute(tx, f"""DO {tag} DECLARE ligne record; BEGIN
            FOR ligne IN WITH modifie AS ({statement}) SELECT * FROM modifie LOOP RETURN; END LOOP;
            RAISE EXCEPTION 'GEMAPI_CONFLIT';
        END {tag}""")
        if not tx.commit()[0]:
            raise ValueError("Confirmation PostgreSQL indisponible. Relisez la fiche.")
    except BaseException:
        tx.rollback()
        raise


class NativeEditing:
    def __init__(self, iface, session):
        self.iface = iface
        self.session = session
        self.project = session.project
        self.layers = {}
        self.initial = {}
        self.pending = {}
        self.unconfirmed = {}
        self.scheduled = False
        self.closed = False
        self.project.readProject.connect(self.schedule)
        self.project.layersAdded.connect(self.schedule)
        self.project.layersWillBeRemoved.connect(self.remove)
        self.project.writeMapLayer.connect(self.write_layer)
        self.schedule()

    def write_layer(self, layer, element, _document):
        if layer.id() in self.layers:
            element.setAttribute("readOnly", "1")

    def schedule(self, *_):
        if not self.scheduled and not self.closed:
            self.scheduled = True
            QTimer.singleShot(0, self.arm)

    def arm(self):
        self.scheduled = False
        if self.closed or self.project.transactionMode() != Qgis.TransactionMode.Disabled:
            return
        try:
            db = self.session.connection()
            info, schema = destination(self.project)
            roles = db.executeSql(f"""
                SELECT c.relname, current_setting('default_transaction_read_only')='on' AND
                       NOT pg_catalog.pg_is_in_recovery() AND
                       pg_catalog.has_table_privilege(c.oid,'UPDATE') AND pg_catalog.has_table_privilege(c.oid,'SELECT')
                FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attname='id'
                WHERE n.nspname={literal(schema)} AND c.relkind='r' AND a.atttypid='pg_catalog.uuid'::regtype
                  AND c.relname NOT LIKE '\\_%' AND c.relname NOT LIKE 'web\\_%'
            """)
            writable = {name: granted(flag) for name, flag in roles}
        except Exception:
            return
        for layer in self.project.mapLayers().values():
            if layer.id() in self.layers or not layer.isValid() or layer.providerType() != "postgres":
                continue
            uri = QgsDataSourceUri(layer.source())
            if (uri.table() not in writable or uri.connectionInfo(False) != info or uri.schema() != schema
                    or uri.keyColumn() != "id" or layer.isEditable()):
                continue
            if not uri.service() or not writable[uri.table()]:
                layer.setReadOnly(True)
                continue
            name = identifier(schema) + "." + identifier(uri.table())
            callbacks = (
                (layer.beforeEditingStarted, lambda layer=layer, name=name: self.begin_edit(layer, name)),
                (layer.beforeCommitChanges, lambda _, layer=layer, name=name: self.before_commit(layer, name)),
                (layer.afterCommitChanges, lambda layer=layer: self.commit(layer)),
                (layer.editingStopped, lambda layer=layer: self.initial.pop(layer.id(), None)),
            )
            for signal, callback in callbacks:
                signal.connect(callback)
            self.layers[layer.id()] = (layer, callbacks)
            layer.setReadOnly(False)

    def begin_edit(self, layer, name):
        key = layer.id()
        self.initial.pop(key, None)
        self.unconfirmed.pop(key, None)
        try:
            # Un aller-retour à l'entrée en édition. Pas de transaction ni verrou conservés.
            rows = self.session.connection().executeSql(f"SELECT id::text,xmin::text FROM {name}")
            self.initial[key] = {str(uid): str(revision) for uid, revision in rows}
            layer.reload()
        except Exception:
            self.message("Les révisions initiales sont indisponibles. L’enregistrement natif est bloqué.")

    def before_commit(self, layer, name):
        key = layer.id()
        self.finish_failed(key)
        try:
            if key not in self.initial:
                raise NativeEditError("Révisions initiales indisponibles.")
            if self.project.transactionMode() != Qgis.TransactionMode.Disabled:
                raise NativeEditError("Le mode de transactions groupées du projet a changé.")
            self.session.connection()
            uri = QgsDataSourceUri(layer.source())
            if destination(self.project) != (uri.connectionInfo(False), uri.schema()):
                raise NativeEditError("La destination PostgreSQL de cette couche a changé.")
            buffer = layer.editBuffer()
            fields = buffer.changedAttributeValues()
            fid_ids = set(fields) | set(buffer.changedGeometries()) | set(buffer.deletedFeatureIds())
            if any(layer.fields().indexOf("id") in changed for changed in fields.values()):
                raise NativeEditError("L’UUID d’un objet existant est immuable.")
            ids = set()
            if fid_ids:
                request = QgsFeatureRequest().setFilterFids(sorted(fid_ids)).setSubsetOfAttributes(["id"], layer.fields())
                request.setFlags(QgsFeatureRequest.NoGeometry | QgsFeatureRequest.SubsetOfAttributes)
                ids = {str(UUID(str(feature["id"]).strip("{}"))) for feature in layer.dataProvider().getFeatures(request)}
                if len(ids) != len(fid_ids) or not ids.issubset(self.initial[key]):
                    raise NativeEditError("Un objet a été supprimé ou créé depuis l’ouverture de l’édition.")
            tx = transaction(uri.connectionInfo(False))
            if not tx.addLayer(layer, True) or not tx.begin()[0]:
                raise NativeEditError("Le service PostgreSQL ne permet pas une écriture protégée.")
            self.pending[key] = tx
            QTimer.singleShot(0, lambda key=key: self.finish_failed(key))
            execute(tx, "SET TRANSACTION READ WRITE")
            execute(tx, "SET LOCAL lock_timeout='3s'")
            execute(tx, "SET LOCAL idle_in_transaction_session_timeout='15s'")
            if ids:
                values = ",".join(f"('{uid}'::uuid,{literal(self.initial[key][uid])})" for uid in sorted(ids))
                execute(tx, f"""DO $$ DECLARE effectif bigint; BEGIN
                    PERFORM FROM {name} t JOIN (VALUES {values}) attendu(id,version)
                              ON t.id=attendu.id AND t.xmin::text=attendu.version
                              ORDER BY t.id FOR UPDATE OF t;
                    GET DIAGNOSTICS effectif = ROW_COUNT;
                    IF effectif <> {len(ids)} THEN RAISE EXCEPTION 'GEMAPI_CONFLIT'; END IF;
                END $$""")
            self.unconfirmed[key] = (dict(fields), dict(buffer.changedGeometries()),
                                     list(buffer.deletedFeatureIds()), dict(buffer.addedFeatures()))
        except Exception as error:
            tx = self.pending.get(key)
            if tx is not None:
                # Le pool peut se reconnecter après une erreur. La nouvelle transaction et
                # toute nouvelle connexion au service sont alors en lecture seule.
                tx.rollback()
                if tx.begin()[0]:
                    tx.executeSql("SET TRANSACTION READ ONLY")
            detail = str(error) if isinstance(error, NativeEditError) else type(error).__name__
            if detail == "GEMAPI_CONFLIT":
                detail = "Un autre utilisateur a modifié un objet de la sélection."
            self.message(f"Enregistrement natif refusé. {detail} Conservez votre saisie et relisez les objets modifiés.")

    def commit(self, layer):
        key = layer.id()
        tx = self.pending.pop(key, None)
        if tx is None:
            return
        ok, _ = tx.commit()
        if ok:
            self.unconfirmed.pop(key, None)
            def refresh_if_editing():
                if self.closed or key not in self.layers or not layer.isEditable() or layer.isModified():
                    return
                uri = QgsDataSourceUri(layer.source())
                self.begin_edit(layer, identifier(uri.schema()) + "." + identifier(uri.table()))
            QTimer.singleShot(0, refresh_if_editing)
        else:
            tx.rollback()
            self.message("Confirmation PostgreSQL perdue. Les changements sont conservés dans le brouillon QGIS.")
            QTimer.singleShot(0, lambda: self.restore(layer, ambiguous=True))

    def restore(self, layer, *, ambiguous=False):
        draft = self.unconfirmed.get(layer.id())
        if draft is None:
            return
        if not layer.isEditable():
            layer.startEditing()
        if layer.isEditable():
            fields, geometries, deletes, adds = draft
            pending_fields = layer.editBuffer().changedAttributeValues()
            for fid, values in fields.items():
                for index, value in values.items():
                    if index not in pending_fields.get(fid, {}):
                        layer.changeAttributeValue(fid, index, value)
            pending_geometries = layer.editBuffer().changedGeometries()
            for fid, geom in geometries.items():
                if fid not in pending_geometries:
                    layer.changeGeometry(fid, geom)
            pending_deletes = layer.editBuffer().deletedFeatureIds()
            for fid in deletes:
                if fid not in pending_deletes:
                    layer.deleteFeature(fid)
            pending_adds = layer.editBuffer().addedFeatures()
            for fid, feature in adds.items():
                if fid not in pending_adds:
                    layer.addFeature(feature)
            if ambiguous:
                self.initial.pop(layer.id(), None)

    def finish_failed(self, key):
        tx = self.pending.pop(key, None)
        if tx is not None:
            tx.rollback()
            item = self.layers.get(key)
            if item and key in self.unconfirmed and item[0].isEditable():
                self.restore(item[0])
            self.unconfirmed.pop(key, None)

    def remove(self, keys):
        for key in keys:
            tx = self.pending.pop(key, None)
            if tx is not None:
                tx.rollback()
            self.initial.pop(key, None)
            self.unconfirmed.pop(key, None)
            item = self.layers.pop(key, None)
            if item is not None:
                for signal, callback in item[1]:
                    signal.disconnect(callback)

    def message(self, text):
        if hasattr(self.iface, "messageBar"):
            self.iface.messageBar().pushMessage("GEMAPI-App", text, level=Qgis.Warning, duration=12)

    def close(self):
        self.closed = True
        self.project.readProject.disconnect(self.schedule)
        self.project.layersAdded.disconnect(self.schedule)
        self.project.layersWillBeRemoved.disconnect(self.remove)
        self.project.writeMapLayer.disconnect(self.write_layer)
        for key, (layer, _) in tuple(self.layers.items()):
            if not layer.isEditable():
                layer.setReadOnly(True)
            self.remove([key])
