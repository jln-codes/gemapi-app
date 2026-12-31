"""Projections de consultation de Carte. Les noms SQL proviennent de ce catalogue fermé."""

from dataclasses import dataclass
from functools import cached_property
from math import isfinite
from typing import Annotated
from uuid import UUID

from fastapi import HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .surveillance import latest_observation
from . import axis_reference
from .database import quote_identifier, read_business_crs
from .heritage import LAND as LAND
from .heritage import DESCRIPTIVE_PARENTS, MANAGEMENT_PARENTS, ancestor_ctes, descendant_ctes_for_selection, descendant_ctes, descendant_families, HeritageTarget
from .heritage import PARENTS, PATRIMONY_ELEMENTS, TREE_EQUIPMENT, direct_children
from .prestation_quantity import readable_quantity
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
        "Cours d’eau", "designation", "designation type_ecoulement direction section valide source", "geom"
    ),
    "systemes": Family(
        "Systèmes d’endiguement",
        "designation",
        "designation classement niveau_protection population_protegee commentaire valid version",
        "geom", path="systemes-endiguement",
        parameter="systeme_id",
    ),
    "digues": Family(
        "Digues", "designation", "designation commentaire cours_eau_id longueur_m",
        "geom", path="digues", parameter="digue_id"
    ),
    "parties_physiques": Family(
        "Parties physiques", "designation",
        "designation type_partie_id date_debut date_fin commentaire valid version",
        "geometry", path="parties-physiques"
    ),
    "structures_constitutives": Family(
        "Structures constitutives", "designation",
        "designation type_structure_id date_debut date_fin commentaire valid version",
        "geometry", path="structures-constitutives"
    ),
    "troncons_virtuels": Family(
        "Tronçons", "designation", "designation digue_id debut_m fin_m", "geom",
        path="troncons-virtuels"
    ),
    "ah": Family("Aménagements hydrauliques", "designation", "designation categorie cours_eau_id", "geom", path="amenagements-hydrauliques"),
    "ah_ouvrage": Family("Ouvrages AH", "designation", "designation ah_id", "geom"),
    "ah_stockage": Family(
        "Zones de stockage AH", "designation", "designation surface_m2 surface_ha surface_km2 ah_id", "geom", path="zones-stockage"
    ),
    "ah_sections": Family(
        "Cours d’eau AH", "designation", "designation ah_id longueur_m commentaire version", "geom_reference"
    ),
    "milieux_naturels": Family("Milieux naturels", "designation", "designation", "geom"),
    "vegetation": Family(
        "Végétation",
        "designation",
        "designation famille_vegetation commentaire date_debut date_fin",
        "geometry",
        path="vegetation",
    ),
    "cheminements": Family(
        "Cheminements",
        "designation",
        "designation type_cheminement_id commentaire date_debut date_fin",
        "geometry",
        path="cheminements",
    ),
    "ouvrages_hydrauliques": Family(
        "Ouvrages hydrauliques", "designation", "designation type_id commentaire valid", "geometry"
    ),
    "ouvrages_particuliers": Family(
        "Ouvrages particuliers",
        "designation",
        "designation type_id commentaire date_debut date_fin valid",
        "geometry",
        path="ouvrages-particuliers",
    ),
    "reseaux_equipements": Family(
        "Réseaux et équipements", "designation",
        "designation nature_id service_id implantation_id commentaire date_debut date_fin valid",
        "geometry", path="reseaux-equipements",
    ),
    "equipements_mesure": Family(
        "Équipements de mesure",
        "designation",
        "designation type_id commentaire valid",
        "geometry",
        path="equipements-mesure",
    ),
    "prestations": Family(
        "Prestations",
        "designation",
        "designation statut_id quantite unite date_debut date_fin description origine_mesures mode_geometrique longueur_m surface_m2",
        "geom",
        "",
        "prestations",
    ),
    "desordres": Family(
        "Désordres",
        "designation",
        "designation type_desordre_id categorie_desordre_id date_debut date_fin commentaire valid version",
        "geometry",
        path="desordres",
        parameter="desordre_id",
    ),
    "observations": Family(
        "Observations",
        "designation",
        "designation date_observation urgence_id commentaire valid",
        "geometry", path="observations",
        parameter="observation_id",
    ),
    "photos": Family(
        "Photographies",
        "designation",
        "designation date_photo commentaire prestation_id observation_id",
        path="photos",
        parameter="photo_id",
    ),
}
REFERENCE_FIELDS = {
    "parties_physiques": [
        ("type_partie_id", "types_partie_physique"),
    ],
    "desordres": [
        ("type_desordre_id", "types_desordre"),
        ("categorie_desordre_id", "categories_desordre"),
    ],
    "observations": [("urgence_id", "urgences")],
    "structures_constitutives": [("type_structure_id", "types_structure")],
    "cheminements": [("type_cheminement_id", "types_cheminement")],
    "reseaux_equipements": [("nature_id", "natures_reseau"), ("service_id", "services_reseau"),
                            ("implantation_id", "implantations_reseau")],
    "equipements_mesure": [("type_id", "types_equipement_mesure")],
    "ouvrages_hydrauliques": [("type_id", "types_ouvrage_hydraulique")],
    "ouvrages_particuliers": [("type_id", "types_ouvrage_particulier")],
}

# Caractéristiques complémentaires de fiche et de tableau, hors chargement des couches.
DETAIL_FIELDS = {
    "ah": "surface_m2 surface_ha surface_km2",
    "parties_physiques": "cote_id",
    "structures_constitutives": "cote_id position_id fonction_id materiau_id",
    "ah_sections": "valid",
    "ouvrages_hydrauliques": "date_debut date_fin",
    "ouvrages_particuliers": "version", "equipements_mesure": "date_debut date_fin version",
    "vegetation": "valid version", "cheminements": "valid version",
    "observations": "suite_apporter_id version", "photos": "valid version",
    "prestations": "surface_ha nombre_points cote_id position_id rive_id type_geometrie capture_le",
}
# Périodes patrimoniales dans les fiches et les Vues.
for family in ("systemes", "digues", "ah", "ah_ouvrage", "ah_stockage", "ah_sections",
               "milieux_naturels", "parties_physiques", "structures_constitutives",
               "ouvrages_hydrauliques", "ouvrages_particuliers", "reseaux_equipements",
               "equipements_mesure", "cheminements", "vegetation"):
    present = FAMILIES[family].fields.split()
    detail = DETAIL_FIELDS.get(family, "").split()
    DETAIL_FIELDS[family] = " ".join(dict.fromkeys([*detail, *(f for f in ("date_debut", "date_fin") if f not in present)]))

# Libellés supplémentaires des fiches détaillées, hors projections des couches.
DETAIL_REFERENCES = {
    "observations": {"suite_apporter_id": "suites_apporter"},
    "parties_physiques": {
        "cote_id": "cotes",
    },
    "structures_constitutives": {
        "cote_id": "cotes", "position_id": "positions",
        "fonction_id": "fonctions_structure", "materiau_id": "materiaux_structure",
    },
}
RELATIVE_LOCATION = ("structures_constitutives", "ouvrages_hydrauliques", "ouvrages_particuliers",
                     "reseaux_equipements", "equipements_mesure", "cheminements", "vegetation", "desordres", "prestations")
for family in RELATIVE_LOCATION:
    references = DETAIL_REFERENCES.setdefault(family, {})
    references.update(cote_id="cotes", position_id="positions")
    if family == "prestations":
        references["rive_id"] = "rives"
    details = DETAIL_FIELDS.get(family, "").split()
    DETAIL_FIELDS[family] = " ".join(dict.fromkeys([*details, *references]))

def display_name(family, alias):
    """Libellé de lecture, distinct de la désignation personnelle enregistrée."""
    field = FAMILIES[family].label
    personal = f"nullif(btrim({alias}.{field}), '')"
    if family == "ah_sections":
        fallback = f"concat('Section ',left({alias}.id::text,8))"
    elif family == "photos":
        fallback = f"concat('Photographie ',left({alias}.id::text,8))"
    elif family == "troncons_virtuels":
        bounds = [f"replace(to_char(round({alias}.{column}::numeric),'FM999,999,999,999,990'),',',chr(8239))"
                  for column in ("debut_m", "fin_m")]
        fallback = f"concat({bounds[0]},' – ',{bounds[1]},' m')"
    else:
        fallback = "'" + FAMILIES[family].title.replace("'", "''") + "'"
    return f"coalesce({personal},{fallback})"


LAYERS = {key for key, spec in FAMILIES.items() if spec.geom}
MAX_PRINT_FEATURES = 10000
MAX_PRINT_VERTICES = 1_000_000
INITIAL = ("systemes", "ah", "cours_eau", "digues", "parties_physiques", "ah_ouvrage", "ah_stockage", "milieux_naturels")

LINKS = [
    ("prestations__ah", "prestation_id", "prestations", "ah_id", "ah"),
    ("prestations__milieux_naturels", "prestation_id", "prestations", "milieu_naturel_id", "milieux_naturels"),
]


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
        # Le référentiel hydrographique et ses compteurs restent entiers.
        # Les cours d'eau exclus sont pris en compte pour leurs descendants métier.
        if not excluded or family in ("communes", "cours_eau"):
            return "TRUE"

        def matches(key, expression):
            param = "scope_" + key
            args[param] = excluded[key]
            return f"{expression}=ANY(%({param})s)"

        def excluded_ancestors(key, alias):
            terms = []
            for fk, parent in MANAGEMENT_PARENTS[key].items():
                if excluded.get(parent):
                    terms.append(matches(parent, f"{alias}.{fk}"))
                nested = "scope_" + parent
                paths = excluded_ancestors(parent, nested)
                if paths:
                    terms.append(f"EXISTS (SELECT FROM {db.schema}.{parent} {nested} WHERE "
                                 f"{nested}.id={alias}.{fk} AND ({' OR '.join(paths)}))")
            return terms

        terms = [matches(family,f"{alias}.id")] if excluded.get(family) else []
        if family in ACTIVITY_FAMILIES:
            terms.extend(excluded_ancestors(family, alias))
        return "(" + " OR ".join(terms) + ") IS NOT TRUE" if terms else "TRUE"


def fail(status, detail):
    raise HTTPException(status, detail, headers={"Cache-Control": "private, no-store"})


def geometry_origin(family, measure_source, located):
    if not located:
        return "aucune"
    if family == "prestations" and measure_source == "ASSOCIATIONS":
        return "associée"
    if family == "observations" and measure_source == "propre":
        return "propre"
    if family in ("observations", "photos") or (family == "prestations" and measure_source != "PROPRE"):
        return "rattachement"
    if family == "troncons_virtuels":
        return "calculée"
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
        if family == "troncons_virtuels":
            return f"{self.schema}.troncons_virtuels_carte"
        if family in ("prestations", "desordres"):
            return f"{self.schema}." + {"prestations":"prestations_effectives", "desordres":"desordres_effectifs"}[family]
        return f"{self.schema}.{FAMILIES[family].view or family}"

    def ah_with_surfaces(self):
        return f"""(SELECT h.*, a.surface_m2, a.surface_m2 / 10000.0 AS surface_ha,
            a.surface_m2 / 1000000.0 AS surface_km2
            FROM {self.source("ah")} h
            CROSS JOIN LATERAL (
                SELECT coalesce(sum(s.surface_m2), 0.0) AS surface_m2
                FROM {self.source("ah_stockage")} s WHERE s.ah_id=h.id
            ) a)"""

    def rows(self, query, args=None):
        with self.db.cursor(row_factory=dict_row) as cur:
            cur.execute(query, args)
            rows = cur.fetchall()
        if rows and "quantite" in rows[0]:
            for row in rows:
                row["quantite"] = readable_quantity(row["quantite"])
        return rows

    def location(self, family):
        if family == "prestations":
            return "CASE WHEN t.mode_geometrique='PROPRE' THEN 'propre' WHEN t.mode_geometrique='ASSOCIATIONS' THEN 'associée' ELSE 'rattachement' END"
        if family == "desordres":
            return "CASE WHEN t.geometry_propre IS NULL THEN 'rattachement' ELSE 'propre' END"
        return "'calculée'" if family == "troncons_virtuels" else "'propre'"

    def observation_location(self, family):
        """Le support de l’observation ou la capture de prestation fournit la géométrie indirecte."""
        observation = "t" if family == "observations" else "observation"
        parts = []
        for fk, key in PARENTS["observations"].items():
            column = FAMILIES[key].geom
            parts.append(
                f"SELECT '{key}' AS famille, obj.id,coalesce({observation}.geometry,obj.{column}) AS geom FROM {self.source(key)} obj "
                f"WHERE obj.id={observation}.{fk}"
            )
        joins = ""
        if family == "photos":
            joins = f"LEFT JOIN {self.schema}.observations observation ON observation.id=t.observation_id "
            parts.append(f"SELECT 'prestations', p.id, p.geom FROM {self.source("prestations")} p WHERE p.id=t.prestation_id")
        return joins + " LEFT JOIN LATERAL (" + " UNION ALL ".join(parts) + ") cible ON true"

    def territorial_match(self, family, *, include_parent=False):
        column = FAMILIES[family].geom
        shapes = []
        if family in ("observations", "photos"):
            join = self.observation_location(family)
            # Une ligne de départ permet de conserver les références corrélées au sujet.
            shapes = [f"SELECT cible.geom FROM (VALUES (1)) anchor(n) {join}"]
        elif family in ("systemes", "ah"):
            # Garder le critère territorial des composantes. Une racine isolée
            # devient localisable par sa propre emprise si elle en dispose.
            children = self.children_sql(family, "t.id")
            shapes = [f"SELECT geom FROM ({children}) children",
                      f"SELECT t.{column} AS geom WHERE NOT EXISTS ({children})"]
        elif column:
            shapes = [f"SELECT t.{column} AS geom"]
        if not shapes:
            return "FALSE"
        return (
            f"EXISTS (SELECT FROM {self.schema}.communes c WHERE c.insee=ANY(%(communes)s) AND "
            "EXISTS (SELECT FROM ("
            + " UNION ALL ".join(shapes)
            + ") geo WHERE ST_Intersects(c.geom,geo.geom)))"
        )

    def spatial_candidates(self, family, envelope):
        """Présélection indexée avant résolution des héritages. Le filtre exact reste appliqué."""
        native = f"{self.schema}.{family}"
        geometry = FAMILIES[family].geom
        branches = [f"SELECT id FROM {native} WHERE ST_Intersects({geometry}, {envelope})"]
        mode = "t.geometry IS NULL" if family == "desordres" else "t.mode_geometrique='PARENT'"
        for fk, parent in PARENTS[family].items():
            column = FAMILIES[parent].geom
            branches.append(f"SELECT t.id FROM {self.schema}.{parent} p JOIN {native} t ON t.{fk}=p.id "
                            f"WHERE {mode} AND ST_Intersects(p.{column}, {envelope})")
        if family == "prestations":
            from .composition import TARGET_KEYS
            for target, fk in TARGET_KEYS.items():
                candidates = (self.spatial_candidates(target, envelope) if target == "desordres" else
                              f"SELECT id FROM {self.schema}.{target} WHERE ST_Intersects(geometry, {envelope})")
                branches.append(f"SELECT p.id FROM ({candidates}) c JOIN {self.schema}.prestations_objets l ON l.{fk}=c.id "
                                f"JOIN {native} p ON p.id=l.prestation_id WHERE l.contribue_emprise AND p.mode_geometrique='ASSOCIATIONS'")
        return " UNION ".join(branches)

    def filters(self, family, bbox, communes, archives, *, include_parent=False):
        spec = FAMILIES[family]
        predicates, args = [], {}
        if family == "desordres" and not archives:
            predicates.append("t.date_fin IS NULL")
        if bbox:
            envelope = f"ST_Transform(ST_MakeEnvelope(%(w)s,%(s)s,%(e)s,%(n)s,4326),{self.crs.srid})"
            if family in ("desordres", "prestations"):
                predicates.append(f"t.id IN ({self.spatial_candidates(family, envelope)})")
            predicates.append(f"ST_Intersects(t.{spec.geom}, {envelope})")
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
        columns.append(f"{display_name(family, 't')} AS libelle")
        joins = ""
        if family == "desordres":
            joins = latest_observation(self.schema, "t")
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
        if scope and family != "cours_eau":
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
            features.append(
                {
                    "type": "Feature",
                    "id": identifier,
                    "geometry": geometry,
                    "properties": {
                        **row,
                        "famille": family,
                        "fiche": {"famille": family, "id": identifier},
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
        if family in MANAGEMENT_PARENTS or family in {"communes", "contour_administratif", "bassin_hydrographique"}:
            labels.extend(["t.cree_par", "t.cree_le", "t.modifie_par", "t.date_modification"])
        if family == "desordres":
            labels.append("""CASE WHEN obs.id IS NOT NULL THEN jsonb_build_object(
                'id',obs.id,'date_observation',obs.date_observation,'designation',obs.designation,
                'urgence',u.libelle) END AS derniere_observation""")
        if family == "photos":
            labels.append("t.storage_key IS NOT NULL AS reference_fichier")
        if labels:
            fields += ", " + ", ".join(labels)
        geo = f"ST_AsGeoJSON(ST_Transform(t.{spec.geom},4326),15)::json" if spec.geom else "NULL"
        metric = family != "troncons_virtuels" and spec.geom and "digue_id" in PARENTS.get(family, {})
        if metric:
            joins += f" LEFT JOIN {self.schema}.digues axe ON axe.id=t.digue_id"
            fields += ", " + axis_reference.projected_positions("axe.geom", f"t.{spec.geom}", self.crs.srid) + " AS reperage_metrique"
        if family in ("observations", "photos"):
            joins += " " + self.observation_location(family)
            geo = "ST_AsGeoJSON(ST_Transform(cible.geom,4326),15)::json"
            fields += ", cible.famille AS famille_cible, cible.id AS id_cible"
            if family == "observations":
                fields += ", ST_AsGeoJSON(ST_Transform(t.geometry,4326),15)::json AS geometry_propre"
        if family in ("desordres", "prestations"):
            fields += ", ST_AsGeoJSON(ST_Transform(t.geometry_propre,4326),15)::json AS geometry_propre"
        if family in ("systemes", "digues", "ah"):
            fields += f", EXISTS ({self.children_sql(family, 't.id')}) AS descendants_localisables"
        if family in PATRIMONY_ELEMENTS:
            targets = []
            for fk, target in PARENTS[family].items():
                targets.append(
                    f"SELECT '{target}' AS famille, p.id, {display_name(target, 'p')} AS libelle "
                    f"FROM {self.source(target)} p WHERE p.id=t.{fk}"
                )
            joins += " LEFT JOIN LATERAL (" + " UNION ALL ".join(targets) + ") parent ON true"
            fields += ", to_jsonb(parent) AS parent"
        source = self.ah_with_surfaces() if family == "ah" else self.source(family)
        rows = self.rows(
            f"SELECT t.id,{fields},{geo} AS geometry FROM {source} t {joins} WHERE t.id=%s",
            (identifier,),
        )
        if not rows:
            fail(404, "Objet introuvable.")
        row = rows[0]
        geometry = row.pop("geometry")
        parent = row.pop("parent", None)
        last_observation = row.pop("derniere_observation", None)
        descendants_localisables = row.pop("descendants_localisables", False)
        localisable = geometry is not None or descendants_localisables
        from . import photo_records

        photos = {"photos": photo_records.children(self, family, identifier)} if family in photo_records.PARENT_COLUMNS else {}
        positions = row.pop("reperage_metrique", None)
        own_geometry = row.pop("geometry_propre", None)
        origin = geometry_origin(family, ("propre" if own_geometry is not None else None) if family == "observations" else row.get("mode_geometrique"), geometry is not None)
        if family == "desordres" and own_geometry is None:
            origin = "rattachement"
        return {
            "famille": family,
            "id": row.pop("id"),
            "libelle": row.pop("libelle"),
            "champs": row,
            **photos,
            **({"derniere_observation": last_observation} if family == "desordres" else {}),
            "geometry": geometry,
            **({"geometry_propre": own_geometry} if family in ("observations", "desordres", "prestations") else {}),
            "localisable": localisable,
            "origine": origin,
            "srid": self.crs.srid,
            **({"reperage_metrique": positions} if positions else {}),
            **({"parent": parent} if family in PATRIMONY_ELEMENTS else {}),
        }

    def management_path(self, family, identifier):
        """Une lecture groupée des ancêtres de gestion, dans l'ordre du graphe."""
        if not MANAGEMENT_PARENTS.get(family):
            return []
        ctes, reached = ancestor_ctes(
            self, family, f"SELECT id AS subject_id,id FROM {self.schema}.{family} WHERE id=%(id)s"
        )
        branches = [
            f"SELECT {rank} AS rang,'{key}' AS famille,t.id,{display_name(key, 't')} AS libelle "
            f"FROM ancestor_{key} a JOIN {self.source(key)} t USING(id)"
            for rank, key in enumerate(MANAGEMENT_PARENTS) if key in reached and key != family
        ]
        return self.rows(
            f"WITH {', '.join(ctes)} SELECT famille,id,libelle FROM ({' UNION ALL '.join(branches)}) path ORDER BY rang",
            {"id": identifier},
        )

    def followup_jobs(self, family):
        """Même périmètre pour la liste et les photos, avant pagination.

        Seul le principal traverse la filiation. Les associations au sujet
        lui-même complètent le périmètre, celles à ses descendants le décrivent.
        """
        from .composition import TARGET_KEYS

        descendants = set(descendant_families(family))
        ctes = descendant_ctes_for_selection(self, family, "id=%(id)s", ("prestations", "desordres"), prefix="branch")
        selected = "SELECT id FROM branch_prestations"
        if family in TARGET_KEYS:
            selected += (f" UNION SELECT prestation_id FROM {self.schema}.prestations_objets"
                         f" WHERE {TARGET_KEYS[family]}=%(id)s")
        ctes.append(f"selected_jobs AS ({selected})")
        parents = MANAGEMENT_PARENTS["prestations"]
        def identity(target):
            return f"jsonb_build_object('famille','{target}','id',o.id,'libelle',{display_name(target, 'o')})"

        # Le principal peut être extérieur à la branche (association explicite).
        principal = " UNION ALL ".join(
            f"SELECT p.id, {identity(target)} AS object FROM selected_jobs s "
            f"JOIN {self.schema}.prestations p ON p.id=s.id JOIN {self.schema}.{target} o ON o.id=p.{fk}"
            for fk, target in parents.items()
        )
        ctes.append(f"principals AS ({principal})")
        targets = " UNION ALL ".join(
            f"SELECT DISTINCT s.id, {identity(target)} AS object FROM selected_jobs s "
            f"JOIN {self.schema}.prestations_objets l ON l.prestation_id=s.id "
            f"JOIN branch_{target} b ON b.id=l.{fk} JOIN {self.schema}.{target} o ON o.id=b.id"
            for target, fk in TARGET_KEYS.items() if target in descendants and target != family
        )
        if targets:
            ctes.append(f"targets AS ({targets})")
        links = ("(SELECT jsonb_agg(object ORDER BY object->>'famille',object->>'libelle',object->>'id') "
                 "FROM targets WHERE id=s.id)") if targets else "NULL"
        direct = f"p.object->>'famille'='{family}' AND p.object->>'id'=%(id)s::uuid::text"
        return f"""WITH {', '.join(ctes)}
            SELECT s.id, CASE WHEN {direct} THEN 'Enfant direct'
                WHEN s.id IN (SELECT id FROM branch_prestations) THEN 'Rattachement indirect'
                ELSE 'Association explicite' END AS nature,
                jsonb_build_object('principal',CASE WHEN NOT ({direct}) THEN p.object END,
                                   'cibles',coalesce({links},'[]'::jsonb)) AS contexte
            FROM selected_jobs s LEFT JOIN principals p USING(id)"""

    def relations(self, family, identifier, offset, limit, chronological=False):
        parts = []
        scoped = chronological and family in MANAGEMENT_PARENTS and family not in (
            "observations", "photos", "prestations", "troncons_virtuels")

        def add(target, join, predicate, nature):
            order = "NULL::date"
            # Projection de lecture uniquement. Le paquet terrain ne demande pas la chronologie.
            summary = "NULL::jsonb"
            if chronological and target in ("observations", "prestations", "desordres"):
                if target == "observations":
                    order = "t.date_observation"
                    join += f" LEFT JOIN {self.schema}.urgences u ON u.id=t.urgence_id"
                    fields = "'date_observation',t.date_observation,'urgence',u.libelle"
                else:
                    order = "coalesce(t.date_debut,t.date_fin)"
                    fields = "'date_debut',t.date_debut,'date_fin',t.date_fin"
                    if target == "prestations":
                        join += f" LEFT JOIN {self.schema}.statuts_prestations st ON st.id=t.statut_id"
                        fields += ",'statut',st.libelle"
                        if scoped:
                            order = "t.date_debut"
                            fields += ",'contexte',jobs.contexte"
                    else:
                        join += " " + latest_observation(self.schema, "t")
                        fields += """,'urgence_recente',CASE WHEN obs.id IS NULL THEN 'Sans observation'
                                      ELSE coalesce(u.libelle,'Non renseignée') END"""
                summary = f"jsonb_build_object('designation',t.designation,{fields})"
            if target == "photos":
                order = (f"coalesce(t.date_photo, (SELECT date_observation FROM {self.schema}.observations WHERE id=t.observation_id),"
                         f" (SELECT date_fin FROM {self.schema}.prestations WHERE id=t.prestation_id))")
            role_sql = "jobs.nature" if nature is None else f"'{nature}'"
            parts.append(
                f"SELECT '{target}' AS famille,t.id,{display_name(target, 't')} AS libelle, {order} AS ordre, {summary} AS suivi, {role_sql} AS nature FROM {self.source(target)} t {join} WHERE {predicate}"
            )

        for child, parents in PARENTS.items():
            for fk, parent in parents.items():
                role = None
                if fk in DESCRIPTIVE_PARENTS.get(child, {}):
                    role = "Référence hydrographique"
                elif child == "troncons_virtuels":
                    role = "Découpage analytique"
                if family == parent and not (scoped and child == "prestations"):
                    add(child, "", f"t.{fk}=%(id)s", role or "Enfant direct")
                if family == child:
                    add(parent, f"JOIN {self.schema}.{child} link ON link.{fk}=t.id", "link.id=%(id)s", role or "Parent direct")
        # Les relations indirectes de gestion suivent les FK complètes du modèle.
        # Le pivot des associations métier est consulté séparément dans les fiches.
        indirect_roots = ("ah", "milieux_naturels")
        if scoped:
            add("prestations", f"JOIN ({self.followup_jobs(family)}) jobs ON jobs.id=t.id", "true", None)
        elif family in indirect_roots:
            ctes = descendant_ctes_for_selection(self, family, "id=%(id)s", ("prestations",), prefix="relation")
            predicate = f"t.id IN (WITH {', '.join(ctes)} SELECT id FROM relation_prestations)"
            if family == "milieux_naturels":
                predicate += " AND t.milieu_naturel_id IS DISTINCT FROM %(id)s"
            add("prestations", "", predicate, "Rattachement indirect")
        elif family == "prestations":
            ctes, reached = ancestor_ctes(self, family,
                f"SELECT id AS subject_id,id FROM {self.schema}.prestations WHERE id=%(id)s")
            for target in indirect_roots:
                if target not in reached:
                    continue
                predicate = f"t.id IN (WITH {', '.join(ctes)} SELECT id FROM ancestor_{target})"
                if target == "milieux_naturels":
                    predicate += (f" AND NOT EXISTS (SELECT FROM {self.schema}.prestations p WHERE p.id=%(id)s "
                                  "AND p.milieu_naturel_id=t.id)")
                add(target, "", predicate, "Rattachement indirect")
        if not parts:
            return {"items": [], "suite": None}
        order = "CASE WHEN famille='observations' AND bool_or(nature='Enfant direct') THEN 0 ELSE 1 END," if chronological else ""
        rows = self.rows(
            "SELECT famille,id,libelle,array_agg(DISTINCT nature ORDER BY nature) AS liens"
            + (",suivi" if chronological else "") + " FROM ("
            + " UNION ALL ".join(parts)
            + f") links GROUP BY famille,id,libelle,ordre,suivi ORDER BY {order}famille,ordre DESC NULLS LAST,id OFFSET %(offset)s LIMIT %(limit)s",
            {"id": identifier, "offset": offset, "limit": limit + 1},
        )
        return {"items": rows[:limit], "suite": offset + limit if len(rows) > limit else None,
                **({"chemin": self.management_path(family, identifier)} if offset == 0 else {})}

    def proximity_join(self, family, origin_sql):
        """Mesurer la géométrie effective dans le SCR métrique de l’instance."""
        column = FAMILIES[family].geom
        if family in ("observations", "photos"):
            shapes = f"SELECT cible.geom FROM (VALUES (1)) anchor(n) {self.observation_location(family)}"
        elif not column:
            shapes = "SELECT NULL::geometry AS geom WHERE false"
        else:
            shapes = f"SELECT t.{column} AS geom"
            if family in ("systemes", "ah"):
                descendants = set(descendant_families(family)) & TREE_FAMILIES - {family}
                ctes = descendant_ctes_for_selection(self, family, "id=t.id", descendants, prefix="nearby")
                branches = [
                    f"SELECT child.{FAMILIES[key].geom} AS geom FROM nearby_{key} n "
                    f"JOIN {self.source(key)} child ON child.id=n.id"
                    for key in sorted(descendants) if FAMILIES[key].geom
                ]
                shapes += (f" UNION ALL SELECT geom FROM (WITH {', '.join(ctes)} "
                           + " UNION ALL ".join(branches) + f") parts WHERE t.{column} IS NULL")
        return (f" CROSS JOIN (SELECT ST_Transform(ST_SetSRID(ST_MakePoint({origin_sql}),4326),{self.crs.srid}) AS geom) origin"
                " JOIN LATERAL (SELECT min(ST_Distance(shapes.geom,origin.geom)) AS distance_m "
                f"FROM ({shapes}) shapes WHERE ST_DWithin(shapes.geom,origin.geom,{{radius}})) near "
                "ON near.distance_m IS NOT NULL")

    def search(self, families, q, communes, archives, offset, limit, proximity=None):
        parts = []
        args = {"q": q, "limit": limit + 1, "offset": offset}
        if proximity:
            args.update(zip(("longitude", "latitude", "radius"), proximity))
        distance = ", near.distance_m" if proximity else ""
        order = "distance_m," if proximity else ""
        for family in families:
            where, params = self.filters(family, None, communes, archives, include_parent=True)
            args.update(params)
            terms = [f"strpos(lower({display_name(family, 't')}),lower(%(q)s))>0", "t.id::text=%(q)s"]
            if family == "communes":
                terms.append("t.insee=%(q)s")
            where.append("(" + " OR ".join(terms) + ")")
            near = self.proximity_join(family, "%(longitude)s,%(latitude)s").format(radius="%(radius)s") if proximity else ""
            parts.append(f"SELECT '{family}' AS famille,t.id,{display_name(family, 't')} AS libelle{distance} "
                         f"FROM {self.source(family)} t{near} WHERE {' AND '.join(where)}")
        rows = self.rows(
            "SELECT * FROM ("
            + " UNION ALL ".join(parts)
            + f") found ORDER BY {order}libelle,famille,id OFFSET %(offset)s LIMIT %(limit)s",
            args,
        )
        return {"items": rows[:limit], "suite": offset + limit if len(rows) > limit else None}

    def hierarchy(self):
        # Un seul aller-retour, projections bornées. Ne jamais afficher un arbre amputé.
        branches = {
            "systemes": (),
            "digues": ("systeme_endiguement_id", "cours_eau_id"),
            "troncons_virtuels": ("digue_id",),
            "ah": ("cours_eau_id",),
            "ah_stockage": ("ah_id",),
            "ah_ouvrage": ("ah_id",),
            "ah_sections": ("ah_id",),
            "cours_eau": (),
            "milieux_naturels": (),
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
                    f"{display_name(key, 't')} AS libelle",
                    *([f"t.{FAMILIES[key].geom} IS NOT NULL AS localisable"] if FAMILIES[key].geom else []),
                    *(f"t.{col}" for col in parents),
                    *(["t.debut_m", "t.fin_m"] if key == "troncons_virtuels" else []),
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
            ("digues", "troncons_virtuels", "digue_id", "troncons_virtuels"),
            ("cours_eau", "digues", "cours_eau_id", "digues"),
            ("cours_eau", "ah", "cours_eau_id", "ah"),
            ("ah", "ah_stockage", "ah_id", "zones_stockage"),
            ("ah", "ah_ouvrage", "ah_id", "ouvrages"),
            ("ah", "ah_sections", "ah_id", "sections"),
        ]:
            attach(parent, child, fk, slot)
        for child in (*PATRIMONY_ELEMENTS, *TREE_EQUIPMENT):
            for fk, parent in PARENTS[child].items():
                attach(parent, child, fk, child)
        for family, slots in (("systemes", ("digues",)),
                              ("ah", ("ouvrages", "zones_stockage", "sections"))):
            for row in groups[family]:
                row["localisable"] = row.get("localisable", False) or any(child["localisable"] for slot in slots for child in row[slot])
        return {
            "equipements_sans_parent": {
                key: [row for row in groups[key] if not any(row[fk] for fk in PARENTS[key])]
                for key in TREE_EQUIPMENT
            },
            "systemes": groups["systemes"],
            "amenagements_hydrauliques": groups["ah"],
            "milieux_naturels": groups["milieux_naturels"],
            "cours_eau": groups["cours_eau"],
        }

    def children_sql(self, family, identifier_sql):
        # La collection de géométries conserve son périmètre historique
        # d'enfants directs, distinct du périmètre de gestion des statistiques.
        return " UNION ALL ".join(
            f"SELECT '{key}' AS famille, child.id, child.{FAMILIES[key].geom} AS geom "
            f"FROM {self.source(key)} child WHERE child.{fk}={identifier_sql} AND child.{FAMILIES[key].geom} IS NOT NULL"
            for key, fk in direct_children(family) if key in TREE_FAMILIES and FAMILIES[key].geom
        )

    def print_roots(self, family):
        """Les deux familles structurantes actives sont les seules cartes autonomes."""
        if family not in ("systemes", "ah"):
            fail(404, "Famille de carte non admissible.")
        rows = self.rows(
            f"SELECT id,{display_name(family, 't')} AS libelle FROM {self.source(family)} t "
            "WHERE date_fin IS NULL ORDER BY libelle,id LIMIT %s", (MAX_PRINT_FEATURES+1,)
        )
        if len(rows) > MAX_PRINT_FEATURES:
            fail(413, "Trop de patrimoines actifs pour le sélecteur cartographique.")
        return rows

    def print_scope(self, family, identifier):
        if family not in ("systemes", "ah"):
            fail(404, "Famille de carte non admissible.")
        root = self.rows(
            f"SELECT id,{display_name(family, 't')} AS libelle FROM {self.source(family)} t "
            "WHERE id=%s AND date_fin IS NULL", (identifier,)
        )
        if not root:
            fail(404, "Patrimoine actif introuvable.")
        prohibited = {"troncons_virtuels", "prestations", "observations", "photos"}
        families = [key for key in descendant_families(family)
                    if key in LAYERS and key not in prohibited]
        args = {}
        ctes = descendant_ctes(self, HeritageTarget(famille=family, id=identifier), args, families)
        selects = []
        for key in families:
            geom = FAMILIES[key].geom
            joins = latest_observation(self.schema, "t") if key == "desordres" else ""
            urgency = ("obs.id AS derniere_observation_id,obs.urgence_id AS dernier_niveau_urgence_id"
                       if key == "desordres" else
                       "NULL::uuid AS derniere_observation_id,NULL::text AS dernier_niveau_urgence_id")
            selects.append(f"""SELECT '{key}' AS famille,t.id,{display_name(key, 't')} AS libelle,
                t.{geom} AS geom,{self.location(key)} AS origine,{urgency}
                FROM heritage_{key} h JOIN {self.source(key)} t USING(id) {joins}
                WHERE t.date_fin IS NULL AND t.{geom} IS NOT NULL AND NOT ST_IsEmpty(t.{geom})""")
        # Borner les ressources avant la sérialisation, sans restituer de carte partielle.
        ctes.append("selected AS (" + " UNION ALL ".join(selects) + ")")
        ctes.append("tally AS (SELECT count(*) AS effectif,coalesce(sum(ST_NPoints(geom)),0) AS sommets FROM selected)")
        rows = self.rows(f"""WITH {', '.join(ctes)}
            SELECT tally.effectif,tally.sommets,s.famille,s.id,s.libelle,s.origine,
                s.derniere_observation_id,s.dernier_niveau_urgence_id,
                ST_AsGeoJSON(ST_Transform(s.geom,4326))::json AS geometry
            FROM tally LEFT JOIN selected s ON tally.effectif<={MAX_PRINT_FEATURES} AND tally.sommets<={MAX_PRINT_VERTICES}
            ORDER BY s.famille,s.id""", args)
        if rows[0]["effectif"] > MAX_PRINT_FEATURES or rows[0]["sommets"] > MAX_PRINT_VERTICES:
            fail(413, "Le patrimoine dépasse les limites de la cartographie (10 000 objets ou 1 million de sommets).")
        if not rows[0]["effectif"]:
            fail(422, "Ce patrimoine actif ne possède aucune géométrie cartographiable.")
        features = []
        for row in rows:
            features.append({"type": "Feature", "id": row["id"], "geometry": row["geometry"],
                "properties": {name: row[name] for name in ("famille", "libelle", "origine",
                                  "derniere_observation_id", "dernier_niveau_urgence_id")}})
        return {"type": "FeatureCollection", "features": features, "patrimoine": root[0],
                "familles": {key: FAMILIES[key].title for key in families}}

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
        # Choisir la première emprise territoriale lisible et renseignée pour ce compte.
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
        if family in ("systemes", "ah"):
            rows = [f"SELECT geom FROM {self.source(family)} WHERE id=%(id)s",
                    f"SELECT geom FROM ({self.children_sql(family, '%(id)s')}) children"]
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
