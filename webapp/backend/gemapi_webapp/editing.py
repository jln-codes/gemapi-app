"""Contrats de saisie v0.8.0. Seuls les champs énumérés sont accessibles à l'écriture."""

import math

from psycopg.types.json import Jsonb

from .axis_reference import geometry_signature
from .base_reads import label
from .map_reads import FAMILIES, PARENTS, PATRIMONY_ELEMENTS, fail

FIELDS = {
    "systemes": "libelle designation commentaire classement population_protegee niveau_protection valid",
    "digues": "nom identifiant_externe commentaire",
    "digues_reperes": "rive debut_fraction fin_fraction",
    "troncons": "type_troncon_id designation commentaire valid date_debut date_fin type_rive_id typologie_troncon_id source_id cote_id position_id fonction_id fonction_haut_id fonction_bas_id nature_id nature_haut_id nature_bas_id materiau_id materiau_haut_id materiau_bas_id num_couche geometry geometry_reperage",
    "cours_eau": "nom type_ecoulement direction source geom",
    "ah": "nom",
    "ah_ouvrage": "nom geom",
    "ah_stockage": "nom categorie surface_ha geom",
    "ah_sections": "debut_fraction fin_fraction commentaire",
    "sites_terrestres": "nom geom",
    "mobilier": "designation type_id commentaire date_debut date_fin valid geometry",
    "vegetation": "designation famille_vegetation commentaire date_debut date_fin valid geometry",
    "cheminements": "designation type_cheminement_id commentaire date_debut date_fin valid geometry",
    "ouvrages_particuliers": "designation type_id commentaire date_debut date_fin valid geometry",
    "equipements_mesure": "designation type_id commentaire date_debut date_fin cote_id position_id source_id dimension_horizontale dimension_verticale valid geometry",
    "ouvrages_hydrauliques": "designation type_id commentaire date_debut date_fin longueur largeur_max hauteur annee_construction valid geometry",
    "prestations": "intitule description type_prestation_id statut_id prestataire_id technicien_id date_debut date_fin quantite unite position rive photo_1_commentaire photo_2_commentaire geom",
    "desordres": "designation commentaire type_desordre_id categorie_desordre_id lieu_dit cote_id position_id source_id date_debut date_fin valid geometry",
    "observations": "designation date_observation observateur urgence_id evolution suite suite_apporter_id nombre_desordres valid",
    "photos": "designation date_photo photographe commentaire valid",
}
GEOMETRY = {"geom", "geometry", "geometry_reperage"}
GEOMETRY_TYPES = ("Point", "LineString", "Polygon", "MultiPoint", "MultiLineString", "MultiPolygon")
FIXED_TYPES = {
    "sites_terrestres": "MultiPolygon",
    "cours_eau": "MultiLineString",
    "ah_ouvrage": "LineString",
    "ah_stockage": "Polygon",
}
OBJECT_LINKS = {
    "cheminement_id": "cheminements",
    "autre_ouvrage_hydraulique_id": "ouvrages_hydrauliques",
    "ouvrage_particulier_id": "ouvrages_particuliers",
    "equipement_mesure_id": "equipements_mesure",
    "berge_id": "troncons",
    "digue_id": "digues",
}
ENUMS = {
    ("prestations", "rive"): ["Gauche", "Droite", "Les deux", "Indéfinie"],
    ("prestations", "position"): [
        "Berge",
        "Talus côté rivière / stockage",
        "Crête",
        "Talus côté terre",
        "Indéfini",
    ],
    ("digues_reperes", "rive"): ["G", "D"],
}


def fields(key):
    if key not in FIELDS:
        fail(404, "Famille absente du contrat de saisie.")
    return [*FIELDS[key].split(), *PARENTS.get(key, {})]


def path(key):
    return "/api/" + (FAMILIES[key].path or key.replace("_", "-"))


def capabilities(db):
    rows = db.rows(
        """
        SELECT relname, has_table_privilege(c.oid,'INSERT') AS creation,
               has_table_privilege(c.oid,'UPDATE') AS edition,
               has_table_privilege(c.oid,'DELETE') AS suppression
        FROM pg_class c WHERE c.relnamespace=%s::regnamespace AND relname=ANY(%s)
    """,
        (db.schema, list(FIELDS)),
    )
    result = {r["relname"]: dict(r, path=path(r["relname"])) for r in rows}
    # Le modèle exige le couple digue/repère dans une transaction.
    result["digues"]["creation"] &= result["digues_reperes"]["creation"]
    result["digues_reperes"]["creation"] = False
    for key, r in result.items():
        r["suppression"] &= key in ("prestations", "digues", "photos")
        if key == "digues":
            r["suppression"] &= db.rows(
                "SELECT has_table_privilege(%s,'DELETE') AS ok", (db.schema + ".digues_reperes",)
            )[0]["ok"]
    return result


def describe(db, key):
    names = fields(key)
    rows = db.rows(
        """
        SELECT a.attname AS name, t.typname AS type, a.attnotnull AND NOT a.atthasdef AS required,
               dest.relname AS reference
        FROM pg_attribute a JOIN pg_type t ON t.oid=a.atttypid
        LEFT JOIN pg_constraint f ON f.conrelid=a.attrelid AND f.contype='f' AND f.conkey=ARRAY[a.attnum]
        LEFT JOIN pg_class dest ON dest.oid=f.confrelid
        WHERE a.attrelid=%s::regclass AND a.attname=ANY(%s)
    """,
        (db.schema + "." + key, names),
    )
    by_name = {r["name"]: r for r in rows}
    result = []
    for name in names:
        field = by_name[name]
        field["label"] = FAMILIES[field["reference"]].title if field["reference"] in FAMILIES else label(name)
        if key in (*PATRIMONY_ELEMENTS, "desordres", "observations", "prestations") and name in PARENTS[key]:
            field["parent_unique"] = True
        if name in GEOMETRY:
            field["types"] = (
                ["LineString"]
                if name == "geometry_reperage"
                else ([FIXED_TYPES[key]] if key in FIXED_TYPES else GEOMETRY_TYPES)
            )
        if (key, name) in ENUMS:
            field["choices"] = ENUMS[key, name]
        result.append(field)
    return result


def options(db, key, field, query, offset, selected, *, descriptor=None):
    ref = next((c["reference"] for c in (descriptor if descriptor is not None else describe(db, key)) if c["name"] == field), None)
    if key == "ouvrages_hydrauliques" and field.startswith("lien_"):
        ref = OBJECT_LINKS.get(field[5:])
    if not ref:
        fail(404, "Sélecteur inconnu.")
    # Références validées par le DDL installé, sans accepter de table cliente.
    from .database import quote_identifier

    source = db.schema + "." + quote_identifier(ref)
    if ref in FAMILIES:
        spec = FAMILIES[ref]
        source = db.source(ref)
        title = "t." + spec.label
    elif ref in ("techniciens", "prestataires"):
        title = "t.nom"
    else:
        title = "coalesce(to_jsonb(t)->>'libelle', to_jsonb(t)->>'designation', t.id::text)"
    constraint = (
        "AND t.type_troncon_id='BERGE'" if key == "ouvrages_hydrauliques" and field == "lien_berge_id" else ""
    )
    projection = ""
    reference_join = ""
    if descriptor is not None:
        reference_join = f"JOIN {db.schema}.{quote_identifier(ref)} original ON original.id=t.id"
        projection = ", encode(sha256(record_send(original)), 'hex') AS revision"
    return db.rows(
        f"""SELECT t.id::text AS id, coalesce({title},t.id::text) AS label {projection}
        FROM {source} t {reference_join} WHERE (%s::text IS NULL OR t.id::text=%s)
        AND (strpos(lower(coalesce({title},'')),lower(%s))>0 OR t.id::text=%s) {constraint}
        ORDER BY 2,1 OFFSET %s LIMIT 51""",
        (selected, selected, query, query, offset),
    )


def snapshot(db, key, identifier, lock=False):
    names = fields(key)
    projection = [
        f"ST_AsGeoJSON(ST_Transform(t.{n},4326),15)::json AS {n}" if n in GEOMETRY else "t." + n
        for n in names
    ]
    row = db.rows(
        f"""SELECT {','.join(projection)}, t.id, t.modifie_par, t.date_modification,
        encode(sha256(pg_catalog.record_send(t)),'hex') AS revision
        FROM {db.schema}.{key} t WHERE t.id=%s {'FOR UPDATE OF t' if lock else ''}""",
        (identifier,),
    )
    if not row:
        fail(404, "Objet introuvable.")
    state = row[0]
    repere = None
    if key == "digues":
        repere = db.rows(
            f"SELECT id,revision_validation FROM {db.schema}.digues_reperes WHERE digue_id=%s", (identifier,)
        )[0]
    linked = []
    if key == "ouvrages_hydrauliques":
        for link in db.rows(
            f"SELECT l.*, encode(sha256(record_send(l)),'hex') AS revision FROM {db.schema}.ouvrages_hydrauliques__objets_lies l WHERE ouvrage_hydraulique_id=%s ORDER BY id",
            (identifier,),
        ):
            field = next(n for n in OBJECT_LINKS if link[n] is not None)
            linked.append(
                {"id": link["id"], "revision": link["revision"], "champ": field, "cible": link[field]}
            )
    return {
        "objets_lies": linked,
        "repere": repere,
        "id": state.pop("id"),
        "revision": state.pop("revision"),
        "auteur": state.pop("modifie_par"),
        "date_modification": state.pop("date_modification"),
        "champs": state,
    }


def require_revision(value, snapshot):
    if not value:
        fail(428, "Rechargez la fiche avant modification.")
    if value != '"' + snapshot["revision"] + '"':
        fail(409, "L’objet a changé depuis sa lecture. La saisie est conservée.")


def check_coordinates(geometry):
    depths = {
        "Point": 0,
        "MultiPoint": 1,
        "LineString": 1,
        "MultiLineString": 2,
        "Polygon": 2,
        "MultiPolygon": 3,
    }
    remaining = 100_000

    def check(node, depth):
        nonlocal remaining
        if not isinstance(node, list) or not node or len(node) > 100_000:
            return False
        if depth:
            return all(check(child, depth - 1) for child in node)
        remaining -= 1
        return (
            remaining >= 0
            and len(node) == 2
            and all(type(n) in (int, float) for n in node)
            and -180 <= node[0] <= 180
            and -90 <= node[1] <= 90
        )

    if not check(geometry["coordinates"], depths[geometry["type"]]):
        fail(422, "Coordonnées longitude/latitude en deux dimensions attendues (100 000 sommets maximum).")


def expression(db, name, value):
    if name in GEOMETRY and value is not None:
        if (
            not isinstance(value, dict)
            or set(value) != {"type", "coordinates"}
            or value["type"] not in GEOMETRY_TYPES
        ):
            fail(422, "Géométrie GeoJSON WGS84 attendue.")
        check_coordinates(value)
        return f"ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(%s::jsonb),4326),{db.crs.srid})", Jsonb(value)
    if not isinstance(value, (str, float, int, bool, type(None))):
        fail(422, "Valeur scalaire attendue.")
    if isinstance(value, float) and not math.isfinite(value) or isinstance(value, str) and "\x00" in value:
        fail(422, "Valeur invalide.")
    return "%s", value


def save(
    db, key, identifier, values, revision, *, repere=None, liens=None, creation_id=None
):
    allowed = fields(key)
    if not values.keys() <= set(allowed) or not (values or liens):
        fail(422, "Champ inconnu ou saisie vide.")
    if repere is not None and (key != "digues" or identifier):
        fail(422, "La première référence accompagne la création de la digue.")
    if liens and key != "ouvrages_hydrauliques":
        fail(422, "Ces liens concernent uniquement un ouvrage hydraulique.")
    if identifier and creation_id:
        fail(422, "L’identité d’un objet existant est immuable.")
    table = db.schema + "." + key
    if identifier:
        require_revision(revision, snapshot(db, key, identifier, lock=True))
    columns = list(values)
    terms, args = [], []
    for name, value in values.items():
        term, arg = expression(db, name, value)
        terms.append(term)
        args.append(arg)
    if identifier is None:
        if key == "digues_reperes":
            fail(422, "Créez le repère avec sa digue.")
        if creation_id:
            columns.append("id")
            terms.append("%s")
            args.append(creation_id)
        insertion = f"({','.join(columns)}) VALUES ({','.join(terms)})" if columns else "DEFAULT VALUES"
        identifier = db.rows(f"INSERT INTO {table} {insertion} RETURNING id", args)[0]["id"]
        if key == "digues":
            if not repere or repere.keys() != {
                "riviere_id",
                "rive",
                "debut_fraction",
                "fin_fraction",
                "signature",
            }:
                fail(422, "Un repère complet et la signature du cours d’eau prévisualisé sont requis.")
            verify_river(db, repere["riviere_id"], repere["signature"])
            db.db.execute(
                f"""INSERT INTO {db.schema}.digues_reperes
                (digue_id,riviere_id,rive,debut_fraction,fin_fraction) VALUES (%s,%s,%s,%s,%s)""",
                (
                    identifier,
                    repere["riviere_id"],
                    repere["rive"],
                    repere["debut_fraction"],
                    repere["fin_fraction"],
                ),
            )
    elif columns:
        if key == "digues_reperes" and "digue_id" in values:
            fail(422, "Le repère conserve sa digue.")
        pairs = [f"{name}={term}" for name, term in zip(columns, terms)]
        if key in ("digues_reperes", "ah_sections") and any(
            n in values
            for n in ("debut_fraction", "fin_fraction", "riviere_id", "cours_eau_id", "rive", "ah_id")
        ):
            pairs.append("revision_validation=revision_validation+1")
        db.db.execute(f"UPDATE {table} SET {','.join(pairs)} WHERE id=%s", [*args, identifier])
    for link in liens or ():
        table_link = db.schema + ".ouvrages_hydrauliques__objets_lies"
        if link.action == "ajouter" and link.champ in OBJECT_LINKS and link.cible and not link.revision:
            db.db.execute(
                f"INSERT INTO {table_link} (id,ouvrage_hydraulique_id,{link.champ}) VALUES (%s,%s,%s)",
                (link.id, identifier, link.cible),
            )
        elif link.action == "retirer" and link.revision and not (link.champ or link.cible):
            changed = db.db.execute(
                f"DELETE FROM {table_link} l WHERE id=%s AND ouvrage_hydraulique_id=%s AND encode(sha256(record_send(l)),'hex')=%s",
                (link.id, identifier, link.revision),
            ).rowcount
            if changed != 1:
                fail(409, "Le lien a changé. Rechargez les objets liés.")
        else:
            fail(422, "Opération de liaison invalide.")
    db.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    return snapshot(db, key, identifier)


def verify_river(db, river, signature):
    data = db.rows(
        f"""SELECT {geometry_signature("geom")} AS signature
        FROM {db.schema}.cours_eau WHERE id=%s FOR SHARE""",
        (river,),
    )
    if not data or not signature or data[0]["signature"] != signature:
        fail(409, "Le cours d’eau a changé. Vérifiez à nouveau le tracé.")
