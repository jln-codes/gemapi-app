"""Bornes, révisions et regroupements communs des rapports métier."""

from hashlib import sha256
import json
from typing import Annotated
from uuid import UUID

from pydantic import Field

from .map_reads import fail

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

    return visit(rows, 0)


