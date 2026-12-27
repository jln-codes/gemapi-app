"""Contrat du catalogue installé, partagé par la maintenance et la webapp."""

MODEL_RELEASE = "0.9.11"
MODEL_VERSION = 911

# Empreinte des colonnes et des contraintes de domaines 911 installées. Le SCR est qualifié séparément.
MODEL_SIGNATURE = "78417fb6d342d616acd9513bd9f630dd"
MODEL_STRUCTURE = """
    SELECT md5(string_agg(concat_ws('|', c.relkind, c.relname, c.relrowsecurity, a.attnum, a.attname,
           t.typname, CASE WHEN t.typname='geometry' AND a.atttypmod>=0 THEN
             concat(postgis_typmod_type(a.atttypmod), '/', postgis_typmod_dims(a.atttypmod))
             ELSE a.atttypmod::text END, a.attnotnull, a.attgenerated, d.domaines), E'\\n'
           ORDER BY c.relname COLLATE "C", a.attnum)),
           bool_and(c.relname IN ('web_recus','web_imports','_verrous_traces','_verrous_chronologie','_reclassement','_compositions') OR has_table_privilege(c.oid, 'SELECT'))
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
    LEFT JOIN (
        SELECT conrelid, string_agg(concat_ws('|', conname, pg_get_constraintdef(oid), convalidated), E'\\n'
                                  ORDER BY conname COLLATE "C") AS domaines
        FROM pg_catalog.pg_constraint
        WHERE contype='c' AND (starts_with(conname, 'ck_date_civile_') OR conname IN ('photos_storage_key_check', 'ck_capture_le', 'ah_emprise_911', 'systemes_emprise_911'))
        GROUP BY conrelid
    ) d ON d.conrelid=c.oid
    WHERE n.nspname=%s AND c.relkind IN ('r','v','p','m','f')
"""
