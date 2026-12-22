"""Lecture paginée de la filiation de gestion pour la projection de Carte."""

import hashlib
import json
from uuid import UUID

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict, Field

from . import composition, editing, field_scope
from .heritage import HeritageTarget, MANAGEMENT_PARENTS
from .map_reads import FAMILIES, fail
from .map_routes import photo_original_metadata
from .territorial_routes import read_territory, TABLES

SELECTABLE = frozenset(MANAGEMENT_PARENTS) - {
    "troncons_virtuels", "prestations", "desordres", "observations", "photos",
}
HISTORY = {"desordres", "observations", "prestations", "photos"}
PAGE_ROWS = 64
PAGE_BYTES = 8 * 1024 * 1024


class PerimeterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    choix: list[HeritageTarget] = Field(default_factory=list, max_length=128)
    tout: bool = False
    historique: bool = True
    empreinte: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    famille: str | None = None
    apres: UUID | None = None
    champ: str | None = Field(default=None, max_length=64)
    offset: int = Field(default=0, ge=0, le=2**31 - 1)
    revisions_seules: bool = False
    objets: list[UUID] = Field(default_factory=list, max_length=PAGE_ROWS)
    photos_par_album: int | None = Field(default=None, ge=0, le=2**31 - 1)


def scope_ctes(db, choice, *, whole=False, history=True):
    """Descendre de la sélection, puis remonter les seuls parents nécessaires.

    Les ancêtres ajoutés en remontant n'élargissent jamais le périmètre à leurs
    autres descendants. Les liens descriptifs restent des attributs des fiches.
    """
    args = {}
    statements = []
    families = tuple(MANAGEMENT_PARENTS)
    for family, parents in MANAGEMENT_PARENTS.items():
        ids = sorted({target.id for target in choice if target.famille == family})
        args[family] = ids
        selection = "true" if whole else f"id=ANY(%({family})s::uuid[])"
        statements.append(f"selected_{family} AS (SELECT id FROM {db.schema}.{family} WHERE {selection})")
        branches = [f"SELECT id FROM selected_{family}"]
        if not whole:
            branches.extend(
                f"SELECT child.id FROM down_{parent} link JOIN {db.schema}.{family} child ON child.{key}=link.id"
                for key, parent in parents.items()
            )
        if not history and family in HISTORY:
            branches = [f"SELECT id FROM selected_{family} WHERE false"]
        statements.append(f"down_{family} AS ({' UNION '.join(branches)})")

    for family in reversed(families):
        # L’hydrographie est un contexte indépendant. Seuls les cours d’eau
        # explicitement sélectionnés apportent leurs historiques directs.
        branches = [f"SELECT id FROM {db.schema}.cours_eau" if family == "cours_eau" else f"SELECT id FROM down_{family}"]
        branches.extend(
            f"SELECT child.{key} FROM scope_{child} link JOIN {db.schema}.{child} child USING (id) "
            f"WHERE child.{key} IS NOT NULL"
            for child, parents in MANAGEMENT_PARENTS.items()
            for key, parent in parents.items() if parent == family
        )
        statements.append(f"scope_{family} AS ({' UNION '.join(branches)})")
    return "WITH " + ", ".join(statements), args


def load(db, body):
    if body.tout == bool(body.choix):
        fail(422, "Choisissez tout le patrimoine ou une sélection patrimoniale.")
    if not body.tout and not body.historique and all(target.famille == "cours_eau" for target in body.choix):
        fail(422, "Choisissez un patrimoine pour une nouvelle campagne de suivi.")
    if any(target.famille not in SELECTABLE for target in body.choix):
        fail(422, "Sélectionnez une branche patrimoniale.")
    if body.famille is not None and body.photos_par_album is not None:
        fail(422, "Le plafond de photographies s’applique à l’estimation du périmètre.")
    if body.famille is None and (body.empreinte or body.apres or body.champ or body.offset
                                 or body.revisions_seules or body.objets):
        fail(422, "Page du périmètre incomplète.")
    if body.famille is not None and (body.famille not in MANAGEMENT_PARENTS or not body.empreinte):
        fail(422, "Famille ou empreinte de périmètre invalide.")
    if (body.champ and (body.apres or body.revisions_seules or body.objets)) or (not body.champ and body.offset):
        fail(422, "Pagination du périmètre invalide.")
    context = field_scope.identity(db)
    revisions = db.rows(f"SELECT famille, revision::text FROM {db.schema}.web_revisions ORDER BY famille")
    rights = editing.capabilities(db)
    choice = sorted({(t.famille, str(t.id)) for t in body.choix})
    ctes, args = scope_ctes(db, body.choix, whole=body.tout, history=body.historique)
    # Une écriture hors périmètre ne doit pas invalider une visite en préparation.
    # Les UUID couvrent les entrées/sorties, xmin change même à contenu identique.
    signatures = " UNION ALL ".join(
        f"SELECT '{name}' AS famille, md5(string_agg(t.id::text || ':' || t.xmin::text, ',' ORDER BY t.id)) AS marque "
        f"FROM scope_{name} s JOIN {db.schema}.{name} t USING(id)"
        for name in MANAGEMENT_PARENTS
    )
    # Une association peut viser une cible hors périmètre. Inclure ses versions
    # et celles des supports des désordres hérités dans la marque de préparation.
    linked = f"SELECT l.*,l.xmin::text AS version FROM {db.schema}.prestations_objets l JOIN scope_prestations s ON s.id=l.prestation_id"
    dependencies = []
    for family, fk in composition.TARGET_KEYS.items():
        dependencies.append(f"SELECT '{family}' AS famille,t.id,t.xmin::text AS version FROM {db.schema}.{family} t JOIN liens l ON l.{fk}=t.id")
    for fk, family in editing.PARENTS["desordres"].items():
        dependencies.append(f"SELECT '{family}',t.id,t.xmin::text FROM {db.schema}.{family} t JOIN {db.schema}.desordres d ON d.{fk}=t.id JOIN liens l ON l.desordre_id=d.id WHERE d.geometry IS NULL")
    scoped = db.rows(f"""{ctes}, liens AS ({linked}), sources AS ({' UNION '.join(dependencies)})
        {signatures} UNION ALL
        SELECT 'prestations_objets',md5(string_agg(id::text||':'||version,',' ORDER BY id)) FROM liens
        UNION ALL SELECT 'sources_prestations',md5(string_agg(famille||':'||id::text||':'||version,',' ORDER BY famille,id)) FROM sources
        UNION ALL SELECT 'decoupages',md5(string_agg(t.id::text||':'||t.xmin::text,',' ORDER BY t.id))
        FROM {db.schema}.troncons_virtuels t JOIN scope_digues s ON s.id=t.digue_id
        ORDER BY famille""", args)
    catalogues = [r for r in revisions if r["famille"] not in MANAGEMENT_PARENTS and r["famille"] != "prestations_objets"]
    version = hashlib.sha256(json.dumps([context, scoped, catalogues, rights, choice, body.tout, body.historique], sort_keys=True).encode()).hexdigest()
    if body.empreinte and body.empreinte != version:
        fail(409, "Le périmètre a changé pendant la préparation. Recommencez le téléchargement.")

    if body.champ:
        descriptor = editing.describe(db, body.famille)
        rows = editing.options(db, body.famille, body.champ, "", body.offset, None, descriptor=descriptor)
        return {"empreinte": version, "items": rows[:50],
                "suite": body.offset + 50 if len(rows) > 50 else None}

    if body.famille is None:
        totals = " UNION ALL ".join(
            f"SELECT '{name}' AS famille, (SELECT count(*) FROM scope_{name}) AS effectif, "
            f"(SELECT count(*) FROM selected_{name}) AS selection"
            for name in MANAGEMENT_PARENTS
        )
        counts = db.rows(f"{ctes} {totals}", args)
        if not body.tout and sum(row["selection"] for row in counts) != len(choice):
            fail(404, "Une branche du périmètre n’est plus disponible.")
        result = {"identite": context, "empreinte": version, "revisions": revisions,
                "effectifs": {row["famille"]: row["effectif"] for row in counts},
                "parents": MANAGEMENT_PARENTS,
                "marques": {r["famille"]: r["marque"] for r in scoped},
                "formulaires": {
                    name: {"champs": editing.describe(db, name), "droits": rights[name],
                           "titre": FAMILIES[name].title}
                    for name in MANAGEMENT_PARENTS
                }}
        if body.photos_par_album is not None:
            result["territoires"] = {key: read_territory(db, key, True) for key in TABLES}
            result["ensembles_lidar"] = db.rows(f"""{ctes}
                SELECT 'SE' AS type,id::text FROM scope_systemes UNION ALL
                SELECT 'AH',id::text FROM scope_ah ORDER BY type,id""", args)
            result["estimation"] = estimate(db, ctes, args, counts, body.photos_par_album if body.historique else 0)
            extra_bytes = len(json.dumps(jsonable_encoder(result["territoires"]), ensure_ascii=False).encode())
            result["estimation"]["octets_donnees"] += extra_bytes
            result["estimation"]["octets_total"] += extra_bytes
        return result

    family = body.famille
    args.update(apres=body.apres, limite=PAGE_ROWS + 1)
    selected = ""
    if body.objets:
        args["objets"] = body.objets
        selected = " AND id=ANY(%(objets)s::uuid[])"
    ctes += (f", page AS (SELECT id FROM scope_{family} "
             f"WHERE (%(apres)s::uuid IS NULL OR id>%(apres)s){selected} ORDER BY id LIMIT %(limite)s)")
    columns = f"t.id, {editing.ROW_REVISION} AS revision" if body.revisions_seules else editing.snapshot_columns(family, db.schema)
    rows = db.rows(
        f"{ctes} SELECT {columns} "
        f"FROM {db.schema}.{family} t JOIN page ON t.id=page.id ORDER BY t.id", args,
    )
    if family == "prestations" and not body.revisions_seules:
        composition.prepared_collections(db, rows[:PAGE_ROWS])
    if family == "digues" and not body.revisions_seules and rows:
        divisions = editing.divisions(db,[row["id"] for row in rows[:PAGE_ROWS]])
        for row in rows[:PAGE_ROWS]:
            row["decoupage"] = divisions[str(row["id"])]
    items = []
    size = 0
    for row in rows[:PAGE_ROWS]:
        extra = {key: row.pop(key) for key in ("associations", "objets", "decoupage") if key in row}
        item = row if body.revisions_seules else editing.snapshot_row(family, row, extra)
        # Le budget concerne la page transférée. Les familles et les UUID
        # n'imposent aucun plafond sur la taille du périmètre assemblé.
        encoded = jsonable_encoder(item)
        size += len(json.dumps(encoded, ensure_ascii=False, separators=(",", ":")).encode())
        if size > PAGE_BYTES:
            if not items:
                fail(413, "Une fiche dépasse la taille maximale d’une page de préparation.")
            break
        items.append(encoded)
    return {"empreinte": version, "items": items,
            "suite": items[-1]["id"] if len(rows) > len(items) else None}


def estimate(db, ctes, args, counts, limit):
    """Mesurer la représentation JSON et les fichiers existants sans les lire."""
    projections = [
        f"SELECT coalesce(sum(octet_length(row_to_json(candidate)::text)),0) AS octets FROM "
        f"(SELECT {editing.snapshot_columns(name, db.schema)} FROM {db.schema}.{name} t "
        f"JOIN scope_{name} USING (id)) candidate"
        for name, count in ((row["famille"], row["effectif"]) for row in counts) if count
    ]
    data_bytes = sum(row[0] for row in db.db.execute(f"{ctes} {' UNION ALL '.join(projections)}", args)) if projections else 0
    # Le pivot est transporté avec les fiches de prestation, en plus des
    # colonnes de la ligne. Compter les deux représentations et leurs preuves.
    extra, = db.db.execute(f"""{ctes} SELECT
        (SELECT coalesce(sum(2*octet_length(row_to_json(l)::text)+512),0)
         FROM {db.schema}.prestations_objets l JOIN scope_prestations s ON l.prestation_id=s.id)
        + (SELECT coalesce(sum(octet_length(row_to_json(segment)::text)+100),0) FROM
           (SELECT t.id,t.designation,t.debut_m,t.fin_m FROM {db.schema}.troncons_virtuels_carte t
            JOIN scope_digues s ON s.id=t.digue_id) segment)""", args).fetchone()
    data_bytes += extra + 400 * next((row["effectif"] for row in counts if row["famille"] == "prestations"), 0)
    selected = []
    albums = {}
    if limit:
        photos = db.rows(f"""
            {ctes} SELECT p.id, p.prestation_id, p.observation_id, p.storage_key
            FROM {db.schema}.photos p JOIN scope_photos USING (id) WHERE p.storage_key IS NOT NULL
            ORDER BY p.prestation_id, p.observation_id, coalesce(p.date_photo,
              (SELECT date_observation FROM {db.schema}.observations WHERE id=p.observation_id),
              (SELECT date_fin FROM {db.schema}.prestations WHERE id=p.prestation_id)) DESC NULLS LAST, p.id
        """, args)
        for row in photos:
            album = row["prestation_id"], row["observation_id"]
            if albums.get(album, 0) >= limit:
                continue
            try:
                original = photo_original_metadata(row["storage_key"])
            except HTTPException as error:
                if error.status_code in (404, 413):
                    continue
                raise
            selected.append({"id": row["id"], **original})
            albums[album] = albums.get(album, 0) + 1
    photo_bytes = sum(item["octets"] for item in selected)
    return {
        "fiches": sum(row["effectif"] for row in counts),
        "photos": len(selected),
        "octets_donnees": data_bytes,
        "octets_photos": photo_bytes,
        "octets_total": data_bytes + photo_bytes,
        "originaux": selected,
    }
