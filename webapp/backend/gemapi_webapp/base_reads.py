"""Vues par objet ou groupe. Chaque branche est réduite avant la jointure finale."""

from collections import defaultdict
from functools import cache
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator
from .heritage import ancestor_ctes, MANAGEMENT_PARENTS, HeritageTarget, descendant_ctes, descendant_predicate, descendant_sources, descendant_families
from .prestation_quantity import readable_quantity
from .composition import TARGET_KEYS
from .surveillance import latest_observation, NEVER_OBSERVED

from .map_reads import (ACTIVITY_FAMILIES, TREE_FAMILIES, DETAIL_FIELDS, DETAIL_REFERENCES, FAMILIES, PARENTS, REFERENCE_FIELDS,
                        display_name, fail, geometry_origin, HeritageScope)
from .models import DATA_VIEW_DEFAULT_PAGE_SIZE, DATA_VIEW_MAX_FIELDS, DATA_VIEW_MAX_PAGE_SIZE, DataViewFieldSelection

GROUPS = {
    "Hydrographie": ("cours_eau",),
    "Systèmes d’endiguement": ("systemes",),
    "Digues et tronçons": ("digues", "troncons_virtuels"),
    "Aménagements hydrauliques": ("ah", "ah_ouvrage", "ah_stockage", "ah_sections"),
    "Milieux naturels": ("milieux_naturels",),
    "Éléments patrimoniaux": ("parties_physiques", "structures_constitutives", "vegetation", "cheminements"),
    "Ouvrages et équipements": ("ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure", "reseaux_equipements"),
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
          "mode_geometrique": "Mode géométrique", "origine_mesures": "Provenance du dessin", "surface_m2": "Surface (m²)",
          "surface_ha": "Surface (ha)", "surface_km2": "Surface (km²)", "longueur_m": "Longueur (m)"}
DESIGNATIONS = {k: [column.removesuffix("_id") for column, _ in refs] for k, refs in REFERENCE_FIELDS.items()}
INITIAL_COLUMNS = {
    "prestations": ["designation", "type_prestation", "statut", "quantite", "unite"],
    "desordres": ["designation", "categorie_desordre", "type_desordre", "date_debut", "date_fin"],
    "observations": ["designation", "date_observation", "urgence"],
    "parties_physiques": ["designation","type_partie","cote","valid"],
    "structures_constitutives": ["designation","type_structure","date_debut","valid"],
    "cheminements": ["designation","type_cheminement","date_debut","valid"],
    "equipements_mesure": ["designation","type","date_debut","valid"],
    "ouvrages_hydrauliques": ["designation","type","date_debut","valid"],
    "ouvrages_particuliers": ["designation","type","date_debut","valid"],
}
LABELS.update({"categorie_desordre":"Catégorie", "type_desordre":"Type de désordre", "type_partie":"Type de partie physique",
               "cote":"Côté", "cote_id":"Côté", "position_id":"Position", "rive_id":"Rive", "famille_vegetation":"Famille de végétation", "type_prestation":"Type de prestation",
               "statut_id":"Identifiant du statut", "source":"Origine de la donnée",
               "date_modification":"Dernière modification", "cree_le":"Créé le", "modifie_par":"Modifié par"})
FIELDS = {key: list(dict.fromkeys([*INITIAL_COLUMNS.get(key, []), *FAMILIES[key].fields.split(), *DESIGNATIONS.get(key,[]), *(r.removesuffix("_id") for r in DETAIL_REFERENCES.get(key,{})), *EXTRA.get(key, "").split(), *DETAIL_FIELDS.get(key, "").split(), "id"]))
          for key in ROOTS}
EXPORT_LIMIT = 10000


class ViewFilter(DataViewFieldSelection):
    value: str = Field(min_length=1, max_length=128)


class ViewRequest(HeritageScope):
    filters: list[ViewFilter] = Field(default_factory=list, max_length=8)
    patrimoine: HeritageTarget | None = None
    filter_scope: Literal["associated", "primary"] = "associated"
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


ASSOCIATED = {"prestations_associees": "prestations", **{f"associes_{family}": family for family in TARGET_KEYS}}


def relation_family(key):
    return ASSOCIATED.get(key, key)


def relation_title(key):
    title = FAMILIES[relation_family(key)].title
    return title + " · association explicite" if key in ASSOCIATED else title


def compatible(a, b):
    if b == "prestations_associees":
        return bool(set(descendant_families(a)) & TARGET_KEYS.keys())
    if b in ASSOCIATED:
        return a == "prestations"
    return b in descendant_families(a) or a in descendant_families(b)


DATES = {"prestations": "date_debut", "desordres": "date_debut",
         "photos": "date_photo", "observations": "date_observation"}
DISTRIBUTIONS = set("classement categorie famille_vegetation valid valide "
                    "type_ecoulement origine_mesures mode_geometrique type_geometrie unite origine_suivi annee localisation urgence_actuelle etat role_association".split())
MEASURES = {"longueur_m", "surface_m2", "surface_ha", "surface_km2", "nombre_points"}
LABELS.update(annee="Année", origine_suivi="Rattachement", effectif="Effectif", quantite="Quantité déclarée",
              type_geometrie="Type de géométrie", debut_m="Borne de début (m)", fin_m="Borne de fin (m)",
              nombre_points="Nombre de points", localisation="Localisation", urgence_actuelle="Urgence actuelle",
              etat="État", role_association="Rôle de l’association")
COMPUTED = {}
for family, fields in FIELDS.items():
    calculated = {"effectif": "1"}
    if family in DATES:
        calculated["annee"] = f"extract(year from {{a}}.{DATES[family]})::int"
    if family == "desordres":
        calculated["etat"] = "CASE WHEN {a}.date_fin IS NULL THEN 'Actif' ELSE 'Archivé' END"
    if family == "observations":
        calculated["localisation"] = ("CASE WHEN {a}.geometry IS NOT NULL THEN 'Propre' "
                                       "WHEN {a}.desordre_id IS NOT NULL THEN 'Désordre' ELSE 'Patrimoine' END")
        calculated["origine_suivi"] = "CASE WHEN {a}.desordre_id IS NULL THEN 'Patrimoine' ELSE 'Désordre' END"
    if family == "photos":
        calculated["origine_suivi"] = "CASE WHEN {a}.prestation_id IS NULL THEN 'Observation' ELSE 'Prestation' END"
    geom = "{a}." + FAMILIES[family].geom
    mixed = family in {"parties_physiques", "structures_constitutives", "ouvrages_hydrauliques",
                       "ouvrages_particuliers", "reseaux_equipements", "vegetation", "desordres", "observations"}
    if mixed or family in {"cours_eau", "cheminements", "troncons_virtuels", "ah_ouvrage"}:
        calculated["longueur_m"] = f"CASE WHEN ST_Dimension({geom})=1 THEN ST_Length({geom}) END"
    if mixed or family == "milieux_naturels":
        calculated["surface_m2"] = f"CASE WHEN ST_Dimension({geom})=2 THEN ST_Area({geom}) END"
    COMPUTED[family] = calculated
    fields.extend(calculated)

FIELDS["desordres"].append("urgence_actuelle")
FIELDS["vegetation"].append("famille_vegetation_libelle")
LABELS["famille_vegetation_libelle"] = "Famille de végétation"
for family in ROOTS:
    if MANAGEMENT_PARENTS[family]:
        FIELDS[family].append("rattachement")
LABELS["rattachement"] = "Objet de rattachement"
FIELDS["photos"].append("objet_suivi")
LABELS["objet_suivi"] = "Objet suivi"

for key, family in ASSOCIATED.items():
    FIELDS[key] = [*FIELDS[family], "role_association"]


def reference_key(family, field):
    family = relation_family(family)
    if family == "vegetation" and field == "famille_vegetation_libelle":
        return "famille_vegetation"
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
    family = relation_family(family)
    if field == "famille_vegetation" and family == "vegetation":
        name = "Code de famille de végétation"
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
    linked = target in ASSOCIATED
    reverse = target == "prestations_associees"
    target = relation_family(target)
    sources = {root, target}
    if linked:
        sources.add("prestations_objets")
        if reverse:
            sources.update(descendant_sources(root, TARGET_KEYS))
    for child, ancestor in ((root, target), (target, root)):
        for path in lineage(child, ancestor):
            sources.update(table for _, table in path)
    for family in {root, target}:
        sources.update(MANAGEMENT_PARENTS.get(family, {}).values())
        if family == "photos":
            for parent in MANAGEMENT_PARENTS[family].values():
                sources.update(MANAGEMENT_PARENTS[parent].values())
        sources.update(table for _, table in REFERENCE_FIELDS.get(family, ()))
        sources.update(DETAIL_REFERENCES.get(family, {}).values())
        if family == "prestations":
            sources.update(("types_prestations", "statuts_prestations", "prestataires", "techniciens", "prestations_objets", *PARENTS["prestations"].values(), "desordres"))
        if family == "desordres":
            sources.update(("observations", "urgences", *PARENTS["desordres"].values()))
        if family == "troncons_virtuels":
            sources.add("digues")
        if family == "ah":
            sources.add("ah_stockage")
    return sources


def scope_sources(family, excluded):
    """Tables traversées par HeritageScope lorsque cette famille est exclue."""
    sources = {family} if family == excluded else set()
    if family in ACTIVITY_FAMILIES:
        for path in lineage(family,excluded):
            sources.update({family, *(parent for _, parent in path)})
    return sources


def detail_sources(family):
    """Origines des attributs, des relations, du suivi et des bilans de la fiche."""
    sources = view_sources(family, family) | set(DETAIL_REFERENCES.get(family, {}).values())
    sources.update(PARENTS.get(family, {}).values())
    sources.update(key for key in MANAGEMENT_PARENTS if family in descendant_families(key))
    sources.update(child for child, parents in PARENTS.items() if family in parents.values())
    for parent in ("ah", "milieux_naturels"):
        if family in ("prestations", parent):
            sources.update(view_sources("prestations",parent))
    if family == "prestations":
        sources.update({"prestations_objets", *TARGET_KEYS})
        for target in TARGET_KEYS:
            sources.update(MANAGEMENT_PARENTS[target].values())
    elif family in TARGET_KEYS:
        sources.update(("prestations", "prestations_objets"))
    if family in PARENTS["observations"].values() or family in ("observations", "photos"):
        sources.update(("observations", "photos", "urgences"))
    if family in ("observations", "photos"):
        sources.update(PARENTS["observations"].values())
    if family in ("systemes", "digues", "ah", "milieux_naturels"):
        sources.update(descendant_families(family))
    if family in ("systemes", "digues", "ah"):
        sources.update(child for child in FAMILIES if any(lineage(child, family)))
    return sorted(sources)


# Les colonnes proposées à l'ouverture restent des choix de présentation du catalogue.
DEFAULT_COLUMNS = {
    "digues": [("digues", "designation"), ("systemes", "designation"), ("digues", "longueur_m")],
    "desordres": [("desordres", f) for f in ("designation", "rattachement", "categorie_desordre", "type_desordre", "urgence_actuelle", "etat", "date_debut", "date_fin")],
    "prestations": [("prestations", f) for f in ("designation", "rattachement", "type_prestation", "date_debut", "date_fin", "statut", "quantite", "unite")],
    "observations": [("observations", f) for f in ("date_observation", "rattachement", "commentaire", "urgence")] + [("photos", "effectif")],
    "photos": [("photos", f) for f in ("date_photo", "objet_suivi", "rattachement", "origine_suivi", "designation", "commentaire")],
    "vegetation": [("vegetation", f) for f in ("designation", "rattachement", "famille_vegetation_libelle", "commentaire")],
    "troncons_virtuels": [("troncons_virtuels", f) for f in ("designation", "rattachement", "debut_m", "fin_m", "longueur_m")],
}


def technical_field(field):
    return field == "id" or field.endswith("_id") or field in {"famille_vegetation", "version", "type_geometrie_postgis", "cree_par", "modifie_par", "cree_le", "date_modification"}


def default_fields(root):
    fields = DEFAULT_COLUMNS.get(root)
    if fields is None:
        preferred = [*INITIAL_COLUMNS.get(root, ()), "designation", "rattachement", *FIELDS[root]]
        fields = [(root, f) for f in dict.fromkeys(preferred)
                  if f in FIELDS[root] and not technical_field(f)][:5]
    return [{"table": table, "field": field} for table, field in fields]


def filter_kind(family, field):
    if field in {"valid", "valide", "direction"}:
        return "boolean"
    if field.startswith("date_") and field != "date_modification":
        return "date"
    if field in MEASURES | {"debut_m", "fin_m", "population_protegee", "section", "version", "annee", "quantite"}:
        return "number"
    if (reference_key(family, field) or field in DISTRIBUTIONS or field.endswith("_id") or
            field in ("id", "designation", "rattachement", "objet_suivi", "prestataire", "technicien")):
        return "choice"
    return "text"


@cache
def catalogue():
    return {
        "roots": [{"id": k, "label": FAMILIES[k].title, "group": g,
                   "selectable": True, "default_fields": default_fields(k),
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
        "dependances_vue": {root: {target: sorted(view_sources(root, target)) for target in FIELDS
                                  if compatible(root, target)} for root in ROOTS},
        "default_root": "desordres",
        "default_view": {"root": "desordres", "fields": default_fields("desordres")},
        "tables": [{"id": k, "label": relation_title(k), "association": k in ASSOCIATED,
                    "compatible_roots": [r for r in ROOTS if compatible(r, k)],
                    "descendant_roots": [r for r in ROOTS if r != k and (k in descendant_families(r) or
                                         (k in ASSOCIATED and compatible(r,k)))],
                    "fields": [{"id": f, "label": field_label(k, f), "aggregate": aggregation(k, f),
                                "summary_label": field_label(k, f, True),
                                "source_class": relation_family(k), "navigable": f == "designation",
                                "technical": technical_field(f), "type": filter_kind(k, f)} for f in fields]}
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


def parent_caption(db, family, alias):
    names = []
    for fk, parent in MANAGEMENT_PARENTS[family].items():
        title = FAMILIES[parent].title.replace("'", "''")
        name = display_name(parent, "p")
        if parent == "observations":
            name = "coalesce(nullif(btrim(p.designation),''), 'Observation du ' || p.date_observation::text)"
        names.append(f"(SELECT '{title} · ' || {name} FROM {db.schema}.{parent} p WHERE p.id={alias}.{fk})")
    return f"coalesce({','.join(names)}, NULL)"


def table(db, key):
    key = relation_family(key)
    if key == "ah":
        return db.ah_with_surfaces()
    source = f"{db.schema}.prestations_fiches" if key == "prestations" else db.source(key)
    columns, joins = db.reference_labels(key, detail=True)
    if key == "vegetation":
        columns.append("fv.libelle AS famille_vegetation_libelle")
        joins += f" LEFT JOIN {db.schema}.familles_vegetation fv ON fv.id=t.famille_vegetation"
    if MANAGEMENT_PARENTS.get(key):
        columns.append(f"{parent_caption(db,key,'t')} AS rattachement")
    if key == "photos":
        captions = [f"(SELECT {parent_caption(db,parent,'owner')} FROM {db.schema}.{parent} owner WHERE owner.id=t.{fk})"
                    for fk,parent in MANAGEMENT_PARENTS[key].items()]
        columns.append(f"coalesce({','.join(captions)}) AS objet_suivi")
    if key == "desordres":
        joins += " " + latest_observation(db.schema, "t")
        columns.extend((f"coalesce(obs.urgence_id,'{NEVER_OBSERVED}') AS urgence_actuelle_id",
                        "CASE WHEN obs.id IS NULL THEN 'Jamais observé' ELSE u.libelle END AS urgence_actuelle"))
    return f"(SELECT t.*, {', '.join(columns)} FROM {source} t {joins})" if columns else source


def view_column(family, field, alias):
    if family in ASSOCIATED and field == "role_association":
        return "l.role_association" if alias == "r" else f"{alias}.role_association"
    family = relation_family(family)
    if field == "type_desordre" and family == "desordres":
        return f"coalesce({alias}.type_desordre,'Indéfini')"
    if field in COMPUTED[family]:
        return COMPUTED[family][field].format(a=alias)
    if field == "designation" and family in {"ah_sections", "troncons_virtuels"}:
        return display_name(family, alias)
    return f"{alias}.{field}"


def filter_choices(db, root, key, field, query, offset, selected=None, category=None):
    if root not in ROOTS or not compatible(root, key) or field not in FIELDS.get(key, ()) or filter_kind(key, field) != "choice":
        fail(422, "Choix de filtre incompatible.")
    family = relation_family(key)
    if field == "role_association":
        values = ["Informative", "Contributive", "Informative et contributive"]
        return [{"id": v, "label": v} for v in values if query.casefold() in v.casefold() and (selected is None or v == selected)]
    refs = {**dict(REFERENCE_FIELDS.get(family, ())), **DETAIL_REFERENCES.get(family, {})}
    if family == "vegetation":
        refs["famille_vegetation"] = "familles_vegetation"
    if family == "prestations":
        refs.update(type_prestation_id="types_prestations", statut_id="statuts_prestations")
    ref_key = field if field in refs else reference_key(family, field)
    reference = refs.get(ref_key)
    args = {"query": query, "selected": selected, "offset": offset}
    conditions = ""
    if reference:
        value = "t.id" if field == ref_key else "t.libelle"
        title = "t.libelle"
        source = f"{db.schema}.{reference}"
        if category is not None:
            if reference != "types_desordre":
                fail(422, "Ce filtre ne dépend pas d’une catégorie de désordre.")
            args["category"] = category
            conditions = (f"WHERE (t.categorie_id IN (SELECT id FROM {db.schema}.categories_desordre "
                          "WHERE id=%(category)s OR libelle=%(category)s) OR t.code='IND')")
    else:
        if category is not None:
            fail(422, "Ce filtre ne dépend pas d’une catégorie de désordre.")
        value = view_column(key, field, "t")
        title = value
        source = table(db,key)
        if field == "id":
            title = display_name(family,"t")
            if MANAGEMENT_PARENTS[family]:
                title = f"concat_ws(' · ',{title},t.rattachement)"
        elif field in MANAGEMENT_PARENTS[family]:
            title = "t.rattachement"
    choice_label = "CASE WHEN count(*) OVER (PARTITION BY label)>1 THEN label || ' · ' || right(id,8) ELSE label END" if field == "id" else "label"
    return db.rows(f"""SELECT id,{choice_label} AS label FROM (SELECT DISTINCT ({value})::text AS id,
        coalesce(({title})::text, ({value})::text) AS label FROM {source} t {conditions}) choices
        WHERE id IS NOT NULL AND id<>'' AND length(id)<=128 AND (%(selected)s::text IS NULL OR id=%(selected)s)
          AND (strpos(lower(label),lower(%(query)s))>0 OR id=%(query)s)
        ORDER BY label,id OFFSET %(offset)s LIMIT 51""", args)


def field_identity(family, field, alias):
    """Clé de regroupement commune aux colonnes, axes et répartitions statistiques."""
    if field == "quantite":
        return f"nullif({alias}.unite,'')"
    if relation_family(family) == "desordres":
        if field == "type_desordre":
            return f"coalesce({alias}.type_desordre_id,'RefTypeDesordre:99')"
        if field == "urgence_actuelle":
            return f"{alias}.urgence_actuelle_id"
    fk = reference_key(family, field)
    return f"{alias}.{fk}" if fk else view_column(family,field,alias)


def branch_ctes(db, req, needed, predicates, *, members="members", prefix="link", individual=False):
    """Chaque FK de gestion mène à un seul parent. Filtrer avant de poursuivre la descente."""
    root = req.root
    yield f"{prefix}_{root} AS (SELECT {'id AS gid' if individual else 'gid'},id FROM {members})"
    for key in needed[1:]:
        paths = [f"SELECT l.gid,c.id FROM {prefix}_{parent} l JOIN {db.schema}.{key} c ON c.{fk}=l.id"
                 for fk, parent in MANAGEMENT_PARENTS[key].items() if parent in needed]
        sql = " UNION ALL ".join(paths)
        if predicates.get(key):
            sql = (f"SELECT p.gid,p.id FROM ({sql}) p JOIN {table(db,key)} r USING(id) "
                   f"WHERE {' AND '.join(predicates[key])}")
        yield f"{prefix}_{key} AS MATERIALIZED ({sql})"


def association_cte(db, root, key, needed, predicates, *, prefix="link"):
    """Réduire le pivot par groupe et UUID, en préservant les deux rôles possibles."""
    pivot = f"{db.schema}.prestations_objets"
    if key == "prestations_associees":
        branches = [f"SELECT l.gid,p.prestation_id AS id,p.contribue_emprise FROM {prefix}_{family} l "
                    f"JOIN {pivot} p ON p.{fk}=l.id" for family, fk in TARGET_KEYS.items() if family in needed]
    else:
        fk = TARGET_KEYS[ASSOCIATED[key]]
        branches = [f"SELECT l.gid,p.{fk} AS id,p.contribue_emprise FROM {prefix}_{root} l "
                    f"JOIN {pivot} p ON p.prestation_id=l.id WHERE p.{fk} IS NOT NULL"]
    sql = f"""SELECT gid,id,CASE WHEN bool_and(contribue_emprise) THEN 'Contributive'
        WHEN NOT bool_or(contribue_emprise) THEN 'Informative' ELSE 'Informative et contributive' END AS role_association
        FROM ({' UNION ALL '.join(branches)}) links GROUP BY gid,id"""
    if predicates:
        sql = f"SELECT l.* FROM ({sql}) l JOIN {table(db,key)} r USING(id) WHERE {' AND '.join(predicates)}"
    return f"{prefix}_{key} AS MATERIALIZED ({sql})"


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
            raw.append(f"{field_identity(key,field,'r')} AS k{i}")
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
            order = f"k{i}" if mode == "units" else f"v{i},id"
            expr = f"string_agg({item}, ' · ' ORDER BY {order}) FILTER (WHERE n{i}=1)"
        totals.append(f"{expr} AS c{i}")
    data = f"SELECT DISTINCT {', '.join(raw)} FROM {source} JOIN {table(db,key)} r ON r.id=l.id"
    if windows:
        data = f"SELECT d.*, {', '.join(windows)} FROM ({data}) d"
    return f"SELECT gid,{', '.join(totals)} FROM ({data}) vals GROUP BY gid"


def predicates_for(req, args, descendants):
    predicates = defaultdict(list)
    for i, item in enumerate(req.filters):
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
    return field_identity(root,axis,"t"), view_column(root,axis,"t")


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
    descendants = (set(descendant_families(root)) - {root}) | {key for key in ASSOCIATED if compatible(root,key)}
    for i, field in enumerate(req.fields, len(columns)):
        key, name = field.table, field.field
        summary = grouped or key in descendants
        if (name not in FIELDS.get(key, ()) or not compatible(root, key)
                or (grouped and key == root and name == "effectif")
                or (summary and not aggregation(key, name))):
            fail(422, "Colonne incompatible avec cette Vue.")
        groups[key].append((i, name))
        direct_parent = not grouped and key == root and name == "rattachement"
        relation = key if key in ASSOCIATED else "rattachement" if direct_parent else None
        columns.append({"key": f"{key}.{name}", "label": f"{relation_title(key)} · {field_label(key,name,summary)}",
                        "source_class": relation_family(key), **({"relation":relation} if relation else {}),
                        "source_field": name, "navigable": not grouped and (name == "designation" or direct_parent)})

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
            if key == root and name == "rattachement" and not export:
                targets = [f"WHEN t.{fk} IS NOT NULL THEN jsonb_build_object('class','{parent}','id',t.{fk})"
                           for fk,parent in MANAGEMENT_PARENTS[root].items()]
                projections.append(f"CASE {' '.join(targets)} END AS parent_target")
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
    # La géométrie candidate suit exactement la source de l'export existant.
    # Évaluer son admissibilité sur toutes les lignes filtrées avant pagination,
    # sans produire les WKB quand la demande porte sur la consultation.
    geometry = "NULL::geometry"
    check_geometry = not grouped and (FAMILIES[root].geom is not None or root == "photos")
    if spatial or check_geometry:
        column = FAMILIES[root].geom
        if root == "prestations":
            joins.append(f"JOIN {db.source(root)} g ON g.id=t.id")
            geometry = "g.geom"
        elif root == "photos":
            joins.append(db.observation_location(root))
            geometry = "cible.geom"
        elif root == "observations":
            geometry = "t.geometry"
        elif column:
            geometry = f"t.{column}"
    if check_geometry:
        projections.append(f"coalesce(NOT ST_IsEmpty({geometry}) AND ST_IsValid({geometry}),false) AS has_geometry")
    if spatial:
        if root == "prestations":
            projections.append("t.mode_geometrique AS measure_source")
        elif root == "desordres":
            projections.append("CASE WHEN t.geometry_propre IS NULL THEN 'rattachement' ELSE 'propre' END AS measure_source")
        elif root == "observations":
            projections.append("CASE WHEN t.geometry IS NOT NULL THEN 'propre' WHEN t.desordre_id IS NOT NULL THEN 'désordre' ELSE 'rattachement' END AS measure_source")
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
    descendant_filters = set(predicates) & descendants
    restrict = req.filter_scope == "primary" and bool(descendant_filters)
    member_source = "candidates" if restrict else "members"
    ctes.append(f"{member_source} AS MATERIALIZED (SELECT {', '.join(projections)} FROM {table(db,root)} t "
                f"{' '.join(joins)} WHERE {' AND '.join(where)})")
    association_keys = (groups.keys() | predicates.keys()) & ASSOCIATED.keys()
    requested = groups.keys() | descendant_filters | {root}
    if "prestations_associees" in association_keys:
        requested = requested | TARGET_KEYS.keys()
    needed = descendant_sources(root, requested)
    for key in needed[1:]:
        if req.heritage_exclusions:
            predicates[key].append(req.predicate(db,key,args,"r"))
    association_predicates = {}
    for key in association_keys:
        clauses = list(predicates[key])
        if req.heritage_exclusions:
            clauses.append(req.predicate(db, relation_family(key), args, "r"))
        association_predicates[key] = clauses
    if restrict:
        # Évaluer les existences par UUID principal, avant tout regroupement.
        targets = descendant_filters | {root}
        if "prestations_associees" in descendant_filters:
            targets.update(TARGET_KEYS)
        matching = descendant_sources(root, targets)
        ctes.extend(branch_ctes(db, req, matching, predicates, members=member_source,
                                prefix="match", individual=True))
        for key in sorted(association_keys & descendant_filters):
            ctes.append(association_cte(db, root, key, matching, association_predicates[key], prefix="match"))
        conditions = [f"EXISTS (SELECT 1 FROM match_{key} m WHERE m.gid=c.id)"
                      for key in sorted(descendant_filters)]
        ctes.append(f"members AS MATERIALIZED (SELECT c.* FROM candidates c WHERE {' AND '.join(conditions)})")
    ctes.extend(branch_ctes(db, req, needed, predicates))
    for key in sorted(association_keys):
        if restrict and key in descendant_filters:
            # Conserver les liens satisfaisant le filtre au niveau de chaque objet principal.
            # Un regroupement peut réunir plusieurs objets conduisant à la même association.
            ctes.append(f"""link_{key} AS MATERIALIZED (SELECT m.gid,l.id,
                CASE WHEN bool_and(l.role_association='Contributive') THEN 'Contributive'
                WHEN bool_and(l.role_association='Informative') THEN 'Informative'
                ELSE 'Informative et contributive' END AS role_association
                FROM members m JOIN match_{key} l ON l.gid=m.id GROUP BY m.gid,l.id)""")
        else:
            ctes.append(association_cte(db, root, key, needed, association_predicates[key]))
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
        predicates.append(f"strpos(lower(array_to_string(ARRAY[{searchable}], ' ')),lower(%(q)s))>0")
    order = f"c{req.sort} {'DESC' if req.descending else 'ASC'} NULLS LAST, " if req.sort is not None else ""
    filtered = " AND ".join(predicates) or "TRUE"
    # Une même photographie MVCC pour le total et la page, y compris quand la page est vide.
    # Les branches facultatives gonflent le coût estimé même sur de petites tables.
    # La compilation JIT d'une projection construite à la demande n'est pas réutilisée.
    db.db.execute("SET LOCAL jit = off")
    results = f"results AS MATERIALIZED (SELECT * FROM ({inner}) items WHERE {filtered})"
    geometry_coverage = "coalesce(bool_and(has_geometry),false)" if check_geometry else "false"
    rows = db.rows(f"""WITH {', '.join([*ctes, results])},
        page AS MATERIALIZED (SELECT * FROM results ORDER BY {order}gid OFFSET %(offset)s LIMIT %(limit)s),
        totals AS (SELECT count(*) AS total, {geometry_coverage} AS spatial_complete,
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
            entity["origine_localisation"] = (row["measure_source"] if root in ("observations", "desordres") else
                                              geometry_origin(root, row.get("measure_source"), row["wkb"] is not None))
        entities = [entity]
        if row.get("parent_target"):
            entities.append({**row["parent_target"], "relation":"rattachement", "attributes":{"rattachement":entity["attributes"]["rattachement"]}})
        for key, field in linked_labels.items():
            for identifier, designation in row[f"targets_{key}"] or ():
                entities.append({"class":relation_family(key), "id":identifier,
                                 **({"relation":key} if key in ASSOCIATED else {}),
                                 "attributes":{field:designation or relation_title(key)}})
        result.append({"id": row["id"], "entities": entities, "values": values})
    return {"root": root, "granularity": "group" if grouped else root, "columns": columns, "rows": result, "total": total,
            "offset": args["offset"], "has_next": args["offset"] + len(result) < total,
            "export_format": "gpkg" if rows[0]["spatial_complete"] else "csv"}
