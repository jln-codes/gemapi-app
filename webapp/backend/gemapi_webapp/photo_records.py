"""Fiches photographiques des deux familles de parents."""

from .map_reads import display_name, fail

PARENT_COLUMNS = {"prestations": "prestation_id", "observations": "observation_id"}
PHOTO_FIELDS = "designation date_photo commentaire valid"


def children(db, family, identifier):
    parent = PARENT_COLUMNS[family]
    date = "date_fin" if family == "prestations" else "date_observation"
    columns = ", ".join(f"'{name}',p.{name}" for name in (*PHOTO_FIELDS.split(), *PARENT_COLUMNS.values()))
    return db.rows(f"""SELECT p.id, encode(sha256(record_send(p) || xidsend(p.xmin)),'hex') AS revision,
                  {display_name('photos','p')} AS libelle,
                  p.storage_key IS NOT NULL AS reference_fichier, jsonb_build_object({columns}) AS champs
        FROM {db.schema}.photos p WHERE p.{parent}=%s ORDER BY coalesce(p.date_photo,
        (SELECT {date} FROM {db.schema}.{family} WHERE id=p.{parent})) DESC NULLS LAST,p.id""", (identifier,))


def parent_permissions(db):
    rows = db.rows(f"""SELECT parent, operation FROM (VALUES (true,'prestations'), (false,'observations')) p(is_prestation,parent)
        CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE')) ops(operation)
        WHERE {db.schema}.photo_parent_editable(is_prestation,operation) ORDER BY parent""")
    return {op: [r['parent'] for r in rows if r['operation'] == op] for op in ('INSERT','UPDATE','DELETE')}


def require_access(db, identifier, operation, *, confirmed=None):
    # SELECT reste possible pour les deux parents, même si la politique retire les lignes de l'UPDATE.
    current = db.rows(f"SELECT prestation_id IS NOT NULL AS prestation FROM {db.schema}.photos WHERE id=%s", (identifier,))
    parents = {r['prestation'] for r in current}
    if confirmed is not None:
        parents.add(confirmed['champs']['prestation_id'] is not None)
    if parents and not db.rows(f"SELECT bool_and({db.schema}.photo_parent_editable(parent,%s)) AS ok "
                               "FROM unnest(%s::boolean[]) p(parent)", (operation, list(parents)))[0]['ok']:
        fail(403, "Écriture non autorisée pour ce parent photographique.")
