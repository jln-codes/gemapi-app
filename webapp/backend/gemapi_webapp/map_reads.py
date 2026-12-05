"""Projections de consultation de Carte. Les noms SQL proviennent de ce catalogue fermé."""

from dataclasses import dataclass
from functools import cached_property
from math import isfinite
from typing import Annotated
from uuid import UUID

from fastapi import HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import axis_reference
from .database import quote_identifier, read_business_crs
from .territoire import CONTOURS


@dataclass(frozen=True)
class Family:
    title: str
    label: str
    fields: str
    geom: str = ""
    view: str = ""
    path: str = ""
    parameter: str = "identifier"


FAMILIES = {
    "communes": Family("Communes", "nom", "insee nom", "geom"),
    "cours_eau": Family(
        "Cours d’eau", "nom", "nom type_ecoulement direction section valide source", "geom"
    ),
    "systemes": Family(
        "Systèmes d’endiguement",
        "libelle",
        "libelle designation classement niveau_protection population_protegee commentaire valid version",
        path="systemes-endiguement",
        parameter="systeme_id",
    ),
    "digues": Family(
        "Digues", "nom", "nom identifiant_externe commentaire", path="digues", parameter="digue_id"
    ),
    "digues_reperes": Family(
        "Repères de digues",
        "digue_nom",
        "digue_nom riviere_nom rive debut_fraction fin_fraction etat_referentiel digue_id",
        "geom",
        "digues_carte",
    ),
    "troncons": Family(
        "Tronçons",
        "designation",
        "designation type_troncon_id typologie_troncon_id date_debut date_fin commentaire valid version digue_id",
        "geometry",
        path="troncons",
        parameter="troncon_id",
    ),
    "ah": Family("Aménagements hydrauliques", "nom", "nom", path="amenagements-hydrauliques"),
    "ah_ouvrage": Family("Ouvrages d’aménagement", "nom", "nom ah_id", "geom"),
    "ah_stockage": Family(
        "Zones de stockage", "nom", "nom categorie surface_ha ah_id", "geom", path="zones-stockage"
    ),
    "ah_sections": Family(
        "Sections référencées",
        "etat_reference",
        "etat_reference debut_fraction fin_fraction commentaire revision_validation",
        "geom",
        "ah_sections_carte",
    ),
    "sites_terrestres": Family("Sites terrestres", "nom", "nom", "geom"),
    "vegetation": Family(
        "Végétation",
        "designation",
        "designation famille_vegetation commentaire date_debut date_fin",
        "geometry",
        path="vegetation",
    ),
    "mobilier": Family(
        "Mobilier",
        "designation",
        "designation type_id commentaire date_debut date_fin",
        "geometry",
        path="mobilier",
        parameter="mobilier_id",
    ),
    "cheminements": Family(
        "Cheminements",
        "designation",
        "designation type_cheminement_id commentaire date_debut date_fin",
        "geometry",
        path="cheminements",
    ),
    "ouvrages_hydrauliques": Family(
        "Ouvrages hydrauliques", "designation", "designation type_id commentaire longueur valid", "geometry"
    ),
    "ouvrages_particuliers": Family(
        "Ouvrages particuliers",
        "designation",
        "designation type_id commentaire date_debut date_fin valid",
        "geometry",
        path="ouvrages-particuliers",
    ),
    "equipements_mesure": Family(
        "Équipements de mesure",
        "designation",
        "designation type_id commentaire dimension_horizontale dimension_verticale valid",
        "geometry",
        path="equipements-mesure",
    ),
    "prestations": Family(
        "Prestations",
        "intitule",
        "intitule statut_id quantite unite date_debut date_fin description origine_mesures longueur_m surface_m2",
        "geom",
        "prestations_carte",
        "prestations",
    ),
    "desordres": Family(
        "Désordres",
        "designation",
        "designation type_desordre_id categorie_desordre_id date_debut date_fin commentaire lieu_dit valid version",
        "geometry",
        path="desordres",
        parameter="desordre_id",
    ),
    "observations": Family(
        "Observations",
        "designation",
        "designation date_observation observateur urgence_id evolution suite valid",
        path="observations",
        parameter="observation_id",
    ),
    "photos": Family(
        "Photographies",
        "designation",
        "designation date_photo commentaire photographe",
        path="photos",
        parameter="photo_id",
    ),
}
REFERENCE_FIELDS = {
    "troncons": [
        ("type_troncon_id", "types_troncon"),
        ("typologie_troncon_id", "typologies_troncon"),
    ],
    "desordres": [
        ("type_desordre_id", "types_desordre"),
        ("categorie_desordre_id", "categories_desordre"),
    ],
    "observations": [("urgence_id", "urgences")],
    "mobilier": [("type_id", "types_mobilier")],
    "cheminements": [("type_cheminement_id", "types_cheminement")],
    "equipements_mesure": [("type_id", "types_equipement_mesure")],
    "ouvrages_hydrauliques": [("type_id", "types_ouvrage_hydraulique")],
    "ouvrages_particuliers": [("type_id", "types_ouvrage_particulier")],
}

# Caractéristiques complémentaires de fiche et de tableau, hors chargement des couches.
DETAIL_FIELDS = {
    "troncons": "type_rive_id source_id cote_id position_id fonction_id fonction_haut_id fonction_bas_id nature_id nature_haut_id nature_bas_id materiau_id materiau_haut_id materiau_bas_id num_couche",
    "ah_sections": "ah_id cours_eau_id date_validation valide_par",
    "ouvrages_hydrauliques": "hauteur largeur_max annee_construction date_debut date_fin",
    "ouvrages_particuliers": "version", "equipements_mesure": "date_debut date_fin version",
    "mobilier": "valid version", "vegetation": "valid version", "cheminements": "valid version",
    "observations": "nombre_desordres suite_apporter_id version", "photos": "valid version",
    "prestations": "surface_ha nombre_points position rive type_geometrie",
}
# Libellés supplémentaires des fiches détaillées, hors projections des couches.
DETAIL_REFERENCES = {
    "observations": {"suite_apporter_id": "suites_apporter"},
    "troncons": {
        "type_rive_id": "rives", "source_id": "sources_information",
        "cote_id": "cotes", "position_id": "positions",
        **{name + suffix + "_id": table for name, table in (
            ("fonction", "fonctions_structure"), ("nature", "natures_structure"),
            ("materiau", "materiaux_structure")) for suffix in ("", "_haut", "_bas")},
    },
}
LAYERS = {key for key, spec in FAMILIES.items() if spec.geom}
INITIAL = ("cours_eau", "troncons", "ah_ouvrage", "ah_stockage", "sites_terrestres")

# Relations métier retenues, y compris les alternatives de rattachement et les associations N:N.
PARENTS = {
    "digues": {"systeme_endiguement_id": "systemes"},
    "troncons": {"digue_id": "digues"},
    "digues_reperes": {"digue_id": "digues", "riviere_id": "cours_eau"},
    "ah_sections": {"ah_id": "ah", "cours_eau_id": "cours_eau"},
    "ah_stockage": {"ah_id": "ah"},
    "ah_ouvrage": {"ah_id": "ah"},
    "ouvrages_particuliers": {"troncon_id": "troncons"},
    "equipements_mesure": {"troncon_id": "troncons"},
    "ouvrages_hydrauliques": {
        "troncon_id": "troncons",
        "ah_ouvrage_id": "ah_ouvrage",
        "ah_stockage_id": "ah_stockage",
    },
    "photos": {"observation_id": "observations"},
}
LAND = {
    "troncon_id": "troncons",
    "ah_ouvrage_id": "ah_ouvrage",
    "ah_stockage_id": "ah_stockage",
    "site_terrestre_id": "sites_terrestres",
    "ah_section_id": "ah_sections",
}
PATRIMONY_ELEMENTS = ("vegetation", "mobilier", "cheminements")
TREE_EQUIPMENT = ("ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure")
for family in PATRIMONY_ELEMENTS:
    PARENTS[family] = LAND
TARGETS = {
    **LAND,
    "mobilier_id": "mobilier",
    "cheminement_id": "cheminements",
    "vegetation_id": "vegetation",
}
PARENTS["desordres"] = {**TARGETS, "digue_id": "digues",
    "equipement_mesure_id": "equipements_mesure", "ouvrage_hydraulique_id": "ouvrages_hydrauliques",
    "ouvrage_particulier_id": "ouvrages_particuliers"}
PARENTS["prestations"] = {**TARGETS, "digue_id": "digues", "cours_eau_id": "cours_eau"}
PARENTS["observations"] = {
    **TARGETS,
    "desordre_id": "desordres",
    "ouvrage_hydraulique_id": "ouvrages_hydrauliques",
    "equipement_mesure_id": "equipements_mesure",
    "ouvrage_particulier_id": "ouvrages_particuliers",
}
LINKS = [
    ("prestations__ah", "prestation_id", "prestations", "ah_id", "ah"),
    (
        "prestations__sites_terrestres",
        "prestation_id",
        "prestations",
        "site_terrestre_id",
        "sites_terrestres",
    ),
]
for col, target in (
    ("cheminement_id", "cheminements"),
    ("autre_ouvrage_hydraulique_id", "ouvrages_hydrauliques"),
    ("ouvrage_particulier_id", "ouvrages_particuliers"),
    ("equipement_mesure_id", "equipements_mesure"),
    ("berge_id", "troncons"),
    ("digue_id", "digues"),
):
    LINKS.append(
        (
            "ouvrages_hydrauliques__objets_lies",
            "ouvrage_hydraulique_id",
            "ouvrages_hydrauliques",
            col,
            target,
        )
    )


ACTIVITY_FAMILIES = {"desordres", "observations", "photos", "prestations"}
TREE_FAMILIES = FAMILIES.keys() - ACTIVITY_FAMILIES - {"communes"}


class HeritageScope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    heritage_exclusions: dict[str, Annotated[list[UUID], Field(max_length=5000)]] = Field(
        default_factory=dict, max_length=len(TREE_FAMILIES))

    @field_validator("heritage_exclusions")
    @classmethod
    def known_families(cls, excluded):
        if excluded.keys() - TREE_FAMILIES:
            raise ValueError("Famille de sélection patrimoniale inconnue.")
        return excluded

    def predicate(self, db, family, args, alias="t"):
        """Même filtre avant comptage, pagination et export. Les identités viennent des FK, jamais de la géométrie."""
        excluded = self.heritage_exclusions
        if not excluded or family == "communes":
            return "TRUE"

        def matches(key, expression):
            param = "scope_" + key
            args[param] = excluded[key]
            return f"{expression}=ANY(%({param})s)"

        def excluded_targets(key, alias):
            terms = []
            if key in TREE_FAMILIES and excluded.get(key):
                terms.append(matches(key, f"{alias}.id"))
            if key in ACTIVITY_FAMILIES:
                for fk, parent in PARENTS[key].items():
                    if parent in ACTIVITY_FAMILIES:
                        nested = "scope_" + parent
                        paths = excluded_targets(parent, nested)
                        if paths:
                            terms.append(f"EXISTS (SELECT FROM {db.schema}.{parent} {nested} WHERE "
                                         f"{nested}.id={alias}.{fk} AND ({' OR '.join(paths)}))")
                    elif excluded.get(parent):
                        terms.append(matches(parent, f"{alias}.{fk}"))
            for table_name, left, a, right, b in LINKS:
                # Un ouvrage peut également être rattaché à une berge, une digue
                # ou un autre objet sans en être un enfant dans l'arbre.
                if key == a and excluded.get(b):
                    target, fk, linked = b, left, right
                elif key == b and key in ACTIVITY_FAMILIES and excluded.get(a):
                    target, fk, linked = a, right, left
                else:
                    continue
                terms.append(f"EXISTS (SELECT FROM {db.schema}.{table_name} link "
                             f"WHERE link.{fk}={alias}.id AND {matches(target, 'link.' + linked)})")
            return terms

        terms = excluded_targets(family, alias)
        return "(" + " OR ".join(terms) + ") IS NOT TRUE" if terms else "TRUE"


def fail(status, detail):
    raise HTTPException(status, detail, headers={"Cache-Control": "private, no-store"})


def geometry_origin(family, measure_source, located):
    if not located:
        return "aucune"
    if family in ("observations", "photos") or (family == "prestations" and measure_source != "Prestation"):
        return "rattachement"
    if family in ("digues_reperes", "ah_sections"):
        return "référence"
    return "propre"


def bounds(value):
    if value is None:
        return None
    try:
        west, south, east, north = map(float, value.split(","))
        if (
            all(map(isfinite, (west, south, east, north)))
            and -180 <= west < east <= 180
            and -90 <= south < north <= 90
        ):
            return [west, south, east, north]
    except ValueError:
        pass
    fail(422, "Emprise WGS84 invalide.")


class MapReader:
    def __init__(self, session):
        self.db = session.connection
        self.schema_name = session.schema
        self.schema = quote_identifier(session.schema)

    @cached_property
    def crs(self):
        return read_business_crs(self.db, self.schema_name)

    def source(self, family):
        return f"{self.schema}.{FAMILIES[family].view or family}"

    def rows(self, query, args=None):
        with self.db.cursor(row_factory=dict_row) as cur:
            cur.execute(query, args)
            return cur.fetchall()

    def location(self, family):
        if family == "prestations":
            return "CASE WHEN t.origine_mesures='Prestation' THEN 'propre' ELSE 'rattachement' END"
        return "'référence'" if family in ("digues_reperes", "ah_sections") else "'propre'"

    def observation_location(self, family):
        """La cible unique de l’observation fournit sa géométrie réelle, y compris pour sa photo."""
        observation = "t" if family == "observations" else "observation"
        parts = []
        for fk, key in PARENTS["observations"].items():
            column = FAMILIES[key].geom
            parts.append(
                f"SELECT '{key}' AS famille, obj.id,obj.{column} AS geom FROM {self.source(key)} obj "
                f"WHERE obj.id={observation}.{fk}"
            )
        joins = (
            ""
            if family == "observations"
            else f"JOIN {self.schema}.observations observation ON observation.id=t.observation_id "
        )
        return joins + " LEFT JOIN LATERAL (" + " UNION ALL ".join(parts) + ") cible ON true"

    def territorial_match(self, family, *, include_parent=False):
        column = FAMILIES[family].geom
        shapes = []
        if column:
            shapes = [f"SELECT t.{column} AS geom"]
            # Les vues de référence et prestations_carte projettent déjà leur géométrie effective.
            if include_parent and family in ("troncons", "desordres", *TREE_EQUIPMENT):
                for fk, parent in PARENTS[family].items():
                    if parent == "digues":
                        children = self.children_sql(parent, f"t.{fk}")
                        parent_shapes = f"SELECT geom FROM ({children}) attached"
                    else:
                        parent_shapes = f"SELECT p.{FAMILIES[parent].geom} AS geom FROM {self.source(parent)} p WHERE p.id=t.{fk}"
                    shapes.append(f"SELECT geom FROM ({parent_shapes}) parent WHERE t.{column} IS NULL AND t.{fk} IS NOT NULL")
        elif family in ("observations", "photos"):
            join = self.observation_location(family)
            # Une ligne de départ permet de conserver les références corrélées au sujet.
            shapes = [f"SELECT cible.geom FROM (VALUES (1)) anchor(n) {join}"]
        elif family in ("systemes", "digues", "ah"):
            shapes = [self.children_sql(family, "t.id")]
        if not shapes:
            return "FALSE"
        return (
            f"EXISTS (SELECT FROM {self.schema}.communes c WHERE c.insee=ANY(%(communes)s) AND "
            "EXISTS (SELECT FROM ("
            + " UNION ALL ".join(shapes)
            + ") geo WHERE ST_Intersects(c.geom,geo.geom)))"
        )

    def filters(self, family, bbox, communes, archives, *, include_parent=False):
        spec = FAMILIES[family]
        predicates, args = [], {}
        if family == "desordres" and not archives:
            predicates.append("t.date_fin IS NULL")
        if bbox:
            predicates.append(
                f"ST_Intersects(t.{spec.geom}, ST_Transform(ST_MakeEnvelope(%(w)s,%(s)s,%(e)s,%(n)s,4326),{self.crs.srid}))"
            )
            args.update(zip(("w", "s", "e", "n"), bbox))
        if communes:
            if len(communes) > 100:
                fail(422, "Trop de communes.")
            predicates.append(self.territorial_match(family, include_parent=include_parent))
            args["communes"] = communes
        return predicates, args

    def reference_labels(self, family, *, detail=False):
        fields, joins = [], []
        references = dict(REFERENCE_FIELDS.get(family, ()))
        if detail:
            references.update(DETAIL_REFERENCES.get(family, {}))
        for key, table in references.items():
            name = key.removesuffix("_id")
            alias = f"ref_{name}"
            fields.append(f"{alias}.libelle AS {name}")
            joins.append(f"LEFT JOIN {self.schema}.{table} {alias} ON {alias}.id=t.{key}")
        return fields, " ".join(joins)

    def projection(self, family):
        spec = FAMILIES[family]
        columns = [f"t.{field}" for field in spec.fields.split()]
        joins = ""
        if family == "desordres":
            joins = f"""LEFT JOIN LATERAL (SELECT o.id, o.urgence_id FROM {self.schema}.observations o
                WHERE o.desordre_id=t.id ORDER BY o.date_observation DESC,o.id DESC LIMIT 1) obs ON true"""
            joins += f" LEFT JOIN {self.schema}.urgences u ON u.id=obs.urgence_id"
            columns.extend(
                [
                    "obs.id AS derniere_observation_id",
                    "obs.urgence_id AS dernier_niveau_urgence_id",
                    "CASE WHEN obs.id IS NULL THEN 'Sans observation' ELSE coalesce(u.libelle,'Non renseignée') END AS urgence_recente",
                ]
            )
        if family == "prestations":
            joins = f"JOIN {self.schema}.statuts_prestations st ON st.id=t.statut_id"
            columns.append("st.libelle AS statut")
        return ", ".join(columns), joins

    def features(self, family, bbox, communes, archives, cursor, limit, scope=None):
        if family not in LAYERS:
            fail(404, "Couche inconnue.")
        spec = FAMILIES[family]
        where, args = self.filters(family, bbox, communes, archives)
        if scope:
            where.append(scope.predicate(self, family, args))
        where.append(f"t.{spec.geom} IS NOT NULL")
        if cursor:
            where.append("t.id > %(cursor)s")
            args["cursor"] = cursor
        fields, joins = self.projection(family)
        rows = self.rows(
            f"""SELECT t.id, ST_AsGeoJSON(ST_Transform(t.{spec.geom},4326))::json AS geometry,
                {self.location(family)} AS origine, {fields}
            FROM {self.source(family)} t {joins} WHERE {' AND '.join(where)}
            ORDER BY t.id LIMIT %(limit)s""",
            {**args, "limit": limit + 1},
        )
        features = []
        for row in rows[:limit]:
            identifier = row.pop("id")
            geometry = row.pop("geometry")
            fiche = (
                {"famille": "digues", "id": row["digue_id"]}
                if family == "digues_reperes"
                else {"famille": family, "id": identifier}
            )
            features.append(
                {
                    "type": "Feature",
                    "id": identifier,
                    "geometry": geometry,
                    "properties": {
                        **row,
                        "famille": family,
                        "libelle": row[spec.label] or spec.title,
                        "fiche": fiche,
                    },
                }
            )
        return {
            "type": "FeatureCollection",
            "features": features,
            "suite": features[-1]["id"] if len(rows) > limit else None,
        }

    def detail(self, family, identifier):
        spec = FAMILIES[family]
        fields, joins = self.projection(family)
        labels, lookup = self.reference_labels(family, detail=True)
        joins += " " + lookup
        labels.extend("t." + field for field in DETAIL_FIELDS.get(family, "").split())
        if family == "prestations":
            joins += f" JOIN {self.schema}.prestations_fiches pf ON pf.id=t.id"
            labels.extend(["pf.type_prestation", "pf.prestataire", "pf.technicien"])
        if family != "digues_reperes":
            labels.extend(["t.modifie_par", "t.date_modification"])
            if family not in ("ah_sections", "prestations"):
                labels.append("t.cree_le")
        if family == "prestations":
            labels.extend(
                [
                    "(t.photo_1 IS NOT NULL AND t.photo_1 <> '') AS photo_1_presente",
                    "(t.photo_2 IS NOT NULL AND t.photo_2 <> '') AS photo_2_presente",
                    "t.photo_1_commentaire",
                    "t.photo_2_commentaire",
                ]
            )
        if labels:
            fields += ", " + ", ".join(labels)
        geo = f"ST_AsGeoJSON(ST_Transform(t.{spec.geom},4326),15)::json" if spec.geom else "NULL"
        if family == "troncons":
            fields += ", ST_AsGeoJSON(ST_Transform(t.geometry_reperage,4326),15)::json AS geometry_reperage"
        metric = spec.geom and "troncon_id" in PARENTS.get(family, {})
        if metric:
            joins += f" LEFT JOIN {self.schema}.troncons axe ON axe.id=t.troncon_id"
            fields += ", " + axis_reference.projected_positions("axe.geometry_reperage", f"t.{spec.geom}", self.crs.srid) + " AS reperage_metrique"
        if family in ("observations", "photos"):
            joins += " " + self.observation_location(family)
            geo = "ST_AsGeoJSON(ST_Transform(cible.geom,4326),15)::json"
            fields += ", cible.famille AS famille_cible, cible.id AS id_cible"
        if family in ("systemes", "digues", "ah"):
            fields += f", EXISTS ({self.children_sql(family, 't.id')}) AS descendants_localisables"
        if family in PATRIMONY_ELEMENTS:
            targets = []
            for fk, target in LAND.items():
                parent = FAMILIES[target]
                targets.append(
                    f"SELECT '{target}' AS famille, p.id, coalesce(p.{parent.label},'{parent.title}') AS libelle "
                    f"FROM {self.source(target)} p WHERE p.id=t.{fk}"
                )
            joins += " LEFT JOIN LATERAL (" + " UNION ALL ".join(targets) + ") parent ON true"
            fields += ", to_jsonb(parent) AS parent"
        rows = self.rows(
            f"SELECT t.id,{fields},{geo} AS geometry FROM {self.source(family)} t {joins} WHERE t.id=%s",
            (identifier,),
        )
        if not rows:
            fail(404, "Objet introuvable.")
        row = rows[0]
        geometry = row.pop("geometry")
        parent = row.pop("parent", None)
        localisable = geometry is not None or row.pop("descendants_localisables", False)
        axis = {"geometry_reperage": row.pop("geometry_reperage")} if family == "troncons" else {}
        positions = row.pop("reperage_metrique", None)
        origin = geometry_origin(family, row.get("origine_mesures"), geometry is not None)
        return {
            "famille": family,
            "id": row.pop("id"),
            "libelle": row[spec.label] or spec.title,
            "champs": row,
            "geometry": geometry,
            "localisable": localisable,
            "origine": origin,
            "srid": self.crs.srid,
            **axis,
            **({"reperage_metrique": positions} if positions else {}),
            **({"parent": parent} if family in PATRIMONY_ELEMENTS else {}),
        }

    def relations(self, family, identifier, offset, limit):
        parts = []

        def add(target, join, predicate, nature):
            spec = FAMILIES[target]
            parts.append(
                f"SELECT '{target}' AS famille,t.id,coalesce(t.{spec.label},'{spec.title}') AS libelle, '{nature}' AS nature FROM {self.source(target)} t {join} WHERE {predicate}"
            )

        for child, parents in PARENTS.items():
            for fk, parent in parents.items():
                if family == parent:
                    add(child, "", f"t.{fk}=%(id)s", "Enfant direct")
                if family == child:
                    add(parent, f"JOIN {self.schema}.{child} link ON link.{fk}=t.id", "link.id=%(id)s", "Parent direct")
        for table, left, a, right, b in LINKS:
            for current, target, key, other in ((a, b, left, right), (b, a, right, left)):
                if current == family:
                    predicate = f"link.{key}=%(id)s"
                    if table == "prestations__sites_terrestres":
                        predicate += (f" AND NOT EXISTS (SELECT FROM {self.schema}.prestations direct "
                                      "WHERE direct.id=link.prestation_id AND direct.site_terrestre_id=link.site_terrestre_id)")
                    add(
                        target,
                        f"JOIN {self.schema}.{table} link ON link.{other}=t.id",
                        predicate,
                        "Rattachement indirect" if table.startswith("prestations__") else "Association explicite",
                    )
        if not parts:
            return {"items": [], "suite": None}
        rows = self.rows(
            "SELECT famille,id,libelle,array_agg(DISTINCT nature ORDER BY nature) AS liens FROM ("
            + " UNION ALL ".join(parts)
            + ") links GROUP BY famille,id,libelle ORDER BY famille,id OFFSET %(offset)s LIMIT %(limit)s",
            {"id": identifier, "offset": offset, "limit": limit + 1},
        )
        return {"items": rows[:limit], "suite": offset + limit if len(rows) > limit else None}

    def search(self, families, q, communes, archives, offset, limit):
        parts = []
        args = {"q": q, "limit": limit + 1, "offset": offset}
        for family in families:
            spec = FAMILIES[family]
            where, params = self.filters(family, None, communes, archives, include_parent=True)
            args.update(params)
            terms = [f"strpos(lower(coalesce(t.{spec.label},'')),lower(%(q)s))>0", "t.id::text=%(q)s"]
            if family == "communes":
                terms.append("t.insee=%(q)s")
            where.append("(" + " OR ".join(terms) + ")")
            parts.append(
                f"SELECT '{family}' AS famille,t.id,coalesce(t.{spec.label},'{spec.title}') AS libelle FROM {self.source(family)} t WHERE {' AND '.join(where)}"
            )
        rows = self.rows(
            "SELECT * FROM ("
            + " UNION ALL ".join(parts)
            + ") found ORDER BY libelle,famille,id OFFSET %(offset)s LIMIT %(limit)s",
            args,
        )
        return {"items": rows[:limit], "suite": offset + limit if len(rows) > limit else None}

    def hierarchy(self):
        # Un seul aller-retour, projections bornées. Ne jamais afficher un arbre amputé.
        branches = {
            "systemes": (),
            "digues": ("systeme_endiguement_id",),
            "troncons": ("digue_id",),
            "digues_reperes": ("digue_id", "riviere_id"),
            "ah": (),
            "ah_stockage": ("ah_id",),
            "ah_ouvrage": ("ah_id",),
            "ah_sections": ("ah_id", "cours_eau_id"),
            "cours_eau": (),
            "sites_terrestres": (),
            **{key: tuple(PARENTS[key]) for key in (*PATRIMONY_ELEMENTS, *TREE_EQUIPMENT)},
        }
        parts = []
        river_references = [
            f"EXISTS (SELECT 1 FROM {self.schema}.{family} ref WHERE ref.{fk}=t.id)"
            for family, parents in PARENTS.items() for fk, target in parents.items() if target == "cours_eau"
        ]
        for key, parents in branches.items():
            cols = ",".join(
                [
                    "t.id",
                    f"coalesce(t.{FAMILIES[key].label},'{FAMILIES[key].title}') AS libelle",
                    *([f"t.{FAMILIES[key].geom} IS NOT NULL AS localisable"] if FAMILIES[key].geom else []),
                    *(f"t.{col}" for col in parents),
                ]
            )
            where = " WHERE " + " OR ".join(river_references) if key == "cours_eau" else ""
            parts.append(
                f"(SELECT '{key}' AS family,to_jsonb(n) AS item FROM (SELECT {cols} FROM {self.source(key)} t{where} ORDER BY t.id LIMIT 5001) n)"
            )
        groups = {k: [] for k in branches}
        for row in self.rows(" UNION ALL ".join(parts)):
            groups[row["family"]].append(row["item"])
        if any(len(items) > 5000 for items in groups.values()):
            fail(413, "Patrimoine trop volumineux pour l’arbre complet. Utilisez la recherche.")

        def attach(parent, child, fk, slot):
            parents = {row["id"]: row for row in groups[parent]}
            for row in parents.values():
                row[slot] = []
            for row in groups[child]:
                if row[fk] in parents:
                    parents[row[fk]][slot].append(row)

        for parent, child, fk, slot in [
            ("systemes", "digues", "systeme_endiguement_id", "digues"),
            ("digues", "troncons", "digue_id", "troncons"),
            ("digues", "digues_reperes", "digue_id", "reperes"),
            ("cours_eau", "digues_reperes", "riviere_id", "reperes"),
            ("ah", "ah_stockage", "ah_id", "zones_stockage"),
            ("ah", "ah_ouvrage", "ah_id", "ouvrages"),
            ("ah", "ah_sections", "ah_id", "sections"),
            ("cours_eau", "ah_sections", "cours_eau_id", "sections"),
        ]:
            attach(parent, child, fk, slot)
        for child in (*PATRIMONY_ELEMENTS, *TREE_EQUIPMENT):
            for fk, parent in PARENTS[child].items():
                attach(parent, child, fk, child)
        for family, slots in (("digues", ("troncons", "reperes")), ("systemes", ("digues",)),
                              ("ah", ("ouvrages", "zones_stockage", "sections"))):
            for row in groups[family]:
                row["localisable"] = any(child["localisable"] for slot in slots for child in row[slot])
        return {
            "equipements_sans_parent": {
                key: [row for row in groups[key] if not any(row[fk] for fk in PARENTS[key])]
                for key in TREE_EQUIPMENT
            },
            "systemes": groups["systemes"],
            "amenagements_hydrauliques": groups["ah"],
            "sites_terrestres": groups["sites_terrestres"],
            "cours_eau": groups["cours_eau"],
        }

    def children_sql(self, family, identifier_sql):
        keys = (
            ("ah_stockage", "ah_ouvrage", "ah_sections")
            if family == "ah"
            else ("troncons", "digues_reperes")
        )
        parts = []
        for key in keys:
            parent = (
                f"child.ah_id={identifier_sql}" if family == "ah" else f"child.digue_id={identifier_sql}"
            )
            if family == "systemes":
                parent = f"child.digue_id IN (SELECT id FROM {self.schema}.digues WHERE systeme_endiguement_id={identifier_sql})"
            geom = FAMILIES[key].geom
            parts.append(
                f"SELECT '{key}' AS famille,child.id,child.{geom} AS geom FROM {self.source(key)} child "
                f"WHERE {parent} AND child.{geom} IS NOT NULL"
            )
        return " UNION ALL ".join(parts)

    def descendants(self, family, identifier):
        if family not in ("systemes", "digues", "ah"):
            fail(404, "Famille sans collection de descendants localisables.")
        rows = self.rows(
            "SELECT famille,id,ST_AsGeoJSON(ST_Transform(geom,4326))::json AS geometry FROM ("
            + self.children_sql(family, "%(id)s")
            + ") children ORDER BY famille,id LIMIT 2001",
            {"id": identifier},
        )
        if len(rows) > 2000:
            fail(
                413,
                "Plus de 2 000 géométries. Sélectionnez une digue ou utilisez le cadrage des descendants.",
            )
        return {
            "type": "FeatureCollection",
            "features": [
                {
                    "id": row["id"],
                    "type": "Feature",
                    "geometry": row["geometry"],
                    "properties": {"famille": row["famille"]},
                }
                for row in rows
            ],
        }

    def initial_view(self):
        # Les installations antérieures au complément territorial gardent leur repli patrimonial.
        relations = {key: f"{self.schema}.{table}" for key, table in CONTOURS.items()}
        readable = {
            row["relation"]
            for row in self.rows(
                "SELECT relation FROM unnest(%s::text[]) AS available(relation) "
                "WHERE has_table_privilege(to_regclass(relation), 'SELECT')",
                (list(relations.values()),),
            )
        }
        for key, relation in relations.items():
            if relation in readable:
                bbox = self.rows(
                    "SELECT ARRAY[ST_XMin(b),ST_YMin(b),ST_XMax(b),ST_YMax(b)] AS bbox "
                    f"FROM (SELECT ST_Extent(ST_Transform(geom,4326)) b FROM {relation}) extent "
                    "WHERE b IS NOT NULL"
                )
                if bbox:
                    return {"bbox": bbox[0]["bbox"], "source": key}
        extent = self.initial_extent()
        return {"bbox": extent[0]["bbox"], "source": "patrimoine"} if extent else {"bbox": None, "source": None}

    def initial_extent(self):
        parts = [
            f"SELECT ST_Extent({FAMILIES[key].geom})::geometry AS geom FROM {self.source(key)}"
            for key in INITIAL
        ]
        return self.rows(
            "SELECT ARRAY[ST_XMin(b),ST_YMin(b),ST_XMax(b),ST_YMax(b)] AS bbox "
            f"FROM (SELECT ST_Extent(ST_Transform(ST_SetSRID(geom,{self.crs.srid}),4326)) b FROM ("
            + " UNION ALL ".join(parts)
            + ") bounds) merged WHERE b IS NOT NULL"
        )

    def extent(self, family, identifier):
        # L'emprise est calculée à la demande à partir des géométries réelles.
        if family in ("digues", "systemes", "ah"):
            rows = [self.children_sql(family, "%(id)s")]
        elif family in ("observations", "photos"):
            rows = [
                f"SELECT cible.geom FROM {self.source(family)} t {self.observation_location(family)} WHERE t.id=%(id)s"
            ]
        elif FAMILIES[family].geom:
            rows = [f"SELECT {FAMILIES[family].geom} AS geom FROM {self.source(family)} WHERE id=%(id)s"]
        else:
            return None
        return (
            self.rows(
                "SELECT ARRAY[ST_XMin(b),ST_YMin(b),ST_XMax(b),ST_YMax(b)] AS bbox FROM (SELECT ST_Extent(ST_Transform(geom,4326)) b FROM ("
                + " UNION ALL ".join(rows)
                + ") g) extent WHERE b IS NOT NULL",
                {"id": identifier},
            )
            or []
        )
