"""Contrat du catalogue installé, partagé par la maintenance et la webapp."""

MODEL_RELEASE = "0.9.8"
MODEL_VERSION = 908

# Empreinte du catalogue 908 installé. Le SCR est qualifié séparément.
MODEL_SIGNATURE = "1518ef1e8ce640895e63e7a099d05c96"
MODEL_STRUCTURE = """
    SELECT md5(string_agg(concat_ws('|', c.relkind, c.relname, c.relrowsecurity, a.attnum, a.attname,
           t.typname, CASE WHEN t.typname='geometry' AND a.atttypmod>=0 THEN
             concat(postgis_typmod_type(a.atttypmod), '/', postgis_typmod_dims(a.atttypmod))
             ELSE a.atttypmod::text END, a.attnotnull, a.attgenerated), E'\\n'
           ORDER BY c.relname COLLATE "C", a.attnum)),
           bool_and(c.relname IN ('web_recus','web_imports','_verrous_traces','_verrous_chronologie','_reclassement','_compositions') OR has_table_privilege(c.oid, 'SELECT'))
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
    WHERE n.nspname=%s AND c.relkind IN ('r','v','p','m','f')
"""
