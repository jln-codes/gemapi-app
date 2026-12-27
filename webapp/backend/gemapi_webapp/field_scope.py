"""Périmètre terrain lu dans la transaction de l'utilisateur PostgreSQL."""

from contextlib import ExitStack
import hashlib
import json
import os
import re
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from gemapi.compatibility import MODEL_VERSION
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from . import axis_reference, composition, editing, photo_records
from .database import MODEL_SIGNATURE, MODEL_STRUCTURE, quote_identifier
from .map_reads import FAMILIES, fail


def identity(db):
    try:
        instance = str(UUID(os.environ["FIELD_INSTANCE_ID"]))
        epoch = str(UUID(os.environ["FIELD_DATA_EPOCH"]))
    except (KeyError, ValueError):
        fail(
            503,
            "Configurer l’identité d’installation et la génération de données avant la préparation terrain.",
        )
    row = db.rows(
        """SELECT r.oid::bigint AS role, d.oid::bigint AS base, n.oid::bigint AS schema,
                    n.nspname FROM pg_roles r,pg_database d,pg_namespace n
                    WHERE r.rolname=session_user AND d.datname=current_database() AND n.oid=%s::regnamespace""",
        (db.schema,),
    )[0]
    fingerprint, readable = db.db.execute(MODEL_STRUCTURE, (row["nspname"],)).fetchone()
    if fingerprint != MODEL_SIGNATURE or not readable:
        fail(409, "Le modèle courant ne correspond pas au contrat terrain.")
    # L'OID du rôle suit un renommage. Changer la génération avant restauration, réaffectation ou recyclage d'OID.
    components = [instance, epoch, row["base"], row["schema"], row["role"], fingerprint, db.crs.srid]
    subject = json.dumps(components)
    return {
        "instance": instance,
        "generation": epoch,
        "modele": fingerprint,
        "version_modele": MODEL_VERSION,
        "srid": db.crs.srid,
        "proprietaire": hashlib.sha256(subject.encode()).hexdigest(),
    }


def check_replay(db, request):
    expected = request.headers.get("X-Gemapi-Terrain")
    if expected is not None and expected != identity(db)["proprietaire"]:
        fail(409, "L’identité, la génération de données ou le modèle du dossier terrain a changé.")


def prepare(db, family, identifier):
    rights = editing.capabilities(db)
    if family not in rights:
        fail(404, "Famille terrain inconnue.")
    state = editing.snapshot(db, family, identifier)
    forms = {}
    queries = {}
    for name in dict.fromkeys((family, "observations", "photos")):
        fields = editing.describe(db, name)
        forms[name] = {"champs": fields, "options": {}, "choix_partiels": [],
                       "droits": rights[name], "titre": FAMILIES[name].title}
        for field in fields:
            ref = field["reference"]
            if ref:
                queries[ref, None] = None
                selected = state["champs"].get(field["name"]) if name == family else None
                if selected is not None:
                    queries[ref, str(selected)] = None

    # Transmettre en un aller-retour les premières pages distinctes et les
    # références sélectionnées, y compris celles qui dépassent la première page.
    with ExitStack() as stack:
        with db.db.pipeline():
            for ref, selected in queries:
                cursor = stack.enter_context(db.db.cursor(row_factory=dict_row))
                cursor.execute(*editing.option_query(db, ref, "", 0, selected, proof=True))
                queries[ref, selected] = cursor
        choices = {key: cursor.fetchall() for key, cursor in queries.items()}
    for name, form in forms.items():
        for field in form["champs"]:
            ref, key = field["reference"], field["name"]
            if not ref:
                continue
            page = choices[ref, None]
            if len(page) > 50:
                form["choix_partiels"].append(key)
            rows = {item["id"]: item for item in page[:50]}
            selected = state["champs"].get(key) if name == family else None
            if selected is not None:
                rows.update((item["id"], item) for item in choices[ref, str(selected)])
            form["options"][key] = list(rows.values())
    return {
        "identite": identity(db),
        "formulaires": forms,
        "objet": state,
        "fiche": db.detail(family, identifier),
        "famille": family,
        "relations": db.relations(family, identifier, 0, 50),
    }


def check_references(db, family, body):
    expected = {}
    fields = editing.describe(db, family)
    if body.heriter_parent and not any(f.get("parent_unique") and body.champs.get(f["name"]) for f in fields):
        fail(409, "La capture terrain exige une référence au rattachement préparé.")
    for field in fields:
        target = body.champs.get(field["name"])
        if field["reference"] and target is not None:
            expected[field["name"]] = (field["reference"], [str(target)])
    if expected.keys() != body.references.keys():
        fail(409, "Vérifiez les références du dossier préparé.")
    for key, (relation, ids) in sorted(expected.items()):
        proofs = body.references[key]
        if set(ids) != proofs.keys() or len(ids) > 500:
            fail(409, "Sélection de références incomplète.")
        rows = db.rows(
            f"""SELECT p.id::text AS id,encode(sha256(record_send(p) || xidsend(p.xmin)),'hex') AS revision
                         FROM {db.schema}.{quote_identifier(relation)} p
                         WHERE p.id::text=ANY(%s::text[]) ORDER BY p.id""",
            (ids,),
        )
        # Une nouvelle photo vise l'identité de son observation, y compris si
        # cette dernière a changé de rattachement lors d'un reclassement.
        if family == "photos" and key == "observation_id" and {r["id"] for r in rows} == set(ids):
            continue
        if {r["id"]: r["revision"] for r in rows} != proofs:
            fail(409, "Un rattachement ou un référentiel a changé depuis la préparation.")


def check_geometry(db, source):
    family = source.get("famille")
    if family not in {"digues", "desordres", "observations", "prestations"}:
        fail(422, "Source géométrique inconnue.")
    try:
        identifier = UUID(source.get("id", ""))
    except (ValueError, TypeError, AttributeError):
        fail(422, "Identité de source géométrique invalide.")
    if family == "digues" and set(source) == {"famille", "id", "signature"}:
        if not isinstance(source["signature"], str) or not re.fullmatch("[0-9a-f]{32}", source["signature"]):
            fail(422, "Signature de l’axe invalide.")
        axis_reference.axis_position(db, identifier, source["signature"], None, None, None, None)
        return
    if set(source) != {"famille", "id", "geometry"} or not source["geometry"]:
        fail(422, "Preuve de géométrie source incomplète.")
    term, arg = editing.expression(db, "geom", source["geometry"])
    geometry = "cible.geom" if family == "observations" else f"t.{FAMILIES[family].geom}"
    joins = db.observation_location(family) if family == "observations" else ""
    # La preuve préparée est en WGS84. Une source créée localement peut aussi
    # être comparée exactement après sa transformation native au rejeu.
    row = db.db.execute(f"""SELECT ST_AsGeoJSON(ST_Transform({geometry},4326),15)::json,
        ST_AsEWKB({geometry}), ST_AsEWKB({geometry})=ST_AsEWKB({term})
        FROM {db.source(family)} t {joins} WHERE t.id=%s""", (arg, identifier)).fetchone()
    if not row or row[1] is None or (row[0] != source["geometry"] and not row[2]):
        fail(409, "La géométrie source a changé. Vérifiez à nouveau la copie ou le bornage.")
    return row[1]


def reclassified(db, family, identifier):
    if family not in composition.TARGET_KEYS or not editing.capabilities(db)["observations"]["creation"]:
        fail(403, "Rapprochement d’observation non autorisé.")
    if db.db.execute(f"SELECT 1 FROM {db.schema}.{family} WHERE id=%s", (identifier,)).fetchone():
        fail(409, "La famille d’origine existe toujours.")
    matches = []
    for candidate in composition.COMPONENTS:
        if candidate == family:
            continue
        rows = db.rows(f"SELECT id,designation,{editing.ROW_REVISION} AS revision FROM {db.schema}.{candidate} t WHERE id=%s", (identifier,))
        matches.extend({**row, "famille":candidate, "champ":composition.TARGET_KEYS[candidate]} for row in rows)
    if len(matches) != 1:
        fail(409, "Aucune destination unique de reclassement n’a été retrouvée.")
    return matches[0]


def receipt_identity(db, request, family, identifier, body, *, method=None):
    scope = request.headers.get("x-gemapi-terrain")
    value = request.headers.get("operation-id")
    if value is None:
        if scope is not None:
            fail(428, "Identifiant d’opération terrain requis.")
        return None
    if identifier is None:
        fail(422, "Un UUID métier est requis pour ce reçu.")
    if scope is None:
        scope = identity(db)["proprietaire"]
    try:
        operation = UUID(value)
    except ValueError:
        fail(422, "Identifiant d’opération invalide.")
    # La clé provient de l’identité calculée dans cette transaction, vérifiée
    # par check_replay() pour le terrain ou établie ici pour le bureau.
    intent = [method or request.method, family, str(identifier), request.headers.get("if-match"), body]
    if "if-plan" in request.headers:
        intent.append(request.headers["if-plan"])
    digest = hashlib.sha256(json.dumps(intent, sort_keys=True, separators=(",", ":"),
                                      allow_nan=False).encode()).hexdigest()
    return scope, operation, digest


def read_receipt(db, request, family, identifier, body, key, *, method=None):
    if key is None:
        return None
    scope, operation, digest = key
    receipt = db.db.execute(
        f"SELECT intention,resultat FROM {db.schema}.web_recus WHERE dossier=%s AND operation=%s",
        (scope, operation)).fetchone()
    if receipt:
        if receipt[0] != digest:
            fail(409, "Cet identifiant d’opération a déjà confirmé une autre intention.")
        if family == "photos":
            privilege = {"PUT": "UPDATE", "POST": "INSERT", "DELETE": "DELETE"}[method or request.method]
            photo_records.require_access(db, identifier, "UPDATE" if body.get("media") else privilege, confirmed=receipt[1])
        return receipt[1]


def with_receipt(db, request, family, identifier, body, save):
    """Le reçu et l'écriture partagent la transaction de la session individuelle."""
    key = receipt_identity(db, request, family, identifier, body)
    if key is None:
        return save()
    scope, operation, digest = key
    db.db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (scope + str(operation),))
    receipt = read_receipt(db, request, family, identifier, body, key)
    if receipt is not None:
        return receipt
    result = jsonable_encoder(save())
    db.db.execute(f"INSERT INTO {db.schema}.web_recus (dossier,operation,intention,resultat) "
                  "VALUES (%s,%s,%s,%s)", (scope, operation, digest, Jsonb(result)))
    return result
