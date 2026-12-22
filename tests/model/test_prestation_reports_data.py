"""Présélection et mesures sur une installation PostgreSQL/PostGIS 904 jetable."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
from statistics import median
from time import perf_counter
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
import psycopg
from psycopg import sql
from pydantic import ValidationError

from gemapi_webapp.map_reads import MapReader
from gemapi_webapp.prestation_reports_data import ReportQuery, options, prepare
from test_map_consultation import DisposableDemo, SCHEMA


# Inventaire des objets dont la FK constitue un lien de gestion.
FAMILIES = (
    "cours_eau", "systemes", "digues", "ah", "ah_ouvrage", "ah_sections",
    "ah_stockage", "milieux_naturels", "parties_physiques", "structures_constitutives",
    "ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure",
    "cheminements", "vegetation", "prestations",
)
FILTERS = ("cours_eau", "systemes", "digues", "ah", "ah_ouvrage", "ah_sections",
           "ah_stockage", "milieux_naturels")


class ReportDataTest(DisposableDemo, unittest.TestCase):
    @contextmanager
    def reader(self, user="lecture"):
        with psycopg.connect(host=self.admin.info.host, dbname=self.admin.info.dbname,
                             user=user, password=self.password) as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            conn.execute(sql.SQL("SET LOCAL search_path = pg_catalog, extensions, {}").format(sql.Identifier(SCHEMA)))
            yield MapReader(SimpleNamespace(connection=conn, schema=SCHEMA))

    def report(self, filters=None, grouping=()):
        with self.reader() as db:
            query = ReportQuery(filtres=filters or {}, regroupements=list(grouping))
            preview = prepare(db, query)
            result = prepare(db, query, detail=True)
            self.assertEqual(preview, {key: result[key] for key in ("effectif", "revision")})
            return result

    def _independent_ancestry(self, db):
        """Reconstruire les chemins depuis les FK installées, sans projection applicative."""
        fks = db.execute("""
            SELECT source.relname AS enfant, a.attname AS colonne, cible.relname AS parent
            FROM pg_constraint k JOIN pg_class source ON source.oid=k.conrelid
            JOIN pg_class cible ON cible.oid=k.confrelid
            JOIN pg_attribute a ON a.attrelid=source.oid AND a.attnum=k.conkey[1]
            WHERE k.contype='f' AND source.relnamespace=%s::regnamespace
                AND source.relname=ANY(%s) AND cible.relname=ANY(%s)
                AND NOT (source.relname IN ('digues','ah') AND cible.relname='cours_eau')
        """, (sql.Identifier(SCHEMA).as_string(db), list(FAMILIES), list(FAMILIES))).fetchall()
        parents = {}
        for family in FAMILIES:
            fields = [(column, parent) for child, column, parent in fks if child == family]
            projection = sql.SQL(",").join(map(sql.Identifier, ["id", *(c for c, _ in fields)]))
            rows = db.execute(sql.SQL("SELECT {} FROM {}").format(projection, sql.Identifier(family)))
            for identifier, *values in rows:
                parents[family, str(identifier)] = [(parent, str(value))
                    for (_, parent), value in zip(fields, values, strict=True) if value is not None]
        paths = {}
        for key in parents:
            if key[0] != "prestations":
                continue
            ancestors = set()
            pending = parents[key][:]
            while pending:
                node = pending.pop()
                if node not in ancestors:
                    ancestors.add(node)
                    pending.extend(parents[node])
            paths[key[1]] = ancestors
        return paths

    def test_perimetres_comparees_aux_cles_etrangeres(self):
        paths = self._independent_ancestry(self.admin)
        with self.reader() as db:
            all_rows = prepare(db, ReportQuery(), detail=True)
            self.assertEqual(all_rows["effectif"], 100)
            self.assertEqual({row["id"] for row in all_rows["rows"]}, set(paths))
            choices = options(db)["options"]
            for family in FILTERS:
                for option in choices[family]:
                    identifier = option["id"]
                    expected = {key for key, path in paths.items() if (family, identifier) in path}
                    query = ReportQuery(filtres={family: [identifier]})
                    result = prepare(db, query, detail=True)
                    self.assertEqual({row["id"] for row in result["rows"]}, expected, (family, identifier))
            for option in choices["troncons_virtuels"]:
                designation, start, end = self.admin.execute(
                    "SELECT designation,round(debut_m::numeric),round(fin_m::numeric) FROM troncons_virtuels_carte WHERE id=%s",
                    (option["id"],)).fetchone()
                metric = " – ".join(format(int(value),",d").replace(",","\u202f") for value in (start,end)) + " m"
                self.assertEqual(option["label"],(designation or "").strip() or metric)
                self.assertIsNotNone(option["digue_id"])
                self.assertIsNotNone(option["systeme_id"])
            rows = all_rows["rows"]
            by_case = {(row["id"], (parent["famille"], parent["id"]))
                       for row in rows for parent in row["parents"]}
            self.assertEqual(by_case, {(key, parent) for key, path in paths.items() for parent in path})

    def test_neuf_familles_associees_et_revision(self):
        from gemapi_webapp.composition import TARGET_KEYS
        ids, links = [], []
        expected = {}
        for family,fk in TARGET_KEYS.items():
            obj, support = self.admin.execute(f"SELECT id,support(to_jsonb(t)) FROM {family} t LIMIT 1").fetchone()
            parent, identifier = next(iter(support.items()))
            p, = self.admin.execute(sql.SQL("""INSERT INTO prestations({},type_prestation_id,prestataire_id,
                technicien_id,statut_id,date_debut,date_fin,geom,origine_mesures)
                SELECT %s,type_prestation_id,prestataire_id,technicien_id,statut_id,date_debut,date_fin,
                    ST_PointOnSurface(geom),'Prestation' FROM prestations WHERE GeometryType(geom)<>'GEOMETRYCOLLECTION'
                    LIMIT 1 RETURNING id""").format(sql.Identifier(parent)),(identifier,)).fetchone()
            ids.append(p)
            self.addCleanup(self.admin.execute,"DELETE FROM prestations WHERE id=%s",(p,))
            link, = self.admin.execute(sql.SQL("INSERT INTO prestations_objets(prestation_id,{},contribue_emprise) VALUES (%s,%s,false) RETURNING id").format(sql.Identifier(fk)),(p,obj)).fetchone()
            links.append(link)
            self.addCleanup(self.admin.execute,"DELETE FROM prestations_objets WHERE id=%s",(link,))
            expected[str(p)] = (family,str(obj),str(link))
        query = {"objet":[str(p) for p in ids]}
        report = self.report(query)
        self.assertEqual(report["effectif"],9)
        with self.reader() as db:
            synthetic = prepare(db,ReportQuery(filtres=query),detail=True,kind="synthese")
            self.assertEqual(synthetic["totals"],report["totals"])
            self.assertTrue(all("associations" not in row for row in synthetic["rows"]))
        for row in report["rows"]:
            link, = row["associations"]
            self.assertEqual((link["famille"],link["id"],link["lien"]),expected[row["id"]])
            self.assertFalse(link["contribue_emprise"])
        self.admin.execute("DELETE FROM prestations_objets WHERE id=%s",(links[0],))
        after = self.report(query)
        self.assertNotEqual(report["revision"],after["revision"])
        self.assertEqual(report["totals"],after["totals"])

    def test_ordre_photos_et_revision_du_rapport(self):
        parent, = self.admin.execute("""
            SELECT id FROM prestations p WHERE NOT EXISTS
            (SELECT FROM photos ph WHERE ph.prestation_id = p.id) ORDER BY id LIMIT 1
        """).fetchone()
        rows = self.admin.execute("""
            INSERT INTO photos(prestation_id,date_photo,commentaire)
            SELECT %s,CURRENT_DATE-n,txt FROM (VALUES (3,'Dernière'),(1,'A'),(1,'B'),(1,'C')) AS v(n,txt)
            RETURNING CURRENT_DATE-date_photo,id,commentaire
        """,(parent,)).fetchall()
        self.addCleanup(self.admin.execute, "DELETE FROM photos WHERE id=ANY(%s::uuid[])", ([r[1] for r in rows],))
        first = self.report()
        photo_list = next(r["photos"] for r in first["rows"] if r["id"] == str(parent))
        self.assertEqual([(ph["id"],ph["storage_key"],ph["commentaire"]) for ph in photo_list],
                         [(str(r[1]),None,r[2]) for r in sorted(rows)[:2]])
        self.assertTrue(all(ph["date_photo"] and ph["designation"] is None for ph in photo_list))
        with self.reader() as db:
            query = ReportQuery(filtres={"objet":[parent]})
            for count in (2, 4, None):
                snapshot = prepare(db, query, detail=True, photo_count=count)
                self.assertEqual([photo["id"] for photo in snapshot["rows"][0]["photos"]],
                                 [str(row[1]) for row in sorted(rows)[:count]])
        self.admin.execute("UPDATE photos SET date_photo=CURRENT_DATE-4 WHERE id=%s", (min(rows)[1],))
        changed = self.report()
        self.assertNotEqual(first["revision"],changed["revision"])
        self.assertEqual(first["effectif"],changed["effectif"])
        self.assertEqual([p["commentaire"] for r in changed["rows"] if r["id"] == str(parent)
                          for p in r["photos"]],[r[2] for r in sorted(rows)[1:3]])

    def test_filtres_axes_revision_et_droits_effectifs(self):
        with self.reader() as db:
            choices = options(db)["options"]
            status = choices["statut"][0]["id"]
            technicians = [choice["id"] for choice in choices["technicien"][:2]]
            rows = prepare(db, ReportQuery(filtres={"technicien": technicians, "statut": [status]}), detail=True)
            expected = self.admin.execute(
                "SELECT id::text FROM prestations WHERE technicien_id=ANY(%s::uuid[]) AND statut_id=%s",
                (technicians, status),
            ).fetchall()
            self.assertEqual({row["id"] for row in rows["rows"]}, {identifier for identifier, in expected})
            overlapping = self.admin.execute("""
                SELECT c.id FROM communes c WHERE EXISTS (SELECT FROM prestations p WHERE ST_Intersects(c.geom,p.geom))
                ORDER BY c.id LIMIT 2
            """).fetchall()
            communes = [identifier for identifier, in overlapping]
            spatial = prepare(db, ReportQuery(filtres={"commune": communes},
                                              regroupements=["commune"]), detail=True)
            expected = self.admin.execute("""
                SELECT DISTINCT p.id::text FROM prestations p JOIN communes c ON ST_Intersects(c.geom,p.geom)
                WHERE c.id=ANY(%s::uuid[])
            """, (communes,)).fetchall()
            self.assertEqual({row["id"] for row in spatial["rows"]}, {identifier for identifier, in expected})
            before = prepare(db, ReportQuery())
            self.admin.execute("UPDATE prestations SET description=coalesce(description,'') "
                               "WHERE id=(SELECT id FROM prestations ORDER BY id LIMIT 1)")
            self.assertEqual(prepare(db, ReportQuery()), before)
        with self.reader() as db:
            after = prepare(db, ReportQuery())
            self.assertEqual(after["effectif"], before["effectif"])
            self.assertNotEqual(after["revision"], before["revision"])
        for groups in (["digues", "systemes"], ["ah_ouvrage", "ah_stockage"],
                       ["ah", "systemes"], ["statut", "statut"], ["annee", "type", "statut", "commune"]):
            with self.assertRaises(ValidationError, msg=str(groups)):
                ReportQuery(regroupements=groups)
        ReportQuery(regroupements=["systemes", "annee", "troncons_virtuels"])
        self.admin.execute("REVOKE SELECT ON prestations FROM milieux_consultation")
        try:
            with self.reader() as db, self.assertRaises(HTTPException) as error:
                options(db)
            self.assertEqual(error.exception.status_code, 403)
        finally:
            self.admin.execute("GRANT SELECT ON prestations TO milieux_consultation")

    def _prestation(self, parent_column, parent_id, geom, quantity="320", *, status="TERMINE",
                    start="2024-12-01", end="2025-03-01"):
        return self.admin.execute(sql.SQL("""
            INSERT INTO prestations (
                {}, designation, type_prestation_id, prestataire_id, statut_id,
                date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le,quantite,unite
            ) SELECT %s,'Qualification des rapports',type_prestation_id,prestataire_id,
                (SELECT id FROM statuts_prestations WHERE code=%s),
                %s,%s,ST_GeomFromText(%s,2154),technicien_id,'Prestation',CURRENT_TIMESTAMP,%s,'m'
                FROM prestations ORDER BY id LIMIT 1 RETURNING id::text
        """).format(sql.Identifier(parent_column)), (parent_id, status, start, end, geom, quantity)).fetchone()[0]

    def test_secondaires_de_deux_racines_gardent_leur_veritable_rattachement(self):
        zone, ah = self.admin.execute("SELECT id,ah_id FROM ah_stockage ORDER BY id LIMIT 1").fetchone()
        secondary = self.admin.execute("""
            INSERT INTO equipements_mesure(date_debut,ah_stockage_id,type_id,geometry,designation)
            SELECT '2024-01-01',s.id,(SELECT id FROM types_equipement_mesure LIMIT 1),
                   ST_PointOnSurface(s.geom),'Mesure sous un stockage'
            FROM ah_stockage s WHERE s.id=%s RETURNING id
        """, (zone,)).fetchone()[0]
        levee_equipment = self.admin.execute("""
            INSERT INTO equipements_mesure(date_debut,type_id,geometry,designation,digue_id)
            SELECT '2024-01-01',type_id,geometry,'Mesure sur digue',(SELECT id FROM digues ORDER BY id LIMIT 1) FROM equipements_mesure WHERE id=%s RETURNING id
        """, (secondary,)).fetchone()[0]
        attached = self._prestation("equipement_mesure_id", secondary, "POINT(850220 6570000)")
        outside = self._prestation("equipement_mesure_id", levee_equipment, "POINT(850220 6570000)")
        scoped = self.report({"ah": [ah], "ah_stockage": [zone]})
        by_id = {row["id"]: row for row in scoped["rows"]}
        self.assertIn(attached, by_id)
        self.assertNotIn(outside, by_id)
        self.assertIsNone(self.admin.execute("SELECT id FROM prestations__ah WHERE prestation_id=%s", (attached,)).fetchone())
        self.assertEqual(next(p for p in by_id[attached]["parents"] if p["direct"]),
                         {"id": str(secondary), "famille": "equipements_mesure",
                          "label": "Mesure sous un stockage", "direct": True})
        all_rows = self.report(grouping=("ah",))
        unknown = next(node for node in all_rows["groups"] if node["id"] is None)
        self.assertIn(outside, unknown["row_ids"])
        self.assertEqual(unknown["label"], "Sans unité structurante de ce type")
        # Isoler ces témoins du jeu de données destiné aux mesures et aux autres scénarios.
        self.admin.execute("DELETE FROM prestations WHERE id=ANY(%s::uuid[])", ([attached, outside],))
        self.admin.execute("DELETE FROM equipements_mesure WHERE id=ANY(%s)", ([secondary, levee_equipment],))

    def test_troncons_recouvrements_geometrie_historique_et_decimales(self):
        systems = [self.admin.execute("INSERT INTO systemes(date_debut,designation) VALUES ('2024-01-01','Homonyme') RETURNING id").fetchone()[0]
                   for _ in range(2)]
        levees = [self.admin.execute("""
            INSERT INTO digues(date_debut,systeme_endiguement_id,designation,geom)
            VALUES ('2024-01-01',%s,'Digue des segments',ST_GeomFromText('LINESTRING(850000 6570000,850500 6570000)',2154))
            RETURNING id
        """, (system,)).fetchone()[0] for system in systems]
        segments = [self.admin.execute("""
            INSERT INTO troncons_virtuels(digue_id,debut_m) VALUES (%s,%s) RETURNING id::text
        """, (levees[0], lower)).fetchone()[0] for lower in [0, 250]]

        line = "LINESTRING(850200 6570000,850500 6570000)"
        crossing = self._prestation("digue_id", levees[0], line)
        outsider = self._prestation("digue_id", levees[1], line)
        common = self._prestation("digue_id", levees[0], "POINT(850250 6570000)", quantity="0.00000000000000000000000000001")
        terminal = self._prestation("digue_id", levees[0], "POINT(850500 6570000)", quantity="NaN")
        points = self._prestation("digue_id", levees[0], "MULTIPOINT((850100 6570000),(850400 6570000))", quantity=None)
        polygon = self._prestation("digue_id", levees[0],
            "POLYGON((850245 6569990,850255 6569990,850255 6570010,850245 6570010,850245 6569990))", quantity=None)
        no_hit = self._prestation("digue_id", levees[0], "POINT(850420 6570200)", status="ANNULE")

        result = self.report({"troncons_virtuels": segments, "systemes": systems, "digues": levees},
                             ("systemes", "digues", "troncons_virtuels"))
        self.assertEqual({row["id"] for row in result["rows"]}, {crossing, common, terminal, points, polygon})
        row_by_id = {row["id"]: row for row in result["rows"]}
        crossing_row = row_by_id[crossing]
        self.assertEqual((crossing_row["quantite"], crossing_row["longueur_m"]), ("320", 300))
        contacts = {item["id"]: (item["points"], item["longueur_m"]) for item in crossing_row["secteurs"]}
        self.assertEqual(contacts, {segments[0]: (0, 50), segments[1]: (0, 250)})
        self.assertEqual([item["id"] for item in row_by_id[common]["secteurs"]], segments[1:])
        self.assertEqual([item["id"] for item in row_by_id[terminal]["secteurs"]], segments[1:])
        self.assertEqual([item["points"] for item in row_by_id[points]["secteurs"]], [1, 1])
        self.assertEqual([item["longueur_m"] for item in row_by_id[polygon]["secteurs"]], [5, 5])
        self.assertEqual(row_by_id[polygon]["surface_m2"], 200)
        leaves = result["groups"][0]["children"][0]["children"]
        self.assertEqual(len(leaves), 2)
        self.assertTrue(all(crossing in leaf["row_ids"] for leaf in leaves))
        self.assertEqual(result["totals"]["count"], 5)
        self.assertEqual(result["totals"]["quantites"]["m"], "320.00000000000000000000000000001")
        self.assertEqual(result["totals"]["quantites_non_finies"], 1)
        self.assertNotIn(outsider, row_by_id)
        self.assertIn("recouvrir", " ".join(result["warnings"]))

        full = self.report({"systemes": systems}, ("systemes", "troncons_virtuels"))
        self.assertEqual(len(full["groups"]), 2)
        self.assertEqual({group["label"] for group in full["groups"]}, {"Homonyme"})
        enclosing = next(group for group in full["groups"] if group["id"] == str(systems[0]))
        self.assertIn(no_hit, next(group for group in enclosing["children"]
            if group["label"] == "Aucun tronçon rencontré")["row_ids"])
        annual = self.report({"digues": [levees[0]], "annee": [2025]}, ("annee",))
        self.assertEqual(annual["groups"][0]["id"], "2024")
        self.assertNotIn(no_hit, annual["groups"][0]["row_ids"])
        self.assertEqual(self.report({"digues": [levees[0]], "achevement": ["non_termine"]})["effectif"], 1)
        self.assertEqual(self.report({"digues": [levees[0]], "achevement": ["termine"]})["effectif"], 5)

        self.admin.execute("DELETE FROM troncons_virtuels WHERE id=%s", (segments[1],))
        self.assertIn(common, {row["id"] for row in self.report({"troncons_virtuels": segments[:1]})["rows"]},
                      "Une borne qui précède une lacune est terminale.")
        self.admin.execute("DELETE FROM prestations WHERE id=ANY(%s::uuid[])",
                           ([crossing, outsider, common, terminal, points, polygon, no_hit],))
        self.admin.execute("DELETE FROM troncons_virtuels WHERE digue_id=ANY(%s)", (levees,))
        self.admin.execute("DELETE FROM digues WHERE id=ANY(%s)", (levees,))
        self.admin.execute("DELETE FROM systemes WHERE id=ANY(%s)", (systems,))

    @unittest.skipUnless(os.getenv("GEMAPI_REPORTS_PERF"), "Mesure locale explicite")
    def test_volumetrie_500_prestations(self):
        def benchmark(reader, query, detail):
            samples = []
            phases = []
            for _ in range(7):
                start = perf_counter()
                timing = {}
                result = prepare(reader, query, detail=detail, kind="synthese", metrics=timing)
                samples.append(round((perf_counter() - start) * 1000, 3))
                phases.append(timing)
            return {"effectif": result["effectif"], "mediane_ms": median(samples[1:]), "mesures_ms": samples,
                    "phases": {key: round(median(p[key] for p in phases[1:]), 3) for key in phases[0]}}

        metrics = {}
        query = ReportQuery(regroupements=["systemes", "digues", "troncons_virtuels"])
        with self.reader() as db:
            metrics["Montagny"] = {
                "selecteurs": _bench_options(db), "comptage": benchmark(db, query, False),
                "preparation_regroupements": benchmark(db, query, True),
            }
        self.assertEqual(metrics["Montagny"]["comptage"]["effectif"], 100)
        self.admin.execute("""
            INSERT INTO prestations (digue_id, designation, type_prestation_id, prestataire_id,
                statut_id, date_debut,date_fin,geom,technicien_id,origine_mesures,capture_le,quantite,unite)
            SELECT p.digue_id,p.designation,p.type_prestation_id,p.prestataire_id,p.statut_id,p.date_debut,
                p.date_fin,ST_LineSubstring(d.geom,0.2,0.4),p.technicien_id,'Prestation',statement_timestamp(),17,'m'
            FROM (SELECT * FROM prestations WHERE digue_id IS NOT NULL ORDER BY id LIMIT 1) p
            JOIN digues d ON d.id=p.digue_id CROSS JOIN generate_series(1,500)
        """)
        with self.reader() as db:
            metrics["+500"] = {
                "selecteurs": _bench_options(db), "comptage": benchmark(db, query, False),
                "preparation_regroupements": benchmark(db, query, True),
            }
        self.assertEqual(metrics["+500"]["comptage"]["effectif"] - metrics["Montagny"]["comptage"]["effectif"], 500)
        Path(os.environ["GEMAPI_REPORTS_PERF"]).write_text(json.dumps(metrics, ensure_ascii=False, indent=2) + "\n")


def _bench_options(db):
    durations = []
    for _ in range(7):
        start = perf_counter()
        options(db)
        durations.append(round((perf_counter() - start) * 1000, 3))
    return {"mediane_ms": median(durations[1:]), "mesures_ms": durations}


if __name__ == "__main__":
    unittest.main()
