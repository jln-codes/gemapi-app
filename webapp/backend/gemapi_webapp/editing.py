"""Contrats de saisie. Seuls les champs énumérés sont accessibles à l'écriture."""

import math

from psycopg.types.json import Jsonb

from .base_reads import label
from . import photo_records
from .map_reads import FAMILIES, PARENTS, PATRIMONY_ELEMENTS, TREE_EQUIPMENT, display_name, fail
from .prestation_quantity import writable_quantity

FIELDS = {
    "systemes": "designation commentaire classement population_protegee niveau_protection valid",
    "digues": "designation identifiant_externe commentaire source_trace geom",
    "parties_physiques": "type_partie_id designation commentaire valid date_debut date_fin source_id cote_id geometry",
    "structures_constitutives": "type_structure_id designation commentaire valid date_debut date_fin fonction_id materiau_id position_id cote_id source_id geometry",
    "troncons_virtuels": "designation debut_m fin_m",
    "cours_eau": "designation type_ecoulement direction source geom",
    "ah": "designation categorie",
    "ah_ouvrage": "designation geom",
    "ah_stockage": "designation geom",
    "ah_sections": "designation geom_reference commentaire",
    "sites_terrestres": "designation geom",
    "vegetation": "designation cote_id position_id famille_vegetation commentaire date_debut date_fin valid geometry",
    "cheminements": "designation cote_id position_id type_cheminement_id commentaire date_debut date_fin valid geometry",
    "ouvrages_particuliers": "designation cote_id position_id type_id commentaire date_debut date_fin valid geometry",
    "equipements_mesure": "designation type_id commentaire date_debut date_fin cote_id position_id source_id dimension_horizontale dimension_verticale valid geometry",
    "ouvrages_hydrauliques": "designation cote_id position_id type_id commentaire date_debut date_fin longueur largeur_max hauteur annee_construction valid geometry",
    "prestations": "designation description type_prestation_id statut_id prestataire_id technicien_id date_debut date_fin quantite unite cote_id position_id rive_id geom",
    "desordres": "designation commentaire type_desordre_id categorie_desordre_id lieu_dit cote_id position_id source_id date_debut date_fin valid geometry",
    "observations": "designation date_observation urgence_id evolution suite suite_apporter_id nombre_desordres valid",
    "photos": photo_records.PHOTO_FIELDS,
}
GEOMETRY = {"geom", "geometry", "geom_reference"}
POINTS = ("Point", "MultiPoint")
LINES = ("LineString", "MultiLineString")
POLYGONS = ("Polygon", "MultiPolygon")
GEOMETRY_TYPES = (*POINTS, *LINES, *POLYGONS)
ALLOWED_SHAPES = {
    "digues": ("LineString",), "ah_sections": ("LineString",), "ah_ouvrage": ("LineString",),
    "ah_stockage": ("Polygon",), "sites_terrestres": ("MultiPolygon",), "cours_eau": ("MultiLineString",),
    "parties_physiques": (*LINES, *POLYGONS), "structures_constitutives": (*LINES, *POLYGONS),
    "equipements_mesure": POINTS, "cheminements": LINES,
    **dict.fromkeys(("ouvrages_hydrauliques", "ouvrages_particuliers", "vegetation",
                     "desordres", "prestations"), GEOMETRY_TYPES),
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
    for key in (*PATRIMONY_ELEMENTS, *TREE_EQUIPMENT):
        result[key]["transfert"] = result[key]["edition"]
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
        if name in GEOMETRY:
            field["types"] = ALLOWED_SHAPES[key]
            if key == "prestations":
                field["capture_parent"] = True
        if (key, name) == ("photos", "ordre"):
            field.update(required=True, default=1, min=1)
        if name in LOCATION_DEFAULTS:
            field.update(required=True, default=LOCATION_DEFAULTS[name], default_label="Indéfini")
        if (key, name) == ("observations", "urgence_id"):
            field.update(required=True, default=DEFAULT_URGENCY, default_label="Indéfini")
        result.append(field)
    return result


def options(db, key, field, query, offset, selected, *, descriptor=None):
    ref = next((c["reference"] for c in (descriptor if descriptor is not None else describe(db, key)) if c["name"] == field), None)
    if not ref:
        fail(404, "Sélecteur inconnu.")
    return db.rows(*option_query(db, ref, query, offset, selected, proof=descriptor is not None))


def option_query(db, ref, query, offset, selected, *, proof):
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
    projection = ""
    reference_join = ""
    if proof:
        reference_join = f"JOIN {db.schema}.{quote_identifier(ref)} original ON original.id=t.id"
        projection = ", encode(sha256(record_send(original) || xidsend(original.xmin)), 'hex') AS revision"
    return (
        f"""SELECT t.id::text AS id, coalesce({title},t.id::text) AS label {projection}
        FROM {source} t {reference_join} WHERE (%s::text IS NULL OR t.id::text=%s)
        AND (strpos(lower(coalesce({title},'')),lower(%s))>0 OR t.id::text=%s)
        ORDER BY 2,1 OFFSET %s LIMIT 51""",
        (selected, selected, query, query, offset),
    )


ROW_REVISION = "encode(sha256(pg_catalog.record_send(t) || pg_catalog.xidsend(t.xmin)),'hex')"


def snapshot_columns(key):
    names = fields(key)
    projection = [
        f"ST_AsGeoJSON(ST_Transform(t.{n},4326),15)::json AS {n}" if n in GEOMETRY else "t." + n
        for n in names
    ]
    if key == "photos":
        projection.append("t.storage_key IS NOT NULL AS reference_fichier")
    if key == "prestations":
        projection.extend(("t.origine_mesures", "t.capture_le"))
    metadata = "t.modifie_par, t.date_modification"
    return (f"{','.join(projection)}, t.id, {metadata}, "
            f"{ROW_REVISION} AS revision")


def snapshot(db, key, identifier, lock=False):
    row = db.rows(
        f"""SELECT {snapshot_columns(key)}
        FROM {db.schema}.{key} t WHERE t.id=%s {'FOR UPDATE OF t' if lock else ''}""",
        (identifier,),
    )
    if not row:
        fail(404, "Objet introuvable.")
    state = row[0]
    extra = {}
    if key in photo_records.PARENT_COLUMNS:
        extra["photos"] = photo_records.children(db, key, identifier)
    if key == "digues":
        # Même ordre de verrouillage pour le contrôle puis la réinsertion des UUID.
        extra["decoupage"] = db.rows(f"""
            SELECT encode(sha256(convert_to(coalesce(string_agg(revision,'' ORDER BY id),''),'UTF8')),'hex') AS revision,
                   coalesce(json_agg(json_build_object('id',id,'designation',designation,'debut_m',debut_m,'fin_m',fin_m)
                                     ORDER BY debut_m,id),'[]') AS troncons
            FROM (SELECT id,designation,debut_m,fin_m,encode(sha256(record_send(v) || xidsend(v.xmin)),'hex') AS revision
                  FROM {db.schema}.troncons_virtuels v WHERE digue_id=%s ORDER BY id
                  {'FOR UPDATE OF v' if lock else ''}) intervals
        """, (identifier,))[0]
    return snapshot_row(key, state, extra)


def snapshot_row(key, state, extra=None):
    state = dict(state)
    extra = dict(extra or {})
    if key == "photos":
        extra["reference_fichier"] = state.pop("reference_fichier")
    capture = {k: state.pop(k) for k in ("origine_mesures", "capture_le")} if key == "prestations" else {}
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


def save(db, key, identifier, values, revision, *, capture_parent=False, creation_id=None, revalider_decoupage=None):
    if not values.keys() <= set(fields(key)) or not (values or capture_parent):
        fail(422, "Champ inconnu ou saisie vide.")
    if capture_parent and (key != "prestations" or "geom" in values):
        fail(422, "Choisissez un dessin propre ou une capture du patrimoine pour cette prestation.")
    if key == "observations" and "urgence_id" in values and values["urgence_id"] is None:
        fail(422, "L’urgence est obligatoire. Sélectionnez « Indéfini » si nécessaire.")
    if identifier and creation_id:
        fail(422, "L’identité d’un objet existant est immuable.")
    previous = None
    if identifier:
        previous = snapshot(db, key, identifier, lock=True)
        require_revision(revision, previous)
    if key == "prestations" and "quantite" in values:
        try:
            quantity = writable_quantity(values["quantite"], previous["champs"]["quantite"] if previous else None)
        except ValueError as error:
            fail(422, str(error))
        values = {**values, "quantite": quantity}
    if (key == "prestations" and previous and previous["champs"].get("cours_eau_id")
            and "cours_eau_id" in values and not values["cours_eau_id"] and "rive_id" not in values):
        values = {**values, "rive_id": LOCATION_DEFAULTS["rive_id"]}
    intervals = []
    if revalider_decoupage is not None:
        if key != "digues" or previous is None or "geom" not in values:
            fail(422, "La revalidation concerne une correction du tracé de digue.")
        if revalider_decoupage != previous["decoupage"]["revision"]:
            fail(409, "Le découpage a changé. Vérifiez à nouveau les bornes.")
        intervals = previous["decoupage"]["troncons"]
        db.db.execute(f"DELETE FROM {db.schema}.troncons_virtuels WHERE digue_id=%s AND id=ANY(%s::uuid[])",
                      (identifier, [entry["id"] for entry in intervals]))
    elif key == "digues" and previous and "geom" in values and previous["decoupage"]["troncons"]:
        fail(409, "Revalidez les tronçons virtuels avant de modifier le tracé.")
    table = db.schema + "." + key
    columns = list(values)
    terms, args = [], []
    for name, value in values.items():
        term, arg = expression(db, name, value)
        terms.append(term)
        args.append(arg)
    if key == "prestations":
        # Une fiche copiée suit sa nouvelle cible seulement lors d'un changement
        # de rattachement. Une fiche dessinée conserve sa géométrie historique.
        old = previous["champs"] if previous else {}
        new = {**old, **values}
        parents = PARENTS[key]
        changed = any(str(new.get(fk)) != str(old.get(fk)) for fk in parents)
        drawing = "geom" in values
        copy = capture_parent or (changed and previous and not drawing
                                  and previous["origine_mesures"] == "Patrimoine de rattachement")
        if copy:
            targets = [(new[fk], family) for fk, family in parents.items() if new.get(fk)]
            if len(targets) != 1:
                fail(422, "Sélectionnez un seul patrimoine à capturer.")
            target, family = targets[0]
            columns.append("geom")
            terms.append(f"(SELECT {FAMILIES[family].geom} FROM {db.schema}.{family} WHERE id=%s)")
            args.append(target)
        if copy or drawing:
            columns.extend(("origine_mesures", "capture_le"))
            terms.extend(("%s", "statement_timestamp()"))
            args.append("Patrimoine de rattachement" if copy else "Prestation")
        elif previous is None:
            fail(422, "Dessinez une géométrie ou demandez la capture du patrimoine.")
    if identifier is None:
        if key == "ah_sections":
            columns.extend(("valide_par", "date_validation"))
            terms.extend(("session_user", "statement_timestamp()"))
        if creation_id:
            columns.append("id")
            terms.append("%s")
            args.append(creation_id)
        identifier = db.rows(
            f"INSERT INTO {table} ({','.join(columns)}) VALUES ({','.join(terms)}) RETURNING id", args
        )[0]["id"]
    else:
        pairs = [f"{name}={term}" for name, term in zip(columns, terms)]
        db.db.execute(f"UPDATE {table} SET {','.join(pairs)} WHERE id=%s", [*args, identifier])
    if intervals:
        db.db.execute(f"""INSERT INTO {db.schema}.troncons_virtuels(id,digue_id,designation,debut_m,fin_m)
                       SELECT id,%s,designation,debut_m,fin_m FROM jsonb_to_recordset(%s)
                       t(id uuid,designation text,debut_m double precision,fin_m double precision)""",(identifier,Jsonb(intervals)))
    db.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    return snapshot(db, key, identifier)
