"""Agrégats de Base et concordance des Vues sur Montagny jetable."""

from collections import defaultdict, deque
import csv
import io
import json
import os
from statistics import median
from time import perf_counter
from types import SimpleNamespace
import unittest
from uuid import uuid4

from psycopg import sql
from psycopg.rows import dict_row

from gemapi_webapp.base_statistics import CONTEXT_FAMILIES, StatisticsRequest, statistics
from gemapi_webapp.database import quote_identifier
from test_map_consultation import DisposableDemo, ROOT, SCHEMA


class BaseStatisticsTest(DisposableDemo, unittest.TestCase):
    def stats(self, client, body):
        response = client.post("/api/base/statistiques", json=body)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        return response.json()

    def physical_graph(self, families):
        """Reconstruire la filiation depuis les FK installées, indépendamment de l’API."""
        children = defaultdict(list)
        for key in families:
            constraints = self.admin.execute("""
                SELECT a.attname, dest.relname
                FROM pg_constraint k JOIN pg_class src ON src.oid=k.conrelid
                JOIN pg_class dest ON dest.oid=k.confrelid
                JOIN pg_attribute a ON a.attrelid=src.oid AND a.attnum=k.conkey[1]
                WHERE k.contype='f' AND cardinality(k.conkey)=1 AND src.relname=%s
                    AND src.relnamespace=%s::regnamespace
                ORDER BY a.attname
                """, (key, quote_identifier(SCHEMA))).fetchall()
            keys = [(fk, parent) for fk, parent in constraints
                    if parent in families and (parent != "cours_eau" or key == "prestations")]
            columns = sql.SQL(",").join(map(sql.Identifier, ("id", *(fk for fk, _ in keys))))
            for identifier, *parents in self.admin.execute(sql.SQL("SELECT {} FROM {}").format(columns, sql.Identifier(key))):
                for parent_id, (_, parent) in zip(parents, keys):
                    if parent_id:
                        children[parent, parent_id].append((key, identifier))
        return children

    def test_global_contextes_exclusions_et_vues(self):
        with self.login("lecture") as reader:
            global_stats = self.stats(reader, {})
            families = set(global_stats["effectifs"]) - {"desordres_actifs", "desordres_archives"}
            for family in families:
                number, = self.admin.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(family))).fetchone()
                self.assertEqual(global_stats["effectifs"][family], number, family)
            for family, table in (("cours_eau", "cours_eau"), ("digues", "digues")):
                length, = self.admin.execute(sql.SQL("SELECT sum(ST_Length(geom))/1000 FROM {}").format(sql.Identifier(table))).fetchone()
                self.assertAlmostEqual(global_stats["mesures"][family + "_km"], length)
            (surfaces, references) = self.admin.execute("""
                SELECT (SELECT sum(ST_Area(geom)) FROM ah_stockage),
                    (SELECT count(*) FROM photos WHERE nullif(btrim(storage_key),'') IS NOT NULL)
                    + (SELECT count(*) FROM prestations WHERE nullif(btrim(photo_1),'') IS NOT NULL)
                    + (SELECT count(*) FROM prestations WHERE nullif(btrim(photo_2),'') IS NOT NULL)
                """).fetchone()
            self.assertAlmostEqual(global_stats["mesures"]["stockages_ha"], surfaces / 10000)
            self.assertEqual(global_stats["mesures"]["references_photographiques"], references)
            for table, contour in global_stats["territoire"].items():
                name, area = self.admin.execute(sql.SQL("SELECT nom,ST_Area(geom)/1e6 FROM {}").format(sql.Identifier(table))).fetchone()
                self.assertEqual(contour["nom"], name)
                self.assertAlmostEqual(contour["surface_km2"], area)
            with self.admin.transaction(force_rollback=True):
                # La même connexion de test voit le témoin supprimé, sans affecter l’API.
                self.admin.execute("DELETE FROM bassin_hydrographique")
                witness = SimpleNamespace(schema=quote_identifier(SCHEMA), crs=SimpleNamespace(
                    srid=2154, name="Lambert-93", code="EPSG:2154"))
                def rows(query, args):
                    with self.admin.cursor(row_factory=dict_row) as cursor:
                        return cursor.execute(query, args).fetchall()
                witness.rows = rows
                self.assertIsNone(statistics(witness, StatisticsRequest())["territoire"]["bassin_hydrographique"])

            graph = self.physical_graph(families)
            for family in CONTEXT_FAMILIES:
                for identifier, in self.admin.execute(sql.SQL("SELECT id FROM {}").format(sql.Identifier(family))):
                    payload = {"patrimoine": {"famille": family, "id": str(identifier)}}
                    result = self.stats(reader, payload)
                    self.assertIsNone(result["territoire"])
                    self.assertNotIn("cours_eau_km", result["mesures"])
                    queue = deque([(family, identifier)])
                    seen = set(queue)
                    counted = defaultdict(int)
                    while queue:
                        current = queue.popleft()
                        counted[current[0]] += 1
                        for child in graph[current]:
                            if child not in seen:
                                seen.add(child)
                                queue.append(child)
                    for key in families:
                        self.assertEqual(result["effectifs"].get(key, 0), counted[key], (family, identifier, key))
                    self.assertEqual(result["effectifs"]["desordres_actifs"] + result["effectifs"]["desordres_archives"],
                                     counted["desordres"])

            system, digue = self.admin.execute("SELECT systeme_endiguement_id,id FROM digues ORDER BY id LIMIT 1").fetchone()
            payload = {"patrimoine": {"famille": "systemes", "id": str(system)},
                       "heritage_exclusions": {"digues": [str(digue)]}}
            result = self.stats(reader, payload)
            for archive in ("actifs", "archives"):
                view = {**payload, "root": "desordres", "archive": archive,
                        "fields": [{"table": "desordres", "field": "designation"}]}
                response = reader.post("/api/data/view-query", json=view)
                self.assertEqual(response.status_code, 200, response.text)
                count = result["effectifs"]["desordres_" + archive]
                self.assertEqual(response.json()["total"], count)
                export = reader.post("/api/data/export-csv", json=view)
                self.assertEqual(export.status_code, 200, export.text)
                self.assertEqual(len(list(csv.reader(io.StringIO(export.text), delimiter=";"))) - 1, count)

            payload["patrimoine"]["id"] = str(uuid4())
            self.assertEqual(reader.post("/api/base/statistiques", json=payload).status_code, 404)
            self.assertEqual(reader.post("/api/base/statistiques", json={}, headers={"Origin": "https://autre.test"}).status_code, 403)

    @unittest.skipUnless(os.getenv("GEMAPI_STATISTICS_BENCHMARK"), "Mesure de charge facultative")
    def test_mesures_postgresql_et_http(self):
        from gemapi_webapp.heritage import MANAGEMENT_PARENTS, descendant_ctes

        root, = self.admin.execute("""
            SELECT systeme_endiguement_id FROM digues GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1
        """).fetchone()
        payload = {"patrimoine": {"famille": "systemes", "id": str(root)}}
        scope = StatisticsRequest.model_validate(payload)
        plans = {}

        class Capture:
            schema = quote_identifier(SCHEMA)
            crs = SimpleNamespace(srid=2154, name="Lambert-93", code="EPSG:2154")

            def rows(_, query, args):
                with self.admin.cursor(row_factory=dict_row) as cursor:
                    return cursor.execute(query, args).fetchall()

        def explain(query, args):
            return self.admin.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, args).fetchone()[0][0]

        def capture(_, query, args):
            plans["statistiques_completes"] = explain(query, args)
            return Capture.rows(_, query, args)

        def measure(call):
            times = []
            for _ in range(6):
                start = perf_counter()
                call()
                times.append((perf_counter() - start) * 1000)
            return {"premier_ms": times[0], "mediane_ms": median(times[1:])}

        def workload(reader):
            db = Capture()
            db.rows = lambda query, args: capture(db, query, args)
            expected = statistics(db, scope)["effectifs"]["observations"]
            args = {}
            ctes = descendant_ctes(db, scope.patrimoine, args, ("observations",))
            count_query = f"WITH {', '.join(ctes)} SELECT count(*) FROM heritage_observations"
            plans["branches_indexables"] = explain(count_query, args)
            self.assertEqual(self.admin.execute(count_query, args).fetchone()[0], expected)
            # Variante témoin pour le parcours. La fermeture est calculée à partir
            # d’un ensemble de liens matérialisé pour cette requête uniquement.
            branches = [f"SELECT '{child}', id, '{parent}', {fk} FROM {child} WHERE {fk} IS NOT NULL"
                        for child, parents in MANAGEMENT_PARENTS.items() for fk, parent in parents.items()]
            query = f"""WITH RECURSIVE liens(famille,id,parent,parent_id) AS MATERIALIZED (
                {' UNION ALL '.join(branches)}
            ), membres(famille,id) AS (
                SELECT 'systemes', %(id)s::uuid UNION
                SELECT l.famille,l.id FROM liens l JOIN membres m ON (l.parent,l.parent_id)=(m.famille,m.id)
            ) SELECT count(*) FROM membres WHERE famille='observations'"""
            args = {"id": root}
            plans["liens_materialises"] = explain(query, args)
            self.assertEqual(self.admin.execute(query, args).fetchone()[0], expected)
            return {"plans": dict(plans), "observation_contexte": expected,
                    "http_global": measure(lambda: self.stats(reader, {})),
                    "http_systeme": measure(lambda: self.stats(reader, payload))}

        with self.login("lecture") as reader:
            self.admin.execute("ANALYZE")
            report = {"montagny": workload(reader)}
            self.admin.execute("""
                INSERT INTO observations(date_observation,digue_id,ah_stockage_id,desordre_id,ouvrage_particulier_id)
                SELECT CURRENT_DATE, d, s, r, o
                FROM (
                    SELECT id d, NULL::uuid s, NULL::uuid r, NULL::uuid o FROM (SELECT id FROM digues ORDER BY id LIMIT 1) digue
                    UNION ALL SELECT NULL,id,NULL,NULL FROM (SELECT id FROM ah_stockage ORDER BY id LIMIT 1) stockage
                    UNION ALL SELECT NULL,NULL,id,NULL FROM (SELECT id FROM desordres ORDER BY id LIMIT 1) desordre
                    UNION ALL SELECT NULL,NULL,NULL,id FROM (SELECT id FROM ouvrages_particuliers ORDER BY id LIMIT 1) ouvrage
                ) c CROSS JOIN generate_series(1,2500)
                """)
            self.admin.execute("ANALYZE observations")
            self.assertEqual(self.stats(reader, {})["effectifs"]["observations"], 10161)
            report["montagny_10000"] = workload(reader)
        output = ROOT / "audits" / "statistiques-01" / "performances-sql-http.json"
        output.parent.mkdir(exist_ok=True, parents=True)
        output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
