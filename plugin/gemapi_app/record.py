"""Validate a prestation and build one atomic PostgreSQL statement.

The statement contains every write in a single data-modifying WITH query.
No SQL identifier comes from user input; values are quoted or validated.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from uuid import UUID

from .postgres_901 import identifier


@dataclass(frozen=True)
class Target:
    label: str
    fk: str
    name: str = "nom"
    geometry: str = "geom"


TARGETS = {
    "ah_sections": Target("Section AH", "ah_section_id", "id", "geom_reference"),
    "ah_stockage": Target("Stockage AH", "ah_stockage_id"),
    "ah_ouvrage": Target("Ouvrage AH", "ah_ouvrage_id"),
    "cours_eau": Target("Cours d'eau", "cours_eau_id"),
    "digues": Target("Digue", "digue_id"),
    "sites_terrestres": Target("Site terrestre", "site_terrestre_id"),
    "parties_physiques": Target("Partie physique", "partie_physique_id", "designation", "geometry"),
    "structures_constitutives": Target("Structure constitutive", "structure_id", "designation", "geometry"),
    "ouvrages_particuliers": Target("Ouvrage particulier", "ouvrage_particulier_id", "designation", "geometry"),
    "ouvrages_hydrauliques": Target("Ouvrage hydraulique", "ouvrage_hydraulique_id", "designation", "geometry"),
    "equipements_mesure": Target("Équipement de mesure", "equipement_mesure_id", "designation", "geometry"),
    "cheminements": Target("Cheminement", "cheminement_id", "designation", "geometry"),
    "vegetation": Target("Végétation", "vegetation_id", "designation", "geometry"),
}
LINKS = {table: ("prestations", target.fk) for table, target in TARGETS.items()}
CATEGORIES = tuple((target.label, table) for table, target in TARGETS.items())
POSITIONS = (
    "Indéfini", "Berge", "Talus côté rivière / stockage",
    "Crête", "Talus côté terre",
)
RIVES = ("Indéfinie", "Gauche", "Droite", "Les deux")
FIELDS = (
    "intitule", "type_prestation_id", "prestataire_id", "statut_id",
    "technicien_id",
    "date_debut", "date_fin", "quantite", "unite", "description", "position", "rive",
    "photo_1", "photo_1_commentaire", "photo_2", "photo_2_commentaire",
)


def validate(values, associations, geometry_wkt=None, *, existing_quantity=None):
    values = {key: (values.get(key) or "").strip() for key in FIELDS}
    values["position"] = values["position"] or "Indéfini"
    values["rive"] = values["rive"] or "Indéfinie"
    if values["position"] not in POSITIONS:
        raise ValueError("Position inconnue.")
    if values["rive"] not in RIVES:
        raise ValueError("Rive inconnue.")
    if not values["type_prestation_id"]:
        raise ValueError("Le type de prestation est obligatoire.")
    if not values["prestataire_id"]:
        raise ValueError("Le prestataire est obligatoire.")
    if not values["statut_id"]:
        raise ValueError("Le statut est obligatoire.")
    if not values["technicien_id"]:
        raise ValueError("Le technicien responsable est obligatoire.")
    if not values["date_debut"] or not values["date_fin"]:
        raise ValueError("Les dates de début et de fin sont obligatoires.")
    for key in ("prestataire_id", "type_prestation_id", "statut_id", "technicien_id"):
        if values[key]:
            values[key] = str(UUID(values[key]))
    for key in ("date_debut", "date_fin"):
        if values[key]:
            values[key] = date.fromisoformat(values[key]).isoformat()
    if values["date_debut"] and values["date_fin"] and values["date_fin"] < values["date_debut"]:
        raise ValueError("La date de fin doit suivre la date de début.")
    if values["quantite"] and values["quantite"] != existing_quantity:
        try:
            quantity = Decimal(values["quantite"].replace(",", "."))
        except InvalidOperation as error:
            raise ValueError("La quantité doit être un nombre.") from error
        if not quantity.is_finite():
            raise ValueError("La quantité doit être un nombre fini.")
        values["quantite"] = str(quantity)
    normalized = set()
    for table, object_id in associations:
        if table not in LINKS:
            raise ValueError("Catégorie patrimoniale inconnue.")
        normalized.add((table, str(UUID(str(object_id)))))
    families = {table for table, _ in normalized}
    if not families:
        raise ValueError("Sélectionnez le rattachement patrimonial de la prestation.")
    if len(families) > 1:
        raise ValueError("Une seule catégorie patrimoniale est autorisée par prestation.")
    if len(normalized) > 1:
        raise ValueError("Une prestation doit avoir un seul rattachement patrimonial.")
    if values["position"] != "Indéfini" and not families.intersection(("cours_eau", "digues", "ah_sections", "ah_ouvrage")):
        raise ValueError("Cette position nécessite un cours d'eau, une digue, une section AH ou un ouvrage hydraulique.")
    if values["rive"] != "Indéfinie" and not families.intersection(("cours_eau", "digues", "ah_sections", "ah_ouvrage")):
        raise ValueError("Cette rive nécessite un cours d'eau, une digue, une section AH ou un ouvrage hydraulique.")
    return values, sorted(normalized)


def literal(value, cast=""):
    if not value:
        return "NULL"
    if "\x00" in value:
        raise ValueError("Un champ contient un caractère non valide.")
    return "E'" + value.replace("\\", "\\\\").replace("'", "''") + "'" + cast


def geometry_literal(wkt, srid):
    if not wkt:
        return "NULL"
    # Sans préfixe EWKT, PostGIS applique le typmod de la colonne cible.
    return literal(f"SRID={int(srid)};{wkt}" if srid is not None else wkt)


def targets_query(connection, *, selected=None, nearby_wkt=None, distance=0):
    """Libellés patrimoniaux par FK. Le filtre spatial est facultatif et descriptif."""
    import math
    metres = float(distance)
    if not math.isfinite(metres) or metres < 0:
        raise ValueError("Distance de recherche invalide.")
    schema = identifier(connection.schema)
    ext = identifier(connection.postgis)
    branches = []
    for family, spec in TARGETS.items():
        name = f"COALESCE(NULLIF(o.{spec.name}::text,''),'Sans nom')"
        source = f"{schema}.{family} o"
        if family in ("ah_sections", "ah_ouvrage", "ah_stockage"):
            source += f" JOIN {schema}.ah a ON a.id=o.ah_id"
            name = f"a.nom || ' — ' || ({name})"
        conditions = []
        if selected is not None:
            uid = str(UUID(str(selected)))
            conditions.append(f"o.id=(SELECT {spec.fk} FROM {schema}.prestations WHERE id='{uid}'::uuid)")
        if nearby_wkt is not None:
            reference = f"{ext}.ST_GeomFromText({literal(nearby_wkt)},{int(connection.srid)})"
            conditions.append(f"{ext}.ST_DWithin(o.{spec.geometry},{reference},{metres})")
        where = " WHERE " + " AND ".join(conditions) if conditions else ""
        branches.append(f"SELECT '{family}' AS famille, o.id::text AS uid, {name} AS libelle FROM {source}{where}")
    return " UNION ALL ".join(branches) + " ORDER BY 1,3,2"


def geometry_columns(schema, links, wkt, srid, capture_parent):
    if capture_parent:
        family, uid = links[0]
        column = TARGETS[family].geometry
        return (f"(SELECT {column} FROM {identifier(schema)}.{family} WHERE id={literal(uid, '::uuid')})",
                "'Patrimoine de rattachement'", "statement_timestamp()")
    if not wkt or not srid:
        raise ValueError("Dessinez une géométrie ou confirmez la capture du rattachement.")
    return geometry_literal(wkt, srid), "'Prestation'", "statement_timestamp()"


def build_insert(values, associations, geometry_wkt=None, *, srid=None, schema="gemapi", capture_parent=False, uid=None):
    values, links = validate(values, associations, geometry_wkt)
    casts = {"type_prestation_id": "::uuid", "prestataire_id": "::uuid", "statut_id": "::uuid",
             "technicien_id": "::uuid", "date_debut": "::date", "date_fin": "::date", "quantite": "::numeric"}
    family, parent = links[0]
    columns = [*FIELDS, TARGETS[family].fk, "geom", "origine_mesures", "capture_le"]
    parameters = [literal(values[key], casts.get(key, "")) for key in FIELDS]
    parameters.extend((literal(parent, "::uuid"), *geometry_columns(schema, links, geometry_wkt, srid, capture_parent)))
    if uid is not None:
        columns.insert(0, "id")
        parameters.insert(0, literal(str(UUID(str(uid))), "::uuid"))
    return (f"INSERT INTO {identifier(schema)}.prestations ({', '.join(columns)}) "
            f"VALUES ({', '.join(parameters)}) RETURNING id::text, 0")


def build_update(prestation_id, version, previous_values, values,
                 previous_associations, associations, previous_geometry_wkt,
                 geometry_wkt, *, srid=None, schema="gemapi", capture_parent=False, previous_origin="Prestation"):
    uid = str(UUID(str(prestation_id)))
    if not str(version).isdecimal():
        raise ValueError("Version de la prestation absente ou invalide.")
    previous_quantity = previous_values.get("quantite")
    preserved = previous_quantity if previous_quantity in ("NaN", "Infinity", "-Infinity") else None
    old_values, old_links = validate(previous_values, previous_associations, existing_quantity=preserved)
    new_values, new_links = validate(values, associations, existing_quantity=preserved)
    casts = {"type_prestation_id": "::uuid", "prestataire_id": "::uuid", "statut_id": "::uuid",
             "technicien_id": "::uuid", "date_debut": "::date", "date_fin": "::date", "quantite": "::numeric"}
    assignments = [f"{key} = {literal(new_values[key], casts.get(key, ''))}"
                   for key in FIELDS if old_values[key] != new_values[key]]
    if old_links != new_links:
        old_family, _ = old_links[0]
        new_family, parent = new_links[0]
        if old_family != new_family:
            assignments.append(f"{TARGETS[old_family].fk}=NULL")
        assignments.append(f"{TARGETS[new_family].fk}={literal(parent, '::uuid')}")
    if old_links != new_links and previous_origin == "Patrimoine de rattachement" and previous_geometry_wkt == geometry_wkt:
        capture_parent = True
    if capture_parent or previous_geometry_wkt != geometry_wkt:
        geometry = geometry_columns(schema, new_links, geometry_wkt, srid, capture_parent)
        assignments.extend(f"{column}={value}" for column, value in zip(("geom", "origine_mesures", "capture_le"), geometry))
    if not assignments:
        return None
    return (f"UPDATE {identifier(schema)}.prestations SET {', '.join(assignments)} "
            f"WHERE id='{uid}'::uuid AND xmin::text='{int(version)}' RETURNING id::text")


def build_delete(prestation_id, version, schema="gemapi"):
    uid = str(UUID(str(prestation_id)))
    if not str(version).isdecimal():
        raise ValueError("Version de la prestation absente ou invalide.")
    return (f"DELETE FROM {identifier(schema)}.prestations WHERE id='{uid}'::uuid "
            f"AND xmin::text='{int(version)}' RETURNING id::text")
