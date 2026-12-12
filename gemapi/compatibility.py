"""Contrat du catalogue installé, partagé par la maintenance et la webapp."""

MODEL_RELEASE = "0.9.5"
MODEL_VERSION = 905

# Empreinte du catalogue 905 installé. Le SCR est qualifié séparément.
MODEL_SIGNATURE = "6e86aa2429ca6910afc3560420bf1857"
MODEL_STRUCTURE = """
    SELECT md5(string_agg(concat_ws('|', c.relkind, c.relname, c.relrowsecurity, a.attnum, a.attname,
           t.typname, CASE WHEN t.typname='geometry' AND a.atttypmod>=0 THEN
             concat(postgis_typmod_type(a.atttypmod), '/', postgis_typmod_dims(a.atttypmod))
             ELSE a.atttypmod::text END, a.attnotnull, a.attgenerated), E'\\n'
           ORDER BY c.relname COLLATE "C", a.attnum)),
           bool_and(c.relname IN ('web_recus','web_imports','_verrous_traces') OR has_table_privilege(c.oid, 'SELECT'))
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
    WHERE n.nspname=%s AND c.relkind IN ('r','v','p','m','f')
"""
