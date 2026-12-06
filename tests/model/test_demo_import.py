"""Contrôler la démonstration reconstruite et ses sources sur PostgreSQL jetable."""
from pathlib import Path

from osgeo import ogr
from psycopg2 import sql

from test_demo_topologie import ROOT, territories

PARENTS = ("site_terrestre", "ah_stockage", "ah_ouvrage", "ah_section", "troncon")
TARGETS = (*PARENTS, "cours_eau", "digue", "vegetation", "mobilier", "cheminement")
OBSERVATIONS = (*PARENTS, "ouvrage_particulier", "ouvrage_hydraulique", "equipement_mesure",
                "vegetation", "mobilier", "cheminement", "desordre")


def check_database(cursor):
    def rows(statement):
        cursor.execute(statement)
        return cursor.fetchall()

    for table, expected in territories():
        keys = sql.SQL("insee,nom") if table == "communes" else sql.SQL("id")
        data = rows(sql.SQL("SELECT {}, ST_AsBinary(geom,'NDR') FROM {} WHERE ST_SRID(geom)=2154").format(
            keys, sql.Identifier(table)))
        assert {tuple(row[:-1]): bytes(row[-1]) for row in data} == expected, table

    for table, count in {"systemes":4, "digues":5, "digues_reperes":5, "troncons":10, "cours_eau":105,
                         "ah":5, "ah_stockage":5, "ah_ouvrage":6, "ah_sections":5, "sites_terrestres":5,
                         "prestations":100, "desordres":100, "observations":161, "photos":215}.items():
        assert rows(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))) == [(count,)], table

    for table, targets in (("vegetation", PARENTS), ("mobilier", PARENTS), ("cheminements", PARENTS),
                           ("observations", OBSERVATIONS), ("prestations", TARGETS)):
        columns = [sql.Identifier(name + "_id") for name in targets]
        checks = sql.SQL(",").join(sql.SQL("count({})").format(col) for col in columns)
        assert min(rows(sql.SQL("SELECT {} FROM {}").format(checks, sql.Identifier(table)))[0]) > 0, table
        assert rows(sql.SQL("SELECT count(*) FROM {} WHERE num_nonnulls({})<>1").format(
            sql.Identifier(table), sql.SQL(",").join(columns))) == [(0,)]

    assert rows("SELECT count(*) FROM desordres WHERE date_fin IS NULL") == [(25,)]
    assert rows("SELECT count(*) FROM desordres WHERE num_nonnulls(" + ",".join(
        name + "_id" for name in (*OBSERVATIONS[:-1], "digue")) + ") <> 1") == [(0,)]
    assert rows("SELECT min(n),max(n) FROM (SELECT count(o.id) n FROM desordres d LEFT JOIN observations o "
                "ON o.desordre_id=d.id GROUP BY d.id) x") == [(1, 2)]
    assert rows("SELECT min(n),max(n) FROM (SELECT count(p.id) n FROM observations o LEFT JOIN photos p "
                "ON p.observation_id=o.id GROUP BY o.id) x") == [(1, 2)]
    assert rows("SELECT count(*) FROM observations o JOIN desordres d ON d.id=o.desordre_id "
                "WHERE o.date_observation < d.date_debut OR o.date_observation > d.date_fin") == [(0,)]
    assert rows("SELECT count(*) FROM photos p JOIN observations o ON p.observation_id=o.id "
                "WHERE p.date_photo<>o.date_observation") == [(0,)]
    media = rows("SELECT storage_key FROM photos UNION SELECT photo_1 FROM prestations WHERE photo_1 IS NOT NULL "
                 "UNION SELECT photo_2 FROM prestations WHERE photo_2 IS NOT NULL")
    for (key,) in media:
        path = ROOT / "demo" / key
        assert Path(key).parent == Path("photos") and path.read_bytes().startswith(b"\xff\xd8"), key

    for table in ("digues_carte", "ah_sections_carte"):
        assert rows(sql.SQL("SELECT DISTINCT {} FROM {}").format(
            sql.Identifier("etat_referentiel" if table == "digues_carte" else "etat_reference"), sql.Identifier(table))) == [("CONFORME",)]
    for table, geom in (("digues_carte","geom"), ("sites_terrestres","geom"), ("ah_stockage","geom"),
                        ("prestations_carte","geom"), ("troncons","geometry"), ("ah_ouvrage","geom")):
        assert rows(sql.SQL("SELECT count(*) FROM {} CROSS JOIN contour_administratif c "
                            "WHERE NOT ST_Covers(c.geom,{}.{} ) OR NOT ST_IsValid({}.{})").format(
            sql.Identifier(table),sql.Identifier(table),sql.Identifier(geom),sql.Identifier(table),sql.Identifier(geom))) == [(0,)], table
    assert rows("""WITH surfaces AS (
                      SELECT 'stockage' AS famille, id, geom FROM ah_stockage
                      UNION ALL SELECT 'site', id, geom FROM sites_terrestres)
                   SELECT count(*) FROM surfaces a JOIN surfaces b
                     ON (a.famille,a.id)<(b.famille,b.id) AND ST_Intersects(a.geom,b.geom)""") == [(0,)]
    assert rows("SELECT count(DISTINCT ST_GeometryType(geom)),count(*) FILTER (WHERE geom IS NULL) FROM prestations") == [(6,12)]
    assert rows("SELECT count(*) FROM cours_eau WHERE valide AND direction AND section=1 AND ST_IsSimple(geom)") == [(10,)]
    assert rows("SELECT count(*) FROM ah_ouvrage o JOIN ah_stockage s USING(ah_id) "
                "WHERE ST_Distance(o.geom,ST_Boundary(s.geom)) > 0.001") == [(0,)]
    ds = ogr.Open(str(ROOT / "demo/gpkg/cours_eau.gpkg"), 0)
    sources = {f["id"]: f for f in ds.GetLayerByName("cours_eau")}
    axes = {str(uid): (name, bytes(wkb)) for uid, name, wkb in rows("SELECT id, nom, ST_AsBinary(geom,'NDR') FROM cours_eau")}
    assert set(axes) == set(sources)
    for uid, (name, wkb) in axes.items():
        f = sources[uid]
        assert name == f["nom"] and wkb == bytes(f.GetGeometryRef().ExportToWkb(ogr.wkbNDR))

    assert rows("SELECT count(cours_eau_id),count(photo_1)+count(photo_2) FROM prestations") == [(38,85)]
    assert rows("SELECT count(geometry) FROM desordres") == [(98,)]
    assert rows("SELECT count(*) FROM troncons WHERE ST_IsSimple(geometry_reperage) AND ST_Length(geometry_reperage)>0") == [(10,)]
    assert not rows("""SELECT t.id FROM troncons t JOIN digues_reperes r USING(digue_id)
                       JOIN cours_eau c ON c.id<>r.riviere_id WHERE ST_Intersects(t.geometry,c.geom)
                       OR ST_Intersects(t.geometry_reperage,c.geom)""")
    sections = rows("""WITH slices AS (
        SELECT s.geom_reference AS actual, z.geom AS storage,
               ST_LineMerge(ST_CollectionExtract(ST_Intersection(z.geom, r.geom),2)) AS expected
        FROM ah_sections s JOIN ah_stockage z USING(ah_id) JOIN cours_eau r ON r.id=s.cours_eau_id)
        SELECT GeometryType(expected), abs(ST_Length(actual)-ST_Length(expected)),
               ST_Covers(ST_Buffer(expected,0.000001),actual),
               ST_Covers(ST_Buffer(actual,0.000001),expected),
               ST_Covers(ST_Buffer(storage,0.000001),actual) FROM slices""")
    assert len(sections) == 5
    for kind, delta, inside, complete, stored in sections:
        assert kind == "LINESTRING" and delta < 1e-6 and inside and complete and stored
    geometry = rows("""SELECT f_table_name, f_geometry_column FROM geometry_columns
        WHERE f_table_schema=current_schema() AND f_table_name NOT IN
        ('cours_eau','contour_administratif','bassin_hydrographique','communes')""")
    for table, field in geometry:
        assert not rows(sql.SQL("SELECT 1 FROM {} t CROSS JOIN contour_administratif c "
            "WHERE t.{} IS NOT NULL AND (NOT ST_Covers(c.geom,t.{}) OR NOT ST_IsValid(t.{})) LIMIT 1").format(
                sql.Identifier(table), *(sql.Identifier(field) for _ in range(3)))), table


if __name__ == "__main__":
    from test_demo_local import qualify
    from tempfile import TemporaryDirectory
    with TemporaryDirectory(prefix="gemapi-montagny-") as folder:
        qualify(Path(folder))
