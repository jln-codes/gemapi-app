"""Bilan analytique des prestations par tronçon virtuel."""

from .map_reads import PARENTS, fail
from .sector_contacts import sector_contacts_ctes


def sector_balance(db, identifier):
    """Totaux historiques et intersections par UUID sur une même photographie MVCC."""
    branches = [f"SELECT id FROM {db.schema}.prestations WHERE digue_id=%(id)s"]
    for fk, family in PARENTS["prestations"].items():
        if "digue_id" in PARENTS.get(family, {}):
            branches.append(f"SELECT p.id FROM {db.schema}.prestations p JOIN {db.schema}.{family} o "
                            f"ON o.id=p.{fk} WHERE o.digue_id=%(id)s")
    rows = db.rows(f"""
        WITH linked AS ({' UNION '.join(branches)}),
        fiches AS MATERIALIZED (SELECT p.* FROM {db.schema}.prestations p JOIN linked USING (id)),
        units AS (SELECT coalesce(nullif(unite,''),'sans unité') AS unite, sum(quantite)::text AS total
                  FROM fiches WHERE quantite IS NOT NULL AND quantite::text NOT IN ('NaN','Infinity','-Infinity')
                  GROUP BY 1),
        decoupage AS (
            SELECT v.*, NOT EXISTS (SELECT FROM {db.schema}.troncons_virtuels next
                WHERE next.digue_id=v.digue_id AND next.debut_m=v.fin_m) AS terminal
            FROM {db.schema}.troncons_virtuels_carte v WHERE digue_id=%(id)s
        ), {sector_contacts_ctes("fiches")}, secteurs AS (
            SELECT s.id,s.debut_m AS debut,s.fin_m AS fin,count(m.prestation) AS count,
                   coalesce(sum(m.points),0) AS points,coalesce(sum(m.longueur),0) AS longueur
            FROM decoupage s LEFT JOIN mesures m ON m.id=s.id AND (m.points>0 OR m.longueur>0)
            GROUP BY s.id,s.debut_m,s.fin_m
        )
        SELECT d.id,d.designation, totals.*, coalesce((SELECT jsonb_object_agg(unite,total) FROM units),'{{}}') AS quantites,
            ARRAY(SELECT concat(quantite,' ',coalesce(nullif(unite,''),'sans unité')) FROM fiches
                    WHERE quantite::text IN ('NaN','Infinity','-Infinity') ORDER BY id) AS quantites_non_finies,
            coalesce((SELECT jsonb_agg(secteurs ORDER BY debut,id) FROM secteurs),'[]') AS secteurs
        FROM {db.schema}.digues d CROSS JOIN (
            SELECT count(*) AS count,coalesce(sum(ST_NumGeometries(geom)),0) AS parties,
                   coalesce(sum(nombre_points),0) AS points,coalesce(sum(longueur_m),0) AS longueur,
                   coalesce(sum(surface_m2),0) AS surface FROM fiches
        ) totals WHERE d.id=%(id)s
    """, {"id": identifier})
    if not rows:
        fail(404, "Digue introuvable.")
    return rows[0]
