"""Projections fermées de l'assistant. Seuls les résultats typés quittent l'instance."""
from datetime import date
from decimal import Decimal
import math
import re
import unicodedata

from fastapi import HTTPException
from .map_reads import FAMILIES, PARENTS, LINKS
from .prestation_quantity import readable_quantity

# Colonnes revues du DDL. Les textes libres, identités, URL, médias et champs de vues
# peuvent transporter des renseignements personnels, même sur une famille patrimoniale.
REFERENCES = frozenset("""prestations_categorie types_prestations statuts_prestations categories_desordre
natures_reseau services_reseau implantations_reseau cotes fonctions_structure materiaux_structure positions rives
suites_apporter types_desordre types_equipement_mesure types_ouvrage_hydraulique types_ouvrage_particulier
types_partie_physique urgences types_structure types_cheminement familles_vegetation""".split())
ASSOCIATIONS = frozenset(link[0] for link in LINKS if link[0] not in {"prestations__ah","prestations__milieux_naturels"})
TABLES = frozenset(FAMILIES) | REFERENCES | ASSOCIATIONS | {
    "prestations_objets", "prestataires", "contour_administratif", "bassin_hydrographique"}
MEASURES = {
    "cours_eau": "section", "systemes": "population_protegee", "ah_stockage": "surface_ha",
    "troncons_virtuels": "debut_m fin_m",
    "observations":"date_observation",
    "photos":"date_photo", "prestations":"date_debut date_fin longueur_m surface_m2 nombre_points",
    "ouvrages_hydrauliques":"date_debut date_fin",
    "equipements_mesure":"date_debut date_fin",
    **dict.fromkeys(("reseaux_equipements","desordres","vegetation","parties_physiques","structures_constitutives","cheminements","ouvrages_particuliers"),"date_debut date_fin"),
}
BUSINESS_STATES = {"prestations": ("statut_id", "statuts_prestations", "code",
                                    ("PLANIFIE","EN_COURS","TERMINE","ANNULE")),
                   "observations": ("urgence_id", "urgences", "id",
                                    ("RefUrgence:1","RefUrgence:3","RefUrgence:4","RefUrgence:99"))}


def words(value):
    plain = unicodedata.normalize("NFKD", value.casefold())
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    return {w.rstrip("s") for w in re.findall(r"[a-z]+", plain) if len(w) > 2}


def topics(message):
    requested = words(message)
    families = []
    for family in sorted(TABLES):
        name = FAMILIES[family].title if family in FAMILIES else family.replace("_", " ")
        if words(name) - {"de", "des", "les", "aux"} <= requested:
            families.append(family)
    if "photo" in requested and "photos" not in families:
        families.append("photos")
    aliases = {"zec":"ah_stockage","amenagement":"ah","troncon":"troncons_virtuels",
               "section":"ah_sections","site":"milieux_naturels","bassin":"bassin_hydrographique"}
    for word, family in aliases.items():
        if word in requested and family not in families:
            families.append(family)
    return families


def safe_scalar(value):
    if value is None or type(value) in (int, bool):
        return value
    if isinstance(value, (float, Decimal)) and math.isfinite(value):
        return float(value)
    if type(value) is date:
        return value.isoformat()
    raise HTTPException(409, "Projection métier incompatible avec le modèle installé.")


def quantity_scalar(value):
    if isinstance(value, Decimal):
        precise = readable_quantity(value)
        if isinstance(precise, str):
            return precise
    return safe_scalar(value)


def consultation(db, families, selection=None, *, examples=False):
    queries, result = [], {}
    def read(query, args=()):
        rows = db.rows(query, args)
        queries.append(query)
        return rows

    if selection:
        if selection.family not in FAMILIES:
            raise HTTPException(422, "Famille de sélection inconnue.")
        row = read(f"SELECT 1 FROM {db.schema}.{selection.family} WHERE id=%s", (selection.id,))
        if not row:
            raise HTTPException(404, "Sélection introuvable.")
    for key in families:
        if key not in TABLES:
            raise HTTPException(422, "Famille non disponible.")
        predicate = ""
        args = ()
        if selection:
            parent = selection.family
            args = (selection.id,)
            if key == parent:
                predicate = " WHERE t.id=%s"
            else:
                paths = [f"t.{fk}=%s" for fk, target in PARENTS.get(key, {}).items() if target == parent]
                paths.extend(f"t.id IN (SELECT src.{fk} FROM {db.schema}.{parent} src WHERE src.id=%s)"
                             for fk, target in PARENTS.get(parent, {}).items() if target == key)
                for table, left, source, right, target in LINKS:
                    if (source,target) == (key,parent) or (target,source) == (key,parent):
                        first, second = (left,right) if source == key else (right,left)
                        paths.append(f"EXISTS (SELECT FROM {db.schema}.{table} link WHERE link.{first}=t.id AND link.{second}=%s)")
                if not paths:
                    result[key] = {"relation": "Aucun chemin de consultation qualifié pour cette sélection."}
                    continue
                predicate = " WHERE " + " OR ".join(paths)
                args = (selection.id,) * len(paths)
        source = {"troncons_virtuels": "troncons_virtuels_carte", "prestations": "prestations_effectives", "desordres": "desordres_effectifs"}.get(key,key)
        cols = ["count(*) AS effectif"]
        for column in MEASURES.get(key,"").split():
            cols += [f"{op}(t.{column}) AS {op}_{column}" for op in ("min","max")]
        row = read(f"SELECT {', '.join(cols)} FROM {db.schema}.{source} t{predicate}", args)[0]
        result[key] = {name:safe_scalar(value) for name,value in row.items()}
        if examples and key in FAMILIES:
            scalar_columns = MEASURES.get(key, "").split()
            projections = [f"t.{column}" for column in scalar_columns]
            targets = PARENTS.get(key, {})
            # Seule la nature de chaque lien sort de l'instance. Aucun identifiant de personne
            # ou d'objet, libellé libre ni attribut provenant du navigateur.
            projections.extend(f"(t.{fk} IS NOT NULL) AS lien_{fk}" for fk in targets)
            if projections:
                sample = read(f"SELECT {', '.join(projections)} FROM {db.schema}.{source} t{predicate} ORDER BY t.id LIMIT 20",args)
                result[key]["exemples"] = [
                    {**{name:safe_scalar(r[name]) for name in scalar_columns},
                     "rattachements":[target for fk,target in targets.items() if r["lien_"+fk]]} for r in sample]
                result[key]["exemples_tronques"] = row["effectif"] > len(sample)
        if key == "prestations":
            units = ("m", "m²", "m2", "m³", "m3", "ha", "km", "h", "unité", "u", "forfait")
            quantities = read(f"SELECT array_position(%s::text[],t.unite) AS unite, "
                              f"min(t.quantite) AS minimum,max(t.quantite) AS maximum "
                              f"FROM {db.schema}.prestations t{predicate} GROUP BY 1", (list(units), *args))
            result[key]["quantites_declarees"] = [
                {"unite":units[r["unite"]-1], "minimum":quantity_scalar(r["minimum"]),
                 "maximum":quantity_scalar(r["maximum"])}
                for r in quantities if r["unite"] is not None]
        if key in BUSINESS_STATES:
            fk, table, field, codes = BUSINESS_STATES[key]
            # Only emit server-owned labels from the qualified vocabulary; never return a database string.
            counts = read(f"SELECT array_position(%s::text[],ref.{field}) AS position,count(*) AS n "
                          f"FROM {db.schema}.{key} t JOIN {db.schema}.{table} ref ON ref.id=t.{fk}{predicate} GROUP BY 1",
                          (list(codes), *args))
            result[key]["repartition"] = {codes[r["position"]-1] if r["position"] else "Autre": int(r["n"])
                                          for r in counts}
    return result, list(dict.fromkeys(queries))
