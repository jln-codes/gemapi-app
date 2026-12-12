"""Adaptation des fiches PDF historiques aux rattachements explicites du modèle commun."""

from gemapi.reports.disorder_pdf import render_disorder_report

from . import disorder_reports_data
from .heritage import MANAGEMENT_PARENTS, descendant_ctes_for_selection
from .map_reads import PARENTS, display_name, fail
from .prestation_reports_routes import report_photo
from .resources import frontend_directory
from .sector_contacts import sector_contacts_ctes

SCOPES = {"systemes": ("systemes-endiguement", "systeme_id"), "digues": ("digues", "digue_id"),
          "parties_physiques": ("parties-physiques", "identifier"), "ah": ("amenagements-hydrauliques", "amenagement_id")}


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


def catalog(db, family, identifier):
    scope = db.rows(f"SELECT t.id, {display_name(family, 't')} AS libelle FROM {db.schema}.{family} t WHERE t.id=%s", (identifier,))
    if not scope:
        fail(404, "Périmètre introuvable.")
    chain = descendant_ctes_for_selection(db, family, "id=%(id)s", ("desordres",), prefix="catalogue")
    direct = next((fk for fk, parent in MANAGEMENT_PARENTS["desordres"].items() if parent == family), None)
    is_direct = f"d.{direct}=%(id)s" if direct else "false"
    items = db.rows(f"""WITH {', '.join(chain)}
        SELECT d.id,d.designation,ARRAY[CASE WHEN {is_direct} THEN 'Rattachement direct'
                                      ELSE 'Rattachement par un descendant' END] AS chemins
        FROM catalogue_desordres JOIN {db.schema}.desordres d USING(id)
        ORDER BY d.designation,d.id LIMIT 501""", {"id": identifier})
    if len(items) > 500:
        fail(413, "Catalogue limité à 500 désordres. Sélectionnez un périmètre plus précis.")
    return {"scope": scope[0], "entry_count": len(items), "items": items, "warnings": []}


def sheets(db, items):
    """Adaptateur des anciens liens de téléchargement."""
    if not items:
        fail(404, "Aucun désordre dans ce périmètre.")
    ids = [item["id"] for item in items]
    query = disorder_reports_data.ReportQuery(filtres={"objet": ids, "etat": []})
    snapshot = disorder_reports_data.prepare(db, query, detail=True)
    if len(snapshot["rows"]) != len(ids):
        fail(404, "Désordre introuvable.")
    reasons = {str(item["id"]): item.get("chemins", ()) for item in items}
    for row in snapshot["rows"]:
        row["chemins"] = reasons[row["id"]]
    return snapshot


def render(snapshot):
    logo = (frontend_directory() / "branding" / "cartouche.png").read_bytes()
    return render_disorder_report(snapshot, kind="fiches", basemap="epure", photo_loader=report_photo, logo=logo)
