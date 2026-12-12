"""Adaptation des fiches PDF historiques aux rattachements explicites du modèle commun."""

from gemapi.reports.catalog import merge_pdf_documents
from gemapi.reports.disorder_sheet import DisorderMapContext, DisorderPhoto, build_disorder_sheet
from gemapi.reports.map import render_map_image
from gemapi.reports.pdf import render_disorder_sheet_pdf

from .map_reads import PARENTS, display_name, fail
from .map_routes import photo_content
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
    # Construire uniquement les branches descendantes accessibles depuis la racine.
    subjects = {family: "SELECT %(id)s::uuid AS id"}
    predicates = []
    for key in ("digues", "ah_ouvrage", "ah_stockage", "ah_sections", "parties_physiques", "structures_constitutives",
                "vegetation", "cheminements", "equipements_mesure",
                "ouvrages_hydrauliques", "ouvrages_particuliers"):
        parents = [f"{fk} IN (SELECT id FROM s_{parent})" for fk, parent in PARENTS[key].items()
                   if parent in subjects]
        if parents and key != family:
            subjects[key] = f"SELECT id FROM {db.schema}.{key} WHERE " + " OR ".join(parents)
    for fk, parent in PARENTS["desordres"].items():
        if parent in subjects:
            reason = "Rattachement direct" if parent == family else "Rattachement par un descendant"
            predicates.append(f"SELECT id, '{reason}' AS lien FROM {db.schema}.desordres WHERE {fk} IN (SELECT id FROM s_{parent})")
    ctes = ", ".join(f"s_{key} AS ({query})" for key, query in subjects.items())
    items = db.rows(f"""WITH {ctes}, links AS ({' UNION ALL '.join(predicates)})
        SELECT d.id,d.designation,array_agg(DISTINCT lien ORDER BY lien) AS chemins
        FROM links JOIN {db.schema}.desordres d USING(id) GROUP BY d.id ORDER BY d.designation,d.id LIMIT 501""",
                    {"id": identifier})
    if len(items) > 500:
        fail(413, "Catalogue limité à 500 désordres. Sélectionnez un périmètre plus précis.")
    return {"scope": scope[0], "entry_count": len(items), "items": items, "warnings": []}


def sheets(db, items):
    if not items:
        fail(404, "Aucun désordre dans ce périmètre.")
    ids = [item["id"] for item in items]
    supports = " UNION ALL ".join(
        f"SELECT {display_name(family, 'obj')} AS libelle "
        f"FROM {db.source(family)} obj WHERE obj.id=d.{fk}" for fk, family in PARENTS["desordres"].items()
    )
    rows = db.rows(f"""SELECT d.id,d.designation,d.commentaire,ty.libelle AS type_desordre_id,
        c.libelle AS cote_id,p.libelle AS position_id,support.libelle AS patrimoine,
        CASE WHEN GeometryType(d.geometry)='POINT' THEN ST_Y(ST_Transform(d.geometry,4326)) END AS latitude,
        CASE WHEN GeometryType(d.geometry)='POINT' THEN ST_X(ST_Transform(d.geometry,4326)) END AS longitude,
        ST_AsGeoJSON(ST_Transform(CASE WHEN GeometryType(t.geometry)='LINESTRING'
            THEN t.geometry ELSE dig.geom END,3857))::json->'coordinates' AS section_line,
        ST_AsGeoJSON(ST_Transform(d.geometry,3857))::json AS footprint,
        obs.notes, photo.storage_key
        FROM {db.schema}.desordres d LEFT JOIN {db.schema}.parties_physiques t ON t.id=d.partie_physique_id
        LEFT JOIN {db.schema}.digues dig ON dig.id=coalesce(d.digue_id,t.digue_id)
        LEFT JOIN LATERAL ({supports}) support ON true
        LEFT JOIN {db.schema}.types_desordre ty ON ty.id=d.type_desordre_id
        LEFT JOIN {db.schema}.cotes c ON c.id=d.cote_id LEFT JOIN {db.schema}.positions p ON p.id=d.position_id
        LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('date',o.date_observation,
            'author',o.observateur,'commentaire',o.evolution) ORDER BY o.date_observation DESC,o.id) notes
            FROM {db.schema}.observations o WHERE o.desordre_id=d.id) obs ON true
        LEFT JOIN LATERAL (SELECT ph.storage_key FROM {db.schema}.photos ph JOIN {db.schema}.observations o
            ON ph.observation_id=o.id WHERE o.desordre_id=d.id AND ph.storage_key IS NOT NULL
            ORDER BY max(ph.date_photo) OVER (PARTITION BY o.id) DESC NULLS LAST,
                o.date_observation DESC NULLS LAST,o.id,ph.ordre,ph.id LIMIT 1) photo ON true
        WHERE d.id=ANY(%s) ORDER BY d.designation,d.id""", (ids,))
    if len(rows) != len(ids):
        fail(404, "Désordre introuvable.")
    reasons = {item["id"]: item.get("chemins", []) for item in items}
    result = []
    for row in rows:
        sheet = build_disorder_sheet(row, {"libelle": row["patrimoine"]}, observer_name=lambda name: name or "—",
                                    disorder_types={}, sides={}, positions={}, observations=row["notes"] or (),
                                    map_context=DisorderMapContext(row["section_line"],footprint=row["footprint"]),
                                    photos=[DisorderPhoto(storage_key=row["storage_key"])] if row["storage_key"] else ())
        result.append((sheet, reasons[row["id"]]))
    return result


def render(sheets):
    documents = [
        render_disorder_sheet_pdf(sheet, photo_loader=lambda photo: photo_content(photo.storage_key).body,
                                  map_renderer=render_map_image, scope_links=reasons)
        for sheet, reasons in sheets
    ]
    return documents[0] if len(documents) == 1 else merge_pdf_documents(documents)
