-- Complément de configuration géographique du modèle v0.8.0.
DO $territoires$
DECLARE
    dest text := current_setting('gemapi_install.destination');
    srid integer := Find_SRID(dest, 'communes', 'geom');
    relation text;
BEGIN
    IF srid <> 2154 AND srid NOT BETWEEN 3942 AND 3950 THEN
        RAISE EXCEPTION 'CRS des communes incompatible';
    END IF;
    FOREACH relation IN ARRAY ARRAY['contour_administratif', 'bassin_hydrographique'] LOOP
        EXECUTE format('CREATE TABLE %I.%I (
            id smallint PRIMARY KEY CHECK (id = 1),
            geom geometry(MultiPolygon,%s) NOT NULL
                CHECK (ST_IsValid(geom) AND NOT ST_IsEmpty(geom))
        )', dest, relation, srid);
    END LOOP;
END $territoires$;
