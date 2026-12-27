"""Contrats de saisie. Seuls les champs énumérés sont accessibles à l'écriture."""

import hashlib
import math
from uuid import UUID

from fastapi.encoders import jsonable_encoder

from psycopg.types.json import Jsonb

from .base_reads import label
from . import composition, photo_records
from .map_reads import FAMILIES, PARENTS, PATRIMONY_ELEMENTS, TREE_EQUIPMENT, display_name, fail
from .prestation_quantity import writable_quantity
from .heritage import MANAGEMENT_PARENTS

FIELDS = {
    "systemes": "designation date_debut date_fin commentaire classement population_protegee niveau_protection valid geom",
    "digues": "designation date_debut date_fin commentaire geom",
    "parties_physiques": "type_partie_id designation commentaire valid date_debut date_fin cote_id geometry",
    "structures_constitutives": "type_structure_id designation commentaire valid date_debut date_fin fonction_id materiau_id position_id cote_id geometry",
    "troncons_virtuels": "designation debut_m",
    "cours_eau": "designation type_ecoulement direction source geom",
    "ah": "designation date_debut date_fin categorie geom",
    "ah_ouvrage": "designation date_debut date_fin geom",
    "ah_stockage": "designation date_debut date_fin geom",
    "ah_sections": "designation date_debut date_fin geom_reference commentaire valid",
    "milieux_naturels": "designation date_debut date_fin geom",
    "vegetation": "designation cote_id position_id famille_vegetation invasive commentaire date_debut date_fin valid geometry",
    "cheminements": "designation cote_id position_id type_cheminement_id commentaire date_debut date_fin valid geometry",
    "ouvrages_particuliers": "designation cote_id position_id type_id commentaire date_debut date_fin valid geometry",
    "equipements_mesure": "designation type_id commentaire date_debut date_fin cote_id position_id valid geometry",
    "ouvrages_hydrauliques": "designation cote_id position_id type_id commentaire date_debut date_fin valid geometry",
    "reseaux_equipements": "designation nature_id service_id implantation_id commentaire date_debut date_fin cote_id position_id valid geometry",
    "prestations": "designation description type_prestation_id statut_id prestataire_id technicien_id date_debut date_fin quantite unite cote_id position_id rive_id geom",
    "desordres": "designation commentaire categorie_desordre_id type_desordre_id cote_id position_id date_debut date_fin valid geometry",
    "observations": "designation date_observation urgence_id commentaire suite_apporter_id valid geometry",
    "photos": photo_records.PHOTO_FIELDS,
}
GEOMETRY = {"geom", "geometry", "geom_reference"}
POINTS = ("Point", "MultiPoint")
LINES = ("LineString", "MultiLineString")
POLYGONS = ("Polygon", "MultiPolygon")
GEOMETRY_TYPES = (*POINTS, *LINES, *POLYGONS)
ALLOWED_SHAPES = {
    "digues": ("LineString",), "ah_sections": ("LineString",), "ah_ouvrage": ("LineString",),
    "systemes": ("MultiPolygon",), "ah": ("MultiPolygon",), "ah_stockage": ("Polygon",), "milieux_naturels": ("MultiPolygon",), "cours_eau": ("MultiLineString",),
    "parties_physiques": (*LINES, *POLYGONS), "structures_constitutives": (*LINES, *POLYGONS),
    "equipements_mesure": POINTS, "cheminements": LINES,
    **dict.fromkeys(("ouvrages_hydrauliques", "ouvrages_particuliers", "vegetation",
                     "reseaux_equipements", "desordres", "prestations", "observations"), GEOMETRY_TYPES),
}
LOCATION_DEFAULTS = {"cote_id": "RefCote:99", "position_id": "RefPosition:99", "rive_id": "RefRive:99"}
DEFAULT_URGENCY = "RefUrgence:99"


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
    for key, rights in result.items():
        rights["rattachements"] = MANAGEMENT_PARENTS.get(key, {})
    for key in (*PATRIMONY_ELEMENTS, *TREE_EQUIPMENT):
        result[key]["transfert"] = result[key]["edition"]
    can_reclass, = db.db.execute(
        "SELECT has_function_privilege(%s,'EXECUTE')",
        (db.schema + ".reclasser(text,text,uuid,text,jsonb,boolean)",)).fetchone()
    for key in composition.TARGET_KEYS:
        result[key]["reclassement"] = can_reclass and result[key]["suppression"]
    result["prestations"]["origines"] = [composition.OWN, composition.PARENT, composition.ASSOCIATED]
    result["prestations"]["cibles"] = list(composition.TARGET_KEYS)
    parents = photo_records.parent_permissions(db)
    photos = result["photos"]
    photos.update(parents=parents["INSERT"], parents_par_operation=parents)
    for key, op in (("creation", "INSERT"), ("edition", "UPDATE"), ("suppression", "DELETE")):
        photos[key] = bool(parents[op])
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
        if key in (*PATRIMONY_ELEMENTS, *TREE_EQUIPMENT, "desordres", "observations", "prestations", "photos") and name in PARENTS[key]:
            field["parent_unique"] = True
        if field["reference"] and field["reference"] not in FAMILIES:
            field["label"] = field["label"].removesuffix(" id")
        if name == "designation" and key in composition.TARGET_KEYS:
            field.update(required=False, automatique=True)
        if name in GEOMETRY:
            field["types"] = ALLOWED_SHAPES[key]
            if key == "prestations":
                field["heriter_parent"] = True
        if name in LOCATION_DEFAULTS:
            field.update(required=True, default=LOCATION_DEFAULTS[name], default_label="Indéfini")
        if (key, name) == ("observations", "urgence_id"):
            field.update(required=True, default=DEFAULT_URGENCY, default_label="Indéfini")
        result.append(field)
    return result


def options(db, key, field, query, offset, selected, *, descriptor=None, category=None, proximity=None):
    ref = next((c["reference"] for c in (descriptor if descriptor is not None else describe(db, key)) if c["name"] == field), None)
    if not ref:
        fail(404, "Sélecteur inconnu.")
    return db.rows(*option_query(db, ref, query, offset, selected, proof=descriptor is not None, category=category, proximity=proximity))


def option_query(db, ref, query, offset, selected, *, proof, category=None, proximity=None):
    # Références validées par le DDL installé, sans accepter de table cliente.
    from .database import quote_identifier

    source = db.schema + "." + quote_identifier(ref)
    if ref in FAMILIES:
        source = db.source(ref)
        title = display_name(ref, "t")
    elif ref in ("techniciens", "prestataires"):
        title = "t.nom"
    else:
        title = "coalesce(to_jsonb(t)->>'libelle', to_jsonb(t)->>'designation', t.id::text)"
    condition = ""
    params = []
    projection = ""
    if ref in ACTIVE:
        projection += ", t.actif"
        if selected is None:
            condition += " AND t.actif"
    if ref in ("types_prestations", "types_desordre"):
        projection += ", t.categorie_id"
        if category is not None:
            alternative = " OR t.code='IND'" if ref == "types_desordre" else ""
            condition += f" AND (t.categorie_id=%s{alternative})"
            params.append(category)
    elif category is not None:
        fail(422, "Ce sélecteur ne dépend pas d’une catégorie.")
    reference_join = ""
    if proof:
        reference_join = f"JOIN {db.schema}.{quote_identifier(ref)} original ON original.id=t.id"
        projection += ", encode(sha256(record_send(original) || xidsend(original.xmin)), 'hex') AS revision"
    nearby = distance_order = ""
    if proximity and selected is None:
        if ref not in FAMILIES:
            fail(422, "La recherche par proximité est réservée aux objets cartographiques.")
        nearby = db.proximity_join(ref, "%s,%s").format(radius="%s")
        projection += ", near.distance_m"
        distance_order = "near.distance_m,"
    else:
        proximity = ()
    return (
        f"""SELECT t.id::text AS id, coalesce({title},t.id::text) AS label {projection}
        FROM {source} t {reference_join}{nearby} WHERE (%s::text IS NULL OR t.id::text=%s)
        AND (strpos(lower(coalesce({title},'')),lower(%s))>0 OR t.id::text=%s) {condition}
        ORDER BY {distance_order}2,1 OFFSET %s LIMIT 51""",
        (*proximity, selected, selected, query, query, *params, offset),
    )


ROW_REVISION = "encode(sha256(pg_catalog.record_send(t) || pg_catalog.xidsend(t.xmin)),'hex')"


def divisions(db, identifiers, lock=False):
    grouped = {str(identifier): [] for identifier in identifiers}
    rows = db.rows(f"""SELECT v.digue_id,v.id::text AS id,v.designation,v.debut_m,c.fin_m,
        c.fin_m-v.debut_m AS longueur_m,encode(sha256(record_send(v)||xidsend(v.xmin)),'hex') AS revision
        FROM {db.schema}.troncons_virtuels v JOIN {db.schema}.troncons_virtuels_carte c ON c.id=v.id
        WHERE v.digue_id=ANY(%s::uuid[]) ORDER BY v.id {'FOR UPDATE OF v' if lock else ''}""",
        ([UUID(str(identifier)) for identifier in identifiers],))
    for row in rows:
        grouped[str(row.pop("digue_id"))].append(row)
    return {identifier:{"revision":hashlib.sha256("".join(r["revision"] for r in intervals).encode()).hexdigest(),
                        "troncons":sorted(intervals,key=lambda r:(r["debut_m"],r["id"]))}
            for identifier,intervals in grouped.items()}


def snapshot_columns(key, schema):
    names = fields(key)
    projection = [
        f"ST_AsGeoJSON(ST_Transform(t.{n},4326),15)::json AS {n}" if n in GEOMETRY else "t." + n
        for n in names
    ]
    if key == "troncons_virtuels":
        projection.append(f"(SELECT fin_m FROM {schema}.troncons_virtuels_carte WHERE id=t.id) AS fin_m")
    if key == "photos":
        projection.append("t.storage_key IS NOT NULL AS reference_fichier")
    if key == "digues":
        projection.append("t.longueur_m")
    if key == "prestations":
        projection.extend(("t.origine_mesures", "t.capture_le", "t.mode_geometrique"))
    if key in ("prestations", "desordres"):
        view = {"prestations":"prestations_effectives", "desordres":"desordres_effectifs"}[key]
        projection.append(f"(SELECT ST_AsGeoJSON(ST_Transform(e.{FAMILIES[key].geom},4326),15)::json FROM {schema}.{view} e WHERE e.id=t.id) AS geometry_effective")
    metadata = "t.modifie_par, t.date_modification"
    return (f"{','.join(projection)}, t.id, {metadata}, "
            f"{ROW_REVISION} AS revision")


def snapshot(db, key, identifier, lock=False):
    row = db.rows(
        f"""SELECT {snapshot_columns(key, db.schema)}
        FROM {db.schema}.{key} t WHERE t.id=%s {'FOR UPDATE OF t' if lock else ''}""",
        (identifier,),
    )
    if not row:
        fail(404, "Objet introuvable.")
    state = row[0]
    extra = {}
    if key in photo_records.PARENT_COLUMNS:
        extra["photos"] = photo_records.children(db, key, identifier)
    if key == "prestations":
        extra["associations"] = composition.collection(db, identifier)
        extra["mesures"] = db.rows(f"""SELECT nombre_points,longueur_m,surface_m2,surface_ha,
            type_geometrie_postgis FROM {db.schema}.prestations_effectives WHERE id=%s""", (identifier,))[0]
    if key == "observations":
        extra["geometry_effective"] = db.rows(f"SELECT ST_AsGeoJSON(ST_Transform(cible.geom,4326),15)::json AS geometry FROM {db.source(key)} t {db.observation_location(key)} WHERE t.id=%s", (identifier,))[0]["geometry"]
    if key == "troncons_virtuels":
        parent = snapshot(db, "digues", state["digue_id"])
        extra["longueur_m"] = next((r["longueur_m"] for r in parent["decoupage"]["troncons"]
                                   if r["id"] == str(identifier)), None)
        extra["division"] = {"revision_trace": parent["revision"],
                             "revision_troncons": parent["decoupage"]["revision"]}
    if key == "digues":
        extra["decoupage"] = divisions(db,[identifier],lock)[str(identifier)]
    return snapshot_row(key, state, extra)


def snapshot_row(key, state, extra=None):
    state = dict(state)
    extra = dict(extra or {})
    if "geometry_effective" in state:
        extra["geometry_effective"] = state.pop("geometry_effective")
    if key == "digues":
        extra["longueur_m"] = state.pop("longueur_m")
    if key == "photos":
        extra["reference_fichier"] = state.pop("reference_fichier")
    capture = {k: state.pop(k) for k in ("origine_mesures", "capture_le", "mode_geometrique")} if key == "prestations" else {}
    return {
        **capture, **extra,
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

    def shape(value):
        if not isinstance(value, dict):
            return False
        kind = value.get("type")
        if kind == "GeometryCollection":
            return (set(value) == {"type", "geometries"} and isinstance(value["geometries"], list)
                    and bool(value["geometries"]) and all(isinstance(part, dict) and part.get("type") in depths
                    and shape(part) for part in value["geometries"]))
        return kind in depths and set(value) == {"type", "coordinates"} and check(value["coordinates"], depths[kind])

    if not shape(geometry):
        fail(422, "Coordonnées longitude/latitude en deux dimensions attendues (100 000 sommets maximum).")


def expression(db, name, value):
    if name in GEOMETRY and value is not None:
        if (
            not isinstance(value, dict)
            or value.get("type") not in (*GEOMETRY_TYPES, "GeometryCollection")
        ):
            fail(422, "Géométrie GeoJSON WGS84 attendue.")
        check_coordinates(value)
        return f"ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(%s::jsonb),4326),{db.crs.srid})", Jsonb(value)
    if not isinstance(value, (str, float, int, bool, type(None))):
        fail(422, "Valeur scalaire attendue.")
    if isinstance(value, float) and not math.isfinite(value) or isinstance(value, str) and "\x00" in value:
        fail(422, "Valeur invalide.")
    return "%s", value


ACTIVE = {"types_prestations", "prestataires", "techniciens"}


def check_selection(db, family, old, changes, category):
    merged = {**old, **changes}
    if family == "desordres":
        kind = merged.get("type_desordre_id")
        group = merged.get("categorie_desordre_id")
        if kind and group and db.db.execute(f"""SELECT 1 FROM {db.schema}.types_desordre
                WHERE id=%s AND code<>'IND' AND categorie_id IS DISTINCT FROM %s""", (kind, group)).fetchone():
            fail(422, "Le type de désordre ne correspond pas à la catégorie.")
    if category is not None and family != "prestations":
        fail(422, "La catégorie de prestation est réservée aux prestations.")
    if family != "prestations":
        return
    for name, table in (("technicien_id", "techniciens"), ("prestataire_id", "prestataires"),
                        ("type_prestation_id", "types_prestations")):
        value = merged.get(name)
        changed = str(value) != str(old.get(name))
        check_group = name == "type_prestation_id" and category is not None
        if value and (changed or check_group):
            row = db.db.execute(f"SELECT actif,to_jsonb(r)->>'categorie_id' FROM {db.schema}.{table} r WHERE id=%s",
                                (value,)).fetchone()
            if row and changed and not row[0]:
                fail(422, "Une référence inactive peut seulement être conservée.")
            if row and check_group and row[1] != str(category):
                fail(422, "Le type de prestation ne correspond pas à la catégorie.")


def validation(db, key, values, previous, context):
    if context == "reprise" and previous:
        fail(422, "La reprise concerne uniquement les créations.")
    if context:
        db.db.execute("SELECT set_config('gemapi.contexte_creation',%s,true)", (context,))
    if "valid" not in FIELDS[key].split():
        return values
    if "valid" in values and values["valid"] is not None and type(values["valid"]) is not bool:
        fail(422, "Validation booléenne attendue.")
    if context == "bureau":
        return values
    if previous is None:
        if context in ("terrain", "reprise"):
            return {**values, "valid": False}
        # Sans contexte établi, ne pas promouvoir une fiche via une valeur cliente.
        if values.get("valid") is True:
            fail(422, "Précisez le contexte de validation.")
        return values
    old = jsonable_encoder(previous["champs"])
    values = dict(values)
    requested = values.pop("valid", old["valid"])
    if context is None and requested != old["valid"]:
        fail(422, "Précisez le contexte de validation.")
    significant = (GEOMETRY | set(PARENTS.get(key, {}))) & values.keys()
    if key in ("desordres", "observations"):
        significant |= values.keys() - {"designation", "commentaire"}
    if context == "terrain" and any(values[field] != old[field] for field in significant):
        values["valid"] = False
    if not values:
        fail(422, "La validation explicite relève du bureau.")
    return values


def save(db, key, identifier, body, revision, *, evidence, native_copy=None):
    values = body.champs
    heriter_parent = body.heriter_parent
    creation_id = body.creation_id
    revalider_decoupage = body.revalider_decoupage
    change = body.composition
    if change and (key != "prestations" or heriter_parent):
        fail(422, "Précisez uniquement l’origine dans la composition de la prestation.")
    if not values.keys() <= set(fields(key)) or not (values or heriter_parent or change):
        fail(422, "Champ inconnu ou saisie vide.")
    if heriter_parent and (key != "prestations" or "geom" in values):
        fail(422, "Choisissez un dessin propre ou une capture du patrimoine pour cette prestation.")
    for name in values.keys() - GEOMETRY:
        if name.endswith("_id") and values[name] is not None and not isinstance(values[name], str):
            fail(422, "Identifiant de référence invalide.")
    if key == "observations" and "urgence_id" in values and values["urgence_id"] is None:
        fail(422, "L’urgence est obligatoire. Sélectionnez « Indéfini » si nécessaire.")
    if identifier and creation_id:
        fail(422, "L’identité d’un objet existant est immuable.")
    if key == "troncons_virtuels":
        parent = values.get("digue_id") if not identifier else segment_parent(db, identifier)
        check_division(db, parent, body.revision_trace, body.revision_troncons)
    elif body.revision_trace or body.revision_troncons:
        fail(422, "Révisions réservées au découpage.")
    previous = None
    if identifier:
        previous = snapshot(db, key, identifier, lock=True)
        require_revision(revision, previous)
    old = previous["champs"] if previous else {}
    if key != "prestations":
        check_selection(db, key, old, values, body.categorie_prestation)
    merged = {**old, **values}
    if key == "observations" and merged.get("desordre_id") and merged.get("geometry") is not None:
        fail(422, "Retirez explicitement la géométrie propre avant de rattacher cette observation à un désordre.")
    if "date_debut" in fields(key) and key != "prestations":
        if not merged.get("date_debut"):
            fail(422, "La date de début est obligatoire.")
    values = validation(db, key, values, previous, body.contexte)
    if previous:
        evidence["revision"] = previous["revision"]
    if key == "prestations" and not change and heriter_parent:
        merged = {**old, **values}
        evidence["parent"] = composition.sources(db, {
            family: {merged[name]} for name, family in PARENTS[key].items() if merged.get(name)
        })
    if change:
        links = composition.Links(db, change, previous, {**old, **values})
        evidence["sources"] = links.revision
        if identifier:
            links.withdraw(db, identifier)
    if key == "prestations" and "quantite" in values:
        try:
            quantity = writable_quantity(values["quantite"], previous["champs"]["quantite"] if previous else None)
        except ValueError as error:
            fail(422, str(error))
        values = {**values, "quantite": quantity}
    if (key == "prestations" and previous and previous["champs"].get("cours_eau_id")
            and "cours_eau_id" in values and not values["cours_eau_id"] and "rive_id" not in values):
        values = {**values, "rive_id": LOCATION_DEFAULTS["rive_id"]}
    if revalider_decoupage is not None:
        if key != "digues" or previous is None or "geom" not in values:
            fail(422, "La revalidation concerne une correction du tracé de digue.")
        if revalider_decoupage != previous["decoupage"]["revision"]:
            fail(409, "Le découpage a changé. Vérifiez à nouveau les bornes.")
    elif key == "digues" and previous and "geom" in values and previous["decoupage"]["troncons"]:
        fail(409, "Revalidez les tronçons avant de modifier le tracé.")
    table = db.schema + "." + key
    columns = list(values)
    terms, args = [], []
    for name, value in values.items():
        if native_copy is not None and name in GEOMETRY:
            term, arg = "ST_GeomFromEWKB(%s)", native_copy
        else:
            term, arg = expression(db, name, value)
        if name == "geom" and revalider_decoupage is not None:
            db.db.execute(f"SELECT {db.schema}.confirmer_trace(%s,{term},%s)",
                          (identifier, arg, revalider_decoupage))
        terms.append(term)
        args.append(arg)
    if key == "prestations":
        drawing = "geom" in values and values["geom"] is not None
        original = previous["mode_geometrique"] if previous else None
        mode = change.origine if change else (
            composition.PARENT if heriter_parent else composition.OWN if drawing else original)
        if mode not in (composition.OWN, composition.PARENT, composition.ASSOCIATED):
            fail(422, "Choisissez le mode géométrique de la prestation.")
        if drawing and mode != composition.OWN:
            fail(422, "Le dessin est réservé au mode propre.")
        if mode == composition.OWN and (original != mode or "geom" in values) and not drawing:
            fail(422, "Dessinez la géométrie propre de la prestation.")
        if mode != original:
            columns.append("mode_geometrique")
            terms.append("%s")
            args.append(mode)
            if mode != composition.OWN:
                if "geom" not in values:
                    columns.append("geom")
                    terms.append("NULL")
                columns.extend(("origine_mesures", "capture_le"))
                terms.extend(("NULL", "NULL"))
        if drawing:
            columns.extend(("origine_mesures", "capture_le"))
            terms.extend(("'Prestation'", "statement_timestamp()"))
    if identifier is None:
        if creation_id:
            columns.append("id")
            terms.append("%s")
            args.append(creation_id)
        identifier = db.rows(
            f"INSERT INTO {table} ({','.join(columns)}) VALUES ({','.join(terms)}) RETURNING id", args
        )[0]["id"]
    elif columns:
        pairs = [f"{name}={term}" for name, term in zip(columns, terms)]
        db.db.execute(f"UPDATE {table} SET {','.join(pairs)} WHERE id=%s", [*args, identifier])
    if change:
        links.attach(db, identifier)
    db.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    if change:
        links.verify(db)
    if key == "prestations":
        check_selection(db, key, old, values, body.categorie_prestation)
    result = snapshot(db, key, identifier)
    if key == "troncons_virtuels":
        result["digue"] = snapshot(db, "digues", parent)
    return result


def segment_parent(db, identifier):
    row = db.db.execute(f"SELECT digue_id FROM {db.schema}.troncons_virtuels WHERE id=%s", (identifier,)).fetchone()
    if not row:
        fail(404, "Tronçon introuvable.")
    return row[0]


def check_division(db, parent, trace, segments):
    if not parent:
        fail(422, "Digue requise.")
    if not trace or not segments:
        fail(428, "Relisez le tracé et le découpage de la digue.")
    state = snapshot(db, "digues", parent, lock=True)
    if (trace, segments) != (state["revision"], state["decoupage"]["revision"]):
        fail(409, "Le tracé ou ses subdivisions ont changé.")
