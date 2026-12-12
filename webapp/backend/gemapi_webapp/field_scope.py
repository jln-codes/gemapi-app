"""Périmètre terrain lu dans la transaction de l'utilisateur PostgreSQL."""

from contextlib import ExitStack
import hashlib
import json
import os
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from gemapi.compatibility import MODEL_VERSION
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from . import editing, photo_records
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
    if body.capture_parent and not any(f.get("parent_unique") and body.champs.get(f["name"]) for f in fields):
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
        if {r["id"]: r["revision"] for r in rows} != proofs:
            fail(409, "Un rattachement ou un référentiel a changé depuis la préparation.")

def with_receipt(db, request, family, identifier, body, save):
    """Le reçu et l'écriture partagent la transaction de la session individuelle."""
    scope = request.headers.get("x-gemapi-terrain")
    value = request.headers.get("operation-id")
    if value is None:
        if scope is not None:
            fail(428, "Identifiant d’opération terrain requis.")
        return save()
    if identifier is None:
        fail(422, "Un UUID métier est requis pour ce reçu.")
    if scope is None:
        if family != "photos":
            fail(422, "Un dossier terrain est requis pour ce reçu.")
        scope = identity(db)["proprietaire"]
    try:
        operation = UUID(value)
    except ValueError:
        fail(422, "Identifiant d’opération invalide.")
    # La clé provient de l’identité calculée dans cette transaction, vérifiée
    # par check_replay() pour le terrain ou établie ici pour le bureau.
    intent = [request.method, family, str(identifier), request.headers.get("if-match"), body]
    digest = hashlib.sha256(json.dumps(intent, sort_keys=True, separators=(",", ":"),
                                      allow_nan=False).encode()).hexdigest()
    db.db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",
                  (scope + str(operation),))
    receipt = db.db.execute(
        f"SELECT intention,resultat FROM {db.schema}.web_recus WHERE dossier=%s AND operation=%s",
        (scope, operation)).fetchone()
    if receipt:
        if receipt[0] != digest:
            fail(409, "Cet identifiant d’opération a déjà confirmé une autre intention.")
        if family == "photos":
            privilege = {"PUT": "UPDATE", "POST": "INSERT", "DELETE": "DELETE"}[request.method]
            photo_records.require_access(db, identifier, "UPDATE" if body.get("media") else privilege, confirmed=receipt[1])
        return receipt[1]
    result = jsonable_encoder(save())
    db.db.execute(f"INSERT INTO {db.schema}.web_recus (dossier,operation,intention,resultat) "
                  "VALUES (%s,%s,%s,%s)", (scope, operation, digest, Jsonb(result)))
    return result
