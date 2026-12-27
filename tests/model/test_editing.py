"""Écritures via HTTP sur un cluster local jetable et conflits avec un second client SQL."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import csv
import io
import sqlite3
from time import monotonic, sleep
import unittest
from uuid import uuid4

from psycopg import sql

from gemapi_webapp.editing import FIELDS, path
from gemapi_webapp.map_reads import LAND, PARENTS
from test_map_consultation import DisposableDemo


class EditingTest(DisposableDemo, unittest.TestCase):
    def identifier(self, key):
        return str(
            self.admin.execute(
                sql.SQL("SELECT id FROM {} ORDER BY id LIMIT 1").format(sql.Identifier(key))
            ).fetchone()[0]
        )

    def template(self, c, key, identifier=None):
        res = c.get(f"/api/edition/{key}/formulaire", params={"id": identifier or self.identifier(key)})
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["objet"]

    def save(self, c, key, fields, state=None, expect=None, **extra):
        url = path(key)
        headers = {}
        if key == "troncons_virtuels":
            parent = self.template(c, "digues", fields.get("digue_id") or state["champs"]["digue_id"])
            extra.update(revision_trace=parent["revision"], revision_troncons=parent["decoupage"]["revision"])
            if not state:
                extra["creation_id"] = str(uuid4())
        if key == "troncons_virtuels" or "revalider_decoupage" in extra or (
                state and fields.keys() & PARENTS.get(key, {}).keys()):
            headers["Operation-Id"] = str(uuid4())
        if state:
            url += "/" + state["id"]
            headers["If-Match"] = '"' + state["revision"] + '"'
        res = c.request("PUT" if state else "POST", url, headers=headers, json={"champs": fields, "contexte": "bureau", **extra})
        self.assertEqual(res.status_code, expect or (200 if state else 201), (key, res.text))
        self.assertEqual(res.headers["cache-control"], "private, no-store")
        return res.json()

    def test_composite_creation_receipt_rollback_and_permissions(self):
        def command(geometry=None):
            parent, observation, *photos = [str(uuid4()) for _ in range(4)]
            return {"creation_id":parent,"contexte":"terrain",
                    "champs":{"designation":"Création composite témoin","digue_id":self.identifier("digues"),
                              "date_debut":"2026-01-01","geometry":geometry},
                    "observation_initiale":{"creation_id":observation,"champs":{
                        "date_observation":"2026-01-02","commentaire":"Constat initial","urgence_id":"RefUrgence:99"}},
                    "photographies":[{"creation_id":uid,"champs":{"designation":"Vue témoin"}} for uid in photos]}

        def absent(body):
            for family, ids in (("desordres",[body["creation_id"]]),
                                ("observations",[body["observation_initiale"]["creation_id"]]),
                                ("photos",[p["creation_id"] for p in body["photographies"]])):
                self.assertEqual(self.admin.execute(sql.SQL("SELECT count(*) FROM {} WHERE id::text=ANY(%s)")
                                 .format(sql.Identifier(family)),(ids,)).fetchone()[0],0)

        for user in ("lecture","prestation"):
            body = command()
            with self.login(user) as client:
                self.assertEqual(client.post(path("desordres"),json=body,headers={"Operation-Id":str(uuid4())}).status_code,403)
            absent(body)

        with self.login("patrimoine") as client:
            rights = client.get("/api/edition/capacites").json()
            self.assertEqual(len(rights["observations"]["rattachements"]),14)
            for invalid in ("observation","photo","rattachement"):
                body = command()
                if invalid == "observation":
                    body["observation_initiale"]["champs"]["date_observation"] = "2025-12-31"
                elif invalid == "photo":
                    body["photographies"][-1]["champs"]["date_photo"] = "10000-01-01"
                else:
                    body["photographies"][-1]["champs"]["prestation_id"] = self.identifier("prestations")
                refused = client.post(path("desordres"),json=body,headers={"Operation-Id":str(uuid4())})
                self.assertEqual(refused.status_code,422,refused.text)
                absent(body)

            body = command()
            self.admin.execute("REVOKE INSERT ON photos FROM milieux_prestations")
            try:
                self.assertEqual(client.post(path("desordres"),json=body,headers={"Operation-Id":str(uuid4())}).status_code,403)
                absent(body)
            finally:
                self.admin.execute("GRANT INSERT ON photos TO milieux_prestations")

            for geometry in (None,{"type":"Point","coordinates":[4.8,45.6]}):
                body = command(geometry)
                headers = {"Operation-Id":str(uuid4())}
                response = client.post(path("desordres"),json=body,headers=headers)
                self.assertEqual(response.status_code,201,response.text)
                receipt = response.json()
                self.assertEqual(client.post(path("desordres"),json=body,headers=headers).json(),receipt)
                self.assertEqual(receipt["id"],body["creation_id"])
                self.assertEqual(receipt["champs"]["valid"],False)
                self.assertEqual(receipt["champs"]["geometry"] is None,geometry is None)
                obs = receipt["enfants"][body["observation_initiale"]["creation_id"]]
                self.assertEqual(obs["champs"]["desordre_id"],receipt["id"])
                self.assertEqual(obs["champs"]["valid"],False)
                self.assertEqual(len(obs["photos"]),2)
                for photo in obs["photos"]:
                    self.assertEqual(photo["champs"]["observation_id"],obs["id"])
                    self.assertFalse(photo["reference_fichier"])
                    self.assertFalse(photo["champs"]["valid"])
                body["champs"]["designation"] = "Intention modifiée"
                self.assertEqual(client.post(path("desordres"),json=body,headers=headers).status_code,409)

        with self.login("prestation") as client:
            champs = self.template(client,"prestations")["champs"]
            champs = {k:v for k,v in champs.items() if k not in PARENTS["prestations"]}
            champs.update(geom={"type":"Point","coordinates":[4.8,45.6]},digue_id=self.identifier("digues"))
            body = {"creation_id":str(uuid4()),"contexte":"bureau","champs":champs,
                    "photographies":[{"creation_id":str(uuid4()),"champs":{"designation":"Prestation photographiée"}}]}
            response = client.post(path("prestations"),json=body,headers={"Operation-Id":str(uuid4())})
            self.assertEqual(response.status_code,201,response.text)
            self.assertEqual(response.json()["photos"][0]["champs"]["prestation_id"],body["creation_id"])

    def test_storage_and_observation_fields(self):
        digue = self.identifier("digues")
        with self.login("patrimoine") as client:
            query = client.get("/api/edition/observations/formulaire")
            self.assertEqual(query.status_code, 200, query.text)
            urgence = next(f for f in query.json()["champs"] if f["name"] == "urgence_id")
            self.assertEqual((urgence["required"], urgence["default"], urgence["default_label"]),
                             (True, "RefUrgence:99", "Indéfini"))
            values = {"digue_id": digue, "date_observation": "2027-01-01"}
            self.save(client, "observations", {**values, "urgence_id": None}, expect=422)
            first = self.save(client, "observations", values)
            self.assertEqual(first["champs"]["urgence_id"], "RefUrgence:99")
            self.save(client, "observations", {**values, "urgence_id": "RefUrgence:3"}, expect=422)
            values = {"desordre_id": self.identifier("desordres"), "date_observation": "2027-01-01"}
            second = self.save(client, "observations", {**values, "urgence_id": "RefUrgence:3"})
            edited = self.save(client, "observations", {"designation": "Urgence conservée"}, second)
            self.assertEqual(edited["champs"]["urgence_id"], "RefUrgence:3")
            ah = self.save(client, "ah", {"designation": "Surface de qualification", "categorie": "ZEC", "date_debut":"2024-01-01"})
            path = "/api/amenagements-hydrauliques/" + ah["id"]
            detail = client.get(path).json()["champs"]
            self.assertEqual(detail["categorie"], "ZEC")
            self.assertEqual([detail["surface_" + unit] for unit in ("m2", "ha", "km2")], [0, 0, 0])
            storage = self.template(client, "ah_stockage")
            champs = {**storage["champs"], "ah_id": ah["id"]}
            self.assertFalse({"categorie", "surface_m2", "surface_ha", "surface_km2"} & champs.keys())
            self.save(client, "ah_stockage", {**champs, "surface_ha": 1}, expect=422)
            zone = self.save(client, "ah_stockage", champs)
            values = client.get(path).json()["champs"]
            self.assertGreater(values["surface_m2"], 0)
            self.assertAlmostEqual(values["surface_m2"] / 10000, values["surface_ha"])
            self.assertAlmostEqual(values["surface_m2"] / 1000000, values["surface_km2"])
            view = client.post("/api/data/view-query", json={"root": "ah", "selected_ids": [ah["id"]],
                "fields": [{"table": "ah", "field": name} for name in ("categorie", "surface_ha")]})
            self.assertEqual(view.status_code, 200, view.text)
            self.assertEqual(view.json()["rows"][0]["values"], ["ZEC", values["surface_ha"]])
            deleted = client.delete("/api/edition/ah_stockage/" + zone["id"],
                                    headers={"If-Match": '"' + zone["revision"] + '"'})
            self.assertEqual(deleted.status_code, 200, deleted.text)
            self.assertEqual(client.get(path).json()["champs"]["surface_m2"], 0)

    def test_localisation_relative_et_changement_de_parent(self):
        with self.login("patrimoine") as client:
            source = self.template(client, "prestations")["champs"]
            fields = {k: v for k, v in source.items() if k not in {*PARENTS["prestations"], "cote_id", "position_id", "rive_id"}}
            fields["cours_eau_id"] = self.identifier("cours_eau")
            defaults = self.save(client, "prestations", fields)
            self.assertEqual([defaults["champs"][k] for k in ("cote_id", "position_id", "rive_id")],
                             ["RefCote:99", "RefPosition:99", "RefRive:99"])
            for field, invalid, status in (("cote_id", None, 422), ("position_id", "RefPosition:absente", 409)):
                self.save(client, "prestations", {field: invalid}, defaults, expect=status)
            located = self.save(client, "prestations", {"cote_id": "RefCote:1", "position_id": "RefPosition:8",
                                                        "rive_id": "RefRive:2"}, defaults)
            reparent = {"cours_eau_id": None, "digue_id": self.identifier("digues")}
            self.save(client, "prestations", reparent, defaults, expect=409)
            self.save(client, "prestations", {**reparent, "rive_id": "RefRive:2"}, located, expect=422)
            moved = self.save(client, "prestations", reparent, located)
            self.assertEqual(moved["capture_le"], located["capture_le"])
            self.assertEqual(moved["champs"]["geom"], located["champs"]["geom"])
            detail = client.get(path("prestations") + "/" + moved["id"]).json()["champs"]
            self.assertEqual([detail[key] for key in ("cote", "position", "rive")], ["Côté eau", "Crête", "Indéfini"])
            view = client.post("/api/data/view-query", json={"root": "prestations", "selected_ids": [moved["id"]],
                "fields": [{"table": "prestations", "field": field} for field in ("cote", "position", "rive")]})
            self.assertEqual(view.status_code, 200, view.text)
            self.assertEqual(view.json()["rows"][0]["values"], ["Côté eau", "Crête", "Indéfini"])
            for family in ("ouvrages_particuliers", "equipements_mesure"):
                template = self.template(client, family)["champs"]
                for name in PARENTS[family]:
                    template[name] = None
                self.save(client, family, template, expect=422)
                for name, parent in list(PARENTS[family].items())[:2]:
                    template[name] = self.identifier(parent)
                self.save(client, family, template, expect=422)

    def test_transfert_huit_familles_sous_revision(self):
        families = {"parties_physiques", "structures_constitutives", "cheminements", "vegetation",
                    "ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure","reseaux_equipements"}
        def history():
            # Inclure les rattachements, dates, révisions et captures de tout le suivi,
            # y compris les descendants absents de la première page de relations.
            return self.admin.execute("""
                SELECT (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM prestations_objets l),
                       (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM prestations p),
                       (SELECT array_agg(ST_AsEWKB(geom) ORDER BY id) FROM prestations),
                       (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM desordres d),
                       (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM observations o),
                       (SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM photos f)
            """).fetchone()

        initial_history = history()
        with self.login("patrimoine") as client:
            rights = client.get("/api/edition/capacites").json()
            self.assertEqual({key for key, row in rights.items() if row.get("transfert")}, families)
            for family in sorted(families):
                with self.subTest(family=family):
                    state = self.template(client, family)
                    parents = {key: state["champs"][key] for key in PARENTS[family]}
                    original = next(key for key, value in parents.items() if value)
                    other = next(key for key in parents if key != original)
                    proposal = dict.fromkeys(parents)
                    proposal[other] = self.identifier(PARENTS[family][other])

                    def fingerprint():
                        return self.admin.execute(sql.SQL("""
                            SELECT to_jsonb(t) - %s::text[], ST_AsEWKB(geometry)
                            FROM {} t WHERE id=%s
                        """).format(sql.Identifier(family)), (list(parents) + [
                            "version", "date_modification", "modifie_par"], state["id"])).fetchone()

                    before = fingerprint()
                    self.save(client, family, dict.fromkeys(parents), state, expect=422)
                    moved = self.save(client, family, proposal, state)
                    self.assertEqual(moved["id"], state["id"])
                    self.assertEqual({key: moved["champs"][key] for key in parents}, proposal)
                    self.assertEqual(fingerprint(), before)
                    self.assertEqual(history(), initial_history)
                    self.save(client, family, parents, state, expect=409)
                    self.save(client, family, parents, moved)
                    self.assertEqual(fingerprint(), before)
        self.assertEqual(history(), initial_history)
        for profile in ("lecture", "prestation"):
            with self.login(profile) as client:
                self.assertFalse(any(row.get("transfert") for row in client.get("/api/edition/capacites").json().values()))
                self.save(client, family, proposal, state, expect=403)

    def test_designation_section_obligatoire_et_longueur_generee(self):
        with self.login("patrimoine") as client:
            source = self.template(client, "ah_sections")["champs"]
            self.save(client, "ah_sections", {**source, "designation": None}, expect=422)
            section = self.save(client, "ah_sections", source)
            identifier = section["id"]
            for name in (source["designation"], "Section du seuil"):
                if name != source["designation"]:
                    section = self.save(client, "ah_sections", {"designation": name}, section)
                label = name
                response = client.get("/api/consultation/ah_sections/" + identifier)
                self.assertEqual(response.status_code, 200, response.text)
                detail = response.json()
                self.assertEqual(detail["libelle"], label)
                self.assertEqual(detail["champs"]["designation"], name)
                self.assertGreater(detail["champs"]["longueur_m"], 0)
                self.assertNotIn("longueur_m", section["champs"])
                option = client.get("/api/edition/prestations/options/ah_section_id", params={"id": identifier}).json()
                self.assertEqual(option["items"][0]["label"], label)
                view = client.post("/api/data/view-query", json={"root": "ah_sections", "selected_ids": [identifier],
                    "fields": [{"table": "ah_sections", "field": field} for field in ("designation", "longueur_m")]})
                self.assertEqual(view.status_code, 200, view.text)
                self.assertEqual(view.json()["rows"][0]["values"], [label, detail["champs"]["longueur_m"]])
            self.save(client, "ah_sections", {"longueur_m": 5}, section, expect=422)

    def test_prestation_quantites_historiques_et_precision(self):
        identifier, digue, original = self.admin.execute(
            "SELECT id,digue_id,quantite FROM prestations WHERE digue_id IS NOT NULL ORDER BY id LIMIT 1"
        ).fetchone()
        identifier = str(identifier)
        exact = "123456789012345678.123456789"
        view = {"root":"prestations", "fields":[{"table":"prestations", "field":"quantite"}],
                "selected_ids":[identifier]}
        try:
            with self.login("patrimoine") as client:
                for raw, expected in (("NaN","NaN"), ("Infinity","Infinity"), ("-Infinity","-Infinity"),
                                      (exact,exact), ("0.1",0.1), ("12.50",12.5), ("9",9)):
                    with self.subTest(raw=raw):
                        self.admin.execute("UPDATE prestations SET quantite=%s WHERE id=%s", (raw,identifier))
                        state = self.template(client, "prestations", identifier)
                        self.assertEqual(state["champs"]["quantite"], expected)
                        self.assertEqual(client.get("/api/prestations/" + identifier).json()["champs"]["quantite"], expected)
                        layer = client.get("/api/prestations").json()["features"]
                        self.assertEqual(next(f for f in layer if f["id"] == identifier)["properties"]["quantite"], expected)
                        row, = client.post("/api/data/view-query", json=view).json()["rows"]
                        self.assertEqual(row["values"], [expected])
                        self.assertEqual(row["entities"][0]["attributes"]["quantite"], expected)
                        csv_data = client.post("/api/data/export-csv", json=view)
                        self.assertEqual(list(csv.reader(io.StringIO(csv_data.text), delimiter=";"))[-1],
                                         [identifier, raw])
                        if raw in ("-Infinity", exact):
                            gpkg = client.post("/api/data/export-gpkg", json=view)
                            self.assertEqual(gpkg.status_code, 200)
                            with closing(sqlite3.connect(":memory:")) as contents:
                                contents.deserialize(gpkg.content)
                                self.assertIn(raw, contents.execute("SELECT * FROM vue_resultats").fetchone())
                        if raw in ("NaN","Infinity","-Infinity"):
                            balance = client.get(f"/api/base/digues/{digue}/bilan-troncons-virtuels").json()
                            self.assertTrue(any(x.startswith(raw + " ") for x in balance["quantites_non_finies"]))
                            # Une édition explicite peut conserver la valeur historique strictement identique.
                            saved = self.save(client,"prestations",{"quantite":raw},state)
                            self.assertEqual(saved["champs"]["quantite"],raw)

                state = self.template(client, "prestations", identifier)
                for raw in ("NaN","Infinity","-Infinity"):
                    error = self.save(client,"prestations",{"quantite":raw},state,expect=422)
                    self.assertIn("nombre fini",error["detail"])
                    error = self.save(client,"prestations",{"quantite":raw},expect=422,creation_id=str(uuid4()))
                    self.assertIn("nombre fini",error["detail"])
                saved = self.save(client,"prestations",{"quantite":exact.replace(".",",")},state)
                self.assertEqual(saved["champs"]["quantite"],exact)
                saved = self.save(client,"prestations",{"quantite":None},saved)
                self.assertIsNone(saved["champs"]["quantite"])
                response = client.put("/api/prestations/" + identifier,
                    headers={"Content-Type":"application/json", "If-Match":'"' + saved["revision"] + '"'},
                    content='{"champs":{"quantite":' + exact + '}}')
                self.assertEqual(response.status_code,200)
                self.assertEqual(response.json()["champs"]["quantite"],exact)
        finally:
            self.admin.execute("UPDATE prestations SET quantite=%s WHERE id=%s", (original,identifier))

    def test_all_families_create_update_under_real_identity(self):
        with self.login("patrimoine") as c:
            for key in FIELDS:
                with self.subTest(key=key):
                    old = self.template(c, key)
                    values = old["champs"].copy()
                    if key == "ah_stockage":
                        values["ah_id"] = self.save(c, "ah", {"designation": "AH stockage test", "date_debut":"2024-01-01"})["id"]
                    if key == "troncons_virtuels":
                        digue = self.save(c, "digues", self.template(c, "digues")["champs"])
                        values.pop("fin_m")
                        values.update(digue_id=digue["id"], debut_m=0)
                    created = self.save(c, key, values)
                    if key == "troncons_virtuels":
                        self.save(c,key,{"fin_m":2},created,expect=422)
                        edit = {"designation": "Tronçon de test"}
                    else:
                        name = next(k for k in ("commentaire", "nom", "designation", "description", "libelle")
                                    if k in values)
                        edit = {name: "Qualification web"}
                    result = self.save(c, key, edit, created)
                    self.assertNotEqual(result["revision"], created["revision"])
                    self.assertEqual(result["auteur"], "patrimoine")
                    self.assertEqual(self.template(c, key, result["id"])["revision"], result["revision"])
                    if key == "digues":
                        response = c.delete(path(key)+"/"+result["id"],
                                            headers={"If-Match":'"'+result["revision"]+'"'})
                        self.assertEqual(response.status_code,200,response.text)

    def test_reprise_serialisable_refuse_le_parent_modifie(self):
        with self.login("patrimoine") as client, ThreadPoolExecutor(1) as pool:
            target = self.template(client, "desordres")
            observation = self.identifier("observations")
            created, operation = str(uuid4()), str(uuid4())
            scope = client.get("/api/terrain/identite").json()["proprietaire"]
            payload = {"creation_id": created, "champs": {"date_observation": "2026-03-01",
                       "desordre_id": target["id"]}, "references": {
                       "desordre_id": {target["id"]: target["revision"]}}}
            with self.admin.transaction():
                # Immobiliser la première tentative au verrou chronologique du parent,
                # après la lecture des preuves, dans l'ordre des verrous du modèle.
                self.admin.execute("SELECT id FROM desordres WHERE id=%s FOR NO KEY UPDATE",(target["id"],))
                pending = pool.submit(client.post, path("observations"), json=payload,
                                      headers={"X-Gemapi-Terrain": scope, "Operation-Id": operation})
                until = monotonic() + 30
                while monotonic() < until:
                    self.admin.execute("SELECT pg_stat_clear_snapshot()")
                    blocked = self.admin.execute("""SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                        WHERE usename='patrimoine' AND pg_backend_pid()=ANY(pg_blocking_pids(pid)))""").fetchone()[0]
                    if blocked:
                        break
                    sleep(.05)
                self.assertTrue(blocked)
                # La fiche parent a changé ET le compteur des observations a avancé.
                # Le premier INSERT reçoit effectivement 40001 au réveil.
                self.admin.execute("UPDATE desordres SET designation='Révisé au bureau' WHERE id=%s", (target["id"],))
                self.admin.execute("UPDATE observations SET designation='Autre intervention' WHERE id=%s", (observation,))
            result = pending.result(timeout=30)
            self.assertEqual(result.status_code, 409, result.text)
            self.assertIn("depuis la préparation", result.text)
            self.assertEqual(self.admin.execute("SELECT count(*) FROM observations WHERE id=%s", (created,)).fetchone()[0], 0)
            self.assertEqual(self.admin.execute("SELECT count(*) FROM web_recus WHERE operation=%s", (operation,)).fetchone()[0], 0)

    def test_permissions_revocation_csrf_native_conflict_rollback(self):
        for user, allowed in (("lecture", False), ("prestation", False), ("patrimoine", True)):
            with self.login(user) as c:
                caps = c.get("/api/edition/capacites").json()
                self.assertEqual(caps["systemes"]["edition"], allowed)
                self.assertEqual(caps["prestations"]["edition"], user != "lecture")
                state = self.template(c, "systemes")
                if not allowed:
                    self.save(c, "systemes", {"designation": "interdit"}, state, expect=403)
                    continue
                self.admin.execute(
                    "UPDATE systemes SET commentaire='édition concurrente QGIS' WHERE id=%s", (state["id"],)
                )
                self.save(c, "systemes", {"designation": "obsolète"}, state, expect=409)
                fresh = self.template(c, "systemes", state["id"])
                self.save(c, "systemes", {"designation": None}, fresh, expect=422)
                self.assertEqual(self.template(c, "systemes", state["id"])["revision"], fresh["revision"])
                for bad in (
                    {"Origin": "http://ailleurs.invalid"},
                    {"X-Gemapi-CSRF": "0"},
                    {"X-Gemapi-Context": "autre"},
                ):
                    resp = c.put(
                        path("systemes") + "/" + state["id"],
                        json={"champs": {"designation": "test"}},
                        headers=bad,
                    )
                    self.assertIn(resp.status_code, (403, 409))
                self.admin.execute("REVOKE milieux_patrimoine FROM patrimoine")
                self.admin.execute("GRANT milieux_consultation TO patrimoine")
                try:
                    self.save(c, "systemes", {"designation": "révoqué"}, fresh, expect=403)
                finally:
                    self.admin.execute("GRANT milieux_patrimoine TO patrimoine")
                    self.admin.execute("REVOKE milieux_consultation FROM patrimoine")

    def test_targets_geometries_and_archiving(self):
        with self.login("patrimoine") as c:
            point = {"type": "Point", "coordinates": [2.5, 50.2]}
            for key in ("parties_physiques", "structures_constitutives", "vegetation", "cheminements", "prestations", "observations"):
                values = self.template(c, key)["champs"]
                values.update({col: None for col in PARENTS[key]})
                if key == "prestations":
                    values.update(position_id="RefPosition:99", rive_id="RefRive:99", quantite="12.34", unite="t")
                for col, parent in PARENTS[key].items():
                    with self.subTest(family=key, parent=parent):
                        fields = dict(values)
                        fields[col] = self.identifier(parent)
                        if key == "observations" and parent == "desordres":
                            fields["date_observation"] = "2099-01-01"
                        if key == "observations" and parent != "desordres":
                            fields["urgence_id"] = "RefUrgence:99"
                        if key == "prestations":
                            fields["geom"] = (
                                {"type": "MultiPoint", "coordinates": [point["coordinates"]]}
                                if col == "milieu_naturel_id"
                                else point
                            )
                        result = self.save(c, key, fields)
                        self.assertEqual(result["champs"][col], fields[col])
                self.save(c, key, values, expect=422)
            self.save(c, "desordres", {"designation": "Sans parent"}, expect=422)
            target_eq = self.identifier("equipements_mesure")
            self.save(c, "desordres", {"equipement_mesure_id": target_eq}, expect=422)
            state = self.save(c, "desordres", {"equipement_mesure_id": target_eq, "geometry": point, "date_debut":"2024-01-01"})
            self.assertEqual(state["champs"]["geometry"]["type"], "Point")
            target = self.identifier("ouvrages_particuliers")
            state = self.save(c, "desordres", {"equipement_mesure_id": None, "ouvrage_particulier_id": target}, state)
            self.assertEqual(state["champs"]["ouvrage_particulier_id"], target)
            self.save(
                c,
                "digues",
                {"designation": "sans tracé", "systeme_endiguement_id": self.identifier("systemes")},
                expect=422,
            )
            self.save(c, "photos", {"designation": "sans parent"}, expect=422)
            self.assertEqual(
                self.admin.execute("SELECT count(*) FROM digues WHERE designation='sans tracé'").fetchone()[0], 0
            )

    def test_deletes_and_prestation_profile(self):
        with self.login("prestation") as c:
            base = self.template(c, "prestations")["champs"]
            tick = monotonic()
            created = self.save(c, "prestations", base)
            print(f"Prestation HTTP CREATE {(monotonic()-tick)*1000:.0f} ms")
            self.assertEqual(created["auteur"], "prestation")
            uuid = created["id"]
            self.assertEqual(c.delete(path("prestations") + "/" + uuid).status_code, 428)
            self.assertEqual(
                c.delete(
                    path("prestations") + "/" + uuid, headers={"If-Match": '"périmé"'.replace("é", "e")}
                ).status_code,
                409,
            )
            self.assertEqual(
                c.delete(
                    path("prestations") + "/" + uuid, headers={"If-Match": '"' + created["revision"] + '"'}
                ).status_code,
                200,
            )
            self.assertEqual(
                self.admin.execute("SELECT count(*) FROM prestations WHERE id=%s", (uuid,)).fetchone()[0], 0
            )
        with self.login("patrimoine") as c:
            state = self.template(c, "digues")
            resp = c.delete(
                path("digues") + "/" + state["id"],
                headers={"If-Match": '"' + state["revision"] + '"'},
            )
            self.assertEqual(resp.status_code, 409, resp.text)

    def test_originals_interruption_revocation_and_multiple_prestation_photos(self):
        import hashlib
        import io
        import tempfile
        from pathlib import Path
        from unittest.mock import patch

        from PIL import Image
        from gemapi_webapp import edit_media

        with (
            tempfile.TemporaryDirectory(prefix="gemapi-photos-") as media,
            patch.dict("os.environ", {"MEDIA_ROOT": media}),
        ):
            stream = io.BytesIO()
            Image.new("RGB", (5, 6), "red").save(stream, format="PNG")
            data = stream.getvalue()
            hash_value = hashlib.sha256(data).hexdigest()

            def headers(s):
                return {
                    "Content-Type": "image/png",
                    "X-Content-Sha256": hash_value,
                    "If-Match": '"' + s["revision"] + '"',
                }

            with self.login("patrimoine") as c:
                observation = self.identifier("observations")
                s = self.save(
                    c, "photos", {"observation_id": observation, "designation": "Original de recette"}
                )
                obj = s["id"]
                url = f"/api/edition/photos/{obj}/medias/original"
                res = c.put(url, headers=headers(s), content=data[:-4])
                self.assertEqual(res.status_code, 422, res.text)
                self.assertFalse(list(Path(media).rglob("*.part")))
                self.assertEqual(c.get(f"/api/photos/{obj}/content").status_code, 404)
                with patch("gemapi_webapp.edit_media.os.link", side_effect=OSError):
                    self.assertEqual(c.put(url, headers=headers(s), content=data).status_code, 503)
                self.assertEqual(self.template(c, "photos", obj)["revision"], s["revision"])
                result = c.put(url, headers=headers(s), content=data)
                self.assertEqual(result.status_code, 200, result.text)
                self.assertEqual(c.get(f"/api/photos/{obj}/content").content, data)
                self.assertEqual(c.put(url, headers=headers(s), content=data).status_code, 409)
                self.assertEqual(len(list((Path(media) / "medias").rglob("*.*"))), 1)
                filename = next((Path(media) / "medias").rglob("*.*"))
                self.assertRegex(filename.name, edit_media.MANAGED)
                detached = c.delete(url, headers=headers(result.json()))
                self.assertEqual(detached.status_code, 200)
                self.assertEqual(c.get(f"/api/photos/{obj}/content").status_code, 404)
                self.assertEqual(filename.read_bytes(), data)
                from gemapi_webapp.inspect_photo_storage import inventory
                from test_map_consultation import SCHEMA

                self.assertEqual(
                    list(inventory(self.admin, SCHEMA, Path(media))),
                    [("à rapprocher", filename.relative_to(media).as_posix())],
                )
                self.assertEqual(
                    c.delete(path("photos") + "/" + obj, headers=headers(detached.json())).status_code, 200
                )
            with self.login("prestation") as c:
                p = self.save(c, "prestations", self.template(c, "prestations")["champs"])
                photos = []
                for order in (2, 1, 2):
                    state = self.save(c, "photos", {"prestation_id": p["id"], "date_photo": f"2026-01-0{3-order}"})
                    url = f"/api/edition/photos/{state['id']}/medias/original"
                    mutation = {**headers(state), "Operation-Id": str(uuid4())}
                    result = c.put(url, headers=mutation, content=data)
                    self.assertEqual(result.status_code, 200, result.text)
                    confirmed = result.json()
                    self.assertEqual(c.put(url, headers=mutation, content=data).json(), confirmed)
                    key = self.admin.execute("SELECT storage_key FROM photos WHERE id=%s", (state["id"],)).fetchone()[0]
                    self.assertTrue(key.startswith("medias/"))
                    confirmed["file_key"] = key
                    photos.append((order, confirmed["id"], confirmed))
                detail = self.template(c, "prestations", p["id"])
                self.assertEqual(detail["revision"], p["revision"])
                expected = [item[1] for item in sorted(photos)]
                self.assertEqual([photo["id"] for photo in detail["photos"]], expected)
                self.assertTrue(all(photo["reference_fichier"] for photo in detail["photos"]))
                links = c.get(f"/api/consultation/prestations/{p['id']}/relations").json()["items"]
                self.assertEqual([item["id"] for item in links if item["famille"] == "photos"], expected)
                page = c.get(f"/api/base/suivi/prestations/{p['id']}?photographies=true").json()
                self.assertEqual([item["id"] for item in page["items"]], expected)
                self.assertEqual(c.delete(path("prestations") + "/" + p["id"], headers=headers(p)).status_code,409)
                for _, ident, state in photos:
                    deletion = {**headers(state), "Operation-Id": str(uuid4())}
                    url = f"/api/edition/photos/{ident}"
                    deleted = c.delete(url, headers=deletion)
                    self.assertEqual(deleted.status_code,200,deleted.text)
                    self.assertEqual(deleted.json()["revision"],state["revision"])
                    self.assertEqual(c.delete(url, headers=deletion).json(),deleted.json())
                    self.assertEqual((Path(media) / state["file_key"]).read_bytes(), data)

    def test_recu_suppression_photo_apres_revocation_partielle(self):
        with self.login("patrimoine") as editor:
            identifier = str(uuid4())
            record = self.save(editor, "photos", {"observation_id": self.identifier("observations"),
                                                  "commentaire": "Photo de suivi sans original"}, creation_id=identifier)
            headers = {"If-Match": '"' + record["revision"] + '"', "Operation-Id": str(uuid4())}
            url = f"/api/edition/photos/{identifier}"
            self.admin.execute("REVOKE UPDATE ON observations FROM milieux_patrimoine")
            try:
                first = editor.delete(url, headers=headers)
            finally:
                self.admin.execute("GRANT UPDATE ON observations TO milieux_patrimoine")
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(editor.delete(url, headers=headers).json(), first.json())
            self.admin.execute("GRANT milieux_prestations TO patrimoine")
            self.admin.execute("REVOKE milieux_patrimoine FROM patrimoine")
            try:
                caps = editor.get("/api/edition/capacites").json()["photos"]
                self.assertEqual(caps["parents_par_operation"]["DELETE"], ["prestations"])
                self.assertEqual(editor.delete(url, headers=headers).status_code, 403)
            finally:
                self.admin.execute("GRANT milieux_patrimoine TO patrimoine")
                self.admin.execute("REVOKE milieux_prestations FROM patrimoine")
            self.assertEqual(editor.delete(url, headers=headers).json(), first.json())

    def test_heritage_et_changement_de_mode(self):
        with self.login("prestation") as client:
            form = client.get("/api/edition/prestations/formulaire").json()
            geom = next(field for field in form["champs"] if field["name"] == "geom")
            self.assertFalse(geom["required"])
            self.assertTrue(geom["heriter_parent"])
            fields = self.template(client, "prestations")["champs"]
            fields.update({fk:None for fk in PARENTS["prestations"]})
            fields.update(position_id="RefPosition:99", rive_id="RefRive:99")
            fields.pop("geom")
            digues = [str(row[0]) for row in self.admin.execute("SELECT id FROM digues ORDER BY id LIMIT 2")]
            fields["digue_id"] = digues[0]
            old = self.save(client, "prestations", fields, heriter_parent=True)
            self.assertEqual(old["mode_geometrique"], "PARENT")
            self.assertIsNone(old["capture_le"])
            modified = self.save(client, "prestations", {"description":"Attribut seul"}, old)
            for name in ("capture_le","origine_mesures"):
                self.assertEqual(modified[name],old[name])
            new = self.save(client,"prestations",{"digue_id":digues[1]}, modified)
            self.assertIsNone(new["capture_le"])
            self.assertEqual(new["geometry_effective"], self.template(client,"digues",digues[1])["champs"]["geom"])
            self.save(client, "prestations", {}, modified, heriter_parent=True, expect=409)
            refreshed = self.save(client, "prestations", {}, new, heriter_parent=True)
            drawn = self.save(client, "prestations", {"geom":{"type":"Point","coordinates":[4.7,45.6]}}, refreshed)
            self.assertEqual(drawn["origine_mesures"],"Prestation")
            moved = self.save(client, "prestations", {"digue_id":digues[0]}, drawn)
            self.assertEqual(moved["champs"]["geom"], drawn["champs"]["geom"])
            self.assertEqual(moved["capture_le"], drawn["capture_le"])
            # Le contrat 800 de liens fonctionnels a disparu.
            hydraulic = self.template(client,"ouvrages_hydrauliques")
            resp = client.put(path("ouvrages_hydrauliques")+"/"+hydraulic["id"],
                              json={"champs":{}, "liens":[]}, headers={"If-Match":'"'+hydraulic["revision"]+'"'})
            self.assertEqual(resp.status_code,422)

    def test_trace_et_decoupage_revalides_dans_la_meme_transaction(self):
        with self.login("patrimoine") as editor, self.login("patrimoine") as bureau:
            digue = self.save(editor, "digues", self.template(editor,"digues")["champs"])
            child = self.save(editor, "troncons_virtuels", {"digue_id":digue["id"], "designation":"Tronçon du port", "debut_m":0})
            first = self.template(editor,"digues",digue["id"])
            trace = {"type":"LineString","coordinates":[[4.73,45.61],[4.74,45.61]]}
            self.save(editor,"digues",{"geom":trace},first,expect=409)
            second = self.save(bureau,"troncons_virtuels",{"digue_id":digue["id"],"debut_m":6})
            self.save(editor,"digues",{"geom":trace},first,revalider_decoupage=first["decoupage"]["revision"],expect=409)
            fresh = self.template(editor,"digues",digue["id"])
            tiny = {"type":"LineString","coordinates":[[4.73,45.61],[4.73000001,45.61]]}
            self.save(editor,"digues",{"geom":tiny},fresh,revalider_decoupage=fresh["decoupage"]["revision"],expect=422)
            self.assertEqual(self.template(editor,"digues",digue["id"]),fresh)
            saved = self.save(editor,"digues",{"geom":trace},fresh,revalider_decoupage=fresh["decoupage"]["revision"])
            intervals = saved["decoupage"]["troncons"]
            self.assertEqual(intervals[0],{"id":child["id"],"designation":"Tronçon du port","debut_m":0,"fin_m":6,"longueur_m":6})
            self.assertEqual(intervals[1]["id"],second["id"])
            self.assertGreater(intervals[1]["fin_m"],6)
            self.assertNotEqual(saved["revision"],fresh["revision"])

    def test_creation_identity_racing_writer_and_invalid_coordinates(self):
        from concurrent.futures import ThreadPoolExecutor
        import time

        with self.login("patrimoine") as client:
            identifier = str(uuid4())
            values = {"designation": "Écriture concurrente", "date_debut":"2024-01-01"}
            created = self.save(client, "systemes", values, creation_id=identifier)
            self.assertEqual(created["id"], identifier)
            self.save(client, "systemes", values, creation_id=identifier, expect=409)
            self.save(client, "systemes", values, created, creation_id=str(uuid4()), expect=422)
            with ThreadPoolExecutor(max_workers=1) as pool:
                with self.admin.transaction():
                    self.admin.execute(
                        "UPDATE systemes SET designation='Second client SQL' WHERE id=%s", (identifier,)
                    )
                    future = pool.submit(self.save, client, "systemes", values, created, 409)
                    for _ in range(80):
                        if self.admin.execute(
                            """SELECT EXISTS(SELECT FROM pg_stat_activity
                            WHERE usename='patrimoine' AND wait_event_type='Lock')"""
                        ).fetchone()[0]:
                            break
                        self.admin.execute("SELECT pg_stat_clear_snapshot()")
                        time.sleep(0.025)
                    else:
                        self.fail("La session web n’a pas attendu le verrou du second client SQL.")
                future.result(timeout=10)
            self.assertEqual(
                self.template(client, "systemes", identifier)["champs"]["designation"], "Second client SQL"
            )
            for coords in ([], [181, 48], [2, 91], [2, 48, 0], ["2", 48]):
                with self.subTest(coordinates=coords):
                    self.save(
                        client,
                        "desordres",
                        {"geometry": {"type": "Point", "coordinates": coords}},
                        expect=422,
                    )

    def test_observation_geometrie_propre_et_heritee(self):
        digue = self.identifier("digues")
        with self.login("patrimoine") as client:
            values = {"digue_id":digue,"date_observation":"2027-01-01"}
            shape = {"type":"Point","coordinates":[4.83,45.74]}
            state = self.save(client,"observations",{**values,"geometry":shape})
            url = "/api/observations/"+state["id"]
            original = client.get(url).json()
            self.assertEqual(original["origine"],"propre")
            self.assertEqual(original["geometry"],original["geometry_propre"])
            state = self.save(client,"observations",{"commentaire":"Précision"},state)
            self.assertEqual(client.get(url).json()["geometry"],original["geometry"])
            self.assertIn(state["id"],[f["id"] for f in client.get("/api/observations").json()["features"]])
            state = self.save(client,"observations",{"geometry":None},state)
            inherited = client.get(url).json()
            self.assertEqual(inherited["origine"],"rattachement")
            self.assertIsNone(inherited["geometry_propre"])
            self.assertEqual(inherited["geometry"],client.get("/api/digues/"+digue).json()["geometry"])
            disorder = self.identifier("desordres")
            self.save(client,"observations",{"digue_id":None,"desordre_id":disorder,"geometry":shape},state,expect=422)
            self.save(client,"observations",{"digue_id":None,"desordre_id":disorder,
                                            "date_observation":"1900-01-01"},state,expect=422)
            self.save(client,"desordres",{"digue_id":digue,"geometry":shape},expect=422)
