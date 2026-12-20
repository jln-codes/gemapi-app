"""Agrégats de Base calculés dans la session PostgreSQL individuelle."""

from typing import Literal

from .base_reads import ROOTS, archive_predicate, field_identity, table, view_column
from .heritage import HeritageTarget, descendant_ctes, descendant_families, descendant_predicate
from .map_reads import HeritageScope, display_name, fail
from .territoire import CONTOURS

CONTEXT_FAMILIES = ("systemes", "digues", "ah", "milieux_naturels")


class StatisticsTarget(HeritageTarget):
    famille: Literal["systemes", "digues", "ah", "milieux_naturels"]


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
        "ah_sections": ("sections_m", "coalesce(sum(t.longueur_m),0)"),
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
        label = display_name(family, "t")
        queries.append(f"SELECT 'patrimoine', jsonb_build_object('famille', '{family}', 'id', t.id, "
                       f"'libelle', {label}), '{{}}'::jsonb FROM {db.schema}.{family} t "
                       f"WHERE {descendant_predicate(family)}")
    else:
        for contour in CONTOURS.values():
            queries.append(f"SELECT 'territoire', jsonb_build_object('{contour}', "
                           f"(SELECT jsonb_build_object('nom', nom, 'surface_km2', surface_km2) "
                           f"FROM {db.schema}.{contour})), '{{}}'::jsonb")

    distributions = {
        "prestations": ("annee", "type_prestation", "statut"),
        "desordres": ("categorie_desordre", "type_desordre", "urgence_actuelle"),
        "observations": ("localisation",),
    }
    for family, fields in distributions.items():
        if family not in predicates:
            continue
        projection = []
        if family == "prestations":
            projection.extend(("nombre_points", "longueur_m", "surface_m2", "quantite", "unite"))
        for field in fields:
            projection.extend((f"{field_identity(family,field,'t')} AS id_{field}",
                               f"{view_column(family,field,'t')} AS val_{field}"))
            queries.append(f"""SELECT 'repartition', jsonb_build_object('{family}.{field}', coalesce(jsonb_agg(
                jsonb_build_object('id',id,'libelle',libelle,'effectif',effectif) ORDER BY libelle,id), '[]'::jsonb)),
                '{{}}'::jsonb FROM (SELECT id_{field}::text AS id, coalesce(val_{field}::text,'Non renseigné') AS libelle,
                count(*) AS effectif FROM stats_{family} GROUP BY 1,2) distribution""")
        ctes.append(f"stats_{family} AS MATERIALIZED (SELECT {', '.join(projection)} FROM {table(db,family)} t WHERE {predicates[family]})")
    if "prestations" in predicates:
        valid = "quantite IS NOT NULL AND quantite::text NOT IN ('NaN','Infinity','-Infinity')"
        queries.append(f"""SELECT 'famille', '{{}}'::jsonb, jsonb_build_object(
            'prestations_points',sum(nombre_points),'prestations_longueur_m',sum(longueur_m),
            'prestations_surface_m2',sum(surface_m2),'quantites_non_finies',count(*) FILTER (
                WHERE quantite IS NOT NULL AND NOT ({valid})),
            'quantites_declarees', (SELECT coalesce(jsonb_agg(jsonb_build_object('unite',unite,'total',total,
                'inconnues',inconnues) ORDER BY unite),'[]'::jsonb) FROM (
                SELECT nullif(unite,'') AS unite,(sum(quantite) FILTER (WHERE {valid}))::text AS total,
                    count(*) FILTER (WHERE NOT ({valid})) AS inconnues FROM stats_prestations GROUP BY 1) q))
            FROM stats_prestations""")
    if "photos" in predicates:
        queries.append(f"SELECT 'famille', '{{}}'::jsonb, jsonb_build_object('references_photographiques', count(*), "
                       f"'chemins_photographiques_distincts', count(DISTINCT t.storage_key)) FROM {db.schema}.photos t "
                       f"WHERE {predicates['photos']} AND nullif(btrim(t.storage_key),'') IS NOT NULL")

    query = ("WITH " + ", ".join(ctes) + " " if ctes else "") + " UNION ALL ".join(queries)
    result = {
        "crs": {"srid": db.crs.srid, "label": f"{db.crs.name} ({db.crs.code})"},
        "effectifs": {}, "mesures": {}, "repartitions": {}, "patrimoine": None, "territoire": None if target else {},
    }
    for row in db.rows(query, args):
        if row["groupe"] == "famille":
            result["effectifs"].update(row["donnees"])
            result["mesures"].update(row["mesures"])
        elif row["groupe"] == "repartition":
            result["repartitions"].update(row["donnees"])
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
