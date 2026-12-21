"""Composition différentielle. Les déclencheurs 910 contrôlent l'admission et la composition."""

from collections import defaultdict
import hashlib
import json
from typing import Literal
from uuid import UUID, uuid4

from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .heritage import LAND, PARENTS, TARGETS
from .map_reads import fail


COMPONENTS = {v: k for k, v in TARGETS.items() if k not in LAND}
TARGET_KEYS = {**COMPONENTS, "desordres": "desordre_id"}
ASSOCIATED = "ASSOCIATIONS"
PARENT = "PARENT"
OWN = "PROPRE"


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Addition(Contract):
    id: UUID | None = None
    famille: str
    objet: UUID
    contribue_emprise: StrictBool


class Composition(Contract):
    origine: Literal["PROPRE", "PARENT", "ASSOCIATIONS"]
    revision: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    ajouts: list[Addition] = Field(default_factory=list, max_length=500)
    retraits: list[UUID] = Field(default_factory=list, max_length=500)
    roles: dict[UUID, StrictBool] = Field(default_factory=dict, max_length=500)
    preuves: dict[str, str] | None = None


def digest(value):
    return hashlib.sha256(json.dumps(jsonable_encoder(value), sort_keys=True, allow_nan=False,
                                     separators=(",", ":")).encode()).hexdigest()


def collections(db, identifiers):
    rows = db.rows(f"""
        SELECT l.prestation_id,l.id,c.famille,(to_jsonb(l)->>c.cle)::uuid AS objet,l.contribue_emprise,
               l.cree_par,l.cree_le,l.xmin::text AS transaction
        FROM {db.schema}.prestations_objets l CROSS JOIN {db.schema}.cibles() c
        WHERE l.prestation_id=ANY(%s::uuid[]) AND to_jsonb(l)->>c.cle IS NOT NULL ORDER BY l.id
    """, (list(identifiers),))
    grouped = {identifier: [] for identifier in identifiers}
    for row in rows:
        grouped[row.pop("prestation_id")].append(row)
    result = {}
    for identifier, links in grouped.items():
        revision = digest(links)
        for row in links:
            del row["transaction"]
        result[identifier] = {"revision": revision, "liens": links}
    return result


def collection(db, identifier):
    return collections(db, [UUID(str(identifier))])[UUID(str(identifier))]


def label_objects(db, links):
    """Résoudre les objets puis leurs parents par lots, hors de la révision du pivot."""
    grouped = defaultdict(lambda: defaultdict(list))
    parents = defaultdict(lambda: defaultdict(list))
    for link in links:
        grouped[link["famille"]][link["objet"]].append(link)
    for family, objects in grouped.items():
        keys = PARENTS[family]
        for row in db.rows(f"SELECT id,designation,{','.join(keys)} FROM {db.schema}.{family} WHERE id=ANY(%s)",
                           (list(objects),)):
            for link in objects[row["id"]]:
                link["designation"] = row["designation"]
                for key, parent in keys.items():
                    if row[key]:
                        link["rattachement"] = {key: row[key]}
                        parents[parent][row[key]].append(link)
    for family, objects in parents.items():
        for row in db.rows(f"SELECT id,designation FROM {db.schema}.{family} WHERE id=ANY(%s)", (list(objects),)):
            for link in objects[row["id"]]:
                link["parent"] = row["designation"]
                link["famille_parent"] = family
    return links


def candidates(db, family, principal, identifier, start, end, undated, query, offset):
    if family not in TARGET_KEYS:
        fail(422, "Famille de liaison inconnue.")
    where = ["strpos(lower(coalesce(t.designation,'')),lower(%s))>0"]
    args = [query]
    if family in COMPONENTS:
        if principal not in PARENTS[family] or not identifier:
            fail(422, "Choisissez un principal compatible avec cette famille.")
        where.append(f"t.{principal}=%s")
        args.append(identifier)
    if start and end and start > end:
        fail(422, "Période inversée.")
    if start or end:
        where.append("((t.date_debut IS NULL AND %s) OR t.date_debut BETWEEN "
                     "coalesce(%s::date,'-infinity') AND coalesce(%s::date,'infinity'))")
        args.extend([undated, start, end])
    rows = db.rows(f"""SELECT t.id,t.designation,t.date_debut,GeometryType(t.geometry) AS forme
        FROM {db.source(family)} t WHERE {' AND '.join(where)}
        ORDER BY t.designation,t.id OFFSET %s LIMIT 51""", [*args, offset])
    for row in rows:
        row.update(famille=family, objet=row["id"])
    label_objects(db, rows[:50])
    return {"items": rows[:50], "suite": offset + 50 if len(rows) > 50 else None}


def source_versions(db, targets, inherited=None):
    """Relire les versions des cibles par famille, même pour le profil sans UPDATE."""
    # A disorder without its own drawing depends on its spatial parent as well.
    targets = {family: set(ids) for family, ids in targets.items()}
    disorders = targets.get("desordres", set())
    if disorders:
        parents = PARENTS["desordres"]
        rows = db.rows(f"SELECT id,{','.join(parents)} FROM {db.schema}.desordres WHERE id=ANY(%s) AND geometry IS NULL", (list(disorders),))
        for row in rows:
            for fk, family in parents.items():
                if row[fk]:
                    targets.setdefault(family, set()).add(row[fk])
                    if inherited is not None:
                        inherited[row["id"]] = f"{family}/{row[fk]}"
    versions = {}
    for family, ids in sorted(targets.items()):
        rows = db.rows(f"""SELECT t.id,encode(sha256(record_send(t)||xidsend(t.xmin)),'hex') AS revision
                FROM {db.schema}.{family} t WHERE t.id=ANY(%s::uuid[]) ORDER BY id""", (list(ids),))
        if len(rows) != len(ids):
            fail(409, "Une cible a disparu ou changé de famille.")
        versions.update({f"{family}/{row['id']}": row["revision"] for row in rows})
    return versions


def sources(db, targets):
    return digest(source_versions(db, targets))


def target_set(fields, links):
    targets = defaultdict(set)
    for item in links:
        targets[item["famille"]].add(UUID(str(item["objet"])))
    for fk, family in PARENTS["prestations"].items():
        if fields.get(fk):
            targets[family].add(UUID(str(fields[fk])))
    return targets


def prepared_collections(db, rows):
    """La collection intégrale et les preuves des sources, par page de prestations."""
    if not rows:
        return
    grouped = collections(db, [row["id"] for row in rows])
    targets = defaultdict(set)
    for row in rows:
        for family, ids in target_set(row, grouped[row["id"]]["liens"]).items():
            targets[family].update(ids)
    inherited = {}
    versions = source_versions(db, targets, inherited)
    labels = label_objects(db, [dict(link) for group in grouped.values() for link in group["liens"]])
    labels = {link["id"]: link for link in labels}
    for row in rows:
        group = grouped[row["id"]]
        own = target_set(row, group["liens"])
        keys = {f"{family}/{identifier}" for family, ids in own.items() for identifier in ids}
        keys.update(inherited[identifier] for identifier in own.get("desordres", ()) if identifier in inherited)
        group["sources"] = {key: versions[key] for key in sorted(keys)}
        row["associations"] = group
        row["objets"] = [labels[link["id"]] for link in group["liens"]]


class Links:
    def __init__(self, db, change, previous, fields):
        self.change = change
        current = previous["associations"] if previous else {"liens": [], "revision": None}
        if current["revision"] != change.revision:
            fail(409, "La collection d’associations a changé. Relisez la prestation.")
        links = {item["id"]: item for item in current["liens"]}
        removed = set(change.retraits)
        if (len(removed) != len(change.retraits) or removed.intersection(change.roles)
                or not removed.union(change.roles) <= links.keys()):
            fail(422, "Retraits ou changements de rôle incohérents.")
        targets = defaultdict(set)
        for item in links.values():
            targets[item["famille"]].add(item["objet"])
        for new in change.ajouts:
            if new.famille not in TARGET_KEYS or new.objet in targets[new.famille]:
                fail(422, "Cible inconnue ou déjà associée. Modifiez le rôle du lien existant.")
            targets[new.famille].add(new.objet)
        for fk, family in PARENTS["prestations"].items():
            if fields.get(fk):
                try:
                    targets[family].add(UUID(str(fields[fk])))
                except ValueError:
                    fail(422, "Identifiant de principal invalide.")
        self.targets = targets
        versions = source_versions(db, targets)
        if change.preuves is not None and any(change.preuves.get(key) != value for key, value in versions.items()):
            fail(409, "Une source de la composition a changé depuis la préparation.")
        self.revision = digest(versions)

    def withdraw(self, db, identifier):
        if self.change.retraits:
            db.db.execute(f"DELETE FROM {db.schema}.prestations_objets WHERE prestation_id=%s AND id=ANY(%s)",
                          (identifier, self.change.retraits))
        self.roles(db, identifier, False)

    def roles(self, db, identifier, role):
        ids = [key for key, value in self.change.roles.items() if value is role]
        if ids:
            db.db.execute(f"""UPDATE {db.schema}.prestations_objets SET contribue_emprise=%s
                WHERE prestation_id=%s AND id=ANY(%s) AND contribue_emprise<>%s""",
                (role, identifier, ids, role))

    def attach(self, db, identifier):
        self.roles(db, identifier, True)
        additions = defaultdict(list)
        for link in self.change.ajouts:
            additions[TARGET_KEYS[link.famille]].append((link.id or uuid4(), link.objet, link.contribue_emprise))
        for fk, pairs in sorted(additions.items()):
            ids, objects, roles = zip(*sorted(pairs, key=lambda pair: pair[1]))
            db.db.execute(f"""INSERT INTO {db.schema}.prestations_objets(prestation_id,id,{fk},contribue_emprise)
                SELECT %s,* FROM unnest(%s::uuid[],%s::uuid[],%s::boolean[])""", (identifier, list(ids), list(objects), list(roles)))

    def verify(self, db):
        # Admission et capture ont maintenant pris leurs verrous FOR SHARE côté SQL.
        if self.revision != sources(db, self.targets):
            fail(409, "Une source a changé pendant la composition.")
