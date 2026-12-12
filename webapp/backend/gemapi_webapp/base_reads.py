"""Constructeur de Vues. Une identité SQL par ligne, même en présence de N:N."""

from collections import defaultdict
from functools import cache
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator
from .heritage import ancestor_ctes, MANAGEMENT_PARENTS, HeritageTarget, descendant_ctes, descendant_predicate, descendant_sources, descendant_families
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


class ViewFilter(DataViewFieldSelection):
    value: str = Field(min_length=1, max_length=128)


class ViewRequest(HeritageScope):
    filters: list[ViewFilter] = Field(default_factory=list, max_length=8)
    patrimoine: HeritageTarget | None = None
    axes: list[str] = Field(default_factory=list, max_length=3)
    fields: list[DataViewFieldSelection] = Field(max_length=DATA_VIEW_MAX_FIELDS)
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


def branch_ctes(db, req, needed, predicates):
    """Chaque FK de gestion mène à un seul parent. Filtrer avant de poursuivre la descente."""
    root = req.root
    yield f"link_{root} AS (SELECT gid,id FROM members)"
    for key in needed[1:]:
        paths = [f"SELECT l.gid,c.id FROM link_{parent} l JOIN {db.schema}.{key} c ON c.{fk}=l.id"
                 for fk, parent in MANAGEMENT_PARENTS[key].items() if parent in needed]
        sql = " UNION ALL ".join(paths)
        if predicates.get(key):
            sql = (f"SELECT p.gid,p.id FROM ({sql}) p JOIN {table(db,key)} r USING(id) "
                   f"WHERE {' AND '.join(predicates[key])}")
        yield f"link_{key} AS MATERIALIZED ({sql})"


def summarize(db, key, selections, source, navigate):
    """Dédupliquer par groupe et UUID avant les fenêtres par valeur ou unité."""
    raw, windows, totals = ["l.gid", "r.id"], [], []
    for i, field in selections:
        value = view_column(key, field, "r")
        raw.append(f"{value} AS v{i}")
        mode = aggregation(key, field)
        if mode == "count":
            expr = "count(*)"
        elif mode == "sum":
            expr = f"sum(v{i})"
        elif mode == "list":
            expr = f"string_agg(coalesce(nullif(v{i}::text,''),'Non renseigné'), ' · ' ORDER BY id)"
            if navigate and field == "designation":
                totals.append(f"jsonb_agg(jsonb_build_array(id,v{i}) ORDER BY id) AS targets")
        else:
            identity = reference_key(key, field)
            if mode == "units":
                identity = "unite"
            raw.append(f"{'r.'+identity if identity else value} AS k{i}")
            partition = f"PARTITION BY gid,k{i}"
            windows.append(f"row_number() OVER ({partition} ORDER BY id) AS n{i}")
            if mode == "units":
                valid = f"v{i} IS NOT NULL AND v{i}::text NOT IN ('NaN','Infinity','-Infinity')"
                windows.extend([f"sum(v{i}) FILTER (WHERE {valid}) OVER ({partition}) AS s{i}",
                                f"count(*) FILTER (WHERE NOT ({valid})) OVER ({partition}) AS u{i}"])
                item = (f"concat(coalesce(s{i}::text,'Non renseigné'),' ',coalesce(nullif(k{i},''),'sans unité'),"
                        f"CASE WHEN u{i}>0 AND s{i} IS NOT NULL THEN concat(' (+ ',u{i},' inconnue(s))') END)")
            else:
                windows.append(f"count(*) OVER ({partition}) AS s{i}")
                item = f"concat(coalesce(nullif(v{i}::text,''),'Non renseigné'),' (',s{i},')')"
            expr = f"string_agg({item}, ' · ' ORDER BY v{i},id) FILTER (WHERE n{i}=1)"
        totals.append(f"{expr} AS c{i}")
    data = f"SELECT DISTINCT {', '.join(raw)} FROM {source} JOIN {table(db,key)} r ON r.id=l.id"
    if windows:
        data = f"SELECT d.*, {', '.join(windows)} FROM ({data}) d"
    return f"SELECT gid,{', '.join(totals)} FROM ({data}) vals GROUP BY gid"


def predicates_for(req, args, descendants):
    filters = list(req.filters)
    if req.filter_column is not None:
        if req.filter_column >= len(req.fields):
            fail(422, "Colonne de filtre inconnue.")
        if req.filter_value:
            filters.append(ViewFilter(**req.fields[req.filter_column].model_dump(), value=req.filter_value))
    predicates = defaultdict(list)
    for i, item in enumerate(filters):
        key = item.table
        if (item.field not in FIELDS.get(key, ()) or not compatible(req.root, key)
                or item.field == "effectif"):
            fail(422, "Filtre de Vue incompatible.")
        alias = "t" if key == req.root else "r" if key in descendants else "a_" + key
        args[f"filter{i}"] = item.value
        predicates[key].append(f"{view_column(key,item.field,alias)}::text=%(filter{i})s")
    return predicates


def axis_values(root, axis):
    if axis in ROOTS:
        alias = "a_" + axis
        return f"{alias}.id", f"CASE WHEN {alias}.id IS NOT NULL THEN {display_name(axis,alias)} END"
    if axis == "patrimoine":
        ids, names = [], []
        for fk, parent in MANAGEMENT_PARENTS[root].items():
            alias = "a_" + parent
            ids.append(f"'{parent}:' || t.{fk}::text")
            names.append(f"CASE WHEN t.{fk} IS NOT NULL THEN {display_name(parent,alias)} END")
        return f"coalesce({','.join(ids)})", f"coalesce({','.join(names)})"
    expression = view_column(root, axis, "t")
    fk = reference_key(root, axis)
    return (f"t.{fk}" if fk else expression), expression


def group_columns(req):
    columns = []
    for i, axis in enumerate(req.axes):
        if axis not in axes(req.root) or any(not compatible_axes(axis,a) for a in req.axes[:i]):
            fail(422, "Axe de regroupement incompatible.")
        columns.append({"key": "axe." + axis, "label": axes(req.root)[axis],
                        "source_class": req.root, "source_field": axis, "navigable": False})
    if columns:
        if req.selected_ids:
            fail(422, "Sélection individuelle incompatible avec les groupes.")
        columns.append({"key": req.root + ".effectif", "label": FAMILIES[req.root].title + " · Effectif",
                        "source_class": req.root, "source_field": "effectif", "navigable": False})
    return columns


def view(db, req, *, export=False, spatial=False):
    root = req.root
    if root not in ROOTS:
        fail(422, "Famille principale inconnue.")
    groups = defaultdict(list)
    grouped = bool(req.axes)
    spatial = spatial and not grouped
    columns = group_columns(req)
    if not grouped and not req.fields:
        fail(422, "Sélectionnez un champ.")
    descendants = set(descendant_families(root)) - {root}
    for i, field in enumerate(req.fields, len(columns)):
        key, name = field.table, field.field
        summary = grouped or key in descendants
        if (name not in FIELDS.get(key, ()) or not compatible(root, key)
                or (grouped and key == root and name == "effectif")
                or (summary and not aggregation(key, name))):
            fail(422, "Colonne incompatible avec cette Vue.")
        groups[key].append((i, name))
        columns.append({"key": f"{key}.{name}", "label": f"{FAMILIES[key].title} · {field_label(key,name,summary)}",
                        "source_class": key, "source_field": name, "navigable": not grouped and name == "designation"})

    args = {"offset": 0 if export else req.offset, "limit": EXPORT_LIMIT + 1 if export else req.page_size}
    predicates = predicates_for(req, args, descendants)
    joins, projections, where = [], [], list(predicates[root])
    ctes = []
    if req.patrimoine:
        ctes = descendant_ctes(db, req.patrimoine, args, (root,))
        where.append(descendant_predicate(root))
    linked_labels = {}
    ancestors = (groups.keys() | predicates.keys()) - descendants - {root}
    ancestors.update(a for a in req.axes if a in ROOTS)
    if "patrimoine" in req.axes:
        ancestors.update(MANAGEMENT_PARENTS[root].values())
    if ancestors:
        paths, _ = ancestor_ctes(db, root, f"SELECT id AS subject_id,id FROM {db.schema}.{root}")
        ctes.extend(paths)
    for key in sorted(ancestors):
        alias = "a_" + key
        joins.append(f"LEFT JOIN ancestor_{key} up_{key} ON up_{key}.subject_id=t.id "
                     f"LEFT JOIN {table(db,key)} {alias} ON {alias}.id=up_{key}.id "
                     f"AND {req.predicate(db,key,args,alias)}")
        where.extend(predicates[key])
    for key, selections in groups.items():
        if grouped or key in descendants:
            continue
        alias = "t" if key == root else "a_" + key
        for i, name in selections:
            value = view_column(key,name,alias)
            if key != root:
                value = f"CASE WHEN {alias}.id IS NOT NULL THEN {value} END"
                if name == "effectif":
                    value = f"({alias}.id IS NOT NULL)::int"
                if not grouped and not export and name == "designation":
                    linked_labels[key] = name
                    projections.append(f"CASE WHEN {alias}.id IS NOT NULL THEN "
                                       f"jsonb_build_array(jsonb_build_array({alias}.id,{value})) END AS targets_{key}")
            projections.append(f"{value} AS c{i}")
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
    if req.sort is not None and req.sort >= len(columns):
        fail(422, "Colonne de tri inconnue.")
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
    projections.append("t.id")
    basis = "members"
    if grouped:
        keys, titles = [], []
        for i, axis in enumerate(req.axes):
            identity, title = axis_values(root, axis)
            keys.append(identity)
            projections.append(f"coalesce(nullif(({title})::text,''),'Non renseigné') AS title{i}")
            titles.append(f"min(title{i}) AS c{i}")
        projections.append(f"jsonb_build_array({','.join(keys)}) AS gid")
        projections.extend(f"a_{key}.id AS id_{key}" for key in sorted(ancestors & groups.keys()))
        basis = (f"(SELECT gid,NULL::uuid AS id,{','.join(titles)},count(*) AS c{len(req.axes)} "
                 "FROM members GROUP BY gid)")
    else:
        projections.append("t.id AS gid")
    ctes.append(f"members AS MATERIALIZED (SELECT {', '.join(projections)} FROM {table(db,root)} t "
                f"{' '.join(joins)} WHERE {' AND '.join(where)})")
    needed = descendant_sources(root, groups.keys() | {root})
    for key in needed[1:]:
        if req.heritage_exclusions:
            predicates[key].append(req.predicate(db,key,args,"r"))
    ctes.extend(branch_ctes(db, req, needed, predicates))
    projected, branches = ["base.*"], []
    for key, selections in groups.items():
        if not grouped and key not in descendants:
            continue
        source = (f"(SELECT gid,id_{key} AS id FROM members) l" if key in ancestors else f"link_{key} l")
        sql = summarize(db, key, selections, source, not export and not grouped)
        branches.append(f"LEFT JOIN ({sql}) b_{key} USING(gid)")
        for i, name in selections:
            expr = f"b_{key}.c{i}"
            if name == "effectif":
                expr = f"coalesce({expr},0)"
            projected.append(f"{expr} AS c{i}")
            if not grouped and not export and name == "designation":
                linked_labels[key] = name
                projected.append(f"b_{key}.targets AS targets_{key}")
    inner = f"SELECT {', '.join(projected)} FROM {basis} base {' '.join(branches)}"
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
        page AS MATERIALIZED (SELECT * FROM results ORDER BY {order}gid OFFSET %(offset)s LIMIT %(limit)s),
        totals AS (SELECT count(*) AS total,
                   (SELECT sum(pg_column_size(p)) FROM page p) > 33554432 AS oversized FROM results)
        SELECT page.*, totals.* FROM totals
        LEFT JOIN page ON NOT coalesce(totals.oversized,false) ORDER BY {order}gid""", args)
    if rows[0]["oversized"]:
        fail(413, "Résultat supérieur à 32 Mio. Affinez les filtres.")
    total = rows[0]["total"]
    if export and total > EXPORT_LIMIT:
        fail(413, f"Export limité à {EXPORT_LIMIT} lignes. Affinez les filtres.")
    result = []
    for row in rows:
        if row["gid"] is None:
            continue
        values = [readable_quantity(row[f"c{i}"]) if not export and column["key"] == "prestations.quantite"
                  else row[f"c{i}"] for i, column in enumerate(columns)]
        if grouped:
            result.append({"id": None, "entities": [], "values": values})
            continue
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
    return {"root": root, "granularity": "group" if grouped else root, "columns": columns, "rows": result, "total": total,
            "offset": args["offset"], "has_next": args["offset"] + len(result) < total}
