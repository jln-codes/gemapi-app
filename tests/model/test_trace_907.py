"""Attribution 907 sous login natif, SET ROLE et fonctions privilégiées."""

from contextlib import closing
import unittest

import psycopg

from test_map_consultation import DisposableDemo, SCHEMA


class Trace907(DisposableDemo, unittest.TestCase):
    def test_trace_initiale_et_role_effectif(self):
        with closing(psycopg.connect(host=self.admin.info.host, dbname=self.admin.info.dbname,
                                    user="patrimoine", password=self.password, autocommit=True)) as db:
            db.execute(f'SET search_path=pg_catalog,extensions,"{SCHEMA}"')
            db.execute("SET ROLE milieux_patrimoine")
            result = db.execute("""INSERT INTO systemes(date_debut,designation,cree_par,modifie_par,cree_le,date_modification)
                VALUES ('2024-01-01','Témoin','autre','autre','2000-01-01','2000-01-01')
                RETURNING id,cree_par,cree_le,modifie_par,date_modification,version""").fetchone()
            identifier,creator,created,actor,timestamp,version = result
            self.assertEqual((creator,actor,version),("patrimoine","patrimoine",1))
            self.assertEqual(created,timestamp)
            self.assertGreater(created.year,2000)
            self.addCleanup(self.admin.execute,"DELETE FROM systemes WHERE id=%s",(identifier,))
            with self.assertRaises(psycopg.errors.CheckViolation):
                db.execute("UPDATE systemes SET cree_par='Un autre auteur' WHERE id=%s",(identifier,))
            with self.assertRaises(psycopg.errors.CheckViolation):
                db.execute("UPDATE systemes SET cree_le=NULL WHERE id=%s",(identifier,))
            self.admin.execute(f"""CREATE FUNCTION "{SCHEMA}".witness_trace_907(uuid) RETURNS void
                LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
                UPDATE "{SCHEMA}".systemes SET commentaire='Témoin',modifie_par='Usurpé'
                WHERE id=$1 $$""")
            self.addCleanup(self.admin.execute,f'DROP FUNCTION "{SCHEMA}".witness_trace_907(uuid)')
            db.execute("SELECT witness_trace_907(%s)",(identifier,))
            row = db.execute("""SELECT cree_par,cree_le,modifie_par,date_modification,version FROM systemes
                                WHERE id=%s""",(identifier,)).fetchone()
            self.assertEqual(row[:3],("patrimoine",created,"patrimoine"))
            self.assertGreater(row[3],timestamp)
            self.assertEqual(row[4],2)
            self.assertFalse(db.execute("SELECT EXISTS(SELECT FROM techniciens WHERE login=session_user)").fetchone()[0])

    def test_montagny_sans_auteur_de_creation_inventé(self):
        for table in ("digues","observations","photos","troncons_virtuels","contour_administratif"):
            self.assertTrue(self.admin.execute(f"SELECT bool_and(cree_par IS NULL) FROM {table}").fetchone()[0])
        self.assertIsNone(self.admin.execute("SELECT cree_le FROM troncons_virtuels LIMIT 1").fetchone()[0])
