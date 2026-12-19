"""Relations patrimoniales PostgreSQL et requêtes ciblées par famille et UUID."""

from functools import cache
from uuid import UUID

from pydantic import BaseModel, ConfigDict, field_validator


AH_SUPPORTS = {"digue_id": "digues", "ah_ouvrage_id": "ah_ouvrage", "ah_section_id": "ah_sections"}
HYDRAULIC_SUPPORTS = {**AH_SUPPORTS, "ah_stockage_id": "ah_stockage"}
LAND = {**HYDRAULIC_SUPPORTS, "milieu_naturel_id": "milieux_naturels"}
PATRIMONY_ELEMENTS = ("parties_physiques", "structures_constitutives", "cheminements", "vegetation")
TREE_EQUIPMENT = ("ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure", "reseaux_equipements")
TARGETS = {
    **LAND, "partie_physique_id": "parties_physiques", "structure_id": "structures_constitutives",
    "cheminement_id": "cheminements", "vegetation_id": "vegetation",
    "equipement_mesure_id": "equipements_mesure", "ouvrage_hydraulique_id": "ouvrages_hydrauliques",
    "ouvrage_particulier_id": "ouvrages_particuliers", "reseau_equipement_id": "reseaux_equipements",
}

# Chaque parent apparaît avant ses enfants. Un tronçon virtuel est un objet
# d'analyse de sa digue, sans descendance métier.
MANAGEMENT_PARENTS = {
    "systemes": {}, "cours_eau": {}, "ah": {}, "milieux_naturels": {},
    "digues": {"systeme_endiguement_id": "systemes"},
    "ah_sections": {"ah_id": "ah"}, "ah_stockage": {"ah_id": "ah"}, "ah_ouvrage": {"ah_id": "ah"},
    "parties_physiques": AH_SUPPORTS, "structures_constitutives": HYDRAULIC_SUPPORTS,
    "equipements_mesure": HYDRAULIC_SUPPORTS, "ouvrages_hydrauliques": HYDRAULIC_SUPPORTS,
    "reseaux_equipements": LAND, "ouvrages_particuliers": LAND, "cheminements": LAND, "vegetation": LAND,
    "troncons_virtuels": {"digue_id": "digues"},
    "desordres": TARGETS,
    "prestations": {**TARGETS, "cours_eau_id": "cours_eau"},
    "observations": {**TARGETS, "desordre_id": "desordres"},
    "photos": {"observation_id": "observations", "prestation_id": "prestations"},
}
DESCRIPTIVE_PARENTS = {"digues": {"cours_eau_id": "cours_eau"}, "ah": {"cours_eau_id": "cours_eau"}}
# Catalogue des relations de consultation existantes, qui inclut les références
# descriptives dans la navigation, les jointures et certains filtres historiques.
PARENTS = {
    family: {**parents, **DESCRIPTIVE_PARENTS.get(family, {})}
    for family, parents in MANAGEMENT_PARENTS.items() if parents or family in DESCRIPTIVE_PARENTS
}


class HeritageTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    famille: str
    id: UUID

    @field_validator("famille")
    @classmethod
    def known_family(cls, family):
        if family not in MANAGEMENT_PARENTS:
            raise ValueError("Famille de périmètre patrimonial inconnue.")
        return family


def direct_children(family):
    return tuple((child, key) for child, parents in MANAGEMENT_PARENTS.items()
                 for key, parent in parents.items() if parent == family)


@cache
def descendant_families(family):
    """Familles atteignables, racine comprise, dans l'ordre des dépendances."""
    reachable = {family}
    for child, parents in MANAGEMENT_PARENTS.items():
        if reachable.intersection(parents.values()):
            reachable.add(child)
    return tuple(key for key in MANAGEMENT_PARENTS if key in reachable)


def descendant_sources(root, families):
    """Intermédiaires nécessaires pour joindre les familles demandées depuis la racine."""
    reachable = descendant_families(root)
    needed = set(families).intersection(reachable)
    for family in reversed(reachable):
        if family in needed:
            needed.update(parent for parent in MANAGEMENT_PARENTS[family].values() if parent in reachable)
    return tuple(family for family in reachable if family in needed)


def descendant_ctes(db, target, args, families=None):
    """CTE d'identités dédupliquées, sans charger les géométries ni les attributs."""
    args["heritage_id"] = target.id
    return descendant_ctes_for_selection(db, target.famille, "id=%(heritage_id)s", families, prefix="heritage")


def descendant_ctes_for_selection(db, root, selection, families=None, *, prefix):
    """Construire plusieurs périmètres indépendants à partir de sélections paramétrées."""
    requested = set(descendant_families(root) if families is None else families)
    needed = descendant_sources(root, requested | {root})
    ctes = [f"{prefix}_{root} AS (SELECT id FROM {db.schema}.{root} WHERE {selection})"]
    for family in needed[1:]:
        # Des branches séparées permettent d'utiliser les index de chaque FK.
        branches = [
            f"SELECT child.id FROM {prefix}_{parent} link "
            f"JOIN {db.schema}.{family} child ON child.{key}=link.id"
            for key, parent in MANAGEMENT_PARENTS[family].items() if parent in needed
        ]
        ctes.append(f"{prefix}_{family} AS ({' UNION '.join(branches)})")
    ctes.extend(f"{prefix}_{family} AS (SELECT NULL::uuid AS id WHERE false)"
                for family in MANAGEMENT_PARENTS if family in requested.difference(needed))
    return ctes


def descendant_predicate(family, alias="t"):
    return f"{alias}.id IN (SELECT id FROM heritage_{family})"


def ancestor_ctes(db, family, source, *, prefix="ancestor"):
    """Remonter les FK de gestion pour un lot de sujets, en conservant chaque identité de départ."""
    ctes = [f"{prefix}_{family} AS ({source})"]
    reached = {family}
    candidates = {}
    for child, parents in reversed(tuple(MANAGEMENT_PARENTS.items())):
        if child != family and child not in candidates:
            continue
        if child != family:
            ctes.append(f"{prefix}_{child} AS ({' UNION '.join(candidates[child])})")
            reached.add(child)
        for key, parent in parents.items():
            candidates.setdefault(parent, []).append(
                f"SELECT link.subject_id,child.{key} AS id FROM {prefix}_{child} link "
                f"JOIN {db.schema}.{child} child USING (id) WHERE child.{key} IS NOT NULL"
            )
    return ctes, reached


def ancestry(db, target):
    """Résoudre parents directs, ancêtres et racines réels en un aller-retour."""
    family = target.famille
    ctes, reached = ancestor_ctes(db, family, f"SELECT id AS subject_id,id FROM {db.schema}.{family} WHERE id=%(heritage_id)s")
    parts = []
    for key in sorted(reached):
        root = " AND ".join(f"node.{fk} IS NULL" for fk in MANAGEMENT_PARENTS[key]) or "true"
        direct = " OR ".join(
            f"EXISTS (SELECT FROM {db.schema}.{family} src "
            f"WHERE src.id=%(heritage_id)s AND src.{fk}=node.id)"
            for fk, parent in MANAGEMENT_PARENTS[family].items() if parent == key
        ) or "false"
        parts.append(f"SELECT '{key}' AS famille,node.id,({root}) AS root,({direct}) AS direct "
                     f"FROM ancestor_{key} link JOIN {db.schema}.{key} node USING (id)")
    rows = db.rows(f"WITH {', '.join(ctes)} {' UNION ALL '.join(parts)} ORDER BY famille,id",
                   {"heritage_id": target.id})
    return {
        "parents": [{"famille": row["famille"], "id": row["id"]} for row in rows if row["direct"]],
        "ancetres": [{"famille": row["famille"], "id": row["id"]} for row in rows if row["famille"] != family],
        "racines": [{"famille": row["famille"], "id": row["id"]} for row in rows if row["root"]],
    }
