"""Chronologie utilisée par les projections et rapports de surveillance."""

OBSERVATION_ORDER = "o.date_observation DESC, o.id ASC"
NEVER_OBSERVED = "jamais_observe"


def latest_observation(schema, disorder_alias, *, details=False):
    extra = ", o.commentaire, o.suite_apporter_id" if details else ""
    return f"""LEFT JOIN LATERAL (
        SELECT o.id, o.urgence_id, o.date_observation, o.designation{extra}
        FROM {schema}.observations o
        WHERE o.desordre_id={disorder_alias}.id ORDER BY {OBSERVATION_ORDER} LIMIT 1
    ) obs ON true LEFT JOIN {schema}.urgences u ON u.id=obs.urgence_id"""
