"""Périmètre terrain lu dans la transaction de l'utilisateur PostgreSQL."""

import hashlib
import json
import os
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from psycopg.types.json import Jsonb
from . import editing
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
        "version_modele": 901,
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
    families = dict.fromkeys((family, "observations", "photos"))
    forms = {}
    for name in families:
        desc = editing.describe(db, name)
        options = {}
        partial = []

        def prepare_options(key, selected=()):
            rows = editing.options(db, name, key, "", 0, None, descriptor=desc)
            if len(rows) > 50:
                partial.append(key)
            choices = {item["id"]: item for item in rows[:50]}
            for identifier in selected:
                if identifier is not None and str(identifier) not in choices:
                    for item in editing.options(db, name, key, "", 0, str(identifier), descriptor=desc):
                        choices[item["id"]] = item
            options[key] = list(choices.values())

        for field in desc:
            if field["reference"]:
                key = field["name"]
                prepare_options(key, [state["champs"].get(key)] if name == family else ())
        forms[name] = {
            "champs": desc,
            "options": options,
            "choix_partiels": partial,
            "droits": rights[name],
            "titre": FAMILIES[name].title,
        }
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
    if scope is None or identifier is None:
        fail(422, "Un dossier terrain et un UUID métier sont requis pour ce reçu.")
    try:
        operation = UUID(value)
    except ValueError:
        fail(422, "Identifiant d’opération invalide.")
    # check_replay() a validé le dossier dans cette transaction. Le rôle,
    # la base, le schéma, la génération, le modèle et le SCR entrent dans sa clé.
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
        return receipt[1]
    result = jsonable_encoder(save())
    db.db.execute(f"INSERT INTO {db.schema}.web_recus (dossier,operation,intention,resultat) "
                  "VALUES (%s,%s,%s,%s)", (scope, operation, digest, Jsonb(result)))
    return result
