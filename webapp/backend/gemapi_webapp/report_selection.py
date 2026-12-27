"""Bornes, révisions et regroupements communs des rapports métier."""

from hashlib import sha256
import json
from typing import Annotated
from uuid import UUID

from pydantic import Field

from .map_reads import FAMILIES, display_name, fail
from .composition import TARGET_KEYS
from .heritage import MANAGEMENT_PARENTS

MAX_REPORT_ROWS = 750
MAX_GROUP_PLACEMENTS = 4500
MAX_REPORT_VERTICES = 1_000_000
Ids = Annotated[list[UUID], Field(max_length=1000)]


def verify_access(db, tables):
    required = [f"{db.schema}.{table}" for table in sorted(set(tables) | {"web_revisions"})]
    row, = db.rows("""
        SELECT bool_and(coalesce(has_table_privilege(to_regclass(name), 'SELECT'), false)) AS autorise
        FROM unnest(%s::text[]) relations(name)
    """, (required,))
    if not row["autorise"]:
        fail(403, "Les droits PostgreSQL de cette session ne permettent pas de lire toutes les données du rapport.")


def selection_revision(query, row):
    values = query.filtres.model_dump(mode="json")
    normalized_filters = {key: sorted(set(items)) for key, items in values.items() if items}
    return sha256(json.dumps(
        [normalized_filters, query.regroupements, row["counters"], row["effectif"], [str(item) for item in row["ids"]]],
        sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()).hexdigest()


def scope_summary(db, filters, rows, *, axes, references, structural, states, state_key, family):
    """Libellés des critères réellement sélectionnés, lus dans le même instantané."""
    values = filters.model_dump(mode="json")
    parts = []
    if values["objet"]:
        names = [row["designation"] or "Sans désignation" for row in rows]
        parts.append(f"Objets sélectionnés ({len(set(values['objet']))})" +
                     (f" : {', '.join(names[:4])}" + ("…" if len(names) > 4 else "") if names else ""))
    if values["annee"]:
        parts.append("Années : " + ", ".join(map(str, sorted(set(values["annee"])))))
    if len(set(values[state_key])) == 1:
        parts.append(states[values[state_key][0]])
    reads, args = [], {}
    for axis, identifiers in values.items():
        if not identifiers or axis not in {*references, *structural}:
            continue
        args[axis] = [str(identifier) for identifier in set(identifiers)]
        if axis in references:
            table, label = references[axis][:2]
        else:
            table = "troncons_virtuels_carte" if axis == "troncons_virtuels" else axis
            label = display_name(axis, "o")
        domain = "uuid" if isinstance(getattr(filters, axis)[0], UUID) else "text"
        reads.append(f"SELECT '{axis}' AS axis,id::text,{label} AS label FROM {db.schema}.{table} o "
                     f"WHERE o.id=ANY(%({axis})s::{domain}[])")
    matches = {}
    if reads:
        for record in db.rows(" UNION ALL ".join(reads), args):
            matches.setdefault(record["axis"], []).append(record["label"] or "Sans désignation")
    for axis, identifiers in args.items():
        labels = sorted(matches.get(axis, []))
        if axis == "urgence" and "jamais_observe" in identifiers:
            labels.append("Jamais observé")
        missing = len(identifiers) - len(labels)
        if missing:
            labels.append(f"{missing} valeur(s) indisponible(s)")
        summary = ", ".join(labels[:4])
        if len(labels) > 4:
            summary += f" (+ {len(labels) - 4})"
        parts.append(f"{axes[axis]} : {summary}")
    return " · ".join(parts or [family])


def distinct_records(rows):
    return list({row["id"]: row for row in rows}.values())


def group_records(rows, criteria, values_for, totals_for):
    placements = 0

    def visit(records, depth):
        nonlocal placements
        if depth == len(criteria):
            placements += len(records)
            if placements > MAX_GROUP_PLACEMENTS:
                fail(413, "Le regroupement crée trop de lignes. Précisez le périmètre ou choisissez des axes plus ciblés.")
            return []
        axis = criteria[depth]
        buckets = {}
        for row in records:
            for identifier, label in values_for(row, axis):
                bucket = buckets.setdefault(identifier, (label, {}))
                bucket[1][row["id"]] = row
        nodes = []
        for identifier, (label, members) in sorted(
            buckets.items(), key=lambda item: (item[0] is None, item[1][0].casefold(), item[0] or "")
        ):
            values = list(members.values())
            nodes.append({"axis": axis, "id": identifier, "label": label,
                          "row_ids": list(members), "totals": totals_for(values),
                          "children": visit(values, depth + 1)})
        return nodes

    return visit(distinct_records(rows), 0)


def associations(db, rows, *, disorders=False):
    """Lire les identités et rôles du pivot en un lot, sans charger les géométries courantes."""
    if not rows:
        return
    by_id = {row["id"]: row for row in rows}
    for row in rows:
        row["associations"] = []
    if disorders:
        subject = "l.desordre_id"
        targets = {"prestations": "prestation_id"}
    else:
        subject = "l.prestation_id"
        targets = TARGET_KEYS
    parts = []
    for family, fk in targets.items():
        title = FAMILIES[family].title.replace("'", "''")
        joins, labels = [], []
        for column, parent in MANAGEMENT_PARENTS[family].items():
            alias = "support_" + parent
            joins.append(f"LEFT JOIN {db.schema}.{parent} {alias} ON {alias}.id=t.{column}")
            labels.append(f"CASE WHEN {alias}.id IS NOT NULL THEN {display_name(parent,alias)} END")
        parts.append(f"""SELECT {subject}::text AS subject,l.id::text AS lien,t.id::text AS id,
            '{family}' AS famille,'{title}' AS famille_libelle,{display_name(family,'t')} AS designation,
            coalesce({','.join(labels)}) AS parent,l.contribue_emprise FROM {db.schema}.prestations_objets l
            JOIN {db.schema}.{family} t ON t.id=l.{fk} {' '.join(joins)}
            WHERE {subject}=ANY(%(ids)s::uuid[])""")
    for link in db.rows(" UNION ALL ".join(parts) + " ORDER BY famille,designation,id,lien", {"ids": list(by_id)}):
        by_id[link.pop("subject")]["associations"].append(link)
