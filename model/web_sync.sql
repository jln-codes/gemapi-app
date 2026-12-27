-- État technique local à l'instance, installé après les tables métier.
CREATE TABLE gemapi.web_revisions (
    famille name PRIMARY KEY,
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE FUNCTION gemapi.signaler_modification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP <> 'TRUNCATE' THEN
        IF NOT EXISTS (SELECT FROM lignes_modifiees) THEN RETURN NULL; END IF;
    END IF;
    UPDATE gemapi.web_revisions SET revision = revision + 1 WHERE famille = TG_TABLE_NAME;
    -- Réveil sans données. PostgreSQL regroupe les signaux identiques d'une transaction.
    PERFORM pg_notify('gemapi_' || md5(TG_TABLE_SCHEMA), '');
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gemapi.signaler_modification() FROM PUBLIC;

DO $$
DECLARE
    destination text := current_setting('gemapi_install.destination');
    famille name;
    evenement text;
    transition text;
BEGIN
    FOR famille IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=destination AND c.relkind='r'
          AND c.relname NOT IN ('web_revisions','_verrous_traces','_verrous_chronologie','_reclassement','_compositions') ORDER BY c.relname
    LOOP
        INSERT INTO gemapi.web_revisions (famille) VALUES (famille);
        FOREACH evenement IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
            transition := CASE evenement WHEN 'DELETE' THEN 'REFERENCING OLD TABLE AS lignes_modifiees'
                WHEN 'TRUNCATE' THEN '' ELSE 'REFERENCING NEW TABLE AS lignes_modifiees' END;
            EXECUTE format('CREATE TRIGGER %I AFTER %s ON %I.%I %s FOR EACH STATEMENT EXECUTE FUNCTION %I.signaler_modification()',
                'tr_web_' || lower(evenement), evenement, destination, famille, transition, destination);
        END LOOP;
    END LOOP;
END $$;

CREATE TABLE gemapi.web_recus (
    auteur oid NOT NULL DEFAULT (session_user::regrole::oid),
    dossier text NOT NULL,
    operation uuid NOT NULL,
    intention text NOT NULL CHECK (length(intention)=64),
    resultat jsonb NOT NULL,
    confirme_le timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (auteur, dossier, operation)
);
ALTER TABLE gemapi.web_recus ENABLE ROW LEVEL SECURITY;
CREATE POLICY recus_personnels ON gemapi.web_recus
    USING (auteur=session_user::regrole::oid) WITH CHECK (auteur=session_user::regrole::oid);

-- Reçu et provenance de l'import SIG, dans la transaction des données.
CREATE TABLE gemapi.web_imports (
    auteur oid NOT NULL DEFAULT (session_user::regrole::oid),
    importe_par text NOT NULL DEFAULT session_user,
    importe_le timestamptz NOT NULL DEFAULT transaction_timestamp(),
    operation uuid NOT NULL,
    intention text NOT NULL CHECK (length(intention)=64),
    source jsonb NOT NULL,
    famille text NOT NULL,
    resultat jsonb NOT NULL,
    PRIMARY KEY (auteur, operation)
);
ALTER TABLE gemapi.web_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY imports_personnels ON gemapi.web_imports
    USING (auteur=session_user::regrole::oid) WITH CHECK (auteur=session_user::regrole::oid);
