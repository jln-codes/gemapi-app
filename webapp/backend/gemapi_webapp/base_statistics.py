"""Agrégats de Base calculés dans la session PostgreSQL individuelle."""

from typing import Literal

from .base_reads import ROOTS, archive_predicate
from .heritage import HeritageTarget, descendant_ctes, descendant_families, descendant_predicate
from .map_reads import FAMILIES, HeritageScope, fail
from .territoire import CONTOURS

CONTEXT_FAMILIES = ("systemes", "digues", "ah", "sites_terrestres")


class StatisticsTarget(HeritageTarget):
    famille: Literal["systemes", "digues", "ah", "sites_terrestres"]


class StatisticsRequest(HeritageScope):
    patrimoine: StatisticsTarget | None = None


def statistics(db, scope):
    target = scope.patrimoine
    families = [*ROOTS, "communes"]
    if target:
        reachable = set(descendant_families(target.famille)) | {target.famille}
        families = [family for family in families if family in reachable]

    args = {}
    ctes = descendant_ctes(db, target, args, families) if target else []
    predicates = {}
    for family in families:
        clauses = [scope.predicate(db, family, args)]
        if target:
            clauses.append(descendant_predicate(family))
        predicates[family] = " AND ".join(clauses)

    queries = []
    measurements = {
        "cours_eau": ("cours_eau_km", "coalesce(sum(ST_Length(t.geom)),0) / 1000.0"),
        "digues": ("digues_km", "coalesce(sum(ST_Length(t.geom)),0) / 1000.0"),
        "ah_stockage": ("stockages_m2", "coalesce(sum(t.surface_m2),0)"),
    }
    for family in families:
        counts = [f"'{family}', count(*)"]
        if family == "desordres":
            counts.extend(f"'desordres_{status}', count(*) FILTER (WHERE {archive_predicate(status)})"
                          for status in ("actifs", "archives"))
        measure = measurements.get(family)
        metric = f"jsonb_build_object('{measure[0]}', {measure[1]})" if measure else "'{}'::jsonb"
        queries.append(f"SELECT 'famille' AS groupe, jsonb_build_object({', '.join(counts)}) AS donnees, "
                       f"{metric} AS mesures FROM {db.schema}.{family} t WHERE {predicates[family]}")

    if target:
        family = target.famille
        label = FAMILIES[family].label
        queries.append(f"SELECT 'patrimoine', jsonb_build_object('famille', '{family}', 'id', t.id, "
                       f"'libelle', t.{label}), '{{}}'::jsonb FROM {db.schema}.{family} t "
                       f"WHERE {descendant_predicate(family)}")
    else:
        for table in CONTOURS.values():
            queries.append(f"SELECT 'territoire', jsonb_build_object('{table}', "
                           f"(SELECT jsonb_build_object('nom', nom, 'surface_km2', surface_km2) "
                           f"FROM {db.schema}.{table})), '{{}}'::jsonb")

    references = []
    if "photos" in predicates:
        references.append(f"SELECT t.storage_key AS chemin FROM {db.schema}.photos t "
                          f"WHERE {predicates['photos']}")
    if "prestations" in predicates:
        references.append(f"SELECT p.chemin FROM {db.schema}.prestations t "
                          f"CROSS JOIN LATERAL (VALUES (t.photo_1),(t.photo_2)) p(chemin) "
                          f"WHERE {predicates['prestations']}")
    if references:
        queries.append("SELECT 'famille', '{}'::jsonb, "
                       "jsonb_build_object('references_photographiques', count(*), "
                       "'chemins_photographiques_distincts', count(DISTINCT chemin)) "
                       "FROM (" + " UNION ALL ".join(references) + ") photos "
                       "WHERE nullif(btrim(chemin),'') IS NOT NULL")

    query = ("WITH " + ", ".join(ctes) + " " if ctes else "") + " UNION ALL ".join(queries)
    result = {
        "crs": {"srid": db.crs.srid, "label": f"{db.crs.name} ({db.crs.code})"},
        "effectifs": {}, "mesures": {}, "patrimoine": None, "territoire": None if target else {},
    }
    for row in db.rows(query, args):
        if row["groupe"] == "famille":
            result["effectifs"].update(row["donnees"])
            result["mesures"].update(row["mesures"])
        elif row["groupe"] == "patrimoine":
            result["patrimoine"] = row["donnees"]
        else:
            result["territoire"].update(row["donnees"])
    if target and result["patrimoine"] is None:
        fail(404, "Patrimoine introuvable.")
    measures = result["mesures"]
    if "stockages_m2" in measures:
        measures["stockages_ha"] = measures["stockages_m2"] / 10000.0
        measures["stockages_km2"] = measures["stockages_m2"] / 1000000.0
    return result
