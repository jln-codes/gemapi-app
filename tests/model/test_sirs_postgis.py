"""Qualification SQL GEMAPI, exclusivement dans des clusters privés sans TCP."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

import psycopg2

MODEL = Path(__file__).resolve().parents[2] / "model"
sys.path.insert(0, str(MODEL))
import install
from gemapi.compatibility import MODEL_SIGNATURE, MODEL_STRUCTURE

SHAPES = {
    "point": "POINT(0 0)", "points": "MULTIPOINT((0 0),(1 1))",
    "ligne": "LINESTRING(0 0,10 0)", "lignes": "MULTILINESTRING((0 0,2 0),(2 0,4 1))",
    "surface": "POLYGON((0 0,4 0,4 4,0 0))",
    "surfaces": "MULTIPOLYGON(((0 0,4 0,4 4,0 0)))",
}
ALL = set(SHAPES)
CONTRACT = {
    "digues": ("geom", {"ligne"}), "ah_sections": ("geom_reference", {"ligne"}),
    "ah_ouvrage": ("geom", {"ligne"}), "ah_stockage": ("geom", {"surface"}),
    "milieux_naturels": ("geom", {"surfaces"}),
    "parties_physiques": ("geometry", {"ligne","lignes","surface","surfaces"}),
    "structures_constitutives": ("geometry", {"ligne","lignes","surface","surfaces"}),
    "equipements_mesure": ("geometry", {"point","points"}),
    "cheminements": ("geometry", {"ligne","lignes"}),
    **{t: ("geometry", ALL) for t in ("ouvrages_hydrauliques","ouvrages_particuliers","reseaux_equipements","vegetation","desordres")},
    "prestations": ("geom", ALL),
}


def insert(cursor, table, **fields):
    if table.rsplit(".",1)[-1] in {'ouvrages_particuliers', 'equipements_mesure', 'ah_stockage', 'vegetation', 'systemes', 'digues', 'ah_sections', 'milieux_naturels', 'ah', 'parties_physiques', 'structures_constitutives', 'desordres', 'reseaux_equipements', 'ouvrages_hydrauliques', 'cheminements', 'ah_ouvrage'} and "date_debut" not in fields:
        fields["date_debut"] = "2024-01-01"
    columns = ", ".join(fields)
    params = ", ".join(["%s"] * len(fields))
    values = f"({columns}) VALUES ({params})" if fields else "DEFAULT VALUES"
    cursor.execute(f"INSERT INTO {table} {values} RETURNING id", tuple(fields.values()))
    return cursor.fetchone()[0]


def fixtures(c):
    ids = {key: insert(c, table, nom="Recette fictive") for key,table in (
        ("prestataire_id","prestataires"), ("technicien_id","techniciens"))}
    ids["ah_id"] = insert(c,"ah",designation="AH fictif")
    for key, table in (("statut_id","statuts_prestations"), ("type_prestation_id","types_prestations"),
                       ("type_structure_id","types_structure"), ("type_id","types_equipement_mesure")):
        c.execute(f"SELECT id FROM {table} ORDER BY id LIMIT 1")
        ids[key] = c.fetchone()[0]
    ids["systeme_endiguement_id"] = insert(c, "systemes", designation="Protection fictive")
    ids["digue_id"] = insert(c, "digues", systeme_endiguement_id=ids["systeme_endiguement_id"],
                             designation="Digue témoin", geom="SRID=3950;LINESTRING(0 0,100 0)")
    return ids


def business_fields(table, ids):
    target = {"digue_id": ids["digue_id"]}
    if table == "prestations":
        return {key: ids[key] for key in ("digue_id","prestataire_id","technicien_id","statut_id","type_prestation_id")} | {
            "date_debut": "2026-01-01", "date_fin": "2026-01-01", "origine_mesures": "Prestation",
            "capture_le": "2026-01-01T10:00:00Z",
        }
    return {
        "digues": {"systeme_endiguement_id":ids["systeme_endiguement_id"], "designation":"Essai"},
        "ah_sections": {"ah_id":ids["ah_id"], "designation":"Section","valid":True},
        "ah_ouvrage":{"ah_id":ids["ah_id"],"designation":"Témoin"}, "ah_stockage":{"ah_id":ids["ah_id"],"designation":"Stockage"},
        "milieux_naturels":{"designation":"Site"}, "parties_physiques":{**target,"type_partie_id":"RISBERME"},
        "structures_constitutives":{**target,"type_structure_id":ids["type_structure_id"]},
        "equipements_mesure":{**target,"type_id":ids["type_id"]},
        "ouvrages_hydrauliques":target, "ouvrages_particuliers":target,
        "cheminements":{**target,"designation":"Sentier","type_cheminement_id":"PAS"},
        "vegetation":{**target,"designation":"Forêt","famille_vegetation":"ARBRES"},
        "desordres":target, "reseaux_equipements":target,
    }[table]


class Qualification:
    @classmethod
    def connect(cls, login="postgres", database="qualification"):
        db = psycopg2.connect(host=str(cls.directory), port=5432, dbname=database, user=login,
                              options=f"-c search_path=pg_catalog,{cls.extension},gemapi -c statement_timeout=15000")
        with db.cursor() as c:
            c.execute("SELECT inet_server_addr() IS NULL, current_database()")
            destination = c.fetchone()
        db.rollback()
        if destination != (True, database) or db.info.host != str(cls.directory):
            db.close()
            raise RuntimeError(f"Destination de qualification inattendue {destination}")
        return db

    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory(prefix="gemapi-sirs-pg-")
        cls.addClassCleanup(temporary.cleanup)
        cls.directory = Path(temporary.name).resolve()
        data = cls.directory / "data"
        binaries = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
        subprocess.run([binaries / "initdb", "-D", data, "-U", "postgres", "-A", "trust",
                        "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
        pg_ctl = [binaries / "pg_ctl", "-D", data]
        try:
            subprocess.run([*pg_ctl, "-l", cls.directory / "log", "-o",
                            f"-c listen_addresses='' -k '{cls.directory}' -p 5432", "-w", "start"], check=True)
        except subprocess.CalledProcessError as exc:
            raise RuntimeError((cls.directory / "log").read_text()) from exc
        cls.addClassCleanup(subprocess.run, [*pg_ctl, "-m", "fast", "-w", "stop"], check=True)
        with closing(cls.connect(database="postgres")) as admin:
            admin.autocommit = True
            with admin.cursor() as c:
                c.execute("SHOW data_directory")
                assert Path(c.fetchone()[0]).resolve() == data
                c.execute("CREATE DATABASE qualification")
        with closing(cls.connect()) as db, db.cursor() as c:
            db.autocommit = True
            # The extension installation may take longer than an individual assertion.
            c.execute("SET statement_timeout = '5min'")
            if cls.extension == "public":
                c.execute("CREATE EXTENSION postgis WITH SCHEMA public")
            else:
                c.execute("CREATE SCHEMA extensions; CREATE EXTENSION postgis WITH SCHEMA extensions")
            c.execute(install.transaction(install.install("gemapi", 3950)))
            for group in install.PROFILES:
                c.execute(f"CREATE ROLE {group} NOLOGIN")
            c.execute("GRANT milieux_consultation TO milieux_prestations; GRANT milieux_prestations TO milieux_patrimoine")
            c.execute(f"GRANT USAGE ON SCHEMA {cls.extension} TO milieux_consultation")
            c.execute(install.transaction(install.permissions("gemapi", install.PROFILES)))
            c.execute("SELECT current_setting('server_version'), PostGIS_Lib_Version()")
            print(f"Qualification {cls.extension}, PostgreSQL/PostGIS {c.fetchone()}", flush=True)
            for role in ("consultation", "prestations", "patrimoine"):
                c.execute(f"CREATE ROLE test_{role} LOGIN IN ROLE milieux_{role}")
            db.autocommit = False
            cls.ids = fixtures(c)
            db.commit()

    def setUp(self):
        self.db = self.connect()
        self.addCleanup(self.db.close)
        self.c = self.db.cursor()
        self.addCleanup(self.c.close)

    def rows(self, statement, params=()):
        self.c.execute(statement, params or None)
        return self.c.fetchall()

    def one(self, statement, params=()):
        return self.rows(statement, params)[0][0]

    @contextmanager
    def rejected(self, code, constraint=None, message=None):
        self.c.execute("SAVEPOINT refused")
        with self.assertRaises(psycopg2.Error) as error:
            yield
        self.c.execute("ROLLBACK TO SAVEPOINT refused; RELEASE SAVEPOINT refused")
        if code is not None:
            self.assertEqual(error.exception.pgcode, code)
        if message:
            self.assertIn(message, str(error.exception))
        if constraint:
            self.assertEqual(error.exception.diag.constraint_name, constraint)

    def test_postgis_absent_sans_modification(self):
        with closing(self.connect(database="postgres")) as empty, empty.cursor() as c:
            with self.assertRaisesRegex(psycopg2.Error, "PostGIS absent"):
                c.execute(install.transaction(install.install("sans_extension")))
            empty.rollback()
            c.execute("SELECT to_regnamespace('sans_extension'), EXISTS "
                      "(SELECT FROM pg_catalog.pg_extension WHERE extname='postgis')")
            self.assertEqual(c.fetchone(), (None, False))

    def test_droits_par_defaut_du_schema_neuf(self):
        with self.assertRaisesRegex(ValueError, "réservé"):
            install.install("$user")
        self.c.execute("ALTER DEFAULT PRIVILEGES GRANT CREATE ON SCHEMAS TO PUBLIC")
        with self.rejected("P0001", message="CREATE accordé"):
            self.c.execute(install.install("destination_ouverte"))
        self.assertIsNone(self.one("SELECT to_regnamespace('destination_ouverte')"))

    def test_installation_sur_base_occupee(self):
        # Le script gère sa propre transaction. Une deuxième installation doit laisser le premier état intact.
        with self.assertRaisesRegex(psycopg2.Error, "Installation neuve requise"):
            self.c.execute(install.transaction(install.install("gemapi", 3950)))
        self.db.rollback()
        self.assertEqual(self.one("SELECT count(*) FROM gemapi.types_partie_physique"), 7)

    def test_matrice_geometrique(self):
        for table, (column, accepted) in CONTRACT.items():
            fields = business_fields(table, self.ids)
            for shape, wkt in SHAPES.items():
                with self.subTest(table=table, shape=shape):
                    values = {**fields,column:"SRID=3950;"+wkt}
                    if shape in accepted:
                        uid = insert(self.c, table, **values)
                        self.assertEqual(self.one(f"SELECT ST_AsText({column}) FROM {table} WHERE id=%s", (uid,)),
                                         self.one("SELECT ST_AsText(ST_GeomFromText(%s))", (wkt,)))
                    else:
                        with self.rejected(None):
                            insert(self.c, table, **values)
            for invalid in [None,"SRID=2154;"+SHAPES[sorted(accepted)[0]],
                            "SRID=3950;GEOMETRYCOLLECTION(POINT(1 1))","SRID=3950;POINT Z(0 0 1)",
                            "SRID=3950;LINESTRING EMPTY","SRID=3950;POLYGON((0 0,2 2,0 2,2 0,0 0))"]:
                with self.subTest(table=table, invalid=invalid), self.rejected(None):
                    insert(self.c, table, **{**fields,column:invalid})

    def test_noms_perimetres(self):
        for table in ("contour_administratif", "bassin_hydrographique"):
            with self.subTest(table=table):
                self.assertEqual(self.rows(
                    "SELECT data_type,is_nullable,column_default FROM information_schema.columns "
                    "WHERE table_schema='gemapi' AND table_name=%s AND column_name='nom'", (table,)),
                    [("text", "YES", None)])
                uid = insert(self.c, table, id=1, geom="SRID=3950;MULTIPOLYGON(((0 0,4 0,4 4,0 0)))")
                self.assertEqual(self.rows(f"SELECT nom FROM {table} WHERE id=%s", (uid,)), [(None,)])
                self.c.execute(f"UPDATE {table} SET nom=%s WHERE id=%s", ("Périmètre d’essai", uid))
                self.assertEqual(self.rows(f"SELECT nom FROM {table} WHERE id=%s", (uid,)),
                                 [("Périmètre d’essai",)])
                self.c.execute(f"UPDATE {table} SET nom=NULL WHERE id=%s", (uid,))
                self.assertEqual(self.rows(f"SELECT nom FROM {table} WHERE id=%s", (uid,)), [(None,)])

    def test_localisation_et_designation(self):
        secondaires = {"structures_constitutives", "ouvrages_hydrauliques", "ouvrages_particuliers",
                       "equipements_mesure", "cheminements", "vegetation", "reseaux_equipements"}
        familles = {"systemes", "cours_eau", "ah", "milieux_naturels", "digues", "ah_sections", "ah_ouvrage",
                    "ah_stockage", "troncons_virtuels", "parties_physiques", "desordres", "observations",
                    "prestations", "photos"} | secondaires
        self.assertEqual(len(familles), 21)
        cols = self.rows("""SELECT table_name,column_name,is_nullable,column_default
            FROM information_schema.columns WHERE table_schema='gemapi' AND table_name IN %s""",(tuple(familles),))
        for table in sorted(familles):
            with self.subTest(table=table):
                fields = {name:(nullable,default) for family,name,nullable,default in cols if family==table}
                self.assertIn("designation",fields)
                self.assertFalse({"libelle","nom","intitule","position","rive"} & fields.keys())
                allowed = {"cote_id","position_id"} if table in secondaires | {"desordres","prestations"} else set()
                if table == "parties_physiques":
                    allowed = {"cote_id"}
                    self.assertFalse({"type_rive_id","typologie_troncon_id"} & fields.keys())
                if table == "prestations":
                    allowed.add("rive_id")
                self.assertEqual({"cote_id","position_id","rive_id"} & fields.keys(),allowed)
                for key in allowed:
                    prefix = {"cote_id":"Cote","position_id":"Position","rive_id":"Rive"}[key]
                    self.assertEqual(fields[key],("NO",f"'Ref{prefix}:99'::text"))
        self.assertIsNone(self.one("SELECT to_regclass('gemapi.typologies_troncon')"))
        for table,prefix,entries in [
            ("cotes","Cote",{1:"Côté eau",2:"Côté terre",5:"Les deux côtés",99:"Indéfini"}),
            ("positions","Position",{11:"Berge",6:"Talus",8:"Crête",16:"Risberme",10:"Franc-bord",17:"Lit",
                                     7:"Plusieurs parties",18:"Pied de talus",19:"Sommet de talus",20:"Corps de digue",99:"Indéfini"}),
            ("rives","Rive",{1:"Gauche",2:"Droite",3:"Les deux",99:"Indéfini"}),
        ]:
            self.assertEqual(dict(self.rows(f"SELECT id,libelle FROM {table}")),
                             {f"Ref{prefix}:{n}":v for n,v in entries.items()})
        self.assertEqual({v for v, in self.rows("SELECT libelle FROM types_partie_physique")},
                         {"Berge","Talus","Crête","Risberme","Franc-bord","Lit","Indéfini"})

    def test_matrice_de_filiation(self):
        # Matrice métier contrôlée indépendamment de la configuration de l'éditeur HTTP.
        parties = {"digues","ah_sections","ah_ouvrage"}
        quatre = parties | {"ah_stockage"}
        cinq = quatre | {"milieux_naturels"}
        treize = cinq | {"parties_physiques","structures_constitutives","ouvrages_hydrauliques","ouvrages_particuliers",
                        "equipements_mesure","cheminements","vegetation","reseaux_equipements"}
        parents = {"systemes":set(),"ah":set(),"cours_eau":set(),"milieux_naturels":set(),
                   "digues":{"systemes"},"troncons_virtuels":{"digues"},
                   "ah_sections":{"ah"},"ah_ouvrage":{"ah"},"ah_stockage":{"ah"},"parties_physiques":parties,
                   "structures_constitutives":quatre,"ouvrages_hydrauliques":quatre,"equipements_mesure":quatre,
                   "reseaux_equipements":cinq,"ouvrages_particuliers":cinq,"cheminements":cinq,"vegetation":cinq,"desordres":treize,
                   "observations":treize|{"desordres"},"prestations":treize|{"cours_eau"},"photos":{"observations","prestations"}}
        foreign_keys = self.rows("""SELECT c.relname,p.relname FROM pg_constraint k
            JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
            WHERE k.connamespace='gemapi'::regnamespace AND k.contype='f' AND p.relname IN %s""",(tuple(parents),))
        for table,allowed in parents.items():
            descriptive = {"cours_eau"} if table in {"ah","digues"} else set()
            self.assertEqual({parent for source,parent in foreign_keys if source==table}, allowed | descriptive, table)
        for table in ("ouvrages_particuliers","equipements_mesure"):
            fields = business_fields(table,self.ids)
            fields.pop("digue_id")
            fields["geometry"] = "SRID=3950;POINT(0 0)"
            with self.rejected("23514"):
                insert(self.c,table,**fields)
            with self.rejected("23514"):
                insert(self.c,table,**fields,digue_id=self.ids["digue_id"],ah_ouvrage_id=self.ids["ah_id"])
            uid = insert(self.c,table,**fields,digue_id=self.ids["digue_id"])
            with self.rejected("23514"):
                self.c.execute(f"UPDATE {table} SET digue_id=NULL WHERE id=%s",(uid,))
            self.assertEqual(self.one(f"SELECT digue_id FROM {table} WHERE id=%s",(uid,)),self.ids["digue_id"])

    def test_localisation_independante_et_transfert(self):
        crest = insert(self.c,"parties_physiques",type_partie_id="CRETE",cote_id="RefCote:1",
                      digue_id=self.ids["digue_id"],geometry="SRID=3950;"+SHAPES["ligne"])
        fields = business_fields("prestations",self.ids)
        fields.pop("digue_id")
        fields.update(geom="SRID=3950;"+SHAPES["ligne"])
        river = insert(self.c,"cours_eau",designation="Rivière",source="Essai",geom="SRID=3950;"+SHAPES["lignes"])
        uid = insert(self.c,"prestations",cours_eau_id=river,rive_id="RefRive:1",position_id="RefPosition:17",
                     **fields)
        self.c.execute("SET CONSTRAINTS ALL IMMEDIATE")
        with self.rejected("23514"):
            self.c.execute("UPDATE prestations SET cours_eau_id=NULL,partie_physique_id=%s WHERE id=%s",(crest,uid))
        self.assertEqual(self.rows("SELECT cours_eau_id,partie_physique_id,rive_id FROM prestations WHERE id=%s",(uid,)),
                         [(river,None,"RefRive:1")])
        self.c.execute("SET CONSTRAINTS ALL DEFERRED")
        self.c.execute("UPDATE prestations SET cours_eau_id=NULL WHERE id=%s",(uid,))
        self.c.execute("UPDATE prestations SET partie_physique_id=%s,cote_id='RefCote:2',rive_id='RefRive:99' WHERE id=%s",(crest,uid))
        self.c.execute("SET CONSTRAINTS ALL IMMEDIATE")
        self.assertEqual(self.rows("SELECT cote_id,position_id,rive_id FROM prestations_fiches WHERE id=%s",(uid,)),
                         [("RefCote:2","RefPosition:17","RefRive:99")])
        self.assertEqual(self.one("SELECT cote_id FROM parties_physiques WHERE id=%s",(crest,)),"RefCote:1")
        for field in ("cote_id","position_id","rive_id"):
            with self.rejected("23502"):
                self.c.execute(f"UPDATE prestations SET {field}=NULL WHERE id=%s",(uid,))
            with self.rejected("23503"):
                self.c.execute(f"UPDATE prestations SET {field}='inconnue' WHERE id=%s",(uid,))

    def photo_parents(self):
        visit = insert(self.c,"observations",date_observation="2026-01-01",digue_id=self.ids["digue_id"])
        work = insert(self.c,"prestations",**business_fields("prestations",self.ids),geom="SRID=3950;POINT(0 0)")
        return visit,work

    def test_photographies_parents_et_ordre(self):
        visit,work = self.photo_parents()
        first = insert(self.c,"photos",prestation_id=work,date_photo="2026-02-01",storage_key="photos/prise.jpg")
        second = insert(self.c,"photos",prestation_id=work,date_photo="2026-02-01",commentaire="Commentaire sans fichier")
        third = insert(self.c,"photos",prestation_id=work,date_photo="2026-02-02",storage_key="photos/autre.jpg")
        insert(self.c,"photos",observation_id=visit)
        self.assertEqual(self.rows("SELECT id FROM photos WHERE prestation_id=%s ORDER BY date_photo DESC,id",(work,)),
                         [(uid,) for uid in [third,*sorted((first,second))]])
        self.assertEqual(self.rows("SELECT date_photo,storage_key FROM photos WHERE observation_id=%s",(visit,)),[(None,None)])
        for conditions,sqlstate in [
            ({}, "23514"), ({"prestation_id":work,"observation_id":visit}, "23514"),
            ({"prestation_id":work,"date_photo":"2026-02-30"}, "22008"),
            ({"prestation_id":work,"storage_key":""}, "23514"), ({"prestation_id":work,"storage_key":"  "}, "23514"),
            ({"observation_id":visit,"storage_key":"photos/prise.jpg"}, "23505"),
        ]:
            with self.subTest(conditions=conditions),self.rejected(sqlstate):
                insert(self.c,"photos",**conditions)
        for family,uid in [("observations",visit),("prestations",work)]:
            with self.rejected("23503"):
                self.c.execute(f"DELETE FROM {family} WHERE id=%s",(uid,))
        self.assertFalse(self.rows("""SELECT FROM information_schema.columns WHERE table_schema='gemapi'
            AND table_name IN ('prestations','prestations_fiches')
            AND column_name IN ('photo_1','photo_2','photo_1_commentaire','photo_2_commentaire')"""))
        # Vérifier les index utilisables pour la sélection des deux premiers clichés par parent.
        indexes = self.rows("""SELECT array_agg(a.attname::text ORDER BY u.ordre) FROM pg_index i
            CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS u(attnum,ordre)
            JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=u.attnum
            WHERE i.indrelid='gemapi.photos'::regclass GROUP BY i.indexrelid""")
        for parent in ("observation_id","prestation_id"):
            self.assertIn(([parent,"date_photo","id"],),indexes)

    def test_photographies_droits_effectifs(self):
        visit,work = self.photo_parents()
        visit_pic = insert(self.c,"photos",observation_id=visit)
        work_pic = insert(self.c,"photos",prestation_id=work)
        self.db.commit()
        for role in ("consultation","prestations","patrimoine"):
            with closing(self.connect("test_"+role)) as db,db.cursor() as c:
                for action in ("INSERT","UPDATE","DELETE"):
                    c.execute("SELECT photo_parent_editable(false,%s),photo_parent_editable(true,%s)",(action,action))
                    self.assertEqual(c.fetchone(),(role=="patrimoine",role!="consultation"))
                c.execute("SELECT count(*) FROM photos WHERE id IN (%s,%s)",(visit_pic,work_pic))
                self.assertEqual(c.fetchone(),(2,))
                for family,uid in [("observation_id",visit),("prestation_id",work)]:
                    allowed = role=="patrimoine" or (role=="prestations" and family=="prestation_id")
                    if allowed:
                        pic = insert(c,"photos",**{family:uid})
                        c.execute("UPDATE photos SET commentaire='Vue' WHERE id=%s AND version=1 RETURNING version,modifie_par",(pic,))
                        self.assertEqual(c.fetchone(),(2,"test_"+role))
                        c.execute("DELETE FROM photos WHERE id=%s AND version=1",(pic,))
                        self.assertEqual(c.rowcount,0)
                        c.execute("DELETE FROM photos WHERE id=%s AND version=2",(pic,))
                        self.assertEqual(c.rowcount,1)
                        db.commit()
                    else:
                        with self.assertRaises(psycopg2.errors.InsufficientPrivilege):
                            insert(c,"photos",**{family:uid})
                        db.rollback()
                if role=="prestations":
                    c.execute("UPDATE photos SET commentaire='Rejet' WHERE id=%s",(visit_pic,))
                    self.assertEqual(c.rowcount,0)
                    c.execute("DELETE FROM photos WHERE id=%s",(visit_pic,))
                    self.assertEqual(c.rowcount,0)
                    c.execute("UPDATE photos SET observation_id=NULL,prestation_id=%s WHERE id=%s",(work,visit_pic))
                    self.assertEqual(c.rowcount,0)
                    with self.assertRaises(psycopg2.errors.InsufficientPrivilege):
                        c.execute("UPDATE photos SET observation_id=%s,prestation_id=NULL WHERE id=%s",(visit,work_pic))
                    db.rollback()
                if role=="patrimoine":
                    c.execute("UPDATE photos SET observation_id=%s,prestation_id=NULL WHERE id=%s RETURNING version",(visit,work_pic))
                    self.assertEqual(c.fetchone(),(2,))
                    c.execute("UPDATE photos SET observation_id=NULL,prestation_id=%s WHERE id=%s RETURNING version",(work,work_pic))
                    self.assertEqual(c.fetchone(),(3,))
                    db.commit()
        self.c.execute("ALTER TABLE photos DISABLE ROW LEVEL SECURITY")
        signature,_ = self.rows(MODEL_STRUCTURE,("gemapi",))[0]
        self.assertNotEqual(signature,MODEL_SIGNATURE)
        self.db.rollback()

    def test_photographies_cle_concurrente(self):
        _,work = self.photo_parents()
        self.db.commit()
        key = "photos/prise-concurrente.jpg"
        with closing(self.connect("test_prestations")) as first,first.cursor() as a, \
                closing(self.connect("test_patrimoine")) as second,second.cursor() as b:
            pic = insert(a,"photos",prestation_id=work,storage_key=key)
            other_pid = second.get_backend_pid()
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(insert,b,"photos",prestation_id=work,storage_key=key)
                try:
                    deadline = time.monotonic() + 10
                    while time.monotonic() < deadline:
                        self.c.execute("SELECT pg_stat_clear_snapshot()")
                        if self.one("SELECT wait_event_type='Lock' FROM pg_stat_activity WHERE pid=%s",(other_pid,)):
                            break
                        time.sleep(.025)
                    else:
                        self.fail("Le second ajout n’a pas attendu la confirmation du premier.")
                    first.commit()
                    with self.assertRaises(psycopg2.errors.UniqueViolation):
                        pending.result(timeout=10)
                finally:
                    first.rollback()
                second.rollback()
                other = insert(b,"photos",prestation_id=work,storage_key=key+".distinct")
                second.commit()
            self.assertEqual(self.rows("SELECT id FROM photos WHERE prestation_id=%s ORDER BY date_photo DESC,id",(work,)),
                             [(uid,) for uid in sorted((pic,other))])

    def test_photographies_revocation_en_session(self):
        visit,work = self.photo_parents()
        self.c.execute("CREATE ROLE photo_personne LOGIN IN ROLE milieux_patrimoine")
        self.db.commit()
        with closing(self.connect("photo_personne")) as editor, editor.cursor() as c:
            c.execute("SELECT photo_parent_editable(false,'INSERT')")
            self.assertTrue(c.fetchone()[0])
            editor.commit()
            self.c.execute("GRANT milieux_prestations TO photo_personne; REVOKE milieux_patrimoine FROM photo_personne")
            self.db.commit()
            c.execute("SELECT photo_parent_editable(false,'INSERT'),photo_parent_editable(true,'INSERT')")
            self.assertEqual(c.fetchone(),(False,True))
            with self.assertRaises(psycopg2.errors.InsufficientPrivilege):
                insert(c,"photos",observation_id=visit)
            editor.rollback()
            self.assertIsNotNone(insert(c,"photos",prestation_id=work))
            editor.commit()

    def test_supports_et_cles(self):
        supports = {
            "digues":"digue_id", "ah_ouvrage":"ah_ouvrage_id", "ah_stockage":"ah_stockage_id",
            "ah_sections":"ah_section_id", "milieux_naturels":"milieu_naturel_id",
            "parties_physiques":"partie_physique_id", "structures_constitutives":"structure_id",
            "ouvrages_hydrauliques":"ouvrage_hydraulique_id", "ouvrages_particuliers":"ouvrage_particulier_id",
            "reseaux_equipements":"reseau_equipement_id", "equipements_mesure":"equipement_mesure_id", "cheminements":"cheminement_id","vegetation":"vegetation_id",
        }
        ids = {}
        for table, key in supports.items():
            col, allowed = CONTRACT[table]
            ids[key] = insert(self.c, table, **business_fields(table,self.ids),
                              **{col:"SRID=3950;"+SHAPES[sorted(allowed)[0]]})
        ids["cours_eau_id"] = insert(self.c,"cours_eau",designation="Cours fictif",source="Test",geom="SRID=3950;"+SHAPES["lignes"])
        prestation = business_fields("prestations",self.ids)
        prestation.pop("digue_id")
        for key, uid in ids.items():
            insert(self.c,"prestations",**prestation,geom="SRID=3950;"+SHAPES["point"],**{key:uid})
            if key != "cours_eau_id":
                damage = insert(self.c,"desordres",geometry="SRID=3950;"+SHAPES["ligne"],**{key:uid})
                for relation, target in [(key,uid),("desordre_id",damage)]:
                    visit = insert(self.c,"observations",date_observation="2026-01-01",**{relation:target})
                    insert(self.c,"photos",observation_id=visit)
        self.c.execute("SET CONSTRAINTS ALL IMMEDIATE")
        for table, fields in [
            ("prestations",{**prestation,"geom":"SRID=3950;"+SHAPES["point"]}),
            ("desordres",{"geometry":"SRID=3950;"+SHAPES["ligne"]}),
            ("observations",{"date_observation":"2026-01-01"}),
        ]:
            for targets in ({},{"digue_id":ids["digue_id"],"milieu_naturel_id":ids["milieu_naturel_id"]}):
                with self.subTest(table=table, targets=list(targets)), self.rejected("23514"):
                    insert(self.c,table,**fields,**targets)
        with self.rejected("23503"):
            self.c.execute("DELETE FROM digues WHERE id=%s",(ids["digue_id"],))

    def test_historique_et_identite(self):
        with closing(self.connect("test_prestations")) as writer, writer.cursor() as c:
            fields = business_fields("prestations",self.ids)
            fields.update(geom="SRID=3950;LINESTRING(0 0,100 0)",origine_mesures="Patrimoine de rattachement")
            uid = insert(c,"prestations",**fields)
            writer.commit()
            def snapshot():
                c.execute("SELECT ST_AsBinary(geom), longueur_m, capture_le, date_modification, modifie_par FROM prestations WHERE id=%s",(uid,))
                g,*other = c.fetchone()
                return (bytes(g), *other)
            initial = snapshot()
            self.assertEqual(initial[-1],"test_prestations")
            self.assertEqual(initial[1],100)
            self.c.execute("UPDATE digues SET geom=ST_Reverse(geom) WHERE id=%s",(fields["digue_id"],))
            self.db.commit()
            self.assertEqual(initial,snapshot())
            c.execute("UPDATE prestations SET description='Suivi' WHERE id=%s AND date_modification=%s",
                      (uid,initial[-2]))
            self.assertEqual(c.rowcount,1)
            writer.commit()
            self.assertEqual(initial[:3],snapshot()[:3])
            c.execute("UPDATE prestations SET description='Périmé' WHERE id=%s AND date_modification=%s",(uid,initial[-2]))
            self.assertEqual(c.rowcount,0)
            with self.assertRaises(psycopg2.errors.CheckViolation):
                c.execute("UPDATE prestations SET capture_le=now() WHERE id=%s",(uid,))
            writer.rollback()
            c.execute("UPDATE prestations p SET geom=d.geom,capture_le=now() FROM digues d WHERE p.id=%s AND d.id=p.digue_id",(uid,))
            writer.commit()
            self.assertNotEqual(initial[0],snapshot()[0])
            self.c.execute("UPDATE digues SET geom=ST_Reverse(geom) WHERE id=%s",(fields["digue_id"],))
            self.db.commit()

    def test_troncons_virtuels(self):
        ids = self.ids
        line = "SRID=3950;LINESTRING(0 0,100 0)"
        digue = insert(self.c,"digues",designation="Découpage",systeme_endiguement_id=ids["systeme_endiguement_id"],geom=line)
        def segment(a):
            return insert(self.c,"troncons_virtuels",digue_id=digue,debut_m=a)
        first, second = segment(0),segment(30)
        self.c.execute("SET CONSTRAINTS ALL IMMEDIATE")
        for x,expected in [(0,first),(30,second),(60,second),(99,second),(100,second),(101,None)]:
            self.assertEqual(self.one("SELECT troncon_virtuel_a(%s,%s)",(digue,x)),expected)
        for a in (-1,100,101):
            with self.rejected("23514"):
                segment(a)
        with self.rejected("23514"):
            self.c.execute("UPDATE digues SET geom=ST_Reverse(geom) WHERE id=%s",(digue,))
        self.c.execute("DELETE FROM troncons_virtuels WHERE digue_id=%s",(digue,))
        self.c.execute("UPDATE digues SET geom=ST_Reverse(geom) WHERE id=%s",(digue,))
        segment(0)
        new = segment(25)
        self.assertEqual(self.one("SELECT ST_X(ST_StartPoint(geom)) FROM troncons_virtuels_carte WHERE id=%s",(new,)),75)

    def test_trace_concurrente(self):
        digue = insert(self.c,"digues",designation="Deux agents",systeme_endiguement_id=self.ids["systeme_endiguement_id"],
                       geom="SRID=3950;LINESTRING(0 0,100 0)")
        self.db.commit()
        for iso in ("READ COMMITTED", "REPEATABLE READ"):
            with closing(self.connect("test_patrimoine")) as other, other.cursor() as c:
                c.execute("SET TRANSACTION ISOLATION LEVEL "+iso)
                c.execute("SELECT count(*) FROM troncons_virtuels")
                uid = insert(self.c,"troncons_virtuels",digue_id=digue,debut_m=0)
                self.db.commit()
                with self.assertRaises(psycopg2.Error) as error:
                    c.execute("UPDATE digues SET geom=ST_LineSubstring(geom,0,.5) WHERE id=%s",(digue,))
                    other.commit()
                self.assertIn(error.exception.pgcode,("40001","23514"))
                self.c.execute("DELETE FROM troncons_virtuels WHERE id=%s",(uid,))
                self.db.commit()

    def test_catalogue_et_profils(self):
        self.assertEqual(self.rows(MODEL_STRUCTURE, ("gemapi",)), [(MODEL_SIGNATURE, True)])
        technical = ("web_revisions","web_recus","web_imports","_verrous_traces", "_verrous_chronologie","_compositions","_reclassement")
        self.assertEqual(self.one("""SELECT count(*) FROM information_schema.columns c
            JOIN information_schema.tables t USING (table_catalog,table_schema,table_name)
            WHERE c.table_schema='gemapi' AND t.table_type='BASE TABLE' AND c.table_name NOT IN %s""",
            (technical,)), 500)
        business = self.rows("""SELECT c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='gemapi' AND c.relkind IN ('r','v') AND c.relname NOT IN %s""",(technical,))
        self.assertEqual(Counter(kind for _,kind in business), {"r": 49, "v": 4})
        self.assertEqual({name for name, kind in business if kind == "v"}, {
            "prestations_fiches", "prestations__ah", "prestations__milieux_naturels", "troncons_virtuels_carte",
        })
        self.assertEqual(self.rows("SELECT (SELECT count(*) FROM types_cheminement),(SELECT count(*) FROM types_ouvrage_particulier),(SELECT count(*) FROM types_ouvrage_hydraulique)"),[(8,12,22)])
        mutable = set(CONTRACT) | {"ah","systemes","cours_eau","observations","photos","troncons_virtuels","communes"}
        for role in ("consultation","prestations","patrimoine"):
            with closing(self.connect("test_"+role)) as db, db.cursor() as c:
                for table, kind in business:
                    expected = ((table in {"prestations","prestations_objets","photos"} and role!="consultation") or (table in mutable and role=="patrimoine"))
                    territory = table in ("contour_administratif","bassin_hydrographique") and role=="patrimoine"
                    c.execute("SELECT has_table_privilege(%s,'SELECT'),has_table_privilege(%s,'INSERT'),has_table_privilege(%s,'UPDATE'),has_table_privilege(%s,'DELETE'),has_table_privilege(%s,'TRUNCATE')",[table]*5)
                    self.assertEqual(c.fetchone(),(True,expected or territory,expected or territory,expected,False),(role,table))
                c.execute("""SELECT p.proname,p.proconfig IS NOT NULL FROM pg_proc p WHERE p.pronamespace='gemapi'::regnamespace AND p.prosecdef AND
                             (has_function_privilege(current_user,p.oid,'EXECUTE') OR p.proconfig IS NULL)""")
                allowed = {("confirmer_trace",True),("reclasser",True)} if role=="patrimoine" else set()
                self.assertEqual(set(c.fetchall()),allowed)

    def test_surfaces_calculees_et_rattachement(self):
        first = self.ids["ah_id"]
        second = insert(self.c, "ah", designation="Deuxième ouvrage", categorie="RC")
        self.assertIsNone(self.one("SELECT categorie FROM ah WHERE id=%s", (first,)))
        self.assertEqual(self.one("SELECT categorie FROM ah WHERE id=%s", (second,)), "RC")
        polygon = "SRID=3950;POLYGON((0 0,200 0,200 100,0 100,0 0))"
        zone = insert(self.c, "ah_stockage", ah_id=first, designation="Première zone", geom=polygon)
        twin = insert(self.c, "ah_stockage", ah_id=first, designation="Zone superposée", geom=polygon)
        self.assertEqual(self.rows("SELECT surface_m2,surface_ha,surface_km2 FROM ah_stockage WHERE id=%s",
                                   (zone,)), [(20000, 2, .02)])
        total = """SELECT a.id, coalesce(sum(s.surface_m2),0) FROM ah a
                   LEFT JOIN ah_stockage s ON s.ah_id=a.id WHERE a.id IN (%s,%s) GROUP BY a.id"""
        self.assertEqual(dict(self.rows(total, (first, second))), {first: 40000, second: 0})
        with self.rejected("428C9"):
            self.c.execute("UPDATE ah_stockage SET surface_ha=12 WHERE id=%s", (zone,))
        self.c.execute("SAVEPOINT before_move")
        self.c.execute("UPDATE ah_stockage SET ah_id=%s, geom=ST_Scale(geom,2,2) WHERE id=%s",
                       (second, twin))
        self.assertEqual(dict(self.rows(total, (first, second))), {first: 20000, second: 80000})
        self.c.execute("DELETE FROM ah_stockage WHERE id=%s", (zone,))
        self.assertEqual(dict(self.rows(total, (first, second))), {first: 0, second: 80000})
        self.c.execute("ROLLBACK TO SAVEPOINT before_move")
        self.assertEqual(dict(self.rows(total, (first, second))), {first: 40000, second: 0})

    def test_urgence_des_observations(self):
        fields = {"digue_id": self.ids["digue_id"], "date_observation": "2026-03-01"}
        fallback = insert(self.c, "observations", **fields)
        with self.rejected("23514"):
            insert(self.c, "observations", **fields, urgence_id="RefUrgence:3")
        disorder = insert(self.c,"desordres",digue_id=self.ids["digue_id"],geometry="SRID=3950;POINT(1 1)")
        fields = {"desordre_id":disorder, "date_observation":"2026-03-01"}
        explicit = insert(self.c, "observations", **fields, urgence_id="RefUrgence:3")
        with self.rejected("23502"):
            insert(self.c, "observations", **fields, urgence_id=None)
        with self.rejected("23503"):
            insert(self.c, "observations", **fields, urgence_id="inconnue")
        self.c.execute("UPDATE observations SET designation='Suivi' WHERE id=%s OR id=%s",
                       (fallback, explicit))
        self.assertEqual(dict(self.rows("SELECT id,urgence_id FROM observations WHERE id=%s OR id=%s",
                                        (fallback, explicit))),
                         {fallback: "RefUrgence:99", explicit: "RefUrgence:3"})

    def test_schema_attribue_et_coexistence(self):
        other = """SIG O'Brien "% $$"""
        dest = install.identifier(other)
        self.c.execute("CREATE ROLE installateur NOLOGIN")
        self.c.execute(f"CREATE SCHEMA {dest} AUTHORIZATION installateur")
        self.c.execute(f"GRANT USAGE ON SCHEMA {self.extension} TO installateur")
        self.c.execute("SET ROLE installateur")
        self.c.execute(install.install(other))
        self.c.execute(install.permissions(other, install.PROFILES))
        self.c.execute(f"INSERT INTO {dest}.milieux_naturels(date_debut,designation,geom) VALUES "
                       "('2024-01-01','Site isolé','SRID=2154;MULTIPOLYGON(((0 0,2 0,2 2,0 0)))')")
        self.assertEqual(self.one(f"SELECT count(*) FROM {dest}.milieux_naturels"),1)
        self.assertEqual(self.one("SELECT count(*) FROM pg_constraint WHERE contype='f' "
                         "AND connamespace=(SELECT oid FROM pg_namespace WHERE nspname=%s) "
                         "AND (SELECT relnamespace FROM pg_class WHERE oid=confrelid)<>connamespace",(other,)),0)
        self.c.execute("RESET ROLE")
        # L'ACL consultée est celle du parent dans la même instance que la fonction.
        self.c.execute(f"REVOKE INSERT ON {dest}.observations FROM milieux_patrimoine")
        self.c.execute("SET ROLE test_patrimoine")
        self.assertEqual(self.rows(f"SELECT {dest}.photo_parent_editable(false,'INSERT'),"
                                   f"{dest}.photo_parent_editable(true,'INSERT'),gemapi.photo_parent_editable(false,'INSERT')"),
                         [(False,True,True)])
        self.c.execute("RESET ROLE")
        with self.rejected("P0001", message="schéma occupé"):
            self.c.execute(install.install(other))
        self.c.execute(f"GRANT CREATE ON SCHEMA {dest} TO PUBLIC")
        with self.rejected("P0001", message="CREATE accordé"):
            self.c.execute(install.install(other))


class PostgisPublic(Qualification, unittest.TestCase):
    extension = "public"

    def test_dix_scr(self):
        for srid in (2154,*range(3942,3951)):
            schema = f"essai_{srid}"
            self.c.execute(install.install(schema,srid))
            self.c.execute("SELECT DISTINCT srid FROM geometry_columns WHERE f_table_schema=%s",(schema,))
            self.assertEqual(self.c.fetchall(),[(srid,)],srid)
            self.assertEqual(self.rows(MODEL_STRUCTURE, (schema,)), [(MODEL_SIGNATURE, True)])
            ah = insert(self.c,f"{schema}.ah",designation="Parent du tracé")
            section = insert(self.c,f"{schema}.ah_sections",ah_id=ah,designation="Essai",valid=True,
                             geom_reference=f"SRID={srid};LINESTRING(0 0,7 0,7 10)")
            self.assertEqual(self.one(f"SELECT longueur_m FROM {schema}.ah_sections WHERE id=%s",(section,)),17)
            for kind, wkt in SHAPES.items():
                with self.subTest(srid=srid,shape=kind):
                    observation = insert(self.c,f"{schema}.observations",ah_section_id=section,
                                         date_observation="2026-01-01",geometry=f"SRID={srid};{wkt}")
                    self.assertEqual(self.one(f"SELECT ST_SRID(geometry) FROM {schema}.observations WHERE id=%s",
                                              (observation,)),srid)
            for wkt in ("SRID=4326;POINT(1 1)",f"SRID={srid};POINT Z(1 1 1)"):
                with self.rejected(None):
                    insert(self.c,f"{schema}.observations",ah_section_id=section,
                           date_observation="2026-01-01",geometry=wkt)
            self.c.execute(f"UPDATE {schema}.ah_sections SET geom_reference=%s WHERE id=%s",
                           (f"SRID={srid};LINESTRING(0 0,3 4)",section))
            self.assertEqual(self.one(f"SELECT longueur_m FROM {schema}.ah_sections WHERE id=%s",(section,)),5)
            with self.rejected("428C9"):
                self.c.execute(f"UPDATE {schema}.ah_sections SET longueur_m=15")
            for name in ("contour_administratif", "bassin_hydrographique"):
                polygon = f"SRID={srid};MULTIPOLYGON(((0 0,1000 0,1000 1000,0 1000,0 0)))"
                self.assertEqual(self.one(f"INSERT INTO {schema}.{name}(id,geom) VALUES(1,%s) "
                                          "RETURNING surface_km2", (polygon,)), 1.0)
                with self.rejected("428C9"):
                    self.c.execute(f"UPDATE {schema}.{name} SET surface_km2=2")


class PostgisDedie(Qualification, unittest.TestCase):
    extension = "extensions"


if __name__ == "__main__":
    unittest.main(verbosity=2)
