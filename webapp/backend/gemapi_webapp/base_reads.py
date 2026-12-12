"""Constructeur de Vues. Une identité SQL par ligne, même en présence de N:N."""

from collections import defaultdict
from functools import cache
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator
from .heritage import MANAGEMENT_PARENTS, HeritageTarget, descendant_ctes, descendant_predicate, descendant_sources, descendant_families
from .prestation_quantity import readable_quantity

from .map_reads import (ACTIVITY_FAMILIES, TREE_FAMILIES, DETAIL_FIELDS, DETAIL_REFERENCES, FAMILIES, LINKS, PARENTS, REFERENCE_FIELDS,
                        display_name, fail, geometry_origin, HeritageScope)
from .models import DATA_VIEW_DEFAULT_PAGE_SIZE, DATA_VIEW_MAX_FIELDS, DATA_VIEW_MAX_PAGE_SIZE, DataViewFieldSelection

GROUPS = {
    "Hydrographie": ("cours_eau",),
    "Systèmes d’endiguement": ("systemes", "digues", "troncons_virtuels"),
    "Aménagements hydrauliques": ("ah", "ah_ouvrage", "ah_stockage", "ah_sections"),
    "Sites terrestres": ("sites_terrestres",),
    "Éléments patrimoniaux": ("parties_physiques", "structures_constitutives", "vegetation", "cheminements"),
    "Ouvrages et équipements": ("ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure"),
    "Interventions": ("prestations",),
    "Suivi": ("desordres", "observations", "photos"),
}
ROOTS = {key: group for group, keys in GROUPS.items() for key in keys}
EXTRA = {"prestations": "statut type_prestation prestataire technicien surface_ha nombre_points cote position rive",
         "digues": "systeme_endiguement_id", "ah_sections": "ah_id"}
LABELS = {"id": "Identifiant", "designation": "Désignation", "libelle": "Libellé",
          "date_debut": "Date de début", "date_fin": "Date de fin", "categorie_desordre_id": "Catégorie",
          "type_desordre_id": "Type de désordre", "date_observation": "Date d’observation",
          "date_photo": "Date de prise de vue", "valid": "Validé", "quantite": "Quantité", "unite": "Unité",
          "niveau_protection": "Niveau de protection", "systeme_endiguement_id": "Identifiant du système",
          "origine_mesures": "Origine des mesures", "surface_m2": "Surface (m²)",
          "surface_ha": "Surface (ha)", "surface_km2": "Surface (km²)", "longueur_m": "Longueur (m)"}
DESIGNATIONS = {k: [column.removesuffix("_id") for column, _ in refs] for k, refs in REFERENCE_FIELDS.items()}
INITIAL_COLUMNS = {
    "prestations": ["designation","statut","quantite","unite"],
    "desordres": ["designation","categorie_desordre","date_debut","date_fin"],
    "observations": ["designation","date_observation","observateur","urgence"],
    "parties_physiques": ["designation","type_partie","cote","valid"],
    "structures_constitutives": ["designation","type_structure","date_debut","valid"],
    "cheminements": ["designation","type_cheminement","date_debut","valid"],
    "equipements_mesure": ["designation","type","dimension_horizontale","dimension_verticale"],
    "ouvrages_hydrauliques": ["designation","type","longueur","hauteur"],
    "ouvrages_particuliers": ["designation","type","date_debut","valid"],
}
LABELS.update({"categorie_desordre":"Catégorie", "type_desordre":"Type de désordre", "type_partie":"Type de partie physique",
               "cote":"Côté", "cote_id":"Côté", "position_id":"Position", "rive_id":"Rive", "famille_vegetation":"Famille de végétation", "type_prestation":"Type de prestation",
               "statut_id":"Identifiant du statut", "valide_par":"Validé par", "evolution":"Évolution",
               "date_modification":"Dernière modification", "cree_le":"Créé le", "modifie_par":"Modifié par"})
FIELDS = {key: list(dict.fromkeys([*INITIAL_COLUMNS.get(key, []), *FAMILIES[key].fields.split(), *DESIGNATIONS.get(key,[]), *(r.removesuffix("_id") for r in DETAIL_REFERENCES.get(key,{})), *EXTRA.get(key, "").split(), *DETAIL_FIELDS.get(key, "").split(), "id"]))
          for key in ROOTS}
EXPORT_LIMIT = 10000


class ViewRequest(HeritageScope):
    patrimoine: HeritageTarget | None = None
    fields: list[DataViewFieldSelection] = Field(min_length=1, max_length=DATA_VIEW_MAX_FIELDS)
    offset: int = Field(default=0, ge=0)
    page_size: int = Field(default=DATA_VIEW_DEFAULT_PAGE_SIZE, ge=1, le=DATA_VIEW_MAX_PAGE_SIZE)
    root: str = Field(max_length=40)
    search: str = Field("", max_length=128)
    commune: str = Field("", max_length=5, pattern=r"^(?:[0-9A-Za-z]{5})?$")
    archive: Literal["tous", "actifs", "archives"] = "tous"
    sort: int | None = Field(None, ge=0)
    descending: bool = False
    filter_column: int | None = Field(None, ge=0)
    filter_value: str = Field("", max_length=128)
    selected_ids: list[UUID] = Field(default_factory=list, max_length=2000)

    @field_validator("fields")
    @classmethod
    def unique_fields(cls, fields):
        if len({(f.table, f.field) for f in fields}) != len(fields):
            raise ValueError("Un champ ne peut être ajouté qu’une fois.")
        return fields


def label(field):
    return LABELS.get(field, field.replace("_", " ").capitalize())


def lineage(child, ancestor):
    """Chemins de FK vers la racine demandée, sans inférence par intersection."""
    for fk, parent in MANAGEMENT_PARENTS.get(child, {}).items():
        if parent == ancestor:
            yield [(fk, parent)]
        else:
            for path in lineage(parent, ancestor):
                yield [(fk, parent), *path]


def compatible(a, b):
    return b in descendant_families(a) or a in descendant_families(b)


DATES = {"prestations": "date_debut", "desordres": "date_debut",
         "photos": "date_photo", "observations": "date_observation"}
DISTRIBUTIONS = set("classement categorie famille_vegetation valid valide observateur photographe "
                    "evolution type_ecoulement origine_mesures type_geometrie unite origine_suivi annee".split())
MEASURES = {"longueur_m", "surface_m2", "surface_ha", "surface_km2", "nombre_points"}
LABELS.update(annee="Année", origine_suivi="Rattachement", effectif="Effectif", quantite="Quantité déclarée",
              nombre_points="Nombre de points")
COMPUTED = {}
for family, fields in FIELDS.items():
    calculated = {"effectif": "1"}
    if family in DATES:
        calculated["annee"] = f"extract(year from {{a}}.{DATES[family]})::int"
    if family == "observations":
        calculated["origine_suivi"] = "CASE WHEN {a}.desordre_id IS NULL THEN 'Patrimoine' ELSE 'Désordre' END"
    if family == "photos":
        calculated["origine_suivi"] = "CASE WHEN {a}.prestation_id IS NULL THEN 'Observation' ELSE 'Prestation' END"
    geom = "{a}." + FAMILIES[family].geom
    mixed = family in {"parties_physiques", "structures_constitutives", "ouvrages_hydrauliques",
                       "ouvrages_particuliers", "vegetation", "desordres"}
    if mixed or family in {"digues", "cours_eau", "cheminements", "troncons_virtuels", "ah_ouvrage"}:
        calculated["longueur_m"] = f"CASE WHEN ST_Dimension({geom})=1 THEN ST_Length({geom}) END"
    if mixed or family == "sites_terrestres":
        calculated["surface_m2"] = f"CASE WHEN ST_Dimension({geom})=2 THEN ST_Area({geom}) END"
    COMPUTED[family] = calculated
    fields.extend(calculated)


def reference_key(family, field):
    if family == "prestations" and field in ("statut", "type_prestation", "prestataire", "technicien"):
        return field + "_id"
    if field in DESIGNATIONS.get(family, ()) or field + "_id" in DETAIL_REFERENCES.get(family, {}):
        return field + "_id"


def aggregation(family, field):
    if field in ("id", "designation"):
        return "list"
    if field in MEASURES:
        return "sum"
    if field == "quantite":
        return "units"
    if field == "effectif":
        return "count"
    if field in DISTRIBUTIONS or reference_key(family, field):
        return "distribution"


def field_label(family, field, summary=False):
    name = label(field)
    if field == "annee":
        name = "Année de début" if DATES[family] == "date_debut" else "Année"
    if family == "prestations" and field in MEASURES:
        name += " historique"
    if summary:
        return {"sum": "Cumul · ", "units": "Par unité · ", "distribution": "Répartition · ",
                "list": "Liste · "}.get(aggregation(family, field), "") + name
    return name


@cache
def axes(root):
    parents = MANAGEMENT_PARENTS[root]
    result = {k: FAMILIES[k].title for k in ROOTS if root != k and root in descendant_families(k)}
    if len(parents) > 1:
        result["patrimoine"] = "Rattachement direct"
    result.update({k: field_label(root, k) for k in FIELDS[root] if aggregation(root, k) == "distribution"})
    return result


def compatible_axes(first, second):
    return first != second and (first not in ROOTS or second not in ROOTS or compatible(first, second))


def view_sources(root, target):
    """Familles SQL dont les valeurs ou les FK peuvent modifier cette colonne de vue."""
    sources = {root, target}
    for child, ancestor in ((root, target), (target, root)):
        for path in lineage(child, ancestor):
            sources.update(table for _, table in path)
    for family in {root, target}:
        sources.update(table for _, table in REFERENCE_FIELDS.get(family, ()))
        sources.update(DETAIL_REFERENCES.get(family, {}).values())
        if family == "prestations":
            sources.update(("types_prestations", "statuts_prestations", "prestataires", "techniciens"))
        if family == "troncons_virtuels":
            sources.add("digues")
        if family == "ah":
            sources.add("ah_stockage")
    if {root, target} == {"prestations", "sites_terrestres"}:
        sources.update(("ouvrages_particuliers", "cheminements", "vegetation"))
    return sources


def scope_sources(family, excluded):
    """Tables traversées par HeritageScope lorsque cette famille est exclue."""
    sources = {family} if family == excluded else set()
    if family in ACTIVITY_FAMILIES:
        for parent in PARENTS[family].values():
            if parent == excluded:
                sources.add(family)
            elif parent in ACTIVITY_FAMILIES:
                inherited = scope_sources(parent, excluded)
                if inherited:
                    sources.update({family, *inherited})
    for _, _, left, _, right in LINKS:
        if family == left and excluded == right:
            sources.update(view_sources(left, right))
    return sources


def detail_sources(family):
    """Origines des attributs, des relations, du suivi et des bilans de la fiche."""
    sources = view_sources(family, family) | set(DETAIL_REFERENCES.get(family, {}).values())
    sources.update(PARENTS.get(family, {}).values())
    sources.update(key for key in MANAGEMENT_PARENTS if family in descendant_families(key))
    sources.update(child for child, parents in PARENTS.items() if family in parents.values())
    for _, _, left, _, right in LINKS:
        if family in (left, right):
            sources.update(view_sources(left, right))
    if family in PARENTS["observations"].values() or family in ("observations", "photos"):
        sources.update(("observations", "photos", "urgences"))
    if family in ("observations", "photos"):
        sources.update(PARENTS["observations"].values())
    if family in ("systemes", "digues", "ah", "sites_terrestres"):
        sources.update(descendant_families(family))
    if family in ("systemes", "digues", "ah"):
        sources.update(child for child in FAMILIES if any(lineage(child, family)))
    return sorted(sources)


@cache
def catalogue():
    return {
        "roots": [{"id": k, "label": FAMILIES[k].title, "group": g,
                   "selectable": k not in ("observations", "photos"),
                   "axes": [{"id": a, "label": title,
                             "incompatible": [other for other in axes(k) if not compatible_axes(a, other)]}
                            for a, title in axes(k).items()]} for k, g in ROOTS.items()],
        "dependances_arbre": sorted(TREE_FAMILIES | {
            family for family, parents in PARENTS.items() if "cours_eau" in parents.values()
        }),
        "dependances_selection": {
            root: {parent: sorted(sources) for parent in TREE_FAMILIES
                   if (sources := scope_sources(root, parent))} for root in ROOTS},
        "dependances_perimetre": {
            root: {parent: list(sources) for parent in ROOTS
                   if (sources := descendant_sources(parent, (root,)))} for root in ROOTS},
        "dependances_fiche": {family: detail_sources(family) for family in FAMILIES},
        "dependances_vue": {root: {target: sorted(view_sources(root, target)) for target in ROOTS
                                  if compatible(root, target)} for root in ROOTS},
        "default_root": "desordres",
        "default_view": {"root": "desordres", "fields": [{"table": "desordres", "field": k} for k in
                          INITIAL_COLUMNS["desordres"]]},
        "tables": [{"id": k, "label": FAMILIES[k].title,
                    "compatible_roots": [r for r in ROOTS if compatible(r, k)],
                    "descendant_roots": [r for r in ROOTS if r != k and k in descendant_families(r)],
                    "fields": [{"id": f, "label": field_label(k, f), "aggregate": aggregation(k, f),
                                "summary_label": field_label(k, f, True),
                                "navigable": f == "designation"} for f in fields]}
                   for k, fields in FIELDS.items()],
    }


def archive_predicate(archive, alias="t"):
    return {
        "tous": "TRUE",
        "actifs": f"{alias}.date_fin IS NULL",
        "archives": f"{alias}.date_fin IS NOT NULL",
    }[archive]


def summary(db, scope):
    args = {}
    parts = [f"SELECT '{key}' AS famille, count(*) AS effectif FROM {db.schema}.{key} t "
             f"WHERE {scope.predicate(db, key, args)}" for key in ROOTS]
    disorders = scope.predicate(db, "desordres", args)
    for category in ("actifs", "archives"):
        parts.append(f"SELECT 'desordres_{category}', count(*) FROM {db.schema}.desordres t "
                     f"WHERE {archive_predicate(category)} AND {disorders}")
    return {"crs": {"srid": db.crs.srid, "label": f"{db.crs.name} ({db.crs.code})"},
            "effectifs": {r["famille"]: r["effectif"] for r in db.rows(" UNION ALL ".join(parts), args)}}


def relation_condition(db, root, related, base="t", other="r"):
    parts = []
    for child, ancestor, origin, target in ((root, related, base, other), (related, root, other, base)):
        for path in lineage(child, ancestor):
            if len(path) == 1:
                parts.append(f"{origin}.{path[0][0]}={target}.id")
                continue
            tables = ", ".join(f"{db.schema}.{parent} ancestor{i}"
                               for i, (_, parent) in enumerate(path[:-1]))
            conditions = [f"ancestor0.id={origin}.{path[0][0]}"]
            conditions.extend(f"ancestor{i-1}.{fk}=ancestor{i}.id"
                              for i, (fk, _) in enumerate(path[1:-1], 1))
            conditions.append(f"ancestor{len(path)-2}.{path[-1][0]}={target}.id")
            parts.append(f"EXISTS (SELECT FROM {tables} WHERE {' AND '.join(conditions)})")
    for table, left, a, right, b in LINKS:
        for src, dst, fk, target_fk in ((a, b, left, right), (b, a, right, left)):
            if (root, related) == (src, dst):
                parts.append(f"EXISTS (SELECT FROM {db.schema}.{table} link WHERE link.{fk}={base}.id AND link.{target_fk}={other}.id)")
    return "(" + " OR ".join(parts) + ")" if parts else "FALSE"


def table(db, key):
    if key == "ah":
        return db.ah_with_surfaces()
    source = f"{db.schema}.prestations_fiches" if key == "prestations" else db.source(key)
    columns, joins = db.reference_labels(key, detail=True)
    return f"(SELECT t.*, {', '.join(columns)} FROM {source} t {joins})" if columns else source


def view_column(family, field, alias):
    if field in COMPUTED[family]:
        return COMPUTED[family][field].format(a=alias)
    if field == "designation" and family in {"ah_sections", "troncons_virtuels"}:
        return display_name(family, alias)
    return f"{alias}.{field}"


def view(db, req, *, export=False, spatial=False):
    root = req.root
    if root not in ROOTS:
        fail(422, "Racine de consultation inconnue.")
    groups = defaultdict(list)
    columns = []
    for i, field in enumerate(req.fields):
        key, name = field.table, field.field
        if name not in FIELDS.get(key, ()) or not compatible(root, key):
            fail(422, "Colonne incompatible avec la racine.")
        groups[key].append((i, name))
        columns.append({"key": f"{key}.{name}", "label": f"{FAMILIES[key].title} · {label(name)}",
                        "source_class": key, "source_field": name, "navigable": name == FAMILIES[key].label})

    args = {"offset": 0 if export else req.offset, "limit": EXPORT_LIMIT + 1 if export else req.page_size}
    joins, projections, where = [], [], []
    ctes = []
    if req.patrimoine:
        ctes = descendant_ctes(db, req.patrimoine, args, (root,))
        where.append(descendant_predicate(root))
    linked_labels = {}
    for key, selections in groups.items():
        if key == root:
            projections.extend(f"{view_column(key,name,'t')} AS c{i}" for i, name in selections)
        else:
            # Chaque sous-requête agrège les identités liées avant de joindre une autre branche.
            aggregate = ", ".join(f"string_agg({view_column(key,name,'r')}::text, ' · ' ORDER BY r.id) AS c{i}" for i, name in selections)
            designation = FAMILIES[key].label
            if not export and any(name == designation for _, name in selections):
                linked_labels[key] = designation
                aggregate += f", jsonb_agg(jsonb_build_array(r.id,{view_column(key,designation,'r')}) ORDER BY r.id) AS targets"
                projections.append(f"rel_{key}.targets AS targets_{key}")
            joins.append(f"LEFT JOIN LATERAL (SELECT {aggregate} FROM {table(db,key)} r WHERE "
                         f"{relation_condition(db, root, key)} AND {req.predicate(db, key, args, 'r')}) rel_{key} ON true")
            projections.extend(f"rel_{key}.c{i}" for i, _ in selections)
    if req.selected_ids:
        where.append("t.id=ANY(%(selected)s)")
        args["selected"] = req.selected_ids
    if req.commune:
        args["communes"] = [req.commune.upper()]
        where.append(f"t.id IN (SELECT t.id FROM {db.source(root)} t WHERE {db.territorial_match(root)})")
    if req.archive != "tous":
        if root != "desordres":
            fail(422, "Le filtre d’archivage concerne les désordres.")
        where.append(archive_predicate(req.archive))
    where.append(req.predicate(db, root, args))
    if req.filter_column is not None and req.filter_column >= len(columns):
        fail(422, "Colonne de filtre inconnue.")
    if req.sort is not None and req.sort >= len(columns):
        fail(422, "Colonne de tri inconnue.")
    if req.filter_column is not None and req.filter_value:
        col = req.fields[req.filter_column]
        args["filter"] = req.filter_value
        if col.table == root:
            where.append(f"{view_column(root,col.field,'t')}::text=%(filter)s")
        else:
            where.append(f"EXISTS (SELECT FROM {table(db, col.table)} r WHERE "
                         f"{relation_condition(db, root, col.table)} AND {req.predicate(db, col.table, args, 'r')} "
                         f"AND {view_column(col.table,col.field,'r')}::text=%(filter)s)")
    geometry = "NULL"
    if spatial:
        column = FAMILIES[root].geom
        if root == "prestations":
            joins.append(f"JOIN {db.source(root)} g ON g.id=t.id")
            geometry = "g.geom"
        elif column:
            geometry = f"t.{column}"
        elif root in ("observations", "photos"):
            joins.append(db.observation_location(root))
            geometry = "cible.geom"
    if spatial:
        if root == "prestations":
            projections.append("t.origine_mesures AS measure_source")
        projections.append(f"ST_AsBinary({geometry}::geometry) AS wkb")
    inner = (f"SELECT t.id, {', '.join(projections)} FROM {table(db,root)} t {' '.join(joins)} WHERE "
             + (" AND ".join(where) or "TRUE"))
    predicates = []
    if req.search:
        args["q"] = req.search
        searchable = ", ".join(["id::text", *(f"c{i}::text" for i in range(len(columns)))])
        predicates.append(f"strpos(lower(concat_ws(' ', {searchable})),lower(%(q)s))>0")
    order = f"c{req.sort} {'DESC' if req.descending else 'ASC'} NULLS LAST, " if req.sort is not None else ""
    filtered = " AND ".join(predicates) or "TRUE"
    # Une même photographie MVCC pour le total et la page, y compris quand la page est vide.
    # Les branches facultatives gonflent le coût estimé même sur de petites tables.
    # La compilation JIT d'une projection construite à la demande n'est pas réutilisée.
    db.db.execute("SET LOCAL jit = off")
    results = f"results AS MATERIALIZED (SELECT * FROM ({inner}) items WHERE {filtered})"
    rows = db.rows(f"""WITH {', '.join([*ctes, results])},
        page AS (SELECT * FROM results ORDER BY {order}id OFFSET %(offset)s LIMIT %(limit)s)
        SELECT page.*, totals.total FROM (SELECT count(*) AS total FROM results) totals
        LEFT JOIN page ON true ORDER BY {order}id""", args)
    total = rows[0]["total"]
    if export and total > EXPORT_LIMIT:
        fail(413, f"Export limité à {EXPORT_LIMIT} objets. Affinez les filtres.")
    result = []
    for row in rows:
        if row["id"] is None:
            continue
        values = [readable_quantity(row[f"c{i}"]) if not export and column["key"] == "prestations.quantite"
                  else row[f"c{i}"] for i, column in enumerate(columns)]
        entity = {"class": root, "id": row["id"], "attributes": {c["source_field"]: v for c, v in
                  zip(columns, values) if c["source_class"] == root}}
        if spatial:
            entity["wkb"] = row["wkb"]
            entity["origine_localisation"] = geometry_origin(root, row.get("measure_source"), row["wkb"] is not None)
        entities = [entity]
        for key, field in linked_labels.items():
            for identifier, designation in row[f"targets_{key}"] or ():
                entities.append({"class":key, "id":identifier, "attributes":{field:designation or FAMILIES[key].title}})
        result.append({"id": row["id"], "entities": entities, "values": values})
    return {"root": root, "granularity": root, "columns": columns, "rows": result, "total": total,
            "offset": args["offset"], "has_next": args["offset"] + len(result) < total}
