"""Périmètre terrain lu dans la transaction de l'utilisateur PostgreSQL."""

import hashlib
import json
import os
from uuid import UUID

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
    components = [instance, epoch, row["base"], row["schema"], row["role"], fingerprint]
    # Les dossiers antérieurs à CRS-01 proviennent exclusivement de CC50.
    if db.crs.srid != 3950:
        components.append(db.crs.srid)
    subject = json.dumps(components)
    return {
        "instance": instance,
        "generation": epoch,
        "modele": fingerprint,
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
    families = tuple(
        dict.fromkeys([family, "observations", "photos"] + (["digues_reperes"] if family == "digues" else []))
    )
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
        if name == "ouvrages_hydrauliques":
            for field in editing.OBJECT_LINKS:
                prepare_options(
                    "lien_" + field, (row["cible"] for row in state["objets_lies"] if row["champ"] == field)
                )
        forms[name] = {
            "champs": desc,
            "options": options,
            "choix_partiels": partial,
            "droits": rights[name],
            "titre": FAMILIES[name].title,
        }
    river = (
        identifier
        if family == "cours_eau"
        else state["champs"].get("riviere_id") or state["champs"].get("cours_eau_id")
    )
    previews = (
        db.rows(
            f"""SELECT id, nom, md5(encode(ST_AsEWKB(geom),'hex')) AS signature,
            ST_AsGeoJSON(ST_Transform(geom,4326))::json AS geometry FROM {db.schema}.cours_eau
            WHERE id=%s AND {db.schema}.cours_eau_reference_admissible(geom,direction,valide)""",
            (river,),
        )
        if river
        else []
    )
    return {
        "apercu": previews[0] if previews else None,
        "identite": identity(db),
        "formulaires": forms,
        "objet": state,
        "fiche": db.detail(family, identifier),
        "famille": family,
        "relations": db.relations(family, identifier, 0, 50),
    }


def check_references(db, family, body):
    expected = {}
    for field in editing.describe(db, family):
        target = body.champs.get(field["name"])
        if field["reference"] and target is not None:
            expected[field["name"]] = (field["reference"], [str(target)])
    if body.repere:
        expected["repere.riviere_id"] = ("cours_eau", [str(body.repere.riviere_id)])
    for change in body.liens or ():
        if (
            family == "ouvrages_hydrauliques"
            and change.action == "ajouter"
            and change.champ in editing.OBJECT_LINKS
        ):
            entry = expected.setdefault("lien_" + change.champ, (editing.OBJECT_LINKS[change.champ], []))
            entry[1].append(str(change.cible))
    if expected.keys() != body.references.keys():
        fail(409, "Vérifiez les références du dossier préparé.")
    for key, (relation, ids) in sorted(expected.items()):
        proofs = body.references[key]
        if set(ids) != proofs.keys() or len(ids) > 500:
            fail(409, "Sélection de références incomplète.")
        rows = db.rows(
            f"""SELECT p.id::text AS id,encode(sha256(record_send(p)),'hex') AS revision
                         FROM {db.schema}.{quote_identifier(relation)} p
                         WHERE p.id::text=ANY(%s::text[]) ORDER BY p.id""",
            (ids,),
        )
        if {r["id"]: r["revision"] for r in rows} != proofs:
            fail(409, "Un rattachement ou un référentiel a changé depuis la préparation.")
