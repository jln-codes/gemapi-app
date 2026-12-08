"""Recette PyQGIS/PostgreSQL locale sur le Montagny jetable du harnais HTTP.

QT_QPA_PLATFORM=offscreen PYTHONPATH=.:webapp/backend:tests/model:plugin \
  .venv/bin/python plugin/tests/test_extension_postgres_901.py
"""
import os
from pathlib import Path
import tempfile
import socket
import subprocess
import threading
import time
from unittest.mock import patch
import unittest

from qgis.core import QgsApplication, QgsDataSourceUri, QgsProject, QgsProviderRegistry, QgsVectorLayer

from gemapi_app.creation import CreationDialog
from gemapi_app.management import list_prestations, load_prestation
from gemapi_app.permissions import prestation_permissions
from gemapi_app.plugin import resolve_map_prestation
from gemapi_app.postgres_901 import inspect
from gemapi_app.assistant import load_catalog
from gemapi_app.media_http import MediaError, MediaSession, configured_origin
from gemapi_app.native_edit import NativeEditing, write_one
from gemapi_app.refresh import ProjectRefresh
from gemapi_app.record import TARGETS, build_delete, build_insert, build_update, targets_query
from gemapi_app.report_pdf import export_detailed_report, photo_slots
from gemapi_app.report_data import build_report_query, direct_attachment_label, prepare_rows
from gemapi_app.session_data import SessionData
from test_map_consultation import DisposableDemo, SCHEMA
from test_qgis_runtime import Interface


class Extension(DisposableDemo, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.folder = tempfile.TemporaryDirectory(prefix="gemapi-qgis-profil-")
        cls.addClassCleanup(cls.folder.cleanup)
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
        cls.app = QgsApplication([], False, cls.folder.name)
        cls.app.setPrefixPath("/usr", True)
        cls.app.initQgis()
        cls.iface = Interface()

    def connection(self, role):
        uri = QgsDataSourceUri()
        uri.setConnection(os.environ["PGHOST"], "5432", "demo_carte", role, self.password)
        provider = QgsProviderRegistry.instance().providerMetadata("postgres").createConnection(uri.connectionInfo(False), {})
        return inspect(provider, SCHEMA), uri

    def test_acces_et_refus_800(self):
        for role, write in (("lecture", False), ("prestation", True), ("patrimoine", True)):
            db, _ = self.connection(role)
            self.assertEqual(prestation_permissions(db), dict(select=True, insert=write, update=write, delete=write))
            self.assertEqual((db.login, db.schema, db.postgis, db.srid), (role, SCHEMA, "extensions", 2154))
        self.admin.execute('CREATE SCHEMA ancien; CREATE TABLE ancien.troncons(id uuid); GRANT USAGE ON SCHEMA ancien TO milieux_consultation')
        with self.assertRaisesRegex(ValueError, "901"):
            inspect(db.provider, "ancien")

    def test_prestation_et_rapport(self):
        db, uri = self.connection("prestation")
        uid = self.admin.execute("SELECT id::text FROM prestations WHERE origine_mesures='Patrimoine de rattachement' ORDER BY id LIMIT 1").fetchone()[0]
        uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
        anchor = QgsVectorLayer(uri.uri(False), "Fiches", "postgres")
        self.assertTrue(anchor.isValid())
        project = QgsProject.instance()
        project.addMapLayer(anchor)
        self.addCleanup(project.removeAllMapLayers)
        self.assertEqual(resolve_map_prestation(project, anchor.id(), uid), uid)
        session = SessionData(project)
        self.addCleanup(session.close)
        form = CreationDialog(self.iface, self.iface.mainWindow(), mode="edit", session=session)
        self.addCleanup(form.deleteLater)
        form.load_existing(session.connection(), uid)
        from qgis.PyQt.QtWidgets import QLabel
        self.assertTrue(any("capture depuis son rattachement" in note.text()
                            for note in form.geometryGroup.findChildren(QLabel)))
        self.assertEqual(form.selectedLabel.text(), "Rattachement retenu")
        self.assertIn("Patrimoine de rattachement", form.historyLabel.text())
        self.assertTrue(form.saveButton.isEnabled(), form.statusLabel.text())
        self.assertEqual({row[0] for row in form.objects}, set(TARGETS))
        before = self.admin.execute("SELECT ST_AsEWKB(geom), origine_mesures, capture_le, longueur_m, surface_m2 FROM prestations WHERE id=%s", (uid,)).fetchone()
        old, links, wkt = form._snapshot()
        version = form._loaded_version
        form.intituleEdit.setText("Contrôle PyQGIS 901")
        form._save()
        self.assertTrue(form._save_completed, form.statusLabel.text())
        after = self.admin.execute("SELECT ST_AsEWKB(geom), origine_mesures, capture_le, longueur_m, surface_m2 FROM prestations WHERE id=%s", (uid,)).fetchone()
        self.assertEqual(before, after)
        stale = build_update(uid, version, old, {**old, "intitule":"Périmée"}, links, links, wkt, wkt,
                             srid=db.srid, schema=db.schema)
        self.assertEqual(db.executeSql(stale), [])
        self.assertEqual(len(list_prestations(db)), 100)
        records = prepare_rows(db.executeSql(build_report_query({}, db, include_geometry=True)))
        self.assertEqual(len(records), 100)
        self.assertTrue(all(direct_attachment_label(item) for item in records))
        destination = Path(self.folder.name) / "prestation-historique.pdf"
        pages = export_detailed_report([next(item for item in records if item["id"] == uid)],
                                       destination, include_photos=False, map_background="sans")
        self.assertGreaterEqual(pages, 1)
        self.assertTrue(destination.read_bytes().startswith(b"%PDF-"))
        evidence = os.environ.get("GEMAPI_QGIS_PDF_TEMOIN")
        if evidence:
            Path(evidence).write_bytes(destination.read_bytes())
        catalog = load_catalog(db, "structures_constitutives", for_interpretation=True)
        self.assertEqual(set(catalog["patrimoines"]), set(TARGETS))
        self.assertEqual(len(catalog["patrimoine"]), 3)
        row, links = load_prestation(db, uid)
        self.assertEqual(row[1], "Contrôle PyQGIS 901")
        self.assertEqual(len(links), 1)

    def test_creation_recapture_et_suppression(self):
        db, _ = self.connection("prestation")
        parents = self.admin.execute("SELECT id::text FROM digues ORDER BY id LIMIT 2").fetchall()
        source = self.admin.execute("SELECT type_prestation_id::text,prestataire_id::text,statut_id::text,"
                                    "technicien_id::text,date_debut::text,date_fin::text FROM prestations "
                                    "WHERE date_fin IS NOT NULL AND technicien_id IS NOT NULL LIMIT 1").fetchone()
        fields = dict(zip(("type_prestation_id","prestataire_id","statut_id","technicien_id","date_debut","date_fin"), source))
        fields["intitule"] = "Prestation témoin jetable"
        links = [("digues", item[0]) for item in parents]
        options = dict(srid=db.srid, schema=db.schema)
        uid = db.executeSql(build_insert(fields, links[:1], capture_parent=True, **options))[0][0]
        def state():
            return self.admin.execute("SELECT p.xmin::text, p.origine_mesures, p.capture_le, "
                                      "ST_AsEWKB(p.geom)=ST_AsEWKB(d.geom), ST_NumGeometries(p.geom) "
                                      "FROM prestations p JOIN digues d ON d.id=p.digue_id WHERE p.id=%s", (uid,)).fetchone()
        first = state()
        self.assertEqual(first[1::2], ("Patrimoine de rattachement", True))
        sql = build_update(uid, first[0], fields, fields, links[:1], links[1:], None, None,
                           previous_origin=first[1], **options)
        self.assertEqual(db.executeSql(sql)[0][0], uid)
        second = state()
        self.assertTrue(second[3])
        self.assertGreater(second[2], first[2])
        self.assertEqual(db.executeSql(sql), [])
        redraw = build_update(uid, second[0], fields, fields, links[1:], links[1:], None,
                              "MULTIPOINT((700001 6600001),(700002 6600002))", previous_origin=second[1], **options)
        self.assertEqual(db.executeSql(redraw)[0][0], uid)
        third = state()
        self.assertEqual((third[1], third[3], third[4]), ("Prestation", False, 2))
        self.assertEqual(db.executeSql(build_delete(uid, second[0], schema=db.schema)), [])
        self.assertEqual(db.executeSql(build_delete(uid, third[0], schema=db.schema))[0][0], uid)
        self.assertIsNone(state())

    def test_relations_hydrologiques_et_sites(self):
        db, _ = self.connection("lecture")
        for family, table, column in (("ah", "ah", "ah_id"), ("site_terrestre", "sites_terrestres", "site_terrestre_id")):
            for uid, in self.admin.execute(f"SELECT id::text FROM {table} ORDER BY id"):
                with self.subTest(family=family, uid=uid):
                    expected = {value for value, in self.admin.execute(
                        f"SELECT prestation_id::text FROM prestations__{table} WHERE {column}=%s", (uid,))}
                    result = prepare_rows(db.executeSql(build_report_query({family: [uid]}, db)))
                    self.assertEqual({row["id"] for row in result}, expected)
        line, uid = self.admin.execute("SELECT ST_AsText(geom,17),id::text FROM digues ORDER BY id LIMIT 1").fetchone()
        nearby = db.executeSql(targets_query(db, nearby_wkt=line, distance=0))
        self.assertIn(("digues", uid), {(family, key) for family, key, _ in nearby})
        self.assertEqual(self.admin.execute("SELECT count(*) FROM prestations").fetchone()[0], 100)

    def test_native_service_et_concurrence(self):
        uid, other = [str(row[0]) for row in self.admin.execute("SELECT id FROM systemes ORDER BY id LIMIT 2")]
        folder = Path(self.folder.name)
        svc = folder / "pg_service.conf"
        services = []
        for login in ("lecture", "prestation", "patrimoine"):
            services.append(f"[{login}]\nhost={os.environ['PGHOST']}\nport=5432\ndbname=demo_carte\n"
                            f"user={login}\npassword={self.password}\n"
                            "options=-c search_path=pg_catalog,extensions -c default_transaction_read_only=on\n")
        svc.touch(mode=0o600)
        svc.write_text("".join(services))
        with patch.dict(os.environ, {"PGSERVICEFILE": str(svc)}):
            for login in ("lecture", "prestation", "patrimoine"):
                with self.subTest(login=login):
                    project = QgsProject.instance()
                    project.removeAllMapLayers()
                    uri = QgsDataSourceUri()
                    uri.setConnection(login, "", "", "", QgsDataSourceUri.SslPrefer)
                    uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
                    anchor = QgsVectorLayer(uri.uri(False), "Fiches", "postgres")
                    uri.setDataSource(SCHEMA, "systemes", "", "", "id")
                    layer = QgsVectorLayer(uri.uri(False), "Systèmes", "postgres")
                    self.assertTrue(anchor.isValid() and layer.isValid())
                    layer.setReadOnly(True)
                    project.addMapLayers([anchor, layer])
                    session = SessionData(project)
                    guard = NativeEditing(self.iface, session)
                    messages = []
                    guard.message = messages.append
                    try:
                        guard.arm()
                        self.assertEqual(layer.readOnly(), login != "patrimoine")
                        if login != "patrimoine":
                            continue
                        db = session.connection()
                        sqlname = '"' + SCHEMA + '".systemes'
                        from gemapi_app.postgres_901 import literal
                        from qgis.core import QgsFeatureRequest
                        def feature(id_):
                            return next(layer.getFeatures(QgsFeatureRequest().setFilterExpression(
                                '"id"=' + "'" + id_ + "'")))
                        def value(id_):
                            return self.admin.execute("SELECT commentaire FROM systemes WHERE id=%s", (id_,)).fetchone()[0]
                        field = layer.fields().indexOf("commentaire")
                        a, b = feature(uid), feature(other)
                        self.assertTrue(layer.startEditing())
                        self.assertTrue(layer.changeAttributeValue(a.id(), field, "Brouillon"))
                        self.assertTrue(layer.changeAttributeValue(b.id(), field, "Autre brouillon"))
                        self.admin.execute("UPDATE systemes SET commentaire='Bureau' WHERE id=%s", (uid,))
                        before = value(other)
                        self.assertFalse(layer.commitChanges(), layer.commitErrors())
                        self.app.processEvents()
                        self.assertEqual((value(uid), value(other)), ("Bureau", before))
                        self.assertEqual(len(layer.editBuffer().changedAttributeValues()), 2)
                        self.assertTrue(layer.rollBack())
                        self.assertTrue(layer.startEditing())
                        self.assertTrue(layer.changeAttributeValue(a.id(), field, "Saisi dans QGIS"))
                        self.assertTrue(layer.commitChanges(), (messages, layer.commitErrors()))
                        self.assertEqual(value(uid), "Saisi dans QGIS")
                        # Couper la connexion précisément entre le verrou de révision et l’UPDATE natif.
                        killed = []
                        def interrupt_backend(*_):
                            rows = self.admin.execute("SELECT pid FROM pg_stat_activity WHERE datname=current_database() "
                                                      "AND usename='patrimoine' AND state='idle in transaction' "
                                                      "AND strpos(query,'GET DIAGNOSTICS effectif')>0").fetchall()
                            for pid, in rows:
                                killed.append(self.admin.execute("SELECT pg_terminate_backend(%s,1000)", (pid,)).fetchone()[0])
                        self.assertTrue(layer.startEditing())
                        self.assertTrue(layer.changeAttributeValue(a.id(), field, "Non confirmé"))
                        layer.beforeCommitChanges.connect(interrupt_backend)
                        try:
                            self.assertFalse(layer.commitChanges(), layer.commitErrors())
                        finally:
                            layer.beforeCommitChanges.disconnect(interrupt_backend)
                        self.app.processEvents()
                        self.assertEqual(killed, [True])
                        self.assertEqual(value(uid), "Saisi dans QGIS")
                        self.assertEqual(layer.editBuffer().changedAttributeValues()[a.id()][field], "Non confirmé")
                        self.assertTrue(layer.rollBack())

                        # Le formulaire explicite conserve ses propres contrôles sur le même service.
                        uid_sql = literal(uid)
                        expected = self.admin.execute("SELECT xmin::text FROM systemes WHERE id=%s", (uid,)).fetchone()[0]
                        checked = (f"UPDATE {sqlname} SET commentaire='Formulaire confirmé' WHERE id={uid_sql} "
                                   f"AND xmin::text={literal(expected)} RETURNING id::text")
                        write_one(db, checked)
                        self.assertEqual(value(uid), "Formulaire confirmé")
                        with self.assertRaisesRegex(ValueError, "GEMAPI_CONFLIT"):
                            write_one(db, checked)
                        # Deux créations indépendantes entre l'ouverture et le commit QGIS.
                        from qgis.core import QgsVectorLayerUtils
                        from uuid import uuid4
                        created, from_office = str(uuid4()), str(uuid4())
                        self.assertTrue(layer.startEditing())
                        new = QgsVectorLayerUtils.createFeature(layer, attributes={
                            layer.fields().indexOf("id"): created, layer.fields().indexOf("libelle"): "Sans lien"})
                        self.assertTrue(layer.addFeature(new))
                        self.admin.execute("INSERT INTO systemes(id,libelle) VALUES(%s,'Autre création')", (from_office,))
                        self.assertTrue(layer.commitChanges(), (messages, layer.commitErrors()))
                        self.assertEqual(self.admin.execute("SELECT count(*) FROM systemes WHERE id::text=ANY(%s)",
                                         ([created, from_office],)).fetchone()[0], 2)
                        self.admin.execute("DELETE FROM systemes WHERE id=%s", (from_office,))
                        # Le DELETE périmé conserve l'objet et sa suppression dans le tampon.
                        self.assertTrue(layer.startEditing())
                        saved = feature(created)
                        self.assertTrue(layer.deleteFeature(saved.id()))
                        self.admin.execute("UPDATE systemes SET commentaire='Conservé' WHERE id=%s", (created,))
                        self.assertFalse(layer.commitChanges(), layer.commitErrors())
                        self.app.processEvents()
                        self.assertEqual(value(created), "Conservé")
                        self.assertIn(saved.id(), layer.editBuffer().deletedFeatureIds())
                        self.assertTrue(layer.rollBack())
                        self.assertTrue(layer.startEditing())
                        self.assertTrue(layer.deleteFeature(feature(created).id()))
                        self.assertTrue(layer.commitChanges(), layer.commitErrors())
                        self.assertFalse(self.admin.execute("SELECT FROM systemes WHERE id=%s", (created,)).fetchall())
                        # Une reconnexion du fournisseur hors garde retrouve le service en lecture seule.
                        with self.assertRaises(Exception):
                            db.executeSql(f"UPDATE {sqlname} SET commentaire='Contournement' WHERE id={literal(uid)}")
                        self.assertEqual(value(uid), "Formulaire confirmé")
                        self.assertTrue(layer.startEditing())
                        self.assertTrue(layer.changeAttributeValue(a.id(), field, "Révoqué"))
                        self.admin.execute("REVOKE milieux_patrimoine FROM patrimoine")
                        try:
                            self.assertFalse(layer.commitChanges(), layer.commitErrors())
                            self.app.processEvents()
                            self.assertEqual(value(uid), "Formulaire confirmé")
                            self.assertEqual(layer.editBuffer().changedAttributeValues()[a.id()][field], "Révoqué")
                            self.assertTrue(layer.rollBack())
                        finally:
                            self.admin.execute("GRANT milieux_patrimoine TO patrimoine")
                    finally:
                        guard.close()
                        session.close()
                        project.removeAllMapLayers()

    def test_quantites_historiques_non_finies(self):
        db, uri = self.connection("prestation")
        uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
        layer = QgsVectorLayer(uri.uri(False), "Fiches", "postgres")
        self.assertTrue(layer.isValid())
        project = QgsProject.instance()
        project.addMapLayer(layer)
        self.addCleanup(project.removeMapLayer, layer.id())
        session = SessionData(project)
        self.addCleanup(session.close)
        form = CreationDialog(self.iface, self.iface.mainWindow(), mode="edit", session=session)
        self.addCleanup(form.deleteLater)
        fixtures = self.admin.execute("SELECT id::text,quantite::text,intitule FROM prestations "
                                      "WHERE date_fin IS NOT NULL AND technicien_id IS NOT NULL ORDER BY id LIMIT 3").fetchall()
        cases = (("NaN", "Infinity", "12,500000000000000000001", "12.500000000000000000001"),
                 ("Infinity", "-Infinity", "", None), ("-Infinity", "NaN", "0", "0"))
        for (uid, previous, title), (special, rejected, corrected, expected) in zip(fixtures, cases, strict=True):
            with self.subTest(quantity=special):
                try:
                    self.admin.execute("UPDATE prestations SET quantite=%s::numeric WHERE id=%s", (special, uid))
                    def state():
                        return self.admin.execute("SELECT quantite::text,intitule,ST_AsEWKB(geom),capture_le "
                                                  "FROM prestations WHERE id=%s", (uid,)).fetchone()
                    before = state()
                    form.load_existing(db, uid)
                    self.assertEqual(form.quantiteEdit.text(), special)
                    fields, links, geometry = form._snapshot()
                    with self.assertRaisesRegex(ValueError, "fini"):
                        build_insert(fields, links, geometry, srid=db.srid, schema=db.schema)
                    form.intituleEdit.setText("Quantité historique conservée")
                    form._save()
                    self.assertTrue(form._save_completed, form.statusLabel.text())
                    self.assertEqual(state(), (special, "Quantité historique conservée", *before[2:]))
                    form.load_existing(db, uid)
                    form.quantiteEdit.setText(rejected)
                    form._save()
                    self.assertFalse(form._save_completed)
                    self.assertIn("fini", form.statusLabel.text())
                    self.assertEqual(state()[0], special)
                    form.quantiteEdit.setText(corrected)
                    form._save()
                    self.assertTrue(form._save_completed, form.statusLabel.text())
                    self.assertEqual(state(), (expected, "Quantité historique conservée", *before[2:]))
                finally:
                    self.admin.execute("UPDATE prestations SET quantite=%s::numeric,intitule=%s WHERE id=%s",
                                       (previous, title, uid))

    def test_rafraichissement_du_projet_apres_ecriture_web(self):
        project = QgsProject.instance()
        self.addCleanup(project.removeAllMapLayers)
        service = Path(self.folder.name) / "actualisation.conf"
        service.touch(mode=0o600)
        service.write_text(f"[actualisation]\nhost={os.environ['PGHOST']}\nport=5432\ndbname=demo_carte\n"
                           f"user=patrimoine\npassword={self.password}\n"
                           "options=-c search_path=pg_catalog,extensions -c default_transaction_read_only=on\n")
        environment = patch.dict(os.environ, {"PGSERVICEFILE": str(service)})
        environment.start()
        self.addCleanup(environment.stop)
        uri = QgsDataSourceUri()
        uri.setConnection("actualisation", "", "", "", QgsDataSourceUri.SslPrefer)
        layers = {}
        for name, geom in (("digues", "geom"), ("troncons_virtuels_carte", "geom"),
                           ("cours_eau", "geom"), ("prestations_fiches", "")):
            uri.setDataSource(SCHEMA, name, geom, "", "id")
            layers[name] = QgsVectorLayer(uri.uri(False), name, "postgres")
            self.assertTrue(layers[name].isValid(), name)
        project.addMapLayers(list(layers.values()))
        canvas = self.iface.mapCanvas()
        canvas.setDestinationCrs(layers["digues"].crs())
        canvas.setLayers([layers["digues"], layers["troncons_virtuels_carte"]])
        canvas.setExtent(layers["digues"].extent())
        canvas.refresh()
        def close_canvas():
            canvas.stopRendering()
            canvas.setLayers([])
            canvas.waitWhileRendering()
            self.app.processEvents()
        self.addCleanup(close_canvas)
        session = SessionData(project)
        guard = NativeEditing(self.iface, session)
        self.addCleanup(session.close)
        self.addCleanup(guard.close)
        guard.arm()
        events = []
        refresh = ProjectRefresh(session, lambda tables, draft: events.append((tables, draft)))
        self.addCleanup(refresh.close)
        observers = {name: patch.object(layer, "reload", wraps=layer.reload) for name, layer in layers.items()}
        reloaded = {name: observer.start() for name, observer in observers.items()}
        for observer in observers.values():
            self.addCleanup(observer.stop)

        def wait_until(condition):
            deadline = time.monotonic() + 40
            while not condition() and time.monotonic() < deadline:
                self.app.processEvents()
                time.sleep(0.02)
            self.assertTrue(condition(), "Échéance de l'actualisation du projet")

        wait_until(lambda: refresh.previous is not None)
        self.assertIn("troncons_virtuels_carte", refresh.dependencies["digues"])
        for observer in reloaded.values():
            observer.reset_mock()
        layer = layers["digues"]
        feature = next(layer.getFeatures())
        uid = str(feature["id"]).strip("{}")
        field = layer.fields().indexOf("commentaire")
        with self.login("patrimoine") as api:
            def put(value):
                row = api.get("/api/edition/digues/formulaire", params={"id": uid}).json()["objet"]
                reply = api.put("/api/digues/" + uid, json={"champs": {"commentaire": value}},
                                headers={"If-Match": '"' + row["revision"] + '"'})
                self.assertEqual(reply.status_code, 200, reply.text)

            put("Carte actualisée")
            start = time.monotonic()
            wait_until(lambda: bool(events))
            print(f"Web → canevas QGIS {time.monotonic() - start:.3f} s après réponse, période {refresh.interval} ms", flush=True)
            self.assertEqual(events.pop(), ({"digues"}, False))
            self.assertEqual({name for name, observer in reloaded.items() if observer.called},
                             {"digues", "troncons_virtuels_carte"})
            self.assertEqual(layer.getFeature(feature.id())["commentaire"], "Carte actualisée")
            with self.admin.transaction(force_rollback=True):
                self.admin.execute("UPDATE digues SET commentaire='Annulé' WHERE id=%s", (uid,))
            refresh.timer.stop()
            refresh.poll()
            wait_until(lambda: refresh.task is None)
            self.assertEqual(events, [])
            self.assertTrue(layer.startEditing())
            self.assertTrue(layer.changeAttributeValue(feature.id(), field, "Brouillon natif"))
            reloaded["digues"].reset_mock()
            put("Autre agent Web")
            wait_until(lambda: bool(events))
            self.assertEqual(events.pop(), ({"digues"}, True))
            self.assertFalse(reloaded["digues"].called)
            self.assertEqual(layer.getFeature(feature.id())["commentaire"], "Brouillon natif")
            self.assertFalse(layer.commitChanges())
            self.assertEqual(layer.editBuffer().changedAttributeValues()[feature.id()][field], "Brouillon natif")
            self.assertTrue(layer.rollBack())
            wait_until(lambda: not refresh.deferred)
            self.assertEqual(layer.getFeature(feature.id())["commentaire"], "Autre agent Web")
            refresh.timer.stop()
            put("Reprise du projet")
            resumed = ProjectRefresh(session, lambda *_: None)
            self.addCleanup(resumed.close)
            reloaded["digues"].reset_mock()
            wait_until(lambda: resumed.previous is not None)
            self.assertTrue(reloaded["digues"].called)
            self.assertEqual(layer.getFeature(feature.id())["commentaire"], "Reprise du projet")

    def assert_native_commit_visible_in_web_stream(self, reader):
        import json
        from http.client import HTTPSConnection

        service = Path(self.folder.name) / "flux.conf"
        service.touch(mode=0o600)
        service.write_text(f"[flux_sig]\nhost={os.environ['PGHOST']}\nport=5432\ndbname=demo_carte\n"
                           f"user=patrimoine\npassword={self.password}\n"
                           "options=-c search_path=pg_catalog,extensions -c default_transaction_read_only=on\n")
        connection = HTTPSConnection(reader.address.hostname, reader.address.port, timeout=40, context=reader.tls)
        response = None
        try:
            connection.request("GET", "/api/consultation/modifications", headers={
                "Cookie": reader.cookie, "Origin": reader.origin, "X-Gemapi-Context": reader.context})
            response = connection.getresponse()
            self.assertEqual(response.status, 200)

            def vector():
                for line in response:
                    if line.startswith(b"data: "):
                        return json.loads(line[6:])
                self.fail("Flux SSE fermé prématurément")

            previous = vector()
            with patch.dict(os.environ, {"PGSERVICEFILE": str(service)}):
                uri = QgsDataSourceUri()
                uri.setConnection("flux_sig", "", "", "", QgsDataSourceUri.SslPrefer)
                project = QgsProject()
                for table in ("prestations_fiches", "systemes"):
                    uri.setDataSource(SCHEMA, table, "", "", "id")
                    layer = QgsVectorLayer(uri.uri(False), table, "postgres")
                    self.assertTrue(layer.isValid())
                    project.addMapLayer(layer)
                session = SessionData(project)
                guard = NativeEditing(self.iface, session)
                try:
                    guard.arm()
                    item = next(layer.getFeatures())
                    uid, field = str(item["id"]).strip("{}"), layer.fields().indexOf("commentaire")
                    self.assertTrue(layer.startEditing())
                    self.assertTrue(layer.changeAttributeValue(item.id(), field, "Annulé dans QGIS"))
                    self.assertTrue(layer.rollBack())
                    self.assertTrue(layer.startEditing())
                    self.assertTrue(layer.changeAttributeValue(item.id(), field, "Visible au bureau"))
                    self.assertTrue(layer.commitChanges(), layer.commitErrors())
                    start = time.monotonic()
                    after = vector()
                    print(f"QGIS → SSE Web {time.monotonic() - start:.3f} s après commit", flush=True)
                    self.assertEqual({key for key, value in previous.items() if after[key] != value}, {"systemes"})
                    self.assertEqual(int(after["systemes"]), int(previous["systemes"]) + 1)
                    fetched = reader._request("GET", "/api/systemes-endiguement/" + uid)
                    self.assertEqual(fetched["champs"]["commentaire"], "Visible au bureau")
                finally:
                    guard.close()
                    session.close()
                    project.clear()
        finally:
            if response is not None:
                response.close()
            connection.close()

    def test_https_photos_et_identite_des_deux_connexions(self):
        import uvicorn
        from gemapi_webapp.app import create_app
        from dataclasses import replace
        from gemapi_app.pdf_runtime import worker_environment
        from gemapi_app.photo_paths import resolve_photo

        db, _ = self.connection("lecture")
        cert = Path(self.folder.name) / "localhost.crt"
        key = Path(self.folder.name) / "localhost.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                        "-keyout", str(key), "-out", str(cert)], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            origin = f"https://127.0.0.1:{sock.getsockname()[1]}"
            with patch.dict(os.environ, {"GEMAPI_WEB_ORIGIN": origin, "AUTH_ORIGIN": origin,
                                         "SSL_CERT_FILE": str(cert)}):
                server = uvicorn.Server(uvicorn.Config(create_app(), ssl_keyfile=str(key), ssl_certfile=str(cert),
                                                       access_log=False, log_level="error"))
                thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
                thread.start()
                try:
                    deadline = time.monotonic() + 10
                    while not server.started and time.monotonic() < deadline:
                        time.sleep(0.05)
                    self.assertTrue(server.started)
                    with self.assertRaises(MediaError):
                        MediaSession().login(replace(db, schema="pg_catalog"), self.password)
                    client = MediaSession()
                    try:
                        client.verify_origin()
                        client.login(db, self.password)
                        self.assertTrue(client.verified)
                        self.assert_native_commit_visible_in_web_stream(client)
                        uid = self.admin.execute("SELECT id::text FROM prestations WHERE photo_1 IS NOT NULL AND "
                                                 "photo_1 IN (SELECT storage_key FROM photos) LIMIT 1").fetchone()[0]
                        preview = client.preview(uid, 1)
                        self.assertTrue(preview.startswith(b"\xff\xd8\xff"))
                        # Le bouton d’aperçu reste accessible au profil Consultation.
                        _, uri = self.connection("lecture")
                        uri.setDataSource(SCHEMA, "prestations_fiches", "", "", "id")
                        anchor = QgsVectorLayer(uri.uri(False), "Fiches", "postgres")
                        project = QgsProject.instance()
                        project.addMapLayer(anchor)
                        self.addCleanup(project.removeMapLayer, anchor.id())
                        session = SessionData(project)
                        self.addCleanup(session.close)
                        session.connection()
                        session._media = client
                        form = CreationDialog(self.iface, self.iface.mainWindow(), mode="view", session=session)
                        self.addCleanup(form.deleteLater)
                        form.load_existing(session.connection(), uid)
                        self.assertTrue(form.photosGroup.isEnabled())
                        form._view_photo(0)
                        self.assertFalse(form.photo1Preview.pixmap().isNull(), form.statusLabel.text())
                        record = next(item for item in prepare_rows(db.executeSql(
                            build_report_query({}, db, include_geometry=True))) if item["id"] == uid)
                        evidence = os.environ.get("GEMAPI_QGIS_PDF_PHOTOS")
                        photo_dir = Path(self.folder.name) / "preview"
                        photo_dir.mkdir()
                        record["photo_1"] = "0"*32 + ".jpg"
                        (photo_dir / record["photo_1"]).write_bytes(preview)
                        with patch.dict(os.environ, {"GEMAPI_PDF_PHOTOS": str(photo_dir)}):
                            slot = photo_slots(record)[0]
                            self.assertEqual(slot[0], "available")
                            width, height = slot[4]
                            report = Path(self.folder.name) / "rapport-photos.pdf"
                            export_detailed_report([record], report, map_background="sans")
                            contents = subprocess.check_output(["pdfimages", "-list", str(report)], text=True)
                            self.assertRegex(contents, rf"(?m)^\s*1\s+\d+\s+image\s+{width}\s+{height}\s+")
                            if evidence:
                                Path(evidence).write_bytes(report.read_bytes())

                        visit = self.admin.execute("SELECT id::text FROM photos ORDER BY id LIMIT 1").fetchone()[0]
                        self.assertTrue(client.visit_preview(visit).startswith(b"\xff\xd8\xff"))
                        with self.assertRaisesRegex(MediaError, "404"):
                            client.preview("00000000-0000-0000-0000-000000000001", 2)
                        self.admin.execute("REVOKE milieux_consultation FROM lecture")
                        try:
                            with self.assertRaisesRegex(MediaError, "403"):
                                client.preview(uid, 1)
                        finally:
                            self.admin.execute("GRANT milieux_consultation TO lecture")
                    finally:
                        client.close()
                    with patch.dict(os.environ, {"SSL_CERT_FILE": ""}):
                        with self.assertRaises(MediaError):
                            MediaSession().verify_origin()
                finally:
                    server.should_exit = True
                    thread.join(15)
                    self.assertFalse(thread.is_alive())
        for address in ("http://127.0.0.1", "https://a@b", "https://host/project", "file:///tmp/"):
            with patch.dict(os.environ, {"GEMAPI_WEB_ORIGIN": address}), self.assertRaises(MediaError):
                configured_origin()
        self.assertIsNone(resolve_photo(str(cert)))
        env = worker_environment("/usr", "/usr/bin/python3", environment={"PGPASSWORD":"fixture",
                   "MISTRAL_API_KEY":"fixture","GEMAPI_WEB_ORIGIN":"https://example.invalid","LANG":"fr_FR"})
        self.assertNotIn("PGPASSWORD", env)
        self.assertNotIn("MISTRAL_API_KEY", env)
        self.assertNotIn("GEMAPI_WEB_ORIGIN", env)


if __name__ == "__main__":
    unittest.main(verbosity=2)
