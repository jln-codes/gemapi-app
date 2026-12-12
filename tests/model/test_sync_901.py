"""Signal transactionnel publié par les clients SQL et coût sur un cluster SCRAM neuf."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import json
import select
import unittest
from time import perf_counter, sleep
from uuid import uuid4

import psycopg
from psycopg import sql

from test_map_consultation import DisposableDemo, ROOT, SCHEMA


class Synchronisation901(DisposableDemo, unittest.TestCase):
    def individual(self, user):
        return psycopg.connect(host=self.admin.info.host, dbname=self.admin.info.dbname,
                               user=user, password=self.password, autocommit=True)

    def test_independent_observations_on_the_same_parent(self):
        target = self.admin.execute("SELECT id FROM desordres ORDER BY id LIMIT 1").fetchone()[0]
        self.admin.execute(sql.SQL("CREATE ROLE bureau_901 LOGIN PASSWORD {} IN ROLE milieux_patrimoine")
                           .format(sql.Literal(self.password)))
        with self.login("patrimoine") as field, self.login("bureau_901") as desk, ThreadPoolExecutor(2) as pool:
            clients = [field, desk]
            scopes = [client.get("/api/terrain/identite").json()["proprietaire"] for client in clients]
            form = field.get("/api/edition/desordres/formulaire", params={"id": str(target)})
            self.assertEqual(form.status_code, 200)
            revision = form.json()["objet"]["revision"]
            for live in (True, False):
                with self.subTest(terrain=not live):
                    uuids = [str(uuid4()), str(uuid4())]
                    tasks = []
                    with self.admin.transaction():
                        # Aligner les deux transactions juste avant leurs INSERT.
                        self.admin.execute("LOCK TABLE observations IN SHARE MODE")
                        for n, client in enumerate(clients):
                            body = {"creation_id": uuids[n], "champs": {
                                "date_observation": "2026-03-01", "desordre_id": str(target),
                                "designation": "Visite de l'agent " + str(n)}}
                            headers = {}
                            if not live:
                                body["references"] = {"desordre_id": {str(target): revision}}
                                headers = {"Operation-Id": str(uuid4()), "X-Gemapi-Terrain": scopes[n]}
                            tasks.append(pool.submit(client.post, "/api/observations", json=body, headers=headers))
                        start = perf_counter()
                        while perf_counter() - start < 30:
                            self.admin.execute("SELECT pg_stat_clear_snapshot()")
                            blocked = self.admin.execute(
                                "SELECT count(DISTINCT usename) FROM pg_stat_activity "
                                "WHERE datname=current_database() AND usename IN ('patrimoine','bureau_901') "
                                "AND wait_event_type='Lock'").fetchone()[0]
                            if blocked == 2:
                                break
                            sleep(.05)
                        self.assertEqual(blocked, 2, "Les deux auteurs doivent être engagés simultanément")
                    results = [task.result(timeout=30) for task in tasks]
                    self.assertEqual([res.status_code for res in results], [201,201],
                                     [(r.status_code,r.text[:160]) for r in results])
                    self.assertEqual(self.admin.execute("SELECT count(*) FROM observations WHERE id=ANY(%s::uuid[])",
                                                        (uuids,)).fetchone()[0], 2)

    def test_vector_listener_and_rollback(self):
        schema = sql.Identifier(SCHEMA)
        vector = sql.SQL("SELECT famille,revision FROM {}.web_revisions").format(schema)
        update = sql.SQL("UPDATE {}.systemes SET commentaire=%s WHERE id=ANY(%s)").format(schema)
        ids = [row[0] for row in self.admin.execute("SELECT id FROM systemes ORDER BY id LIMIT 2")]
        channel = "gemapi_" + hashlib.md5(SCHEMA.encode(), usedforsecurity=False).hexdigest()
        with closing(self.individual("lecture")) as listener, closing(self.individual("patrimoine")) as writer:
            # Ces connexions natives ont la même identité que des auteurs QGIS.
            writer.execute(sql.SQL("SET search_path=pg_catalog,extensions,{}").format(schema))
            listener.execute(sql.SQL("LISTEN {}").format(sql.Identifier(channel)))
            before = dict(listener.execute(vector))
            business_tables = json.loads((ROOT / "tests/fixtures/montagny-905.json").read_text())
            self.assertEqual(set(before), set(business_tables))
            writer.execute("BEGIN")
            writer.execute(update, ("Test rollback", ids))
            self.assertEqual(dict(listener.execute(vector)), before)
            writer.execute("ROLLBACK")
            self.assertFalse(select.select([listener], [], [], 0.15)[0])
            self.assertEqual(dict(listener.execute(vector)), before)
            # Une même transaction produit un signal sans charge utile, même
            # lorsqu'elle modifie deux lignes puis exécute une deuxième mutation.
            start = perf_counter()
            with writer.transaction():
                writer.execute(update, ("Mise à jour native", ids))
                writer.execute(update, ("Deuxième mise à jour native", ids[:1]))
                writer.execute(update, ("Aucun objet", []))
            self.assertTrue(select.select([listener], [], [], 3)[0])
            notice = next(listener.notifies(timeout=2, stop_after=1))
            self.assertEqual((notice.channel, notice.payload), (channel, ""))
            after = dict(listener.execute(vector))
            self.assertEqual(after, before | {"systemes": before["systemes"] + 2})
            print(f"SQL natif, deux écritures et observation LISTEN : {(perf_counter()-start)*1000:.1f} ms")
            self.assertFalse(select.select([listener], [], [], .1)[0])
            listener.execute(sql.SQL("UNLISTEN {}").format(sql.Identifier(channel)))
            writer.execute(update, ("Pendant déconnexion", ids))
            listener.execute(sql.SQL("LISTEN {}").format(sql.Identifier(channel)))
            self.assertEqual(dict(listener.execute(vector)), after | {"systemes": after["systemes"]+1})


if __name__ == "__main__":
    unittest.main()
