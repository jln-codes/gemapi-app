"""Intégrité métier 921 sur le catalogue 909, avec connexions SCRAM indépendantes."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Event
from uuid import uuid4
import unittest

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE
from gemapi_webapp.editing import path
from test_map_consultation import DisposableDemo, SCHEMA


POINT = "POINT(2 2)"
NETWORK = Jsonb(dict(nature_id="IND", service_id="IND", implantation_id="IND", date_debut="2027-01-02"))
CAPTURE = """SELECT ST_AsEWKB(geom),capture_le,nombre_points,longueur_m,surface_m2,quantite,unite
             FROM prestations_effectives WHERE id=%s"""


class Catalogue907(DisposableDemo, unittest.TestCase):
    def connect(self, login="patrimoine"):
        db = psycopg.connect(host=self.admin.info.host, dbname=self.admin.info.dbname,
                             user=login, password=self.password)
        db.execute(f'SET search_path=pg_catalog,extensions,"{SCHEMA}"')
        db.execute("SET LOCAL lock_timeout='5s'")
        return db

    def setUp(self):
        self.db = self.connect()
        self.addCleanup(self.db.close)  # annulation de la transaction de test
        self.digue, self.autre = [row[0] for row in self.db.execute("SELECT id FROM digues ORDER BY id LIMIT 2")]

    def one(self, sql, *args):
        return self.db.execute(sql, args).fetchone()[0]

    def check_end(self):
        self.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        self.db.execute("SET CONSTRAINTS ALL DEFERRED")

    def denied(self, sql, *args, error=psycopg.errors.CheckViolation):
        with self.assertRaises(error), self.db.transaction():
            self.db.execute(sql, args)
            self.check_end()

    def disorder(self, shape=POINT):
        return self.one("""INSERT INTO desordres(date_debut,digue_id,geometry)
            VALUES ('2024-01-01',%s,ST_GeomFromText(%s,2154)) RETURNING id""", self.digue, shape)

    def work(self, parent="digue_id", target=None):
        return self.one(f"""INSERT INTO prestations({parent},type_prestation_id,prestataire_id,technicien_id,
            statut_id,date_debut,date_fin,geom,origine_mesures,quantite,unite)
            SELECT %s,type_prestation_id,prestataire_id,technicien_id,statut_id,date_debut,date_fin,
              ST_GeomFromText('POINT(2 2)',2154),'Prestation',17,'u' FROM prestations LIMIT 1 RETURNING id""",
                        target or self.digue)

    def test_pivot_neuf_cibles(self):
        families = self.db.execute("SELECT cle,famille FROM cibles()").fetchall()
        self.assertEqual(len(families), 9)
        for key, family in families:
            with self.subTest(family=family):
                obj, parent = self.db.execute(f"SELECT id,support(to_jsonb(o)) FROM {family} o LIMIT 1").fetchone()
                pid = self.work(*next(iter(parent.items()))) if parent else self.work()
                statement = f"""INSERT INTO prestations_objets(prestation_id,{key},contribue_emprise,cree_par)
                                 VALUES (%s,%s,false,'faux') RETURNING id,cree_par"""
                link, login = self.db.execute(statement, (pid, obj)).fetchone()
                self.assertEqual(login, "patrimoine")
                self.denied(statement, pid, obj, error=psycopg.errors.UniqueViolation)
                self.denied(f"UPDATE prestations_objets SET {key}=gen_random_uuid() WHERE id=%s", link)
                self.denied("UPDATE prestations_objets SET cree_le=now() WHERE id=%s", link)
                self.denied("INSERT INTO prestations_objets(prestation_id,contribue_emprise) VALUES (%s,false)", pid)
                self.denied("INSERT INTO prestations_objets(prestation_id,desordre_id,reseau_equipement_id,contribue_emprise)"
                            " VALUES (%s,%s,(SELECT id FROM reseaux_equipements LIMIT 1),false)", pid, self.disorder())
                self.denied(f"DELETE FROM {family} WHERE id=%s", obj, error=psycopg.errors.ForeignKeyViolation)
                self.check_end()

    def test_melange_et_historique(self):
        pid = self.work()
        self.db.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s", (pid,))
        def link(obj, active=True):
            return self.one("""INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise)
                               VALUES (%s,%s,%s) RETURNING id""", pid, obj, active)

        def capture():
            self.check_end()
            return self.db.execute(CAPTURE, (pid,)).fetchone()

        first = self.disorder("MULTIPOINT((2 2))")
        link(first)
        initial = capture()
        self.assertEqual(initial[2:], (1, None, None, 17, "u"))
        self.assertTrue(self.one("SELECT ST_AsEWKB(geometry)=%s FROM desordres WHERE id=%s", initial[0], first))
        network = self.one("""INSERT INTO reseaux_equipements(date_debut,digue_id,geometry)
            VALUES ('2024-01-01',%s,ST_GeomFromText('LINESTRING(0 1,3 1)',2154)) RETURNING id""", self.digue)
        self.db.execute("""INSERT INTO prestations_objets(prestation_id,reseau_equipement_id,contribue_emprise)
                           VALUES (%s,%s,true)""", (pid, network))
        for shape in ("LINESTRING(1 1,4 1)", "POLYGON((0 0,3 0,3 4,0 4,0 0))",
                      "POLYGON((1 0,4 0,4 4,1 4,1 0))"):
            link(self.disorder(shape))
        mixed = capture()
        self.assertEqual(mixed[2:], (1, 4, 16, 17, "u"))
        link(self.disorder())
        same = capture()
        self.assertEqual(same[0], mixed[0])
        self.assertIsNone(same[1])
        self.db.execute("UPDATE desordres SET geometry=ST_Translate(geometry,1,1) WHERE id=%s", (first,))
        self.db.execute("UPDATE prestations SET description='Correction' WHERE id=%s", (pid,))
        info = link(self.disorder(), False)
        moved = capture()
        self.assertNotEqual(moved[0], same[0])
        self.db.execute("DELETE FROM prestations_objets WHERE id=%s", (info,))
        self.assertEqual(capture(), moved)
        self.denied("UPDATE prestations SET geom=ST_SetSRID(ST_Point(1,1),2154) WHERE id=%s", pid)
        self.denied("UPDATE prestations SET digue_id=%s WHERE id=%s", self.autre, pid)
        self.denied("DELETE FROM prestations_objets WHERE prestation_id=%s", pid)
        self.db.execute("DELETE FROM prestations_objets WHERE prestation_id=%s", (pid,))
        self.db.execute("""UPDATE prestations SET mode_geometrique='PROPRE',origine_mesures='Prestation',
                           geom=ST_SetSRID(ST_Point(1,1),2154) WHERE id=%s""", (pid,))
        self.assertEqual(capture()[2:], initial[2:])

    def test_transfert_et_promotion(self):
        pid = self.work()
        obj = self.one("""INSERT INTO reseaux_equipements(date_debut,digue_id,geometry)
            VALUES ('2024-01-01',%s,ST_SetSRID(ST_Point(1,2),2154)) RETURNING id""", self.digue)
        insert = """INSERT INTO prestations_objets(prestation_id,reseau_equipement_id,contribue_emprise)
                    VALUES (%s,%s,false) RETURNING id"""
        link = self.one(insert, pid, obj)
        self.db.execute("UPDATE reseaux_equipements SET digue_id=%s WHERE id=%s", (self.autre,obj))
        self.check_end()
        self.denied("UPDATE prestations_objets SET contribue_emprise=true WHERE id=%s", link)
        self.denied(insert, self.work(), obj)
        self.assertEqual(self.one("SELECT reseau_equipement_id FROM prestations_objets WHERE id=%s",link),obj)

    def test_reclassement_et_conflit(self):
        obj = self.disorder()
        revision = "SELECT revision_reclassement('desordres',%s)"
        cmd = "SELECT reclasser('desordres','reseaux_equipements',%s,%s,%s,true)"
        stale = self.one(revision, obj)
        obs = self.one("""INSERT INTO observations(desordre_id,date_observation,urgence_id)
                          VALUES (%s,CURRENT_DATE,'RefUrgence:4') RETURNING id""",obj)
        self.denied(cmd, obj, stale, NETWORK, error=psycopg.errors.SerializationFailure)
        self.denied(cmd, obj, self.one(revision,obj), NETWORK)
        self.db.execute("UPDATE observations SET urgence_id='RefUrgence:99' WHERE id=%s", (obs,))
        photo = self.one("INSERT INTO photos(observation_id,storage_key) VALUES (%s,'essai.jpg') RETURNING id",obs)
        pid = self.work()
        self.db.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s", (pid,))
        link = self.one("""INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise)
                            VALUES (%s,%s,true) RETURNING id""", pid,obj)
        self.check_end()
        self.db.execute("UPDATE desordres SET geometry=ST_Translate(geometry,10,10) WHERE id=%s", (obj,))
        capture = self.db.execute(CAPTURE,(pid,)).fetchone()
        identity = "SELECT cree_le,cree_par,ST_AsEWKB(geometry),designation FROM {} WHERE id=%s"
        expected = self.db.execute(identity.format("desordres"),(obj,)).fetchone()
        self.db.execute("UPDATE desordres SET date_fin='2025-01-01' WHERE id=%s",(obj,))
        self.denied(cmd,obj,self.one(revision,obj),Jsonb(dict(nature_id="IND",service_id="IND",implantation_id="IND")))
        self.one(cmd,obj,self.one(revision,obj),NETWORK)
        self.check_end()
        period = self.db.execute("SELECT date_debut::text,date_fin,commentaire FROM reseaux_equipements WHERE id=%s",(obj,)).fetchone()
        self.assertEqual(period[:2],("2027-01-02",None))
        self.assertIn("2024-01-01",period[2])
        self.assertIn("2025-01-01",period[2])
        self.assertEqual(self.db.execute(identity.format("reseaux_equipements"),(obj,)).fetchone(),expected)
        self.assertEqual(self.db.execute("SELECT valid,modifie_par FROM reseaux_equipements WHERE id=%s",
                                         (obj,)).fetchone(),(False,"patrimoine"))
        self.assertEqual(self.one("SELECT reseau_equipement_id FROM prestations_objets WHERE id=%s",link),obj)
        self.assertEqual(self.one("""SELECT o.reseau_equipement_id FROM observations o JOIN photos p
            ON p.observation_id=o.id WHERE p.id=%s AND o.id=%s AND p.storage_key='essai.jpg'""",photo,obs),obj)
        self.assertEqual(self.db.execute(CAPTURE,(pid,)).fetchone(),capture)
        self.one("""SELECT reclasser('reseaux_equipements','ouvrages_particuliers',%s,
                 revision_reclassement('reseaux_equipements',%s),
                 jsonb_build_object('type_id',(SELECT id FROM types_ouvrage_particulier LIMIT 1)),true)""",obj,obj)
        self.check_end()
        self.assertEqual(self.one("SELECT ouvrage_particulier_id FROM prestations_objets WHERE id=%s",link),obj)
        self.assertEqual(self.db.execute(CAPTURE,(pid,)).fetchone(),capture)
        self.assertEqual(self.db.execute("SELECT date_debut::text,date_fin FROM ouvrages_particuliers WHERE id=%s",(obj,)).fetchone(),
                         ("2027-01-02",None))

    def test_contexte_et_droits(self):
        for context in ("bureau", "terrain", "reprise"):
            self.db.execute("SELECT set_config('gemapi.contexte_creation',%s,true)",(context,))
            result = self.one("INSERT INTO systemes(date_debut,designation) VALUES ('2024-01-01','Test') RETURNING valid")
            self.assertEqual(result,context=="bureau")
            if context!="bureau":
                self.assertFalse(self.one("INSERT INTO systemes(date_debut,designation,valid) VALUES ('2024-01-01','Test',true) RETURNING valid"))
        for user in ("lecture","prestation","patrimoine"):
            with closing(self.connect(user)) as db:
                for table in ("_reclassement","_compositions","_verrous_traces", "_verrous_chronologie"):
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege),db.transaction():
                        db.execute(f"DELETE FROM {table}")
                self.assertEqual(db.execute("""SELECT has_function_privilege(
                    'reclasser(text,text,uuid,text,jsonb,boolean)','EXECUTE')""").fetchone()[0],user=="patrimoine")
                self.assertEqual(db.execute("SELECT has_table_privilege('prestations_objets','INSERT')").fetchone()[0],
                                 user!="lecture")

    def test_decoupage(self):
        d = self.one("""INSERT INTO digues(date_debut,systeme_endiguement_id,designation,geom)
            SELECT '2024-01-01',systeme_endiguement_id,'Découpage',ST_GeomFromText('LINESTRING(0 0,100 0)',2154)
            FROM digues LIMIT 1 RETURNING id""")
        create = "INSERT INTO troncons_virtuels(digue_id,debut_m) VALUES (%s,%s) RETURNING id"
        self.denied(create,d,10)
        a,b,c = [self.one(create,d,m) for m in (0,20,60)]
        self.check_end()
        self.denied(create,d,100)
        self.denied(create,d,20,error=psycopg.errors.UniqueViolation)
        self.denied("UPDATE troncons_virtuels SET debut_m=70 WHERE id=%s",b)
        self.db.execute("DELETE FROM troncons_virtuels WHERE id=%s",(b,))
        self.assertEqual(self.db.execute("""SELECT id,debut_m,fin_m,ST_Length(geom)
            FROM troncons_virtuels_carte WHERE digue_id=%s ORDER BY debut_m""",(d,)).fetchall(),
                         [(a,0,40,40),(c,40,100,60)])
        self.denied("UPDATE digues SET geom=ST_Reverse(geom) WHERE id=%s",d)
        self.db.execute("DELETE FROM troncons_virtuels WHERE id=%s",(a,))
        self.assertEqual(self.one("SELECT debut_m FROM troncons_virtuels WHERE id=%s",c),0)
        self.check_end()

    def test_deux_createurs(self):
        statement = """INSERT INTO reseaux_equipements(date_debut,digue_id,geometry)
            VALUES ('2024-01-01',%s,ST_SetSRID(ST_Point(1,2),2154)) RETURNING id,designation"""
        ready = Event()
        def concurrent():
            with closing(self.connect()) as other:
                ready.set()
                return other.execute(statement,(self.digue,)).fetchone()[1]
        uid, name = self.db.execute(statement,(self.digue,)).fetchone()
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(concurrent)
            self.assertTrue(ready.wait(5))
            self.db.commit()
            self.addCleanup(self.admin.execute,"DELETE FROM reseaux_equipements WHERE id=%s",(uid,))
            self.assertNotEqual(name,future.result(timeout=10))


    def test_premiere_dependance_concurrente(self):
        obj = self.disorder()
        self.db.commit()
        self.addCleanup(self.admin.execute, "DELETE FROM desordres WHERE id=%s", (obj,))
        self.addCleanup(self.admin.execute, "DELETE FROM observations WHERE desordre_id=%s", (obj,))
        revision = "SELECT revision_reclassement('desordres',%s)"
        cmd = "SELECT reclasser('desordres','reseaux_equipements',%s,%s,%s,true)"
        initial = self.one(revision, obj)
        add = "INSERT INTO observations(desordre_id,date_observation) VALUES (%s,CURRENT_DATE)"
        with self.connect() as second:
            second.execute(add, (obj,))
        self.denied(cmd, obj, initial, NETWORK, error=psycopg.errors.SerializationFailure)
        self.one(cmd, obj, self.one(revision, obj), NETWORK)
        with closing(self.connect()) as second:
            second.execute("SET LOCAL lock_timeout='300ms'")
            with self.assertRaises(psycopg.errors.LockNotAvailable):
                second.execute(add, (obj,))
        self.db.rollback()
        self.assertEqual(self.one("SELECT count(*) FROM observations WHERE desordre_id=%s", obj), 1)
        self.assertEqual(self.one("SELECT count(*) FROM reseaux_equipements WHERE id=%s", obj), 0)

    def test_parent_uniquement_informatif(self):
        pid = self.work()
        insert = """INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise)
                    VALUES (%s,%s,true) RETURNING id"""
        link = self.one(insert, pid, self.disorder())
        promote = "UPDATE prestations_objets SET contribue_emprise=true WHERE id=%s"
        demote = "UPDATE prestations_objets SET contribue_emprise=false WHERE id=%s"
        switch = """UPDATE prestations SET mode_geometrique=%s,geom=NULL,
                    origine_mesures=NULL,capture_le=NULL WHERE id=%s"""
        self.check_end()
        before = self.one("SELECT to_jsonb(o)-'contribue_emprise' FROM prestations_objets o WHERE id=%s", link)
        capture = self.db.execute(CAPTURE, (pid,)).fetchone()
        self.denied(switch, "PARENT", pid)
        self.assertEqual(self.db.execute(CAPTURE, (pid,)).fetchone(), capture)
        self.db.execute(switch, ("PARENT", pid))
        self.db.execute(demote, (link,))
        self.check_end()
        self.denied(promote, link)
        self.denied(insert, pid, self.disorder())
        self.db.execute(promote, (link,))
        self.db.execute(switch, ("ASSOCIATIONS", pid))
        self.check_end()
        self.denied(switch, "PARENT", pid)
        self.db.execute(demote, (link,))
        self.db.execute(switch, ("PARENT", pid))
        self.check_end()
        self.assertFalse(self.one("SELECT contribue_emprise FROM prestations_objets WHERE id=%s", link))
        self.assertEqual(self.one("SELECT to_jsonb(o)-'contribue_emprise' FROM prestations_objets o WHERE id=%s", link), before)

    def test_parent_concurrence(self):
        for isolation in ("READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"):
            for mode_first in (True, False):
                with self.subTest(isolation=isolation, mode_first=mode_first):
                    pid, obj = self.work(), self.disorder()
                    self.db.commit()
                    self.addCleanup(self.admin.execute, "DELETE FROM desordres WHERE id=%s", (obj,))
                    self.addCleanup(self.admin.execute, "DELETE FROM prestations WHERE id=%s", (pid,))
                    self.addCleanup(self._clear_work, pid)
                    switch = ("UPDATE prestations SET mode_geometrique='PARENT',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s", (pid,))
                    insert = ("INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise) VALUES (%s,%s,true)", (pid,obj))
                    first, second = (switch,insert) if mode_first else (insert,switch)
                    with closing(self.connect()) as a, closing(self.connect()) as b, ThreadPoolExecutor(1) as pool:
                        b.rollback()
                        b.execute("SET TRANSACTION ISOLATION LEVEL " + isolation)
                        b.execute(f'SET search_path=pg_catalog,extensions,"{SCHEMA}"')
                        b.execute("SELECT id FROM prestations WHERE id=%s", (pid,))
                        a.execute(*first)
                        started = Event()
                        def execute_second():
                            started.set()
                            try:
                                b.execute(*second)
                                b.commit()
                                return None
                            except psycopg.Error as error:
                                b.rollback()
                                return error.sqlstate
                        future = pool.submit(execute_second)
                        self.assertTrue(started.wait(2))
                        a.commit()
                        self.assertEqual(future.result(timeout=10), "23514" if isolation=="READ COMMITTED" else "40001")
                    self.assertEqual(self.one("SELECT mode_geometrique FROM prestations WHERE id=%s", pid),
                                     "PARENT" if mode_first else "PROPRE")
                    self.assertEqual(self.one("SELECT count(*) FROM prestations_objets WHERE prestation_id=%s AND contribue_emprise", pid),
                                     0 if mode_first else 1)

    def test_principal_et_capture_divergente(self):
        pid = self.work()
        self.check_end()
        initial = self.db.execute(CAPTURE, (pid,)).fetchone()
        self.db.execute("UPDATE prestations SET digue_id=%s WHERE id=%s", (self.autre, pid))
        self.assertEqual(self.db.execute(CAPTURE, (pid,)).fetchone(), initial)
        self.db.execute("""UPDATE prestations p SET mode_geometrique='PARENT',origine_mesures=NULL,capture_le=NULL,geom=NULL
                           FROM digues d WHERE p.digue_id=d.id AND p.id=%s""", (pid,))
        self.db.execute("UPDATE prestations SET digue_id=%s WHERE id=%s", (self.digue, pid))
        self.assertEqual(self.one("SELECT ST_AsEWKB(geom) FROM digues WHERE id=%s", self.digue),
                         self.db.execute(CAPTURE, (pid,)).fetchone()[0])
        obj = self.one("""INSERT INTO reseaux_equipements(date_debut,digue_id,geometry)
            VALUES ('2024-01-01',%s,ST_SetSRID(ST_Point(1,2),2154)) RETURNING id""", self.digue)
        self.db.execute("UPDATE prestations SET digue_id=NULL,reseau_equipement_id=%s WHERE id=%s", (obj,pid))
        self.check_end()
        before = self.db.execute(CAPTURE, (pid,)).fetchone()
        self.db.execute("UPDATE reseaux_equipements SET geometry=ST_Translate(geometry,1,1) WHERE id=%s", (obj,))
        moved = self.db.execute(CAPTURE, (pid,)).fetchone()
        self.assertNotEqual(moved[0], before[0])
        self.one("""SELECT reclasser('reseaux_equipements','ouvrages_particuliers',%s,
                    revision_reclassement('reseaux_equipements',%s),
                    jsonb_build_object('type_id',(SELECT id FROM types_ouvrage_particulier LIMIT 1)),true)""", obj,obj)
        self.check_end()
        self.assertEqual(self.db.execute(CAPTURE, (pid,)).fetchone(), moved)
        self.assertEqual(self.one("SELECT ouvrage_particulier_id FROM prestations WHERE id=%s", pid), obj)

    def test_insertion_ignoree_sans_etat_residuel(self):
        pid, obj = self.work(), self.disorder()
        insert = """INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise)
                    VALUES (%s,%s,%s) ON CONFLICT DO NOTHING"""
        self.db.execute(insert, (pid, obj, False))
        self.check_end()
        self.db.execute(insert, (pid, obj, True))
        self.db.commit()
        self.assertTrue(self.admin.execute("SELECT EXISTS(SELECT FROM _compositions WHERE prestation_id=%s)",
                                            (pid,)).fetchone()[0])
        self.assertFalse(self.one("SELECT contribue_emprise FROM prestations_objets WHERE prestation_id=%s", pid))

    def test_domaines_dates_civiles(self):
        periods = {"systemes", "digues", "ah", "ah_ouvrage", "ah_stockage", "ah_sections",
                   "milieux_naturels", "parties_physiques", "structures_constitutives", "ouvrages_hydrauliques",
                   "ouvrages_particuliers", "reseaux_equipements", "equipements_mesure", "cheminements",
                   "vegetation", "desordres", "prestations", "troncons_virtuels"}
        expected = {(family, column) for family in periods for column in ("date_debut", "date_fin")}
        expected |= {("observations", "date_observation"), ("photos", "date_photo")}
        columns = self.db.execute("""
            SELECT table_name,column_name,is_nullable,column_default
            FROM information_schema.columns c JOIN information_schema.tables t
            USING(table_catalog,table_schema,table_name)
            WHERE c.table_schema=%s AND t.table_type='BASE TABLE' AND c.data_type='date'
        """, (SCHEMA,)).fetchall()
        self.assertEqual(len(columns), 38)
        self.assertEqual({(table, column) for table, column, _, _ in columns}, expected)
        for table, column, nullable, default in columns:
            with self.subTest(table=table, column=column):
                optional = table == "troncons_virtuels" or column == "date_photo" or (
                    column == "date_fin" and table != "prestations")
                self.assertEqual(nullable, "YES" if optional else "NO")
                self.assertIsNone(default)
                identifier = self.one(sql.SQL("SELECT id FROM {} ORDER BY id LIMIT 1").format(sql.Identifier(table)))
                update = sql.SQL("UPDATE {} SET {}=%s WHERE id=%s").format(sql.Identifier(table), sql.Identifier(column))
                # Choisir la valeur hors domaine qui respecte les autres règles chronologiques.
                invalid = "-infinity" if column == "date_debut" else "infinity"
                with self.assertRaises(psycopg.errors.CheckViolation) as rejected, self.db.transaction():
                    self.db.execute(update, (invalid, identifier))
                self.assertEqual(rejected.exception.diag.constraint_name, "ck_date_civile_" + column)
                if optional:
                    with self.db.transaction():
                        self.db.execute(update, (None, identifier))
                else:
                    self.denied(update, None, identifier, error=psycopg.errors.NotNullViolation)
        for value in ("0001-01-01", "9999-12-31", "2026-01-01", "2000-02-29", "2024-02-29"):
            with self.subTest(date=value):
                self.assertEqual(self.one("""INSERT INTO systemes(designation,date_debut,date_fin)
                    VALUES ('Domaine fictif',%s,%s) RETURNING date_debut::text""", value, value), value)
        insert = "INSERT INTO systemes(designation,date_debut) VALUES ('Domaine fictif',%s)"
        for invalid in ("-infinity", "infinity", "0001-01-01 BC", "10000-01-01"):
            with self.subTest(date=invalid):
                self.denied(insert, invalid)
        for invalid in ("0000-01-01", "1900-02-29", "2023-02-29", "2026-04-31"):
            with self.subTest(date=invalid):
                self.denied(insert, invalid, error=psycopg.errors.DatetimeFieldOverflow)
        self.denied(insert, None, error=psycopg.errors.NotNullViolation)
        self.denied("INSERT INTO systemes(designation) VALUES ('Domaine fictif')", error=psycopg.errors.NotNullViolation)
        self.denied("INSERT INTO systemes(designation,date_debut,date_fin) VALUES ('Période fictive','2026-01-02','2026-01-01')")

    def test_domaine_reference_photographique(self):
        observation = self.one("SELECT id FROM observations ORDER BY id LIMIT 1")
        insert = "INSERT INTO photos(observation_id,storage_key) VALUES (%s,%s) RETURNING storage_key"
        # Liste Unicode White_Space, identique quel que soit lc_ctype.
        whitespace = [*range(9,14), 0x20, 0x85, 0xA0, 0x1680, *range(0x2000,0x200B),
                      0x2028, 0x2029, 0x202F, 0x205F, 0x3000]
        for value in ("", "  \t\n", "".join(map(chr, whitespace)), *map(chr, whitespace)):
            with self.subTest(path=repr(value)):
                self.denied(insert, observation, value)
        for value in (None, "medias/fictif.jpg", "  \tmedias/fictif avec espaces.jpg\u00a0"):
            self.assertEqual(self.one(insert, observation, value), value)
        self.denied(insert, observation, "medias/fictif.jpg", error=psycopg.errors.UniqueViolation)

    def test_signature_domaines(self):
        self.assertEqual(self.one(MODEL_STRUCTURE, SCHEMA), MODEL_SIGNATURE)
        for table, constraint in (("systemes", "ck_date_civile_date_debut"), ("prestations", "ck_capture_le")):
            with self.admin.transaction(force_rollback=True):
                self.admin.execute(sql.SQL("ALTER TABLE {} DROP CONSTRAINT {}").format(
                    sql.Identifier(table), sql.Identifier(constraint)))
                signature = self.admin.execute(MODEL_STRUCTURE, (SCHEMA,)).fetchone()[0]
                self.assertNotEqual(signature, MODEL_SIGNATURE)
        self.assertEqual(self.admin.execute(MODEL_STRUCTURE, (SCHEMA,)).fetchone()[0], MODEL_SIGNATURE)

    def test_domaine_capture_le(self):
        insert = """INSERT INTO prestations(digue_id,type_prestation_id,prestataire_id,technicien_id,
                    statut_id,date_debut,date_fin,geom,origine_mesures,capture_le)
                    SELECT %s,type_prestation_id,prestataire_id,technicien_id,statut_id,date_debut,date_fin,
                    ST_GeomFromText('POINT(2 2)',2154),'Prestation',%s::timestamptz
                    FROM prestations LIMIT 1 RETURNING id"""
        update = "UPDATE prestations SET capture_le=%s::timestamptz WHERE id=%s"
        read = "SELECT to_char(capture_le AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') FROM prestations WHERE id=%s"
        valid = (
            ("0001-01-01 00:00:00+00", "0001-01-01 00:00:00.000000"),
            ("9999-12-31 23:59:59.999999+00", "9999-12-31 23:59:59.999999"),
            ("0001-01-01 01:00:00+01", "0001-01-01 00:00:00.000000"),
            ("9999-12-31 15:59:59.999999-08", "9999-12-31 23:59:59.999999"),
            ("2024-02-29 17:26:31.123456+02", "2024-02-29 15:26:31.123456"),
        )
        invalid = ("0001-12-31 23:59:59.999999+00 BC", "10000-01-01 00:00:00+00",
                   "0001-01-01 00:00:00+01", "9999-12-31 23:59:59.999999-01", "infinity", "-infinity")
        pid = self.work()
        for zone in ("UTC", "Europe/Paris", "America/Los_Angeles"):
            self.db.execute("SELECT set_config('TimeZone',%s,true)", (zone,))
            self.assertEqual(self.one(MODEL_STRUCTURE, SCHEMA), MODEL_SIGNATURE)
            for value, expected in valid:
                with self.subTest(zone=zone, instant=value):
                    created = self.one(insert, self.digue, value)
                    self.assertEqual(self.one(read, created), expected)
                    self.db.execute(update, (value, pid))
                    self.assertEqual(self.one(read, pid), expected)
            for value in invalid:
                with self.subTest(zone=zone, instant=value):
                    self.denied(insert, self.digue, value)
                    self.denied(update, value, pid)
                    self.denied("UPDATE prestations SET capture_le=%s::timestamptz,geom=ST_Translate(geom,1,1) WHERE id=%s",
                                value, pid)
            self.assertEqual(self.one(read, pid), valid[-1][1])
        self.db.execute("SET LOCAL TIME ZONE 'UTC'")
        self.denied(update, None, pid)
        self.db.execute("UPDATE prestations SET mode_geometrique='PARENT',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s", (pid,))
        self.check_end()
        self.assertIsNone(self.one(read, pid))
        self.denied(update, valid[-1][0], pid)
        self.db.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS' WHERE id=%s", (pid,))
        self.db.execute("INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise) VALUES (%s,%s,true)",
                        (pid, self.disorder()))
        self.check_end()
        self.assertIsNone(self.one(read, pid))
        self.denied(update, valid[-1][0], pid)

    def test_domaines_api(self):
        with self.login("patrimoine") as client:
            for value, status in (("2024-02-29", 201), ("infinity", 422), ("10000-01-01", 422),
                                  ("2023-02-29", 422), (None, 422)):
                with self.subTest(date=value):
                    identifier = str(uuid4())
                    response = client.post(path("systemes"), json={"creation_id": identifier,
                        "champs": {"designation": "Domaine API fictif", "date_debut": value}})
                    self.assertEqual(response.status_code, status, response.text)
                    if status == 201:
                        self.addCleanup(self.admin.execute, "DELETE FROM systemes WHERE id=%s", (identifier,))
                        self.assertEqual(response.json()["champs"]["date_debut"], value)
                    else:
                        self.assertFalse(self.admin.execute("SELECT EXISTS(SELECT FROM systemes WHERE id=%s)", (identifier,)).fetchone()[0])

    def test_chronologie_et_geometries_observations(self):
        periods = ("systemes", "digues", "ah", "ah_ouvrage", "ah_stockage", "ah_sections",
                   "milieux_naturels", "parties_physiques", "structures_constitutives",
                   "ouvrages_hydrauliques", "ouvrages_particuliers", "reseaux_equipements",
                   "equipements_mesure", "cheminements", "vegetation", "desordres")
        for family in periods:
            with self.subTest(family=family):
                self.denied(f"UPDATE {family} SET date_debut=NULL WHERE id=(SELECT id FROM {family} LIMIT 1)",
                            error=psycopg.errors.NotNullViolation)
                self.denied(f"UPDATE {family} SET date_fin=date_debut-1 WHERE id=(SELECT id FROM {family} LIMIT 1)")
        own = self.one("""INSERT INTO observations(digue_id,date_observation) VALUES (%s,'2024-01-01')
                          RETURNING id""", self.digue)
        for wkt in ("POINT(1 1)", "MULTIPOINT((1 1))", "LINESTRING(1 1,2 2)",
                    "MULTILINESTRING((1 1,2 2))", "POLYGON((0 0,1 0,1 1,0 0))",
                    "MULTIPOLYGON(((0 0,1 0,1 1,0 0)))"):
            self.db.execute("UPDATE observations SET geometry=ST_GeomFromText(%s,2154) WHERE id=%s", (wkt,own))
            self.assertEqual(self.one("SELECT ST_AsText(geometry) FROM observations WHERE id=%s", own), wkt)
        for wkt in ("POINT EMPTY", "GEOMETRYCOLLECTION(POINT(1 1))",
                    "POLYGON((0 0,2 2,0 2,2 0,0 0))"):
            self.denied("UPDATE observations SET geometry=ST_GeomFromText(%s,2154) WHERE id=%s", wkt, own)
        disorder = self.disorder()
        self.denied("UPDATE observations SET digue_id=NULL,desordre_id=%s WHERE id=%s", disorder, own)
        self.db.execute("UPDATE observations SET digue_id=NULL,desordre_id=%s,geometry=NULL WHERE id=%s", (disorder,own))
        self.denied("UPDATE observations SET date_observation='2023-12-31' WHERE id=%s", own)
        self.denied("UPDATE desordres SET date_debut='2024-01-02' WHERE id=%s", disorder)
        self.db.execute("UPDATE desordres SET date_fin='2024-01-01' WHERE id=%s", (disorder,))
        self.db.execute("UPDATE observations SET date_observation='2025-01-01' WHERE id=%s", (own,))
        self.assertIsNone(self.one("SELECT geometry FROM observations WHERE id=%s", own))

    def test_heritage_indirect_et_correction_propre(self):
        d = self.disorder()
        self.db.execute("UPDATE desordres SET geometry=NULL WHERE id=%s", (d,))
        pid = self.work()
        self.db.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s", (pid,))
        link = self.one("INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise) VALUES (%s,%s,true) RETURNING id", pid,d)
        self.check_end()
        self.assertEqual(self.one("SELECT ST_AsEWKB(geom) FROM prestations_effectives WHERE id=%s",pid),
                         self.one("SELECT ST_AsEWKB(geom) FROM digues WHERE id=%s",self.digue))
        self.denied("SELECT reclasser('desordres','reseaux_equipements',%s,revision_reclassement('desordres',%s),%s,true)",d,d,NETWORK)
        self.db.execute("""UPDATE prestations SET mode_geometrique='PROPRE',origine_mesures='Prestation',
                           geom=ST_GeomFromText('GEOMETRYCOLLECTION(POINT(1 1),LINESTRING(0 1,4 1),POLYGON((0 0,5 0,5 4,0 4,0 0)))',2154) WHERE id=%s""",(pid,))
        self.check_end()
        original=self.db.execute(CAPTURE,(pid,)).fetchone()
        self.db.execute("UPDATE prestations_objets SET contribue_emprise=false WHERE id=%s",(link,))
        self.db.execute("UPDATE desordres SET geometry=ST_SetSRID(ST_Point(9,9),2154) WHERE id=%s",(d,))
        self.assertEqual(self.db.execute(CAPTURE,(pid,)).fetchone(),original)
        self.db.execute("UPDATE prestations SET geom=ST_SetSRID(ST_Point(4,4),2154) WHERE id=%s",(pid,))
        corrected=self.db.execute(CAPTURE,(pid,)).fetchone()
        self.assertNotEqual(corrected[0],original[0])
        self.assertGreater(corrected[1],original[1])
        self.assertEqual(corrected[2:5],(1,None,None))

    def test_derniers_contributeurs_concurrents(self):
        for isolation in ("READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"):
            with self.subTest(isolation=isolation):
                pid = self.work()
                objects = [self.disorder(), self.disorder()]
                self.db.execute("UPDATE prestations SET mode_geometrique='ASSOCIATIONS',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s",(pid,))
                links = [self.one("INSERT INTO prestations_objets(prestation_id,desordre_id,contribue_emprise) VALUES (%s,%s,true) RETURNING id",pid,obj) for obj in objects]
                self.db.commit()
                self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE id=ANY(%s::uuid[])",(objects,))
                self.addCleanup(self.admin.execute,"DELETE FROM prestations WHERE id=%s",(pid,))
                self.addCleanup(self._clear_work,pid)
                with closing(self.connect()) as a, closing(self.connect()) as b, ThreadPoolExecutor(1) as pool:
                    b.rollback()
                    b.execute("SET TRANSACTION ISOLATION LEVEL " + isolation)
                    b.execute(f'SET search_path=pg_catalog,extensions,"{SCHEMA}"')
                    b.execute("SELECT id FROM prestations WHERE id=%s",(pid,))
                    a.execute("DELETE FROM prestations_objets WHERE id=%s",(links[0],))
                    started=Event()
                    def remove():
                        started.set()
                        try:
                            b.execute("DELETE FROM prestations_objets WHERE id=%s",(links[1],))
                            b.commit()
                            return None
                        except psycopg.Error as error:
                            b.rollback()
                            return error.sqlstate
                    future=pool.submit(remove)
                    self.assertTrue(started.wait(2))
                    a.commit()
                    self.assertEqual(future.result(timeout=10),"23514" if isolation=="READ COMMITTED" else "40001")
                self.assertEqual(self.one("SELECT count(*) FROM prestations_objets WHERE prestation_id=%s AND contribue_emprise",pid),1)

    def _clear_work(self, pid):
        with self.admin.transaction():
            self.admin.execute("UPDATE prestations SET mode_geometrique='PARENT',geom=NULL,origine_mesures=NULL,capture_le=NULL WHERE id=%s",(pid,))
            self.admin.execute("DELETE FROM prestations_objets WHERE prestation_id=%s",(pid,))

    def test_chronologie_concurrente(self):
        # Deux ordres et trois niveaux d'isolation, avec insertion,
        # modification de date et changement de rattachement.
        for isolation in ("READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"):
            for operation in ("insert", "update", "reparent"):
                for observation_first in (True, False):
                    with self.subTest(isolation=isolation, operation=operation,
                                      observation_first=observation_first):
                        obj = self.disorder()
                        parent = self.disorder() if operation == "reparent" else obj
                        if operation == "insert":
                            observe = ("INSERT INTO observations(desordre_id,date_observation) VALUES (%s,'2024-02-01')", (obj,))
                        else:
                            visit = self.one("""INSERT INTO observations(desordre_id,date_observation)
                                VALUES (%s,%s) RETURNING id""", parent,
                                "2024-04-01" if operation == "update" else "2024-02-01")
                            observe = ("UPDATE observations SET date_observation='2024-02-01',desordre_id=%s WHERE id=%s", (obj,visit))
                        self.db.commit()
                        targets = list({obj,parent})
                        self.addCleanup(self.admin.execute,
                            "DELETE FROM desordres WHERE id=ANY(%s::uuid[])", (targets,))
                        self.addCleanup(self.admin.execute,
                            "DELETE FROM observations WHERE desordre_id=ANY(%s::uuid[])", (targets,))
                        move = ("UPDATE desordres SET date_debut='2024-03-01' WHERE id=%s", (obj,))
                        first, second = (observe,move) if observation_first else (move,observe)
                        with closing(self.connect()) as a, closing(self.connect()) as b:
                            b.rollback()
                            b.execute("SET TRANSACTION ISOLATION LEVEL "+isolation)
                            b.execute(f'SET LOCAL search_path=pg_catalog,extensions,"{SCHEMA}"')
                            b.execute("SELECT date_debut FROM desordres WHERE id=%s",(obj,))
                            a.execute(*first)
                            with ThreadPoolExecutor(1) as pool:
                                ready = Event()
                                def competing():
                                    ready.set()
                                    try:
                                        b.execute(*second)
                                        b.commit()
                                    except (psycopg.errors.CheckViolation,psycopg.errors.SerializationFailure) as exc:
                                        b.rollback()
                                        return exc.sqlstate
                                    return "commis"
                                future = pool.submit(competing)
                                self.assertTrue(ready.wait(5))
                                a.commit()
                                self.assertIn(future.result(timeout=10),("23514","40001"))
                        self.assertFalse(self.admin.execute("""SELECT EXISTS(SELECT FROM observations o
                            JOIN desordres d ON d.id=o.desordre_id WHERE d.id=%s AND o.date_observation<d.date_debut)""",
                            (obj,)).fetchone()[0])

    def test_chronologie_rattachement_et_independance(self):
        first, second = self.disorder(), self.disorder()
        visit = self.one("""INSERT INTO observations(desordre_id,date_observation)
                            VALUES (%s,'2024-02-01') RETURNING id""",first)
        self.db.commit()
        self.addCleanup(self.admin.execute,"DELETE FROM desordres WHERE id=ANY(%s::uuid[])",([first,second],))
        self.addCleanup(self.admin.execute,"DELETE FROM observations WHERE id=%s",(visit,))
        with closing(self.connect()) as a, closing(self.connect()) as b:
            a.execute("UPDATE desordres SET date_debut='2024-03-01' WHERE id=%s",(second,))
            # Le premier désordre reste modifiable indépendamment.
            b.execute("UPDATE observations SET date_observation='2024-02-02' WHERE id=%s",(visit,))
            b.commit()
            a.commit()
        self.denied("UPDATE observations SET desordre_id=%s WHERE id=%s",second,visit)
        self.db.execute("UPDATE observations SET desordre_id=%s,date_observation='2024-03-02' WHERE id=%s",(second,visit))
        self.denied("UPDATE desordres SET date_debut='2024-04-01' WHERE id=%s",second)
        self.db.rollback()
        self.assertEqual(self.one("SELECT desordre_id FROM observations WHERE id=%s",visit),first)
