"""Commandes 910 sous SCRAM, lecture indépendante des résultats PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from itertools import permutations
import unittest
from uuid import uuid4

from gemapi_webapp.composition import ASSOCIATED, COMPONENTS, PARENT, TARGET_KEYS
from gemapi_webapp.editing import path
from test_map_consultation import DisposableDemo


def uid():
    return str(uuid4())


def match(state):
    return {"If-Match": '"' + state["revision"] + '"'} if state else {}


class Operations(DisposableDemo, unittest.TestCase):
    def one(self, sql, *args):
        return self.admin.execute(sql, args).fetchone()[0]

    def setUp(self):
        self.parent = str(self.one("SELECT id FROM digues ORDER BY id LIMIT 1"))
        self.work = self.one("""SELECT jsonb_build_object('type_prestation_id',type_prestation_id,
            'prestataire_id',prestataire_id,'technicien_id',technicien_id,'statut_id',statut_id,
            'date_debut',date_debut,'date_fin',date_fin) FROM prestations ORDER BY id LIMIT 1""")
        self.work["digue_id"] = self.parent

    def check(self, response, status=200):
        self.assertEqual(response.status_code, status, response.text[:800])
        return response.json()

    def form(self, client, family, identifier):
        return self.check(client.get(f"/api/edition/{family}/formulaire?id={identifier}"))["objet"]

    def disorder(self, wkt="MULTIPOINT((1 1))"):
        return str(self.one("""INSERT INTO desordres(date_debut,digue_id,geometry,valid,commentaire)
                VALUES('2024-01-01',%s,ST_GeomFromText(%s,2154),true,'Description') RETURNING id""", self.parent, wkt))

    def preview(self, client, body, state=None, status=200):
        query = "?id=" + state["id"] if state else ""
        return self.check(client.post("/api/edition/prestations/previsualisation" + query,
                                      headers=match(state), json=body), status)

    def commit_work(self, client, body, state=None, *, plan=None, operation=None, status=None):
        token = plan or self.preview(client, body, state)["plan"]
        headers = {**match(state), "Operation-Id": operation or uid(), "If-Plan": token}
        url = "/api/prestations" + ("/" + state["id"] if state else "")
        result = client.request("PUT" if state else "POST", url, headers=headers, json=body)
        return self.check(result, status or (200 if state else 201))

    def compose(self, ids, state=None, mode=ASSOCIATED, changes=None, **delta):
        body = {"champs": changes or {}, "composition": {"origine": mode,
                "ajouts": [{"famille": "desordres", "objet": i, "contribue_emprise": True} for i in ids], **delta}}
        if state:
            body["composition"]["revision"] = state["associations"]["revision"]
        else:
            body.update(creation_id=uid(), champs={**self.work, **body["champs"]})
        return body

    def test_composition_capture_and_receipt(self):
        point = self.disorder()
        duplicate = self.disorder()
        with self.login("prestation") as c:
            body = self.compose([point], changes={"quantite": "27.50", "unite": "m"})
            plan = self.preview(c, body)
            self.assertEqual(plan["mesures"]["type_geometrie_postgis"], "ST_MultiPoint")
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM prestations WHERE id=%s)", body["creation_id"]))
            self.preview(c, {**body,"champs":{**body["champs"],"geom":plan["geometry_effective"]}}, status=422)
            params = dict(operation=uid(), plan=plan["plan"])
            saved = self.commit_work(c, body, **params)
            self.assertEqual(saved, self.commit_work(c, body, **params))
            self.commit_work(c, {**body, "contexte": "terrain"}, status=409, **params)
            self.assertEqual(saved["champs"]["quantite"], 27.5)
            self.assertIsNone(saved["mesures"]["longueur_m"])
            self.assertIsNone(saved["mesures"]["surface_m2"])
            initial = saved["associations"]["liens"][0]
            self.assertEqual(initial["cree_par"], "prestation")
            self.admin.execute("UPDATE desordres SET geometry=ST_Translate(geometry,1,1) WHERE id=%s", (point,))
            info = self.compose([duplicate], saved)
            info["composition"]["ajouts"][0]["contribue_emprise"] = False
            edited = self.commit_work(c, info, saved)
            self.assertEqual(saved["capture_le"], edited["capture_le"])
            self.assertIsNone(edited["champs"]["geom"])
            self.assertNotEqual(saved["geometry_effective"], edited["geometry_effective"])
            self.assertIn(initial, edited["associations"]["liens"])
            self.preview(c, info, saved, 409)
            other = next(r for r in edited["associations"]["liens"] if r != initial)
            swap = self.compose([], edited, roles={other["id"]: True, initial["id"]: False})
            changed = self.commit_work(c, swap, edited)
            self.assertIsNone(changed["capture_le"])
            self.assertEqual(changed["geometry_effective"], saved["geometry_effective"])
            self.assertIn({**other, "contribue_emprise": True}, changed["associations"]["liens"])
            self.preview(c, self.compose([], changed, retraits=[other["id"]]), changed, 422)
            refused = self.preview(c, self.compose([], changed, PARENT), changed, 422)
            self.assertEqual(refused["detail"], "Rôle contributif incompatible avec le mode PARENT")
            self.assertEqual(self.form(c, "prestations", saved["id"]), changed)
            final = self.commit_work(c, self.compose([], changed, PARENT, roles={other["id"]: False}), changed)
            self.assertEqual(final["mode_geometrique"], PARENT)
            self.assertIsNone(final["origine_mesures"])
            self.assertEqual(len(final["associations"]["liens"]), 2)
            self.assertIn(other, final["associations"]["liens"])

    def test_mixed_and_late_error(self):
        ids = [self.disorder(wkt) for wkt in ("POINT(1 1)", "POINT(1 1)", "LINESTRING(0 1,2 1)",
                "LINESTRING(1 1,3 1)", "POLYGON((0 0,2 0,2 2,0 2,0 0))", "POLYGON((1 0,3 0,3 2,1 2,1 0))")]
        with self.login("prestation") as c:
            body = self.compose(ids)
            plan = self.preview(c, body)
            self.admin.execute("UPDATE desordres SET designation='Autre' WHERE id=%s", (ids[0],))
            self.commit_work(c, body, plan=plan["plan"], status=409)
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM prestations WHERE id=%s)", body["creation_id"]))
            result = self.commit_work(c, body)
            self.assertEqual(result["geometry_effective"]["type"], "GeometryCollection")
            measures = result["mesures"]
            self.assertEqual((measures["nombre_points"], measures["longueur_m"], measures["surface_m2"]), (1, 3, 6))
            for subset, key, expected in ((ids[2:4], "longueur_m", 3), (ids[4:], "surface_m2", 6)):
                self.assertEqual(self.preview(c, self.compose(subset))["mesures"][key], expected)
            with self.login("lecture") as reader:
                self.preview(reader, body, status=403)
                self.check(reader.post("/api/prestations", json=body,
                                       headers={"If-Plan": plan["plan"], "Operation-Id": uid()}), 403)

    def test_terrain_composition_et_dependances(self):
        inside, outside = self.disorder(), self.disorder()
        other = self.one("SELECT id FROM digues WHERE id<>%s LIMIT 1", self.parent)
        self.admin.execute("UPDATE desordres SET digue_id=%s WHERE id=%s", (other,outside))
        with self.login("prestation") as c:
            initial = self.commit_work(c,self.compose([inside,outside]))
            choice = [{"famille":"digues","id":self.parent}]
            def prepared():
                manifest = self.check(c.post("/api/terrain/perimetre",json={"choix":choice}))
                page = self.check(c.post("/api/terrain/perimetre",json={"choix":choice,
                    "famille":"prestations","empreinte":manifest["empreinte"],"objets":[initial["id"]]}))
                return manifest,page["items"][0]
            manifest,state = prepared()
            self.assertEqual({link["objet"] for link in state["associations"]["liens"]},{inside,outside})
            self.assertNotIn(outside,[row["id"] for row in self.check(c.post("/api/terrain/perimetre",json={
                "choix":choice,"famille":"desordres","empreinte":manifest["empreinte"],"objets":[outside]}))["items"]])
            def terrain(body,state,status=200,operation=None):
                body["composition"]["preuves"] = state["associations"]["sources"]
                return self.check(c.put("/api/prestations/"+initial["id"],json=body,headers={**match(state),
                    "Operation-Id":operation or uid(),"X-Gemapi-Terrain":manifest["identite"]["proprietaire"]}),status)
            link = next(l for l in state["associations"]["liens"] if l["objet"]==inside)
            body = self.compose([],state,roles={link["id"]:False})
            self.admin.execute("UPDATE desordres SET geometry=ST_Translate(geometry,1,1) WHERE id=%s",(outside,))
            terrain(body,state,409)
            refreshed,state = prepared()
            self.assertNotEqual(refreshed["empreinte"],manifest["empreinte"])
            body = self.compose([],state,roles={link["id"]:False})
            operation = uid()
            result = terrain(body,state,operation=operation)
            self.assertEqual(result,terrain(body,state,operation=operation))
            self.assertEqual(len(result["associations"]["liens"]),2)
            self.assertEqual(next(l for l in result["associations"]["liens"] if l["objet"]==inside),{**link,"contribue_emprise":False})
            _,state = prepared()
            last = next(l for l in state["associations"]["liens"] if l["contribue_emprise"])
            terrain(self.compose([],state,roles={last["id"]:False}),state,422)
            terrain(self.compose([],state,PARENT),state,422)
            final = terrain(self.compose([],state,PARENT,roles={last["id"]:False}),state)
            self.assertEqual(final["mode_geometrique"],PARENT)
            self.assertEqual({l["id"] for l in final["associations"]["liens"]},{l["id"] for l in state["associations"]["liens"]})

    def test_terrain_heritage_et_copie_source(self):
        parent = self.one("""INSERT INTO digues(designation,systeme_endiguement_id,date_debut,geom)
            SELECT 'Digue terrain',systeme_endiguement_id,date_debut,geom FROM digues LIMIT 1 RETURNING id""")
        disorder = str(self.one("INSERT INTO desordres(digue_id,date_debut) VALUES(%s,'2024-01-01') RETURNING id",parent))
        with self.login("patrimoine") as c:
            old = self.form(c,"desordres",disorder)
            scope = self.check(c.get("/api/terrain/identite"))["proprietaire"]
            def mutate(state,body,status=200):
                return self.check(c.put("/api/desordres/"+disorder,json=body,headers={**match(state),
                    "Operation-Id":uid(),"X-Gemapi-Terrain":scope}),status)
            self.admin.execute("UPDATE digues SET geom=ST_Translate(geom,1,0) WHERE id=%s",(parent,))
            edited = mutate(old,{"champs":{"commentaire":"Terrain"},"contexte":"terrain"})
            self.assertIsNone(edited["champs"]["geometry"])
            self.assertNotEqual(edited["geometry_effective"],old["geometry_effective"])
            copy = {"champs":{"geometry":old["geometry_effective"]},"source_geometrique":{
                "famille":"desordres","id":disorder,"geometry":old["geometry_effective"]}}
            mutate(edited,copy,409)
            self.assertIsNone(self.form(c,"desordres",disorder)["champs"]["geometry"])
            copy["champs"]["geometry"] = copy["source_geometrique"]["geometry"] = edited["geometry_effective"]
            copied = mutate(edited,copy)["champs"]["geometry"]
            self.assertEqual(copied["type"],edited["geometry_effective"]["type"])
            self.assertTrue(self.one("""SELECT ST_AsEWKB(d.geometry)=ST_AsEWKB(g.geom)
                FROM desordres d JOIN digues g ON g.id=d.digue_id WHERE d.id=%s""",disorder))

    def test_terrain_reclassement_et_photo(self):
        obj = self.disorder()
        observation = str(self.one("INSERT INTO observations(desordre_id,date_observation) VALUES(%s,'2024-02-01') RETURNING id",obj))
        with self.login("patrimoine") as c:
            initial = self.form(c,"desordres",obj)
            observed = self.form(c,"observations",observation)
            scope = self.check(c.get("/api/terrain/identite"))["proprietaire"]
            def create(family,body,status):
                return self.check(c.post(path(family),json=body,headers={"Operation-Id":uid(),"X-Gemapi-Terrain":scope}),status)
            self.transition(c,"desordres","reseaux_equipements",obj,self.qualifications())
            body = {"creation_id":uid(),"contexte":"terrain","champs":{"desordre_id":obj,"date_observation":"2024-02-02"},
                    "references":{"desordre_id":{obj:initial["revision"]}}}
            create("observations",body,409)
            target = self.check(c.get("/api/terrain/reclassement/desordres/"+obj))
            self.assertEqual((target["id"],target["famille"]),(obj,"reseaux_equipements"))
            body["champs"].pop("desordre_id")
            body["champs"][target["champ"]] = obj
            body["references"] = {target["champ"]:{obj:target["revision"]}}
            result = create("observations",body,201)
            self.assertEqual(result["id"],body["creation_id"])
            photo = create("photos",{"creation_id":uid(),"champs":{"observation_id":observation,"date_photo":"2024-02-01"},
                "references":{"observation_id":{observation:observed["revision"]}},"contexte":"terrain"},201)
            self.assertEqual(photo["champs"]["observation_id"],observation)
            self.assertFalse(photo["champs"]["valid"])
            from test_web_media_901 import image_bytes, headers
            image = image_bytes("red")
            url = f"/api/edition/photos/{photo['id']}/medias/original"
            proof = {**headers(photo["revision"],image),"Operation-Id":uid(),"X-Gemapi-Terrain":scope,"X-Gemapi-Saisie":"terrain"}
            query = {"format":"image/png","taille":len(image)}
            self.assertIsNone(self.check(c.get(url+"/recu",headers=proof,params=query))["recu"])
            saved = self.check(c.put(url,headers=proof,content=image))
            self.assertEqual(self.check(c.get(url+"/recu",headers=proof,params=query))["recu"],saved)
            self.check(c.get(url+"/recu",headers=proof,params={**query,"taille":len(image)+1}),409)
            self.assertEqual(c.get(f"/api/photos/{photo['id']}/content").content,image)
            self.assertIn(f"/reseaux_equipements/{obj}/",self.one("SELECT storage_key FROM photos WHERE id=%s",photo["id"]))
            self.assertEqual(saved["champs"]["date_photo"],"2024-02-01")

    def test_first_link_and_promotion_races(self):
        with self.login("prestation") as a, self.login("prestation") as b:
            initial = self.commit_work(a, self.compose([], mode=PARENT))
            self.assertEqual(initial["associations"]["liens"], [])
            refused = self.preview(a, self.compose([self.disorder()], initial, PARENT), initial, 422)
            self.assertEqual(refused["detail"], "Rôle contributif incompatible avec le mode PARENT")
            for promote in (False, True):
                def prepare(c):
                    if promote:
                        return self.compose([], initial, roles={initial["associations"]["liens"][0]["id"]: True})
                    body = self.compose([self.disorder()], initial, PARENT)
                    body["composition"]["ajouts"][0]["contribue_emprise"] = False
                    return body

                jobs = []
                for c in (a, b):
                    body = prepare(c)
                    token = self.preview(c, body, initial)["plan"]
                    jobs.append((c, body, {**match(initial), "If-Plan": token, "Operation-Id": uid()}))
                with ThreadPoolExecutor(2) as pool:
                    results = [pool.submit(c.put, "/api/prestations/"+initial["id"], json=body, headers=headers)
                               for c, body, headers in jobs]
                self.assertEqual(sorted(job.result().status_code for job in results), [200,409])
                initial = self.form(a, "prestations", initial["id"])
                self.assertEqual(len(initial["associations"]["liens"]), 1)
                if not promote:
                    refused = self.preview(a, self.compose([], initial, PARENT,
                        roles={initial["associations"]["liens"][0]["id"]: True}), initial, 422)
                    self.assertEqual(refused["detail"], "Rôle contributif incompatible avec le mode PARENT")

    def qualifications(self):
        columns = dict(parties_physiques="type_partie_id", structures_constitutives="type_structure_id fonction_id materiau_id",
                       ouvrages_hydrauliques="type_id", ouvrages_particuliers="type_id", equipements_mesure="type_id",
                       cheminements="type_cheminement_id", vegetation="famille_vegetation invasive",
                       reseaux_equipements="nature_id service_id implantation_id")
        return {key: self.one(f"SELECT to_jsonb(q) FROM (SELECT {','.join(fields.split())} FROM {key} ORDER BY id LIMIT 1) q")
                for key, fields in columns.items()}

    def transition(self, client, source, destination, identifier, qualifications, possible=True):
        url = f"/api/edition/{source}/{identifier}/reclassement"
        before = self.form(client,source,identifier)["champs"]
        selected = dict(qualifications[destination])
        if source == "desordres":
            selected["date_debut"] = "2027-01-02"
        body = {"destination": destination, "qualification": selected, "conserver_details": True}
        plan = self.check(client.post(url + "?action=previsualiser", json=body), 200 if possible else 422)
        if not possible:
            self.assertIn("géométrie", plan["detail"])
            return
        headers = {"Operation-Id": uid(), "If-Plan": plan["plan"]}
        result = self.check(client.post(url + "?action=confirmer", json=body, headers=headers))
        self.assertEqual(result["objet"]["id"], identifier)
        self.assertFalse(result["objet"]["champs"]["valid"])
        self.assertEqual(result["objet"]["auteur"], "patrimoine")
        self.assertEqual(result["famille"], destination)
        after = result["objet"]["champs"]
        if source == "desordres":
            self.assertEqual((after["date_debut"], after["date_fin"]), ("2027-01-02", None))
            self.assertIn(before["date_debut"],after["commentaire"])
        else:
            self.assertEqual((after["date_debut"], after["date_fin"]),
                             (before["date_debut"], before["date_fin"]))
        self.assertEqual(result, self.check(client.post(url + "?action=confirmer", json=body, headers=headers)))

    def test_all_transitions_and_dependents(self):
        qualifications = self.qualifications()
        lines = {"parties_physiques", "structures_constitutives", "cheminements"}
        with self.login("patrimoine") as c:
            for src, dst in permutations(COMPONENTS, 2):
                with self.subTest(source=src, destination=dst):
                    point = "equipements_mesure" in (src, dst)
                    possible = not (point and {src, dst} & lines)
                    geom = "MULTIPOINT((1 1))" if point and src not in lines else "MULTILINESTRING((1 1,2 2))"
                    identifier = self.disorder(geom)
                    observation = self.one("""INSERT INTO observations(desordre_id,date_observation,valid)
                        VALUES(%s,CURRENT_DATE,true) RETURNING id""", identifier)
                    photo = self.one("""INSERT INTO photos(observation_id,storage_key,valid)
                        VALUES(%s,%s,true) RETURNING id""", observation, identifier + ".jpg")
                    work = self.commit_work(c, self.compose([identifier]))
                    link = work["associations"]["liens"][0]

                    def invariant(family):
                        fk = TARGET_KEYS[family]
                        before = self.admin.execute(f"""SELECT t.id,t.cree_par,t.cree_le,t.designation,
                            ST_AsEWKB(t.geometry),o.id,o.valid,f.id,f.valid,f.storage_key,l.id,l.cree_par,l.cree_le,
                            p.id,p.capture_le,ST_AsEWKB(p.geom),p.longueur_m,p.nombre_points,p.surface_m2
                            FROM {family} t JOIN observations o ON o.{fk}=t.id JOIN photos f ON f.observation_id=o.id
                            JOIN prestations_objets l ON l.{fk}=t.id JOIN prestations p ON l.prestation_id=p.id
                            WHERE t.id=%s""", (identifier,)).fetchone()
                        self.assertIsNotNone(before)
                        self.assertEqual(before[5:10], (observation, True, photo, True, identifier + ".jpg"))
                        self.assertEqual(str(before[10]), link["id"])
                        return before

                    initial = invariant("desordres")
                    self.transition(c, "desordres", src, identifier, qualifications)
                    self.assertEqual(invariant(src), initial)
                    fk = COMPONENTS[src]
                    child = self.one(f"""INSERT INTO desordres(date_debut,{fk},geometry)
                        SELECT '2024-01-01',id,geometry FROM {src} WHERE id=%s RETURNING id""", identifier)
                    main = self.admin.execute(f"""INSERT INTO prestations({fk},type_prestation_id,prestataire_id,
                            technicien_id,statut_id,date_debut,date_fin,geom,origine_mesures)
                        SELECT %s,type_prestation_id,prestataire_id,technicien_id,statut_id,date_debut,date_fin,
                               ST_GeomFromText(%s,2154),'Patrimoine de rattachement' FROM prestations LIMIT 1
                        RETURNING id,capture_le,ST_AsEWKB(geom)""", (identifier, geom)).fetchone()
                    self.transition(c, src, dst, identifier, qualifications, possible)
                    target = dst if possible else src
                    self.assertEqual(invariant(target), initial)
                    key = COMPONENTS[target]
                    self.assertEqual(str(self.one(f"SELECT {key} FROM desordres WHERE id=%s", child)), identifier)
                    self.assertEqual(self.admin.execute(f"""SELECT id,capture_le,ST_AsEWKB(geom)
                        FROM prestations WHERE id=%s AND {key}=%s""", (main[0], identifier)).fetchone(), main)

    def test_reclassification_refusals(self):
        identifier = self.disorder()
        self.admin.execute("UPDATE desordres SET type_desordre_id='RefTypeDesordre:99' WHERE id=%s", (identifier,))
        url = f"/api/edition/desordres/{identifier}/reclassement"
        destination = "reseaux_equipements"
        body = {"destination": destination, "qualification": {**self.qualifications()[destination],"date_debut":"2027-01-02"},
                "conserver_details": True}
        for user in ("prestation", "lecture"):
            with self.login(user) as c:
                self.check(c.get(url), 403)
                self.check(c.post(url + "?action=confirmer", json=body), 403)
        with self.login("patrimoine") as c:
            plan = self.check(c.get(url))
            self.assertEqual(len(plan["destinations"]), 8)
            self.assertIn("date_debut",plan["destinations"][destination]["qualification"])
            self.assertIn("date_debut",plan["destinations"][destination]["specifiques"])
            for invalid in (None,"","2027-02-30"):
                self.assertIn("suivi patrimonial",self.check(c.post(url+"?action=previsualiser",
                    json={**body,"qualification":{**body["qualification"],"date_debut":invalid}}),422)["detail"])
            self.check(c.post(url + "?action=previsualiser", json={**body, "conserver_details": False}), 422)
            token = self.check(c.post(url + "?action=previsualiser", json=body))["plan"]
            headers = {"If-Plan": token, "Operation-Id": uid()}
            self.check(c.post(url + "?action=confirmer", headers=headers, json={**body,"qualification":{}}), 409)
            self.admin.execute("""INSERT INTO observations(desordre_id,date_observation,urgence_id)
                VALUES(%s,CURRENT_DATE,'RefUrgence:4')""", (identifier,))
            self.check(c.post(url + "?action=confirmer", headers=headers, json=body), 409)
            self.assertIn("urgence", self.check(c.post(url + "?action=previsualiser", json=body),422)["detail"])
            self.assertTrue(self.one("SELECT EXISTS(SELECT FROM desordres WHERE id=%s)", identifier))
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM web_recus WHERE operation=%s)", headers["Operation-Id"]))

    def test_components_and_transfer(self):
        qualifications = self.qualifications()
        with self.login("patrimoine") as editor, self.login("prestation") as client:
            ids = {}
            for family in COMPONENTS:
                obj = self.disorder("POINT(1 1)" if family == "equipements_mesure" else "LINESTRING(1 1,2 2)")
                self.transition(editor, "desordres", family, obj, qualifications)
                ids[family] = obj
                url = "/api/edition/prestations/candidats/" + family
                self.check(client.get(url, params={"principal": "digue_id","id": self.parent,
                                                   "debut":"2024-01-01","sans_date":True}))
                only = self.compose([obj])
                only["composition"]["ajouts"][0]["famille"] = family
                self.assertEqual(self.preview(client, only)["associations"]["liens"][0]["objet"], obj)
            ids["desordres"] = self.disorder()
            payload = self.compose([])
            payload["composition"]["ajouts"] = [
                {"famille": name, "objet": value, "contribue_emprise": name != "reseaux_equipements"}
                for name, value in ids.items()]
            work = self.commit_work(client, payload)
            self.assertEqual(len(work["associations"]["liens"]), 9)
            key = "reseaux_equipements"
            source = self.form(editor, key, ids[key])
            new_parent = str(self.one("SELECT id FROM digues WHERE id<>%s LIMIT 1", self.parent))
            transfer = {"champs": {"digue_id": new_parent}, "contexte": "bureau"}
            url = path(key) + "/" + source["id"]
            self.check(client.put(url, json=transfer, headers=match(source)), 403)
            plan = self.check(editor.post(f"/api/edition/{key}/previsualisation?id={source['id']}",
                                          headers=match(source), json=transfer))
            self.assertTrue(plan["associations"][0]["hors_branche"])
            link = plan["associations"][0]["id"]
            promotion = self.compose([], work, roles={link: True})
            self.preview(client, promotion, work)
            headers = {**match(source),"If-Plan": plan["plan"],"Operation-Id":uid()}
            saved = self.check(editor.put(url, json=transfer, headers=headers))
            self.assertEqual(saved, self.check(editor.put(url, json=transfer, headers=headers)))
            self.assertEqual(saved["champs"]["geometry"], source["champs"]["geometry"])
            self.assertEqual(self.form(client, "prestations", work["id"])["revision"], work["revision"])
            self.preview(client, promotion, work, 422)
            changes = {"digue_id": new_parent}
            self.preview(client, self.compose([], work, changes=changes), work, 422)
            remove = [r["id"] for r in work["associations"]["liens"] if r["famille"] != "desordres"]
            after = self.commit_work(client, self.compose([], work, changes=changes, retraits=remove), work)
            self.assertEqual(len(after["associations"]["liens"]), 1)
            back = self.commit_work(client, self.compose([], after, changes={"digue_id": self.parent}), after)
            self.assertEqual(back["capture_le"], after["capture_le"])

    def test_validation_references_and_series(self):
        with self.login("patrimoine") as a, self.login("patrimoine") as b:
            url = path("desordres")
            attrs = {"date_debut":"2024-01-01","digue_id":self.parent, "geometry":{"type":"Point","coordinates":[4.7,45.6]}}
            def create(c, context, **fields):
                return self.check(c.post(url, json={"champs": {**attrs, **fields}, "contexte":context}), 201)

            with ThreadPoolExecutor(2) as pool:
                x = pool.submit(create, a, "bureau", type_desordre_id="RefTypeDesordre:99")
                y = pool.submit(create, b, "terrain", valid=True)
            office, field = x.result(), y.result()
            self.assertTrue(office["champs"]["valid"])
            self.assertFalse(field["champs"]["valid"])
            names = [obj["champs"]["designation"] for obj in (office, field)]
            self.assertNotEqual(*names)
            self.assertTrue(all(name.startswith("IND-") for name in names))
            self.assertFalse(create(a, "reprise", valid=True)["champs"]["valid"])
            self.assertFalse(create(a, "bureau", valid=False)["champs"]["valid"])
            state = create(a, "bureau", valid=None, designation="Manuel")

            def update(obj, context, **changes):
                return self.check(a.put(url + "/" + obj["id"], headers=match(obj),
                    json={"contexte": context, "champs":changes}))

            self.assertIsNone(update(state, "bureau", commentaire="Précision")["champs"]["valid"])
            changed = update(office, "terrain", commentaire="Précision")
            self.assertTrue(changed["champs"]["valid"])
            self.assertFalse(update(changed, "terrain", date_fin="2026-03-01")["champs"]["valid"])
            wrong, category = self.admin.execute("""SELECT t.id,c.id FROM types_desordre t
                JOIN categories_desordre c ON c.id<>t.categorie_id WHERE t.code<>'IND' LIMIT 1""").fetchone()
            kinds = self.check(a.get("/api/edition/desordres/options/type_desordre_id", params={"categorie":category}))
            self.assertIn("RefTypeDesordre:99", [row["id"] for row in kinds["items"]])
            self.assertNotIn(wrong, [row["id"] for row in kinds["items"]])
            self.check(a.post(url, json={"champs":{**attrs, "type_desordre_id":wrong,
                       "categorie_desordre_id":category}}), 422)
            self.check(a.post(url, json={"champs":{**attrs, "cree_par":"autre"}}), 422)
            group = self.check(a.get("/api/edition/prestations/categories"))[0]["id"]
            choices = self.check(a.get("/api/edition/prestations/options/type_prestation_id",
                                        params={"categorie":group}))["items"]
            self.assertTrue(choices and all(r["actif"] and r["categorie_id"] == group for r in choices))
            inactive = str(self.one("INSERT INTO prestataires(nom,actif) VALUES('Ancien',false) RETURNING id"))
            self.preview(a, self.compose([], mode=PARENT, changes={"prestataire_id":inactive}), status=422)
            work = self.commit_work(a, self.compose([], mode=PARENT))
            self.admin.execute("UPDATE prestations SET prestataire_id=%s WHERE id=%s", (inactive,work["id"]))
            current = self.form(a, "prestations", work["id"])
            self.commit_work(a, self.compose([], current, PARENT, {"designation":"Maintien"}), current)

    def test_division_and_trace(self):
        with self.login("patrimoine") as c:
            line = {"type":"LineString","coordinates":[[4.73,45.61],[4.74,45.61]]}
            system = str(self.one("SELECT systeme_endiguement_id FROM digues WHERE id=%s", self.parent))
            state = self.check(c.post(path("digues"), json={"champs":{
                "designation":"Découpage","date_debut":"2024-01-01","geom":line,"systeme_endiguement_id":system}}),201)
            url = path("troncons_virtuels")
            terrain = {"X-Gemapi-Terrain":self.check(c.get("/api/terrain/identite"))["proprietaire"]}

            def division(digue):
                return {"revision_trace":digue["revision"],"revision_troncons":digue["decoupage"]["revision"]}

            def insert(parent, start, status=201):
                return self.check(c.post(url, headers={**terrain,"Operation-Id": uid()}, json={
                    **division(parent),"creation_id":uid(),"champs":{"digue_id":state["id"],"debut_m":start},
                    "references":{"digue_id":{state["id"]:parent["revision"]}}}),status)

            one = insert(state, 0)
            form = self.check(c.get(f"/api/edition/troncons_virtuels/formulaire?id={one['id']}"))
            for obsolete in ("date_debut", "date_fin"):
                self.assertNotIn(obsolete, {field["name"] for field in form["champs"]})
                self.assertNotIn(obsolete, form["objet"]["champs"])
                rejected = self.check(c.put(url+"/"+one["id"], headers={**terrain,**match(one),"Operation-Id":uid()},
                    json={**division(one["digue"]),"champs":{obsolete:None}}),422)
                self.assertIn("Champ inconnu",rejected["detail"])
            insert(state, 20, 409)
            precise = 20.1234567890123
            preview = self.check(c.post("/api/edition/troncons_virtuels/previsualisation", json={
                **division(one["digue"]), "creation_id":uid(),
                "champs":{"digue_id":state["id"],"debut_m":precise}}))
            self.assertEqual(preview["digue"]["decoupage"]["troncons"][0]["fin_m"],precise)
            self.assertEqual(self.form(c,"digues",state["id"])["decoupage"],one["digue"]["decoupage"])
            two = insert(one["digue"], precise)
            self.assertEqual(two["champs"]["debut_m"],precise)
            self.assertEqual(two["digue"]["decoupage"]["troncons"][0]["fin_m"],precise)
            three = insert(two["digue"], 50)
            moved = self.check(c.put(url+"/"+two["id"], headers={**terrain,**match(two),"Operation-Id":uid()},
                json={**division(three["digue"]), "champs":{"debut_m":30}}))
            self.assertEqual(moved["digue"]["decoupage"]["troncons"][0]["fin_m"],30)
            trace = {"type":"LineString","coordinates":[[4.73,45.61],[4.75,45.61]]}
            preview = self.check(c.post("/api/edition/digues/previsualisation?id="+state["id"], headers=match(state),
                json={"champs":{"geom":trace}, "revalider_decoupage":moved["digue"]["decoupage"]["revision"]}))
            self.assertGreater(preview["decoupage"]["troncons"][-1]["fin_m"], three["champs"]["fin_m"])
            self.assertEqual(self.form(c,"digues",state["id"])["champs"]["geom"], state["champs"]["geom"])
            parent = moved["digue"]
            for row, expected in ((moved,[0,40]), (one,[0]), (three,[])):
                current = self.form(c, "troncons_virtuels", row["id"])
                headers = {**terrain,**match(current),"Operation-Id":uid(),"If-Trace":parent["revision"],
                           "If-Troncons":parent["decoupage"]["revision"]}
                target = "/api/edition/troncons_virtuels/" + current["id"]
                removed = self.check(c.delete(target, headers=headers))
                self.assertEqual(removed, self.check(c.delete(target, headers=headers)))
                parent = removed["digue"]
                self.assertEqual([r["debut_m"] for r in parent["decoupage"]["troncons"]], expected)

    def test_collection_context_and_media(self):
        from test_web_media_901 import image_bytes, headers

        with self.login("patrimoine") as c:
            def create(family, values):
                return self.check(c.post(path(family), json={"contexte":"bureau", "champs":values}), 201)

            ah = self.one("SELECT id FROM ah ORDER BY id LIMIT 1")
            section = create("ah_sections", {"designation":"Affluent","date_debut":"2024-01-01","ah_id":str(ah),
                "geom_reference":{"type":"LineString","coordinates":[[4.73,45.61],[4.74,45.61]]}})
            self.assertTrue(section["champs"]["valid"])
            visit = create("observations", {"date_observation":"2026-03-05","ah_section_id":section["id"]})
            self.assertTrue(visit["champs"]["valid"])
            photo = create("photos", {"observation_id":visit["id"]})
            self.assertTrue(photo["champs"]["valid"])
            url = f"/api/edition/photos/{photo['id']}/medias/original"
            red, blue = image_bytes("red"), image_bytes("blue")
            first = self.check(c.put(url, content=red, headers=headers(photo["revision"],red)))
            self.assertTrue(first["champs"]["valid"])
            updated = self.check(c.put(url, content=blue, headers={**headers(first["revision"],blue),
                                 "X-Gemapi-Saisie":"terrain","Operation-Id":uid()}))
            self.assertFalse(updated["champs"]["valid"])
            scope = self.check(c.get("/api/terrain/identite"))["proprietaire"]
            url = path("observations") + "/" + visit["id"]
            proof = {**match(visit),"X-Gemapi-Terrain":scope,"Operation-Id":uid()}
            payload = {"contexte":"terrain","champs":{"date_observation":"2026-03-06","valid":True}}
            review = self.check(c.put(url,headers=proof,json=payload))
            self.assertFalse(review["champs"]["valid"])
            self.assertEqual(self.check(c.put(url,headers=proof,json=payload)), review)
            self.check(c.put(url,headers=proof,json={**payload,"contexte":"bureau"}),409)

    def test_revoke_after_preview_and_rollback(self):
        identifier = self.disorder()
        url = f"/api/edition/desordres/{identifier}/reclassement"
        body = {"destination":"vegetation","qualification":{**self.qualifications()["vegetation"],"date_debut":"2027-01-02"},"conserver_details":True}
        with self.login("patrimoine") as c:
            preview = self.check(c.post(url+"?action=previsualiser",json=body))
            function = "reclasser(text,text,uuid,text,jsonb,boolean)"
            self.admin.execute(f"REVOKE EXECUTE ON FUNCTION {function} FROM milieux_patrimoine")
            try:
                self.check(c.post(url+"?action=confirmer",json=body,headers={
                    "Operation-Id":uid(),"If-Plan":preview["plan"]}),403)
            finally:
                self.admin.execute(f"GRANT EXECUTE ON FUNCTION {function} TO milieux_patrimoine")
            self.assertTrue(self.one("SELECT EXISTS(SELECT FROM desordres WHERE id=%s)",identifier))
            # Refus tardif après insertion de la cible et réaffectation des dépendances.
            from unittest.mock import patch
            from gemapi_webapp import editing

            read = editing.snapshot

            def late_failure(db, family, key, **options):
                if family == "vegetation":
                    self.assertTrue(db.db.execute(
                        f"SELECT EXISTS(SELECT FROM {db.schema}.vegetation WHERE id=%s)", (key,)).fetchone()[0])
                    db.db.execute("SELECT 1/0")
                return read(db, family, key, **options)

            operation = uid()
            with patch.object(editing, "snapshot", late_failure):
                self.check(c.post(url+"?action=confirmer",json=body,headers={
                    "Operation-Id":operation,"If-Plan":preview["plan"]}),422)
            self.assertTrue(self.one("SELECT EXISTS(SELECT FROM desordres WHERE id=%s)",identifier))
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM vegetation WHERE id=%s)",identifier))
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM web_recus WHERE operation=%s)",operation))

    def wait_for_lock(self, pending, login):
        from time import monotonic, sleep

        limit = monotonic() + 10
        while monotonic() < limit and not pending.done():
            self.admin.execute("SELECT pg_stat_clear_snapshot()")
            if self.one("""SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usename=%s
                           AND pg_backend_pid()=ANY(pg_blocking_pids(pid)))""", login):
                return
            sleep(.02)
        self.fail("La commande concurrente n’a pas attendu le verrou PostgreSQL.")

    def test_first_observation_during_reclassification(self):
        obj = self.disorder()
        path = f"/api/edition/desordres/{obj}/reclassement"
        body = {"destination": "vegetation", "qualification": {**self.qualifications()["vegetation"],"date_debut":"2027-01-02"},"conserver_details":True}
        with self.login("patrimoine") as client, ThreadPoolExecutor(1) as pool:
            plan = self.check(client.post(path + "?action=previsualiser", json=body))
            self.assertEqual(plan["avant"]["dependances"]["observations"], 0)
            operation = uid()
            with self.admin.transaction():
                visit = self.one("""INSERT INTO observations(desordre_id,date_observation)
                    VALUES(%s,CURRENT_DATE) RETURNING id""", obj)
                pending = pool.submit(client.post, path + "?action=confirmer", json=body,
                                      headers={"If-Plan": plan["plan"], "Operation-Id": operation})
                self.wait_for_lock(pending, "patrimoine")
            self.check(pending.result(), 409)
            self.assertEqual(str(self.one("SELECT desordre_id FROM observations WHERE id=%s", visit)), obj)
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM vegetation WHERE id=%s)", obj))
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM web_recus WHERE operation=%s)", operation))

    def test_transfer_during_admission(self):
        with self.login("prestation") as c, ThreadPoolExecutor(1) as pool:
            other = self.one("SELECT id FROM digues WHERE id<>%s LIMIT 1", self.parent)
            obj = str(self.one("""INSERT INTO reseaux_equipements(date_debut,digue_id,nature_id,service_id,implantation_id,geometry)
                    SELECT '2024-01-01',%s,nature_id,service_id,implantation_id,geometry FROM reseaux_equipements LIMIT 1
                    RETURNING id""", self.parent))
            body = self.compose([obj])
            body["composition"]["ajouts"][0]["famille"] = "reseaux_equipements"
            token = self.preview(c, body)["plan"]
            with self.admin.transaction():
                self.admin.execute("UPDATE reseaux_equipements SET digue_id=%s WHERE id=%s", (other, obj))
                pending = pool.submit(c.post, "/api/prestations", json=body,
                                      headers={"If-Plan":token, "Operation-Id":uid()})
                self.wait_for_lock(pending, "prestation")
            self.assertIn(pending.result().status_code, (409,422))
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM prestations WHERE id=%s)", body["creation_id"]))
            self.assertFalse(self.one("SELECT EXISTS(SELECT FROM prestations_objets WHERE reseau_equipement_id=%s)", obj))
