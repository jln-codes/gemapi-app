"""Mesures des contacts entre emprises historiques et tronçons virtuels."""


def sector_contacts_ctes(prestations, *, membership="TRUE"):
    """Les tronçons dans decoupage renseignent leur géométrie et leur borne terminale.

    Le demandeur définit l’appartenance à la digue avant le calcul des contacts.
    """
    return f"""
        intersections AS MATERIALIZED (
            SELECT s.id, p.id AS prestation, s.terminal, ST_EndPoint(s.geom) AS fin,
                   ST_UnaryUnion(ST_Intersection(p.geom,s.geom)) AS geom
            FROM decoupage s JOIN {prestations} p ON {membership} AND ST_Intersects(p.geom,s.geom)
        ), contacts AS (
            SELECT id, prestation, ST_CollectionExtract(geom,1) AS ponctuels,
                   ST_Length(geom) AS longueur, terminal,fin FROM intersections
        ), mesures AS (
            SELECT id, prestation, ST_NumGeometries(ponctuels)
                   - CASE WHEN NOT terminal AND ST_Intersects(ponctuels,fin) THEN 1 ELSE 0 END AS points,
                   longueur FROM contacts
        )
    """
