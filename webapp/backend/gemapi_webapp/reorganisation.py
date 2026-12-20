"""Plans individuels de réorganisation sur les familles du catalogue 908."""

from datetime import date

from psycopg.types.json import Jsonb
from pydantic import Field, StrictBool

from . import editing
from .composition import COMPONENTS, TARGET_KEYS, Contract, sources
from .heritage import LAND, PARENTS
from .map_reads import fail


class Reclassification(Contract):
    destination: str
    qualification: dict = Field(max_length=4)
    conserver_details: StrictBool = False


COMMON = {"designation", "commentaire", "cote_id", "position_id", "date_debut", "date_fin", "valid", "geometry"}


def require_rights(db, source, destination=None):
    if source not in TARGET_KEYS or (destination is not None and
            (destination not in COMPONENTS or source == destination)):
        fail(422, "Transition de famille inconnue.")
    rights = editing.capabilities(db)
    if not rights[source]["reclassement"] or (destination and not rights[destination]["creation"]):
        fail(403, "Le reclassement requiert les droits Patrimoine.")


def related(db, family, identifier, lock=False):
    key = TARGET_KEYS[family]
    return db.rows(f"""
        SELECT l.id,l.prestation_id,l.contribue_emprise,p.designation,p.mode_geometrique,p.origine_mesures,p.capture_le,
               e.nombre_points,e.longueur_m,e.surface_m2,{db.schema}.support(to_jsonb(p)) AS principal,
               encode(sha256(record_send(p)||xidsend(p.xmin)),'hex') AS revision
        FROM {db.schema}.prestations_objets l JOIN {db.schema}.prestations p ON p.id=l.prestation_id
        JOIN {db.schema}.prestations_effectives e ON e.id=p.id
        WHERE l.{key}=%s ORDER BY p.id {"FOR SHARE OF p,l" if lock else ""}
    """, (identifier,))


def transfer(db, family, identifier, fields, evidence):
    parent = {key: str(fields[key]) for key in PARENTS[family] if fields.get(key)}
    links = related(db, family, identifier, True)
    evidence["liens"] = links
    evidence["parent"] = sources(db, {LAND[key]: {value} for key, value in parent.items()})
    return [{**link, "hors_branche": parent != link["principal"]} for link in links]


def inspect(db, family, identifier, *, lock=False):
    state = editing.snapshot(db, family, identifier, lock=lock)
    fields = state["champs"]
    fk = TARGET_KEYS[family]
    support = fields
    indirect = next((name for name in COMPONENTS.values() if fields.get(name)), None)
    if indirect:
        support = editing.snapshot(db, PARENTS[family][indirect], fields[indirect], lock=lock)["champs"]
    parent = {key: value for key, value in support.items() if key in LAND and value}
    shape = (fields["geometry"] or {}).get("type")
    targets = {}
    for key in COMPONENTS:
        if key == family:
            continue
        targets[key] = {
            "forme_compatible": shape in editing.ALLOWED_SHAPES[key],
            "parent_compatible": bool(parent.keys() & PARENTS[key].keys()),
            "qualification": sorted((set(editing.FIELDS[key].split()) - COMMON)
                                    | ({"date_debut"} if family == "desordres" else set())),
            "specifiques": {k: v for k, v in fields.items() if v is not None
                            and k not in LAND and (k not in COMMON or
                                (family == "desordres" and k in {"date_debut", "date_fin"}) or
                                (key == "parties_physiques" and k == "position_id"))},
        }
    dependencies = db.rows(f"""
        SELECT {db.schema}.revision_reclassement(%s,%s) AS revision,
            count(*) AS observations, count(*) FILTER (WHERE urgence_id<>'RefUrgence:99') AS urgences,
            (SELECT count(*) FROM {db.schema}.photos p JOIN {db.schema}.observations o
             ON p.observation_id=o.id WHERE o.{fk}=%s) AS photos
        FROM {db.schema}.observations WHERE {fk}=%s
    """, (family, identifier, identifier, identifier))[0]
    if family in COMPONENTS:
        dependencies["desordres"] = db.db.execute(
            f"SELECT count(*) FROM {db.schema}.desordres WHERE {fk}=%s", (identifier,)).fetchone()[0]
        dependencies["principales"] = db.rows(f"""SELECT id,designation,origine_mesures,capture_le,
                nombre_points,longueur_m,surface_m2 FROM {db.schema}.prestations_effectives WHERE {fk}=%s ORDER BY id""",
                (identifier,))
    checks = [f"SELECT '{key}' AS famille FROM {db.schema}.{key} WHERE id=%s"
              for key in TARGET_KEYS if key != family]
    collisions = db.rows(" UNION ALL ".join(checks), [identifier] * len(checks))
    return {"source": family, "objet": state, "destinations": targets, "parent": parent,
            "collisions": [r["famille"] for r in collisions],
            "dependances": dependencies, "associations": related(db, family, identifier, lock)}


def reclassify(db, source, identifier, body, confirm):
    plan = inspect(db, source, identifier, lock=True)
    target = plan["destinations"][body.destination]
    deps = plan["dependances"]
    parents = sources(db, {LAND[k]: {v} for k, v in plan["parent"].items()})
    token = confirm([deps["revision"], plan["associations"], parents])
    if plan["collisions"]:
        fail(409, "L’UUID est déjà utilisé par une autre famille.")
    if not target["forme_compatible"]:
        fail(422, "La famille cible n’accepte pas cette géométrie.")
    if not target["parent_compatible"]:
        fail(422, "Le support actuel ne peut pas porter la cible.")
    if source == "desordres" and deps["urgences"]:
        fail(422, "Reclassement impossible. Une ou plusieurs observations comportent un niveau d’urgence défini, réservé aux désordres. Si cette urgence est erronée, corrigez-la en Indéfini avant de reclasser.")
    if source == "desordres":
        tracking = body.qualification.get("date_debut")
        try:
            if not isinstance(tracking, str) or date.fromisoformat(tracking).isoformat() != tracking:
                raise ValueError
        except ValueError:
            fail(422, "Renseignez une date de début de suivi patrimonial valide.")
    if set(body.qualification) != set(target["qualification"]):
        fail(422, "Précisez exactement les attributs de qualification de la destination.")
    for name, value in body.qualification.items():
        if value is not None and type(value) is not (bool if name == "invasive" else str):
            fail(422, "Type de qualification incorrect.")
    db.db.execute(f"SELECT {db.schema}.reclasser(%s,%s,%s,%s,%s,%s)",
                  (source, body.destination, identifier, deps["revision"], Jsonb(body.qualification),
                   body.conserver_details))
    db.db.execute("SET CONSTRAINTS ALL IMMEDIATE")
    return {"famille": body.destination, "objet": editing.snapshot(db, body.destination, identifier),
            "avant": plan, "contexte": "bureau", "plan": token}
