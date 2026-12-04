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

    for table, count in {"systemes":2, "digues":3, "digues_reperes":3, "troncons":7, "cours_eau":6,
                         "ah":3, "ah_stockage":3, "ah_ouvrage":4, "ah_sections":3, "sites_terrestres":3,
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
    assert rows("SELECT count(*) FROM cours_eau WHERE valide AND direction AND section=1 AND ST_IsSimple(geom)") == [(6,)]
    assert rows("SELECT count(*) FROM ah_ouvrage o JOIN ah_stockage s USING(ah_id) "
                "WHERE ST_Distance(o.geom,ST_Boundary(s.geom)) > 0.001") == [(0,)]
    ds = ogr.Open(str(ROOT / "demo/gpkg/cours_eau.gpkg"), 0)
    sources = {f["id"]: f for f in ds.GetLayerByName("cours_eau")}
    axes = {str(uid): (name, bytes(wkb)) for uid, name, wkb in rows("SELECT id, nom, ST_AsBinary(geom,'NDR') FROM cours_eau")}
    assert set(axes) == set(sources)
    assert sum(f["collecteur_id"] is None for f in sources.values()) == 1
    for uid, (name, wkb) in axes.items():
        f = sources[uid]
        assert name == f["nom"] and wkb == bytes(f.GetGeometryRef().ExportToWkb(ogr.wkbNDR))
        if f["collecteur_id"]:
            child = f.GetGeometryRef().GetGeometryRef(0)
            parent = sources[f["collecteur_id"]].GetGeometryRef().GetGeometryRef(0)
            assert child.GetPoint_2D(child.GetPointCount()-1) in parent.GetPoints()


if __name__ == "__main__":
    from test_demo_local import qualify
    from tempfile import TemporaryDirectory
    with TemporaryDirectory(prefix="gemapi-montagny-") as folder:
        qualify(Path(folder))
