"""Référencement dans le CRS métrique du schéma.

Interpolation et contrôle de projection issus de reperage.py (Digues ebd35689).
Les distances utilisent l'ordre des sommets de l'axe du tronçon.
"""


# Les fragments reçoivent uniquement des expressions SQL fixées par leurs appelants.
def usable(line, srid):
    return f"""CASE WHEN GeometryType({line})='LINESTRING' THEN ST_SRID({line})={srid}
        AND NOT ST_IsEmpty({line}) AND ST_IsValid({line}) AND ST_Length({line})>0
        AND ST_Length({line}) < 'Infinity'::float8 ELSE false END"""


def interpolate(line, metres, length):
    return f"ST_LineInterpolatePoint({line}, ({metres}) / {length})"


def geometry_signature(line):
    return f"md5(encode(ST_AsEWKB({line}),'hex'))"


def river_preview(db, river):
    return db.rows(f"""SELECT id, nom, {geometry_signature("geom")} AS signature,
        ST_AsGeoJSON(ST_Transform(geom,4326))::json AS geometry FROM {db.schema}.cours_eau
        WHERE id=%s AND {db.schema}.cours_eau_reference_admissible(geom,direction,valide)""", (river,))


def projection(line, point):
    # Repris de la projection implicite Digues. Deux projections sur des
    # abscisses distinctes à la même distance rendent la lecture ambiguë.
    return f"""WITH distances AS (
        SELECT ST_Distance(s.geom,{point}) AS distance, ST_ClosestPoint(s.geom,{point}) AS foot
        FROM ST_DumpSegments({line}) s
        WHERE ST_IsSimple({line}) AND NOT ST_IsClosed({line})
      ), nearest AS (
        SELECT ST_LineLocatePoint({line},foot)*ST_Length({line}) AS metres
        FROM distances WHERE distance <= (SELECT min(distance) FROM distances)+1e-8
      )
      SELECT CASE WHEN max(metres)-min(metres) <= 1e-8
                  THEN ST_LineLocatePoint({line},{point}) END AS fraction,
             ST_Distance({line},{point}) AS ecart FROM nearest"""


def axis_position(db, identifier, signature, start, distance, end, end_distance):
    from .map_reads import fail

    if (start is None) != (distance is None) or (end is None) != (end_distance is None) or (end and not start):
        fail(422, "Renseignez une origine et une distance par extrémité.")
    if start and not signature:
        fail(422, "Signature de l’axe requise.")
    # Une seule lecture MVCC pour la signature, la longueur et les points interpolés.
    axis_signature = geometry_signature("geometry_reperage")
    position = interpolate("g", "CASE origine WHEN 'fin' THEN longueur-metres ELSE metres END", "longueur")
    rows = db.rows(f"""
        WITH axe AS (
          SELECT geometry_reperage AS g, ST_Length(geometry_reperage) AS longueur,
                 {axis_signature} AS signature
          FROM {db.schema}.troncons WHERE id=%(id)s AND {usable("geometry_reperage", "%(srid)s")}
        ), mesures AS (
          SELECT *, ARRAY(
            SELECT ST_AsGeoJSON(ST_Transform({position},4326),15)::json
            FROM (VALUES (1,%(start)s::text,%(distance)s::float8),(2,%(end)s::text,%(end_distance)s::float8)) p(n,origine,metres)
            WHERE metres BETWEEN 0 AND longueur ORDER BY n
          ) AS points FROM axe
        ) SELECT longueur, signature, array_to_json(points) AS points FROM mesures
        """, {"id": identifier, "srid": db.crs.srid, "start": start, "distance": distance,
              "end": end, "end_distance": end_distance})
    if not rows:
        fail(404, "Axe de repérage absent ou inexploitable.")
    row = rows[0]
    if signature and row["signature"] != signature:
        fail(409, "L’axe a changé. Relisez le tronçon avant de reprendre le bornage.")
    if len(row["points"]) != int(start is not None) + int(end is not None):
        fail(422, "Distance hors de la longueur de l’axe.")
    return {"troncon_id": str(identifier), **row}


def projected_positions(axis, geom, srid):
    """Deux projections au plus par fiche, sur la géométrie réelle en CRS natif."""
    return f"""(SELECT json_agg(json_build_object(
        'depuis_debut_m', fraction * ST_Length({axis}),
        'depuis_fin_m', (1-fraction) * ST_Length({axis}), 'ecart_m', ecart) ORDER BY n)
      FROM (VALUES (1,CASE GeometryType({geom}) WHEN 'POINT' THEN {geom}
                          WHEN 'LINESTRING' THEN ST_StartPoint({geom}) END),
                   (2,CASE WHEN GeometryType({geom})='LINESTRING' THEN ST_EndPoint({geom}) END)) p(n,point)
      CROSS JOIN LATERAL ({projection(axis,"p.point")}) position
      WHERE p.point IS NOT NULL AND {usable(axis,srid)})"""
