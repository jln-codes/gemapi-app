"""Instantanés des prestations autorisées par PostgreSQL pour les rapports de Base."""

from decimal import Decimal, localcontext
from hashlib import sha256
import json
from time import perf_counter
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .heritage import MANAGEMENT_PARENTS, ancestor_ctes, descendant_ctes_for_selection
from .map_reads import FAMILIES, fail
from .sector_contacts import sector_contacts_ctes


MAX_REPORT_ROWS = 750
MAX_GROUP_PLACEMENTS = 4500
MAX_REPORT_VERTICES = 1_000_000

STRUCTURAL = {
    "cours_eau": "Cours d’eau",
    "systemes": "Systèmes d’endiguement",
    "digues": "Digues",
    "troncons_virtuels": "Tronçons virtuels",
    "ah": "Aménagements hydrauliques",
    "ah_ouvrage": "Ouvrages constitutifs AH",
    "ah_sections": "Sections AH",
    "ah_stockage": "Stockages AH",
    "sites_terrestres": "Sites terrestres",
}
AXES = {
    "annee": "Année",
    "commune": "Commune",
    "technicien": "Technicien",
    "prestataire": "Prestataire",
    "type": "Type de prestation",
    "statut": "Statut",
    **STRUCTURAL,
}
CHAINS = (
    ("systemes", "digues", "troncons_virtuels"),
    ("ah", "ah_ouvrage"),
    ("ah", "ah_sections"),
    ("ah", "ah_stockage"),
)
COMPLETION = {"termine": "Terminées", "non_termine": "Non terminées"}
REFERENCES = {
    "commune": ("communes", "nom", None),
    "technicien": ("techniciens", "concat_ws(' ', prenom, nom)", "technicien_id"),
    "prestataire": ("prestataires", "nom", "prestataire_id"),
    "type": ("types_prestations", "libelle", "type_prestation_id"),
    "statut": ("statuts_prestations", "libelle", "statut_id"),
}
# Toute modification d’une relation utilisée pour sélectionner, grouper ou
# restituer les données invalide l’instantané, même si son effectif est stable.
REPORT_TABLES = frozenset({
    "prestations", *STRUCTURAL, *MANAGEMENT_PARENTS["prestations"].values(),
    *(table for table, _, _ in REFERENCES.values()),
})

Ids = Annotated[list[UUID], Field(max_length=1000)]


class ReportFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    annee: list[Annotated[int, Field(ge=1, le=9999)]] = Field(default_factory=list, max_length=1000)
    commune: Ids = Field(default_factory=list)
    technicien: Ids = Field(default_factory=list)
    prestataire: Ids = Field(default_factory=list)
    type: Ids = Field(default_factory=list)
    statut: Ids = Field(default_factory=list)
    achevement: list[Literal["termine", "non_termine"]] = Field(default_factory=list, max_length=2)
    cours_eau: Ids = Field(default_factory=list)
    systemes: Ids = Field(default_factory=list)
    digues: Ids = Field(default_factory=list)
    troncons_virtuels: Ids = Field(default_factory=list)
    ah: Ids = Field(default_factory=list)
    ah_ouvrage: Ids = Field(default_factory=list)
    ah_sections: Ids = Field(default_factory=list)
    ah_stockage: Ids = Field(default_factory=list)
    sites_terrestres: Ids = Field(default_factory=list)


class ReportQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    filtres: ReportFilters = Field(default_factory=ReportFilters)
    regroupements: list[str] = Field(default_factory=list, max_length=3)

    @model_validator(mode="after")
    def check_groups(self):
        groups = self.regroupements
        if len(set(groups)) != len(groups) or any(group not in AXES for group in groups):
            raise ValueError("Chaque axe de regroupement doit être connu et utilisé une seule fois.")
        families = [group for group in groups if group in STRUCTURAL]
        if len(families) > 1 and not any(
            [axis for axis in chain if axis in families] == families for chain in CHAINS
        ):
            raise ValueError("Choisissez des axes patrimoniaux compatibles dans l’ordre hiérarchique.")
        return self


def verify_access(db):
    required = [f"{db.schema}.{table}" for table in sorted(REPORT_TABLES | {"web_revisions", "troncons_virtuels_carte"})]
    row, = db.rows("""
        SELECT bool_and(coalesce(has_table_privilege(to_regclass(name), 'SELECT'), false)) AS autorise
        FROM unnest(%s::text[]) relations(name)
    """, (required,))
    if not row["autorise"]:
        fail(403, "Les droits PostgreSQL de cette session ne permettent pas de lire toutes les données du rapport.")


def options(db):
    verify_access(db)
    schema = db.schema
    reads = [
        f"""SELECT 'annee' AS critere, a.annee::text AS id, a.annee::text AS label,
            NULL::uuid AS digue_id, NULL::uuid AS systeme_id
            FROM {schema}.prestations p JOIN {schema}.statuts_prestations s ON s.id=p.statut_id
            CROSS JOIN LATERAL generate_series(extract(year FROM p.date_debut)::int,
                extract(year FROM CASE WHEN s.code='TERMINE' THEN p.date_fin ELSE p.date_debut END)::int) a(annee)
            WHERE a.annee BETWEEN 1 AND 9999 GROUP BY a.annee""",
        *(f"SELECT '{key}', id::text,{label},NULL::uuid,NULL::uuid FROM {schema}.{table}"
          for key, (table, label, _) in REFERENCES.items()),
    ]
    for key in STRUCTURAL:
        if key == "troncons_virtuels":
            reads.append(f"""SELECT '{key}', v.id::text, {_sector_label('v', 'd')}, d.id, d.systeme_endiguement_id
                FROM {schema}.troncons_virtuels v JOIN {schema}.digues d ON d.id=v.digue_id""")
        elif key in ("ah_ouvrage", "ah_stockage", "ah_sections"):
            label = _label(key, "o")
            reads.append(f"""SELECT '{key}',o.id::text,concat(h.nom,' — ',{label}),NULL::uuid,NULL::uuid
                FROM {schema}.{key} o JOIN {schema}.ah h ON h.id=o.ah_id""")
        else:
            reads.append(f"""SELECT '{key}', o.id::text, {_label(key, 'o')}, NULL::uuid, NULL::uuid
                FROM {schema}.{key} o""")
    choices = {key: [] for key in AXES}
    choices["achevement"] = [{"id": key, "label": label} for key, label in COMPLETION.items()]
    for row in db.rows("SELECT * FROM (" + " UNION ALL ".join(reads)
                       + ") options ORDER BY critere, CASE WHEN critere='annee' THEN id::int END DESC, label, id"):
        key = row.pop("critere")
        choices[key].append({column: value for column, value in row.items() if value is not None})
    return {"options": choices}


def _label(family, alias):
    if family == "ah_sections":
        return f"coalesce(nullif({alias}.commentaire,''),'Section AH')"
    return f"coalesce(nullif({alias}.{FAMILIES[family].label},''),'Sans nom')"


def _sector_label(sector, digue):
    return f"concat({digue}.nom,' — ',{sector}.debut_m,' à ',{sector}.fin_m,' m')"


def _sector_ctes(db, *, subject, ancestry_prefix, restrict):
    schema = db.schema
    ctes = [f"""decoupage AS (
        SELECT v.*, {_sector_label('v', 'd')} AS label,
            NOT EXISTS (SELECT FROM {schema}.troncons_virtuels n
                WHERE n.digue_id=v.digue_id AND n.debut_m=v.fin_m) AS terminal
        FROM {schema}.troncons_virtuels_carte v JOIN {schema}.digues d ON d.id=v.digue_id
        WHERE {restrict} AND EXISTS (SELECT FROM {ancestry_prefix}_digues a WHERE a.id=v.digue_id)
    )"""]
    ctes.append(sector_contacts_ctes(
        f"(SELECT p.id,p.geom FROM {schema}.prestations p JOIN {subject} c ON c.id=p.id)",
        membership=f"EXISTS (SELECT FROM {ancestry_prefix}_digues a WHERE a.id=s.digue_id AND a.subject_id=p.id)",
    ))
    return ctes


def _selection_ctes(db, filtres, args):
    schema = db.schema
    predicates = []
    ctes = []
    for key, (_, _, column) in REFERENCES.items():
        values = getattr(filtres, key)
        if values and column:
            args[key] = values
            predicates.append(f"p.{column}=ANY(%({key})s::uuid[])")
    if filtres.commune:
        args["commune"] = filtres.commune
        predicates.append(f"EXISTS (SELECT FROM {schema}.communes c WHERE c.id=ANY(%(commune)s::uuid[]) "
                          "AND ST_Intersects(c.geom,p.geom))")
    completion = set(filtres.achevement)
    if len(completion) == 1:
        predicates.append("s.code = 'TERMINE'" if completion == {"termine"} else "s.code <> 'TERMINE'")
    if filtres.annee:
        args["annee"] = filtres.annee
        # Le filtre peut atteindre un exercice traversé par une intervention
        # terminée, tandis que son classement annuel reste celui du début.
        predicates.append("""EXISTS (
            SELECT FROM unnest(%(annee)s::int[]) a(y)
            WHERE y BETWEEN extract(year FROM p.date_debut)
                AND extract(year FROM CASE WHEN s.code='TERMINE' THEN p.date_fin ELSE p.date_debut END)
        )""")
    for family in STRUCTURAL:
        values = getattr(filtres, family)
        if not values or family == "troncons_virtuels":
            continue
        key = f"critere_{family}"
        args[key] = values
        ctes.extend(descendant_ctes_for_selection(
            db, family, f"id=ANY(%({key})s::uuid[])", ("prestations",), prefix=key))
        predicates.append(f"EXISTS (SELECT FROM {key}_prestations t WHERE t.id=p.id)")
    ctes.append(f"""candidates AS (
        SELECT p.id FROM {schema}.prestations p JOIN {schema}.statuts_prestations s ON s.id=p.statut_id
        WHERE {" AND ".join(predicates) or "TRUE"}
    )""")
    if filtres.troncons_virtuels:
        args["sectors"] = filtres.troncons_virtuels
        heritage, _ = ancestor_ctes(db, "prestations", "SELECT id AS subject_id,id FROM candidates")
        ctes.extend(heritage)
        ctes.extend(_sector_ctes(db, subject="candidates", ancestry_prefix="ancestor",
                                 restrict="v.id=ANY(%(sectors)s::uuid[])"))
        ctes.append("selection AS (SELECT DISTINCT prestation AS id FROM mesures WHERE points>0 OR longueur>0)")
    else:
        ctes.append("selection AS (SELECT id FROM candidates)")
    return ctes


def _select(db, query):
    args = {"tables": sorted(REPORT_TABLES)}
    ctes = _selection_ctes(db, query.filtres, args)
    ctes.append("total AS (SELECT count(*) AS effectif FROM selection)")
    row, = db.rows(f"""WITH {', '.join(ctes)}
        SELECT effectif,
            (SELECT jsonb_object_agg(famille,revision) FROM {db.schema}.web_revisions
                WHERE famille::text=ANY(%(tables)s)) AS counters,
            ARRAY(SELECT id FROM selection WHERE total.effectif<={MAX_REPORT_ROWS} ORDER BY id) AS ids
        FROM total""", args)
    values = query.filtres.model_dump(mode="json")
    normalized_filters = {key: sorted(set(items)) for key, items in values.items() if items}
    revision = sha256(json.dumps(
        [normalized_filters, query.regroupements, row["counters"], row["effectif"], [str(item) for item in row["ids"]]],
        sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()).hexdigest()
    return row, revision


def _rows(db, identifiers, query):
    schema = db.schema
    args = {"selected": identifiers}
    ctes = ["selected AS (SELECT unnest(%(selected)s::uuid[]) AS id)"]
    heritage, reached = ancestor_ctes(db, "prestations", "SELECT id AS subject_id,id FROM selected")
    ctes.extend(heritage)
    parents = []
    for family in sorted(reached - {"prestations"}):
        direct = next((fk for fk, root in MANAGEMENT_PARENTS["prestations"].items() if root == family), None)
        direct_test = f"COALESCE(p.{direct}=m.id,false)" if direct else "false"
        shape = "NULL::geometry"
        if direct:
            geometry = FAMILIES[family].geom
            if geometry:
                shape = f"CASE WHEN {direct_test} THEN o.{geometry} END"
        parents.append(f"""SELECT m.subject_id, '{family}' AS famille, m.id, {_label(family, 'o')} AS label,
            {direct_test} AS direct,{shape} AS geom
            FROM ancestor_{family} m JOIN {schema}.{family} o ON o.id=m.id
            JOIN {schema}.prestations p ON p.id=m.subject_id""")
    ctes.append(f"parents AS ({' UNION ALL '.join(parents)})")
    ctes.append("""ancestry AS (
        SELECT subject_id,
            jsonb_agg(jsonb_build_object('famille',famille,'id',id,'label',label,'direct',direct)
                ORDER BY direct DESC, famille, id) AS parents,
            (array_agg(geom) FILTER (WHERE geom IS NOT NULL))[1] AS geom
        FROM parents GROUP BY subject_id
    )""")
    contacts = "NULL::jsonb AS secteurs"
    sector_join = ""
    if query.filtres.troncons_virtuels or "troncons_virtuels" in query.regroupements:
        restrict = "TRUE"
        if query.filtres.troncons_virtuels:
            args["sectors"] = query.filtres.troncons_virtuels
            restrict = "v.id=ANY(%(sectors)s::uuid[])"
        ctes.extend(_sector_ctes(db, subject="selected", ancestry_prefix="ancestor", restrict=restrict))
        ctes.append("""sector_members AS (
            SELECT m.prestation, jsonb_agg(jsonb_build_object(
                'id',d.id,'label',d.label,'digue_id',d.digue_id,'points',m.points,
                'longueur_m',m.longueur,'geom',ST_AsGeoJSON(ST_Transform(d.geom,3857))::jsonb)
                 ORDER BY d.debut_m,d.id) AS secteurs
            FROM mesures m JOIN decoupage d ON d.id=m.id
            WHERE m.points>0 OR m.longueur>0
            GROUP BY m.prestation
        )""")
        sector_join = "LEFT JOIN sector_members seg ON seg.prestation=p.id"
        contacts = "seg.secteurs"
    rows = db.rows(f"""WITH {', '.join(ctes)}
        SELECT p.id::text,p.intitule,p.description,p.date_debut,p.date_fin,p.quantite::text,p.unite,
            p.position,p.rive,p.modifie_par,p.date_modification,p.origine_mesures,p.capture_le,
            p.nombre_points,p.longueur_m,p.surface_m2,p.surface_ha,ST_NumGeometries(p.geom) AS geometry_parts,
            t.libelle AS type,concat_ws(' ',ch.prenom,ch.nom) AS technicien,
            pr.nom AS prestataire,s.libelle AS statut,s.code AS statut_code,
            p.type_prestation_id::text,p.technicien_id::text,p.prestataire_id::text,p.statut_id::text,
            ST_AsGeoJSON(ST_Transform(p.geom,3857))::jsonb AS geom,
            ST_AsGeoJSON(ST_Transform(a.geom,3857))::jsonb AS support_geom,
            coalesce(a.parents,'[]'::jsonb) AS parents,coalesce(lieux.communes,'[]'::jsonb) AS communes,
            {contacts},
            jsonb_build_array(
                jsonb_build_object('storage_key',p.photo_1,'commentaire',p.photo_1_commentaire),
                jsonb_build_object('storage_key',p.photo_2,'commentaire',p.photo_2_commentaire)
            ) AS photos
        FROM selected z JOIN {schema}.prestations p USING (id)
        JOIN {schema}.types_prestations t ON t.id=p.type_prestation_id
        JOIN {schema}.statuts_prestations s ON s.id=p.statut_id
        JOIN {schema}.techniciens ch ON ch.id=p.technicien_id
        JOIN {schema}.prestataires pr ON pr.id=p.prestataire_id
        LEFT JOIN ancestry a ON a.subject_id=p.id
        LEFT JOIN LATERAL (
            SELECT jsonb_agg(jsonb_build_object('id',c.id,'label',c.nom) ORDER BY c.nom,c.id) AS communes
            FROM {schema}.communes c WHERE ST_Intersects(c.geom,p.geom)
        ) lieux ON true
        {sector_join}
        ORDER BY p.date_debut, p.intitule NULLS LAST, p.id
    """, args)
    for row in rows:
        row["secteurs"] = row["secteurs"] or []
    return rows


def _decimal_sum(numbers):
    numbers = list(numbers)
    if not numbers:
        return "0"
    with localcontext() as context:
        context.prec = max(28, max(number.adjusted() for number in numbers)
                           - min(number.as_tuple().exponent for number in numbers) + 1 + len(str(len(numbers))))
        return format(sum(numbers, Decimal(0)), "f")


def report_totals(records):
    records = list({row["id"]: row for row in records}.values())
    quantities = {}
    non_finite = 0
    for row in records:
        if row["quantite"] is None:
            continue
        number = Decimal(row["quantite"])
        if number.is_finite():
            quantities.setdefault(row["unite"] or "Sans unité", []).append(number)
        else:
            non_finite += 1
    return {
        "count": len(records),
        **{key: sum(row.get(key) or 0 for row in records)
           for key in ("nombre_points", "longueur_m", "surface_m2", "geometry_parts")},
        "quantites": {key: _decimal_sum(values) for key, values in sorted(quantities.items())},
        "quantites_non_finies": non_finite,
    }


def _values(row, axis):
    if axis == "annee":
        year = str(row["date_debut"])[:4]
        return [(year, year)]
    if axis == "commune":
        return [(entry["id"], entry["label"]) for entry in row["communes"]] or [(None, "Commune non déterminée")]
    if axis == "troncons_virtuels":
        return [(entry["id"], entry["label"]) for entry in row["secteurs"]] or [(None, "Aucun tronçon rencontré")]
    if axis in STRUCTURAL:
        return [(entry["id"], entry["label"]) for entry in row["parents"] if entry["famille"] == axis] or [
            (None, "Sans unité structurante de ce type")]
    return [(row[REFERENCES[axis][2]], row[axis] or "Non renseigné")]


def _groups(rows, criteria):
    placements = 0

    def visit(records, depth):
        nonlocal placements
        if depth == len(criteria):
            placements += len(records)
            if placements > MAX_GROUP_PLACEMENTS:
                fail(413, "Le regroupement crée trop de lignes. Précisez le périmètre ou choisissez des axes plus ciblés.")
            return []
        axis = criteria[depth]
        buckets = {}
        for row in records:
            for identifier, label in _values(row, axis):
                bucket = buckets.setdefault(identifier, (label, {}))
                bucket[1][row["id"]] = row
        nodes = []
        for identifier, (label, members) in sorted(
            buckets.items(), key=lambda item: (item[0] is None, item[1][0].casefold(), item[0] or "")
        ):
            values = list(members.values())
            nodes.append({"axis": axis, "id": identifier, "label": label,
                          "row_ids": list(members), "totals": report_totals(values),
                          "children": visit(values, depth + 1)})
        return nodes

    return visit(rows, 0)


def _scope_label(query, count):
    selected = query.filtres
    parts = []
    if selected.annee:
        parts.append("Années : " + ", ".join(map(str, sorted(set(selected.annee)))))
    if len(set(selected.achevement)) == 1:
        parts.append(COMPLETION[selected.achevement[0]])
    for key, label in AXES.items():
        if key == "annee":
            continue
        values = getattr(selected, key)
        if values:
            parts.append(f"{label} ({len(set(values))})")
    return " · ".join(parts or ["Toutes les prestations"]) + f" — {count} prestation" + ("s" if count != 1 else "")


def prepare(db, query, *, detail=False, metrics=None):
    """Calculer la sélection puis lire ses données depuis la même transaction de session."""
    started = perf_counter()
    verify_access(db)
    summary, revision = _select(db, query)
    selected_at = perf_counter()
    if metrics is not None:
        metrics["selection_ms"] = (selected_at - started) * 1000
    count = summary["effectif"]
    result = {"effectif": count, "revision": revision}
    if not detail:
        return result
    if count > MAX_REPORT_ROWS:
        fail(413, f"Le rapport est limité à {MAX_REPORT_ROWS} prestations. Précisez le périmètre.")
    ids = summary["ids"]
    if ids:
        geometry, = db.rows(
            f"SELECT coalesce(sum(ST_NPoints(geom)),0) AS vertices FROM {db.schema}.prestations WHERE id=ANY(%s)",
            (ids,),
        )
        if geometry["vertices"] > MAX_REPORT_VERTICES:
            fail(413, "La sélection comporte trop de sommets à cartographier. Précisez le périmètre.")
    rows = _rows(db, ids, query) if ids else []
    loaded_at = perf_counter()
    groups = _groups(rows, query.regroupements)
    totals = report_totals(rows)
    if metrics is not None:
        metrics.update(lecture_ms=(loaded_at - selected_at) * 1000,
                       regroupement_ms=(perf_counter() - loaded_at) * 1000)
    warnings = []
    if any(axis in query.regroupements for axis in ("commune", "troncons_virtuels")):
        warnings.append("Les groupes peuvent se recouvrir. Le total général compte chaque UUID une seule fois. "
                        "Les sous-totaux ne s’additionnent pas et les quantités déclarées ne sont pas réparties.")
    if "troncons_virtuels" in query.regroupements or query.filtres.troncons_virtuels:
        warnings.append("Les intersections décrivent le contact avec le tracé du tronçon. "
                        "Les mesures historiques portent sur la prestation entière.")
    if query.filtres.annee or "annee" in query.regroupements:
        warnings.append("Le classement annuel utilise l’année de début. Les mesures ne sont pas ventilées entre les années.")
    return {**result, "rows": rows, "groups": groups, "totals": totals, "warnings": warnings,
            "scope_label": _scope_label(query, count),
            "grouping_label": " → ".join(AXES[axis] for axis in query.regroupements) or "Sans regroupement"}
