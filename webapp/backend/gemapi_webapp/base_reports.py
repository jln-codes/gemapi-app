"""Adaptation des fiches PDF historiques aux rattachements explicites du modèle commun."""

from gemapi.reports.catalog import merge_pdf_documents
from gemapi.reports.disorder_sheet import DisorderMapContext, DisorderPhoto, build_disorder_sheet
from gemapi.reports.map import render_map_image
from gemapi.reports.pdf import render_disorder_sheet_pdf

from .map_reads import FAMILIES, PARENTS, fail
from .map_routes import photo_content

SCOPES = {"systemes": ("systemes-endiguement", "systeme_id"), "digues": ("digues", "digue_id"),
          "troncons": ("troncons", "troncon_id"), "ah": ("amenagements-hydrauliques", "amenagement_id")}


def catalog(db, family, identifier):
    spec = FAMILIES[family]
    scope = db.rows(f"SELECT id,{spec.label} AS libelle FROM {db.schema}.{family} WHERE id=%s", (identifier,))
    if not scope:
        fail(404, "Périmètre introuvable.")
    # Construire uniquement les branches descendantes accessibles depuis la racine.
    subjects = {family: "SELECT %(id)s::uuid AS id"}
    predicates = []
    for key in ("digues", "troncons", "ah_ouvrage", "ah_stockage", "ah_sections",
                "vegetation", "cheminements", "mobilier", "equipements_mesure",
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
    rows = db.rows(f"""SELECT d.id,d.designation,d.commentaire,ty.libelle AS type_desordre_id,
        c.libelle AS cote_id,p.libelle AS position_id,t.designation AS troncon,
        CASE WHEN GeometryType(d.geometry)='POINT' THEN ST_Y(ST_Transform(d.geometry,4326)) END AS latitude,
        CASE WHEN GeometryType(d.geometry)='POINT' THEN ST_X(ST_Transform(d.geometry,4326)) END AS longitude,
        ST_AsGeoJSON(ST_Transform(CASE WHEN GeometryType(t.geometry)='LINESTRING'
            THEN t.geometry ELSE t.geometry_reperage END,3857))::json->'coordinates' AS section_line,
        CASE WHEN GeometryType(d.geometry)='POINT' THEN ST_AsGeoJSON(ST_Transform(d.geometry,3857))::json->'coordinates' END AS marker,
        obs.notes, photo.storage_key
        FROM {db.schema}.desordres d LEFT JOIN {db.schema}.troncons t ON t.id=d.troncon_id
        LEFT JOIN {db.schema}.types_desordre ty ON ty.id=d.type_desordre_id
        LEFT JOIN {db.schema}.cotes c ON c.id=d.cote_id LEFT JOIN {db.schema}.positions p ON p.id=d.position_id
        LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('date',o.date_observation,
            'author',o.observateur,'commentaire',o.evolution) ORDER BY o.date_observation DESC,o.id) notes
            FROM {db.schema}.observations o WHERE o.desordre_id=d.id) obs ON true
        LEFT JOIN LATERAL (SELECT ph.storage_key FROM {db.schema}.photos ph JOIN {db.schema}.observations o
            ON ph.observation_id=o.id WHERE o.desordre_id=d.id AND ph.storage_key IS NOT NULL
            ORDER BY ph.date_photo DESC NULLS LAST,ph.id LIMIT 1) photo ON true
        WHERE d.id=ANY(%s) ORDER BY d.designation,d.id""", (ids,))
    if len(rows) != len(ids):
        fail(404, "Désordre introuvable.")
    reasons = {item["id"]: item.get("chemins", []) for item in items}
    result = []
    for row in rows:
        sheet = build_disorder_sheet(row, {"libelle": row["troncon"]}, observer_name=lambda name: name or "—",
                                    disorder_types={}, sides={}, positions={}, observations=row["notes"] or (),
                                    map_context=DisorderMapContext(row["section_line"],row["marker"]),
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
