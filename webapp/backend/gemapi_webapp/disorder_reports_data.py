"""Sélection de désordres par filiation de gestion, état et observation actuelle."""

from collections import Counter
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .heritage import MANAGEMENT_PARENTS, ancestor_ctes, descendant_ctes_for_selection, descendant_families
from .map_reads import FAMILIES, display_name, fail
from .report_selection import Ids, MAX_REPORT_ROWS, MAX_REPORT_VERTICES, associations, distinct_records, group_records, scope_summary, selection_revision, verify_access
from .surveillance import NEVER_OBSERVED, OBSERVATION_ORDER, latest_observation

STRUCTURAL = {key: FAMILIES[key].title for key in MANAGEMENT_PARENTS
              if key != "desordres" and "desordres" in descendant_families(key)}
REFERENCES = {
    "commune": ("communes", "nom", "Communes"),
    "categorie": ("categories_desordre", "libelle", "Catégories"),
    "type": ("types_desordre", "libelle", "Types de désordre"),
    "urgence": ("urgences", "libelle", "Urgence actuelle"),
}
STATES = {"actif": "Actif", "archive": "Archivé"}
AXES = {"etat": "État", "annee": "Année de début", **{k: spec[2] for k, spec in REFERENCES.items()}, **STRUCTURAL}
REPORT_TABLES = {*STRUCTURAL, *(t for t, _, _ in REFERENCES.values()),
                 "desordres", "observations", "photos", "suites_apporter", "cotes", "positions", "prestations_objets", "prestations", *MANAGEMENT_PARENTS["prestations"].values()}
Codes = Annotated[list[Annotated[str, Field(min_length=1, max_length=80)]], Field(max_length=1000)]
MAX_OBSERVATIONS = 3000
MAX_PHOTOS = 600


class ReportFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    objet: Ids = Field(default_factory=list)
    annee: list[Annotated[int, Field(ge=1, le=9999)]] = Field(default_factory=list, max_length=1000)
    etat: list[Literal["actif", "archive"]] = Field(default_factory=lambda: ["actif"], max_length=2)
    commune: Ids = Field(default_factory=list)
    categorie: Codes = Field(default_factory=list)
    type: Codes = Field(default_factory=list)
    urgence: Codes = Field(default_factory=list)
    systemes: Ids = Field(default_factory=list)
    digues: Ids = Field(default_factory=list)
    ah: Ids = Field(default_factory=list)
    ah_ouvrage: Ids = Field(default_factory=list)
    ah_sections: Ids = Field(default_factory=list)
    ah_stockage: Ids = Field(default_factory=list)
    milieux_naturels: Ids = Field(default_factory=list)
    parties_physiques: Ids = Field(default_factory=list)
    structures_constitutives: Ids = Field(default_factory=list)
    equipements_mesure: Ids = Field(default_factory=list)
    reseaux_equipements: Ids = Field(default_factory=list)
    ouvrages_hydrauliques: Ids = Field(default_factory=list)
    ouvrages_particuliers: Ids = Field(default_factory=list)
    cheminements: Ids = Field(default_factory=list)
    vegetation: Ids = Field(default_factory=list)


class ReportQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    filtres: ReportFilters = Field(default_factory=ReportFilters)
    regroupements: list[str] = Field(default_factory=list, max_length=3)

    @model_validator(mode="after")
    def check_groups(self):
        groups = self.regroupements
        if len(set(groups)) != len(groups) or any(axis not in AXES for axis in groups):
            raise ValueError("Chaque axe doit être connu et utilisé une seule fois.")
        heritage = [axis for axis in groups if axis in STRUCTURAL]
        if any(child not in descendant_families(parent) for parent, child in zip(heritage, heritage[1:])):
            raise ValueError("Choisissez des axes patrimoniaux compatibles dans l’ordre hiérarchique.")
        return self


def options(db):
    verify_access(db, REPORT_TABLES)
    queries = [f"SELECT '{key}' AS critere,id::text,{label} AS label FROM {db.schema}.{table}"
               for key, (table, label, _) in REFERENCES.items()]
    queries.append(f"SELECT DISTINCT 'annee',extract(year FROM date_debut)::int::text,extract(year FROM date_debut)::int::text FROM {db.schema}.desordres WHERE extract(year FROM date_debut) BETWEEN 1 AND 9999")
    queries.extend(f"SELECT '{key}',id::text,{display_name(key,'o')} FROM {db.schema}.{key} o"
                   for key in STRUCTURAL)
    choices = {key: [] for key in AXES}
    choices["etat"] = [{"id": key, "label": label} for key,label in STATES.items()]
    choices["urgence"] = [{"id": NEVER_OBSERVED, "label": "Jamais observé"}]
    for row in db.rows("SELECT * FROM (" + " UNION ALL ".join(queries) + ") src ORDER BY label,id"):
        criterion = row.pop("critere")
        choices[criterion].append({**row, "label": row["label"] or row["id"]})
    return {"options": choices, "axes": AXES, "ascendance": {
        key: [parent for parent in STRUCTURAL if key != parent and key in descendant_families(parent)]
        for key in STRUCTURAL
    }}


def _select(db, query):
    schema = db.schema
    args = {"tables": sorted(REPORT_TABLES)}
    selected = query.filtres
    ctes, predicates = [], []
    for family in STRUCTURAL:
        if values := getattr(selected, family):
            key = "critere_" + family
            args[key] = values
            ctes.extend(descendant_ctes_for_selection(db, family, f"id=ANY(%({key})s::uuid[])",
                                                      ("desordres",), prefix=key))
            predicates.append(f"d.id IN (SELECT id FROM {key}_desordres)")
    for criterion, column in (("objet", "id"), ("categorie", "categorie_desordre_id"), ("type", "type_desordre_id")):
        if values := getattr(selected, criterion):
            args[criterion] = values
            expression = "coalesce(d.type_desordre_id,'RefTypeDesordre:99')" if criterion == "type" else f"d.{column}"
            predicates.append(f"{expression}=ANY(%({criterion})s)")
    if selected.annee:
        args["annee"] = selected.annee
        predicates.append("extract(year FROM d.date_debut)::int=ANY(%(annee)s::int[])")
    if set(selected.etat) == {"actif"}:
        predicates.append("d.date_fin IS NULL")
    elif set(selected.etat) == {"archive"}:
        predicates.append("d.date_fin IS NOT NULL")
    if selected.commune:
        args["communes"] = selected.commune
        predicates.append(f"EXISTS (SELECT FROM {schema}.communes c WHERE c.id=ANY(%(communes)s) "
                          "AND ST_Intersects(c.geom,d.geometry))")
    urgency_join = ""
    if selected.urgence:
        args.update(urgences=selected.urgence, jamais=NEVER_OBSERVED)
        urgency_join = latest_observation(schema, "d")
        predicates.append("coalesce(obs.urgence_id,%(jamais)s)=ANY(%(urgences)s)")
    ctes.append(f"selection AS (SELECT d.id FROM {schema}.desordres_effectifs d {urgency_join} "
                f"WHERE {' AND '.join(predicates) or 'true'})")
    ctes.append("total AS (SELECT count(*) AS effectif FROM selection)")
    row, = db.rows(f"""WITH {', '.join(ctes)}
        SELECT effectif, (SELECT jsonb_object_agg(famille,revision) FROM {schema}.web_revisions
          WHERE famille::text=ANY(%(tables)s)) AS counters,
          ARRAY(SELECT id FROM selection WHERE total.effectif<={MAX_REPORT_ROWS} ORDER BY id) AS ids
        FROM total""", args)
    return row, selection_revision(query, row)


def single_scope(filters):
    selected = [(family, identifier) for family in STRUCTURAL for identifier in getattr(filters, family)]
    return selected[0] if len(selected) == 1 else None


def scope_link(direct):
    return "Rattachement direct" if direct else "Rattachement par un descendant"


def catalogue(db, query):
    """Liste légère du périmètre, sans géométrie, historique ni accès aux fichiers."""
    verify_access(db, REPORT_TABLES)
    scope = single_scope(query.filtres)
    if not scope or query.regroupements:
        fail(422, "Choisissez un seul patrimoine sans regroupement pour le catalogue.")
    family, identifier = scope
    parent = db.rows(f"SELECT t.id, {display_name(family, 't')} AS designation "
                     f"FROM {db.schema}.{family} t WHERE t.id=%s", (identifier,))
    if not parent:
        fail(404, "Patrimoine introuvable.")
    selection, revision = _select(db, query)
    if selection["effectif"] > 500:
        fail(413, "Catalogue limité à 500 désordres. Sélectionnez un périmètre plus précis.")
    fk = next((fk for fk, key in MANAGEMENT_PARENTS["desordres"].items() if key == family), None)
    direct = f"d.{fk}=%(parent)s" if fk else "false"
    items = db.rows(f"""SELECT d.id, {display_name("desordres", "d")} AS designation, {direct} AS direct
                        FROM {db.schema}.desordres_effectifs d WHERE d.id=ANY(%(ids)s::uuid[])
                        ORDER BY designation,d.id""", {"parent": identifier, "ids": selection["ids"]})
    for item in items:
        item["lien_perimetre"] = scope_link(item.pop("direct"))
    return {"patrimoine": {"famille": family, **parent[0]}, "effectif": selection["effectif"],
            "revision": revision, "objets": items}


def _records(db, ids):
    schema = db.schema
    ctes, reached = ancestor_ctes(db, "desordres", "SELECT id AS subject_id,id FROM unnest(%(ids)s::uuid[]) AS v(id)")
    paths = []
    order = {family: index for index, family in enumerate(MANAGEMENT_PARENTS)}
    for family in sorted(reached - {"desordres"}):
        fk = next((fk for fk, parent in MANAGEMENT_PARENTS["desordres"].items() if parent == family), None)
        direct = f"coalesce(d.{fk}=a.id,false)" if fk else "false"
        geometry = FAMILIES[family].geom
        shape = f"CASE WHEN {direct} THEN t.{geometry} END" if fk and geometry else "NULL::geometry"
        paths.append(f"""SELECT a.subject_id,'{family}' AS famille,a.id,{display_name(family,'t')} AS label,
                         {order[family]} AS rang,{direct} AS direct,{shape} AS geom
                         FROM ancestor_{family} a JOIN {schema}.{family} t USING(id)
                         JOIN {schema}.desordres_effectifs d ON d.id=a.subject_id""")
    ctes.append(f"parents AS ({' UNION ALL '.join(paths)})")
    ctes.append("""ancestry AS (
        SELECT subject_id,jsonb_agg(jsonb_build_object('famille',famille,'id',id,'label',label,'direct',direct)
                         ORDER BY rang) AS parents,
               (array_agg(geom) FILTER (WHERE geom IS NOT NULL))[1] AS geom,
               array_agg(label ORDER BY rang) AS labels,
               array_agg(id ORDER BY rang) AS identities
        FROM parents GROUP BY subject_id)""")
    return db.rows(f"""WITH {', '.join(ctes)}
        SELECT d.id::text, {display_name('desordres','d')} AS designation, d.commentaire,
          d.date_debut,d.date_fin,d.valid,d.modifie_par,d.date_modification,
          d.geometry_propre IS NOT NULL AS geometry_propre,
          coalesce(d.type_desordre_id,'RefTypeDesordre:99') AS type_id, d.categorie_desordre_id AS categorie_id,
          coalesce(t.libelle,'Indéfini') AS type,c.libelle AS categorie, cote.libelle AS cote,pos.libelle AS position,
          CASE WHEN d.date_fin IS NULL THEN 'actif' ELSE 'archive' END AS etat_id,
          CASE WHEN d.date_fin IS NULL THEN 'Actif' ELSE 'Archivé' END AS etat,
          coalesce(obs.urgence_id,'{NEVER_OBSERVED}') AS urgence_id,
          CASE WHEN obs.id IS NULL THEN 'Jamais observé' ELSE coalesce(u.libelle,'Non renseignée') END AS urgence,
          obs.date_observation, obs.designation AS derniere_designation,
          obs.commentaire AS dernier_commentaire, suite.libelle AS derniere_suite, a.parents,
          ST_AsGeoJSON(ST_Transform(d.geometry,3857))::jsonb AS geom,
          ST_AsGeoJSON(ST_Transform(a.geom,3857))::jsonb AS support_geom,
          ST_AsGeoJSON(ST_Transform(ST_PointOnSurface(d.geometry),4326))::jsonb->'coordinates' AS coordonnees,
          coalesce(lieux.communes,'[]') AS communes
        FROM ancestor_desordres selected JOIN {schema}.desordres_effectifs d USING (id)
        LEFT JOIN ancestry a ON a.subject_id=d.id
        LEFT JOIN {schema}.types_desordre t ON t.id=d.type_desordre_id
        LEFT JOIN {schema}.categories_desordre c ON c.id=d.categorie_desordre_id
        LEFT JOIN {schema}.cotes cote ON cote.id=d.cote_id
        LEFT JOIN {schema}.positions pos ON pos.id=d.position_id
        {latest_observation(schema, 'd', details=True)}
        LEFT JOIN {schema}.suites_apporter suite ON suite.id=obs.suite_apporter_id
        LEFT JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object('id',c.id,'label',c.nom) ORDER BY c.nom,c.id) AS communes
          FROM {schema}.communes c WHERE ST_Intersects(c.geom,d.geometry)
        ) lieux ON true
        ORDER BY a.labels, a.identities, designation,d.id""", {"ids": ids})


def _history(db, rows, photo_count):
    schema = db.schema
    ids = [row["id"] for row in rows]
    observations = db.rows(f"""SELECT o.id::text,o.desordre_id::text,o.designation,
        o.date_observation,o.commentaire,u.libelle AS urgence,
        s.libelle AS suite_apporter FROM {schema}.observations o
        LEFT JOIN {schema}.urgences u ON u.id=o.urgence_id
        LEFT JOIN {schema}.suites_apporter s ON s.id=o.suite_apporter_id
        WHERE o.desordre_id=ANY(%s::uuid[]) ORDER BY {OBSERVATION_ORDER}
        LIMIT {MAX_OBSERVATIONS+1}""", (ids,))
    if len(observations) > MAX_OBSERVATIONS:
        fail(413, "Le rapport contient trop d’observations. Réduisez le périmètre.")
    by_id = {row["id"]: row for row in rows}
    for row in rows:
        row["observations"] = []
    for observation in observations:
        observation["photos"] = []
        by_id[observation["desordre_id"]]["observations"].append(observation)
    if not observations:
        return
    by_observation = {o["id"]: o for o in observations}
    # Les visites illustrées sont ordonnées indépendamment de la date des
    # photographies. Répartir le plafond entre visites avant le classement
    # des sujets dans chacune et les tours supplémentaires.
    images = db.rows(f"""WITH visits AS (
        SELECT o.id, o.desordre_id, o.date_observation,
            row_number() OVER (PARTITION BY o.desordre_id ORDER BY o.date_observation,o.id) - 1 AS visit,
            count(*) OVER (PARTITION BY o.desordre_id) AS visits
        FROM {schema}.observations o
        WHERE o.id=ANY(%(ids)s::uuid[]) AND EXISTS (
            SELECT FROM {schema}.photos f WHERE f.observation_id=o.id)
    ), eligible AS (
        SELECT * FROM visits v WHERE %(n)s::integer IS NULL OR v.visits<=%(n)s OR EXISTS (
            SELECT FROM generate_series(0,%(n)s::integer-1) i
            WHERE v.visit=round(i::numeric*(v.visits-1)/nullif(%(n)s::integer-1,0)))
    ), subjects AS (
        SELECT f.id,f.observation_id::text,f.designation,f.storage_key,f.commentaire,f.date_photo,
            v.desordre_id,v.visit,v.visits,
            row_number() OVER (PARTITION BY v.id ORDER BY coalesce(f.date_photo,v.date_observation) DESC,f.id) AS rang
        FROM eligible v JOIN {schema}.photos f ON f.observation_id=v.id
    ), ranked AS (
        SELECT *,row_number() OVER (PARTITION BY desordre_id ORDER BY rang,visit DESC) AS position
        FROM subjects
    )
    SELECT id,observation_id,designation,storage_key,commentaire,date_photo FROM ranked
    WHERE %(n)s::integer IS NULL OR position<=%(n)s ORDER BY observation_id,rang LIMIT {MAX_PHOTOS+1}""",
        {"ids": list(by_observation), "n": photo_count})

    if len(images) > MAX_PHOTOS:
        fail(413, "Le rapport contient trop de photos. Réduisez le périmètre ou limitez les photographies.")
    for image in images:
        by_observation[image["observation_id"]]["photos"].append(image)


def _values(row, axis):
    if axis == "annee":
        year = str(row["date_debut"])[:4]
        return [(year, year)]
    if axis in STRUCTURAL:
        return [(p["id"], p["label"]) for p in (row["parents"] or ()) if p["famille"] == axis] or [
            (None, "Sans rattachement de cette famille")]
    if axis == "commune":
        return [(c["id"], c["label"]) for c in row["communes"]] or [(None, "Commune non déterminée")]
    return [(row[axis + "_id"], row[axis] or "Non renseigné")]


def _totals(rows):
    rows = distinct_records(rows)
    return {"count": len(rows), "urgences": dict(Counter(row["urgence"] for row in rows))}


def prepare(db, query, *, detail=False, kind="fiches", photo_count=2):
    verify_access(db, REPORT_TABLES)
    selection, revision = _select(db, query)
    count = selection["effectif"]
    result = {"effectif": count, "revision": revision}
    if not detail:
        return result
    if count > MAX_REPORT_ROWS:
        fail(413, f"Le rapport est limité à {MAX_REPORT_ROWS} désordres.")
    ids = selection["ids"]
    if ids:
        size, = db.rows(f"""SELECT coalesce(sum(ST_NPoints(geometry)),0) AS vertices
                         FROM {db.schema}.desordres_effectifs WHERE id=ANY(%s)""", (ids,))
        if size["vertices"] > MAX_REPORT_VERTICES:
            fail(413, "La sélection comporte trop de sommets à cartographier.")
    rows = _records(db, ids) if ids else []
    if kind == "fiches":
        associations(db, rows, disorders=True)
        if scope := single_scope(query.filtres):
            family, identifier = scope
            for row in rows:
                direct = any(p["direct"] and p["famille"] == family and p["id"] == str(identifier)
                             for p in row["parents"])
                row["lien_perimetre"] = scope_link(direct)
        _history(db, rows, photo_count)
    totals = _totals(rows)
    return {**result, "rows": rows, "totals": totals, "axes": AXES,
            "groups": group_records(rows, query.regroupements, _values, _totals),
            "scope_label": scope_summary(db, query.filtres, rows, axes=AXES, references=REFERENCES,
                                         structural=STRUCTURAL, states=STATES, state_key="etat",
                                         family="Tous les désordres"),
            "grouping_label": " → ".join(AXES[axis] for axis in query.regroupements) or "Sans regroupement",
            "photo_count": photo_count,
            "warnings": ["Un désordre peut appartenir à plusieurs communes. Le total compte chaque UUID une fois."]
                        if "commune" in query.regroupements else []}
