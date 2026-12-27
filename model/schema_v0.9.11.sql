-- Modèle PostgreSQL GEMAPI 908. Provenance et évolutions : model/README.md.
-- Catalogue PostgreSQL/PostGIS de la webapp, installation via model/install.py.

CREATE TABLE gemapi.prestations_categorie (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    libelle text NOT NULL,
    ordre integer NOT NULL,
    UNIQUE (libelle)
);

CREATE TABLE gemapi.types_prestations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    categorie_id uuid NOT NULL REFERENCES gemapi.prestations_categorie(id) ON DELETE RESTRICT,
    code text NOT NULL,
    libelle text NOT NULL,
    actif boolean NOT NULL DEFAULT true,
    modifie_par text,
    date_modification timestamptz,
    cree_le timestamptz,
    cree_par text,
    UNIQUE (code)
);

CREATE TABLE gemapi.statuts_prestations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL CHECK (code IN ('PLANIFIE','EN_COURS','TERMINE','ANNULE')),
    libelle text NOT NULL,
    modifie_par text,
    date_modification timestamptz,
    cree_le timestamptz,
    cree_par text,
    UNIQUE (libelle),
    UNIQUE (code)
);

CREATE TABLE gemapi.categories_desordre (
    id text PRIMARY KEY,
    libelle text
);

CREATE TABLE gemapi.cotes (
    id text PRIMARY KEY,
    libelle text
);

CREATE TABLE gemapi.fonctions_structure (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.materiaux_structure (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.types_structure (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.positions (
    id text PRIMARY KEY,
    libelle text
);

CREATE TABLE gemapi.rives (
    id text PRIMARY KEY,
    libelle text
);

CREATE TABLE gemapi.suites_apporter (
    id text PRIMARY KEY,
    libelle text
);

CREATE TABLE gemapi.types_desordre (
    id text PRIMARY KEY,
    code text NOT NULL UNIQUE CHECK (code COLLATE "C" ~ '^[A-Z]{3}$'
        AND code <> 'DES' AND (code='IND')=(id='RefTypeDesordre:99')),
    categorie_id text REFERENCES gemapi.categories_desordre(id) ON DELETE RESTRICT,
    libelle text
);

CREATE TABLE gemapi.types_equipement_mesure (
    id text PRIMARY KEY,
    code text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.types_ouvrage_hydraulique (
    id text PRIMARY KEY,
    code text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.types_ouvrage_particulier (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.types_partie_physique (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.urgences (
    id text PRIMARY KEY,
    libelle text
);

CREATE TABLE gemapi.types_cheminement (
    id text PRIMARY KEY,
    code text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.familles_vegetation (
    id text PRIMARY KEY,
    code text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (code)
);

CREATE TABLE gemapi.natures_reseau (
    id text PRIMARY KEY,
    code text NOT NULL UNIQUE CHECK (code=id),
    libelle text NOT NULL
);

CREATE TABLE gemapi.services_reseau (
    id text PRIMARY KEY,
    code text NOT NULL UNIQUE CHECK (code=id),
    libelle text NOT NULL
);

CREATE TABLE gemapi.implantations_reseau (
    id text PRIMARY KEY,
    code text NOT NULL UNIQUE CHECK (code=id),
    libelle text NOT NULL
);

CREATE TABLE gemapi.techniciens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nom text NOT NULL,
    prenom text,
    login text,
    actif boolean NOT NULL DEFAULT true,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    UNIQUE (login)
);

CREATE TABLE gemapi.communes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    insee text NOT NULL,
    nom text NOT NULL,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    UNIQUE (insee),
    CONSTRAINT communes_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTIPOLYGON'))
);

CREATE TABLE gemapi.prestataires (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nom text NOT NULL,
    actif boolean NOT NULL DEFAULT true,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text
);

CREATE TABLE gemapi.cours_eau (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    type_ecoulement text,
    direction boolean,
    section integer GENERATED ALWAYS AS (ST_NumGeometries(geom)) STORED,
    valide boolean NOT NULL GENERATED ALWAYS AS (direction IS TRUE AND ST_NumGeometries(geom)=1) STORED,
    source text,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT cours_eau_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTILINESTRING'))
);

CREATE TABLE gemapi.ah (
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT ah_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cours_eau_id uuid REFERENCES gemapi.cours_eau(id) ON DELETE RESTRICT,
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    categorie text,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    geom geometry(MultiPolygon,__STORAGE_SRID__),
    CONSTRAINT ah_emprise_911 CHECK (geom IS NULL OR (NOT ST_IsEmpty(geom) AND ST_IsValid(geom)))
);

CREATE TABLE gemapi.ah_stockage (
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT ah_stockage_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ah_id uuid NOT NULL REFERENCES gemapi.ah(id) ON DELETE RESTRICT,
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    geom geometry(Polygon,__STORAGE_SRID__) NOT NULL,
    surface_m2 double precision GENERATED ALWAYS AS (ST_Area(geom)) STORED,
    surface_ha double precision GENERATED ALWAYS AS (ST_Area(geom) / 10000.0) STORED,
    surface_km2 double precision GENERATED ALWAYS AS (ST_Area(geom) / 1000000.0) STORED,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT ah_stockage_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('POLYGON'))
);

CREATE TABLE gemapi.ah_ouvrage (
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT ah_ouvrage_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ah_id uuid NOT NULL REFERENCES gemapi.ah(id) ON DELETE RESTRICT,
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    geom geometry(LineString,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT ah_ouvrage_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('LINESTRING'))
);

CREATE TABLE gemapi.milieux_naturels (
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT milieux_naturels_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT milieux_naturels_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTIPOLYGON'))
);

CREATE TABLE gemapi.systemes (
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT systemes_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    commentaire text,
    population_protegee integer,
    classement text,
    niveau_protection text,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    geom geometry(MultiPolygon,__STORAGE_SRID__),
    CONSTRAINT systemes_emprise_911 CHECK (geom IS NULL OR (NOT ST_IsEmpty(geom) AND ST_IsValid(geom)))
);

CREATE TABLE gemapi.digues (
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT digues_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    systeme_endiguement_id uuid NOT NULL REFERENCES gemapi.systemes(id) ON DELETE RESTRICT,
    cours_eau_id uuid REFERENCES gemapi.cours_eau(id) ON DELETE RESTRICT,
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    commentaire text,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    geom geometry(LineString,__STORAGE_SRID__) NOT NULL,
    longueur_m double precision GENERATED ALWAYS AS (ST_Length(geom)) STORED,
    cree_par text,
    CONSTRAINT digues_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('LINESTRING') AND ST_Length(geom) > 0)
);

CREATE TABLE gemapi.ah_sections (
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    CONSTRAINT ah_sections_periode CHECK (date_fin >= date_debut),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL CHECK (designation ~ '[^[:space:]]'),
    ah_id uuid NOT NULL REFERENCES gemapi.ah(id) ON DELETE RESTRICT,
    geom_reference geometry(LineString,__STORAGE_SRID__) NOT NULL,
    longueur_m double precision GENERATED ALWAYS AS (ST_Length(geom_reference)) STORED,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    commentaire text,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT ah_sections_geometry_901 CHECK (
        NOT ST_IsEmpty(geom_reference) AND ST_IsValid(geom_reference)
        AND GeometryType(geom_reference) IN ('LINESTRING') AND ST_Length(geom_reference) > 0)
);

CREATE TABLE gemapi.parties_physiques (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_partie_id text NOT NULL REFERENCES gemapi.types_partie_physique(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    commentaire text,
    designation text,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT parties_physiques_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT parties_physiques_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.cheminements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    type_cheminement_id text NOT NULL REFERENCES gemapi.types_cheminement(id) ON DELETE RESTRICT,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT cheminements_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('LINESTRING','MULTILINESTRING')),
    CONSTRAINT cheminements_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, milieu_naturel_id) = 1)
);

CREATE TABLE gemapi.vegetation (
    invasive boolean NOT NULL DEFAULT false,
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    famille_vegetation text NOT NULL REFERENCES gemapi.familles_vegetation(id) ON DELETE RESTRICT,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT vegetation_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT vegetation_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, milieu_naturel_id) = 1)
);

CREATE TABLE gemapi.ouvrages_particuliers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    type_id text REFERENCES gemapi.types_ouvrage_particulier(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT ouvrages_particuliers_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT ouvrages_particuliers_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, milieu_naturel_id) = 1)
);

CREATE TABLE gemapi.equipements_mesure (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_id text NOT NULL REFERENCES gemapi.types_equipement_mesure(id) ON DELETE RESTRICT,
    designation text,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean DEFAULT (current_setting('gemapi.contexte_creation',true)='bureau'),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT equipements_mesure_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT')),
    CONSTRAINT equipements_mesure_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.ouvrages_hydrauliques (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_id text REFERENCES gemapi.types_ouvrage_hydraulique(id) ON DELETE RESTRICT,
    designation text,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    valid boolean DEFAULT (current_setting('gemapi.contexte_creation',true)='bureau'),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT ouvrages_hydrauliques_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT ouvrages_hydrauliques_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.structures_constitutives (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    fonction_id text REFERENCES gemapi.fonctions_structure(id) ON DELETE RESTRICT,
    materiau_id text REFERENCES gemapi.materiaux_structure(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    type_structure_id text NOT NULL REFERENCES gemapi.types_structure(id) ON DELETE RESTRICT,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT structures_constitutives_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT structures_constitutives_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.reseaux_equipements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    commentaire text,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    nature_id text NOT NULL DEFAULT 'IND' REFERENCES gemapi.natures_reseau(id) ON DELETE RESTRICT,
    service_id text NOT NULL DEFAULT 'IND' REFERENCES gemapi.services_reseau(id) ON DELETE RESTRICT,
    implantation_id text NOT NULL DEFAULT 'IND' REFERENCES gemapi.implantations_reseau(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT reseaux_equipements_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT reseaux_equipements_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, milieu_naturel_id) = 1)
);

CREATE TABLE gemapi.desordres (
    reseau_equipement_id uuid REFERENCES gemapi.reseaux_equipements(id) ON DELETE RESTRICT,
    equipement_mesure_id uuid REFERENCES gemapi.equipements_mesure(id) ON DELETE RESTRICT,
    ouvrage_hydraulique_id uuid REFERENCES gemapi.ouvrages_hydrauliques(id) ON DELETE RESTRICT,
    ouvrage_particulier_id uuid REFERENCES gemapi.ouvrages_particuliers(id) ON DELETE RESTRICT,
    partie_physique_id uuid REFERENCES gemapi.parties_physiques(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_desordre_id text REFERENCES gemapi.types_desordre(id) ON DELETE RESTRICT,
    categorie_desordre_id text REFERENCES gemapi.categories_desordre(id) ON DELETE RESTRICT,
    designation text,
    commentaire text,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    geometry geometry(Geometry,__STORAGE_SRID__),
    valid boolean DEFAULT (current_setting('gemapi.contexte_creation',true)='bureau'),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    cheminement_id uuid REFERENCES gemapi.cheminements(id) ON DELETE RESTRICT,
    vegetation_id uuid REFERENCES gemapi.vegetation(id) ON DELETE RESTRICT,
    modifie_par text,
    date_modification timestamptz,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT desordres_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CONSTRAINT desordres_periode CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(reseau_equipement_id, digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, partie_physique_id, structure_id, ouvrage_particulier_id, ouvrage_hydraulique_id, equipement_mesure_id, cheminement_id, vegetation_id, milieu_naturel_id) = 1)
);

CREATE TABLE gemapi.observations (
    geometry geometry(Geometry,__STORAGE_SRID__),
    CONSTRAINT observations_geometry CHECK (geometry IS NULL OR (
        desordre_id IS NULL AND NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON'))),
    reseau_equipement_id uuid REFERENCES gemapi.reseaux_equipements(id) ON DELETE RESTRICT,
    commentaire text,
    CHECK (desordre_id IS NOT NULL OR urgence_id='RefUrgence:99'),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    desordre_id uuid REFERENCES gemapi.desordres(id) ON DELETE RESTRICT,
    partie_physique_id uuid REFERENCES gemapi.parties_physiques(id) ON DELETE RESTRICT,
    ouvrage_hydraulique_id uuid REFERENCES gemapi.ouvrages_hydrauliques(id) ON DELETE RESTRICT,
    equipement_mesure_id uuid REFERENCES gemapi.equipements_mesure(id) ON DELETE RESTRICT,
    cheminement_id uuid REFERENCES gemapi.cheminements(id) ON DELETE RESTRICT,
    vegetation_id uuid REFERENCES gemapi.vegetation(id) ON DELETE RESTRICT,
    ouvrage_particulier_id uuid REFERENCES gemapi.ouvrages_particuliers(id) ON DELETE RESTRICT,
    urgence_id text NOT NULL DEFAULT 'RefUrgence:99' REFERENCES gemapi.urgences(id) ON DELETE RESTRICT,
    designation text,
    date_observation date NOT NULL CONSTRAINT ck_date_civile_date_observation CHECK (date_observation BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    suite_apporter_id text REFERENCES gemapi.suites_apporter(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    cree_par text,
    CHECK (num_nonnulls(reseau_equipement_id, digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, partie_physique_id, structure_id, ouvrage_particulier_id, ouvrage_hydraulique_id, equipement_mesure_id, cheminement_id, vegetation_id, milieu_naturel_id, desordre_id) = 1)
);

CREATE TABLE gemapi.prestations (
    reseau_equipement_id uuid REFERENCES gemapi.reseaux_equipements(id) ON DELETE RESTRICT,
    cours_eau_id uuid REFERENCES gemapi.cours_eau(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    milieu_naturel_id uuid REFERENCES gemapi.milieux_naturels(id) ON DELETE RESTRICT,
    partie_physique_id uuid REFERENCES gemapi.parties_physiques(id) ON DELETE RESTRICT,
    cheminement_id uuid REFERENCES gemapi.cheminements(id) ON DELETE RESTRICT,
    vegetation_id uuid REFERENCES gemapi.vegetation(id) ON DELETE RESTRICT,
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    type_prestation_id uuid NOT NULL REFERENCES gemapi.types_prestations(id) ON DELETE RESTRICT,
    prestataire_id uuid NOT NULL REFERENCES gemapi.prestataires(id) ON DELETE RESTRICT,
    statut_id uuid NOT NULL REFERENCES gemapi.statuts_prestations(id) ON DELETE RESTRICT,
    date_debut date NOT NULL CONSTRAINT ck_date_civile_date_debut CHECK (date_debut BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    date_fin date NOT NULL CONSTRAINT ck_date_civile_date_fin CHECK (date_fin BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    quantite numeric,
    unite text,
    description text,
    geom geometry(Geometry,__STORAGE_SRID__),
    technicien_id uuid NOT NULL REFERENCES gemapi.techniciens(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    rive_id text NOT NULL DEFAULT 'RefRive:99' REFERENCES gemapi.rives(id) ON DELETE RESTRICT,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    nombre_points integer GENERATED ALWAYS AS (CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(geom,1)) THEN ST_NPoints(ST_CollectionExtract(geom,1)) END) STORED,
    longueur_m double precision GENERATED ALWAYS AS (CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(geom,2)) THEN ST_Length(ST_CollectionExtract(geom,2)) END) STORED,
    surface_m2 double precision GENERATED ALWAYS AS (CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(geom,3)) THEN ST_Area(ST_CollectionExtract(geom,3)) END) STORED,
    surface_ha double precision GENERATED ALWAYS AS (CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(geom,3)) THEN ST_Area(ST_CollectionExtract(geom,3))/10000.0 END) STORED,
    type_geometrie text GENERATED ALWAYS AS (CASE WHEN GeometryType(geom)='GEOMETRYCOLLECTION' THEN 'Mixte'
        ELSE CASE ST_Dimension(geom) WHEN 0 THEN 'Point' WHEN 1 THEN 'Ligne' WHEN 2 THEN 'Polygone' END END) STORED,
    type_geometrie_postgis text GENERATED ALWAYS AS (ST_GeometryType(geom)) STORED,
    mode_geometrique text NOT NULL DEFAULT 'PROPRE' CHECK (mode_geometrique IN ('PROPRE','PARENT','ASSOCIATIONS')),
    origine_mesures text CHECK (origine_mesures IN ('Prestation','Patrimoine de rattachement','Objets associés')),
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    ouvrage_particulier_id uuid REFERENCES gemapi.ouvrages_particuliers(id) ON DELETE RESTRICT,
    ouvrage_hydraulique_id uuid REFERENCES gemapi.ouvrages_hydrauliques(id) ON DELETE RESTRICT,
    equipement_mesure_id uuid REFERENCES gemapi.equipements_mesure(id) ON DELETE RESTRICT,
    capture_le timestamptz CONSTRAINT ck_capture_le CHECK (
        capture_le BETWEEN make_timestamptz(1,1,1,0,0,0,'UTC')
                       AND make_timestamptz(9999,12,31,23,59,59.999999,'UTC')),
    cree_par text,
    CONSTRAINT prestations_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND (GeometryType(geom) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON') OR GeometryType(geom)='GEOMETRYCOLLECTION')),
    CHECK ((mode_geometrique='PROPRE')=(geom IS NOT NULL)),
    CHECK ((mode_geometrique='PROPRE')=(origine_mesures IS NOT NULL) AND (mode_geometrique='PROPRE')=(capture_le IS NOT NULL)),
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(reseau_equipement_id, digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, partie_physique_id, structure_id, ouvrage_particulier_id, ouvrage_hydraulique_id, equipement_mesure_id, cheminement_id, vegetation_id, milieu_naturel_id, cours_eau_id) <= 1)
);

CREATE TABLE gemapi.prestations_objets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prestation_id uuid NOT NULL REFERENCES gemapi.prestations(id) ON DELETE RESTRICT,
    partie_physique_id uuid REFERENCES gemapi.parties_physiques(id) ON DELETE RESTRICT,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    ouvrage_hydraulique_id uuid REFERENCES gemapi.ouvrages_hydrauliques(id) ON DELETE RESTRICT,
    ouvrage_particulier_id uuid REFERENCES gemapi.ouvrages_particuliers(id) ON DELETE RESTRICT,
    reseau_equipement_id uuid REFERENCES gemapi.reseaux_equipements(id) ON DELETE RESTRICT,
    equipement_mesure_id uuid REFERENCES gemapi.equipements_mesure(id) ON DELETE RESTRICT,
    cheminement_id uuid REFERENCES gemapi.cheminements(id) ON DELETE RESTRICT,
    vegetation_id uuid REFERENCES gemapi.vegetation(id) ON DELETE RESTRICT,
    desordre_id uuid REFERENCES gemapi.desordres(id) ON DELETE RESTRICT,
    contribue_emprise boolean NOT NULL,
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    cree_par text,
    CHECK (num_nonnulls(partie_physique_id, structure_id, ouvrage_hydraulique_id, ouvrage_particulier_id, reseau_equipement_id, equipement_mesure_id, cheminement_id, vegetation_id, desordre_id) = 1)
);

CREATE TABLE gemapi.photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    observation_id uuid REFERENCES gemapi.observations(id) ON DELETE RESTRICT,
    prestation_id uuid REFERENCES gemapi.prestations(id) ON DELETE RESTRICT,
    date_photo date CONSTRAINT ck_date_civile_date_photo CHECK (date_photo BETWEEN make_date(1, 1, 1) AND make_date(9999, 12, 31)),
    designation text,
    commentaire text,
    valid boolean NOT NULL DEFAULT coalesce(current_setting('gemapi.contexte_creation',true)='bureau',false),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    -- Caractères blancs Unicode (White_Space), indépendamment de la collation.
    storage_key text CHECK (storage_key IS NULL OR length(btrim(storage_key, U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000')) > 0),
    cree_le timestamptz NOT NULL DEFAULT statement_timestamp(),
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    UNIQUE (storage_key),
    CHECK (num_nonnulls(observation_id, prestation_id) = 1)
);

CREATE TABLE gemapi.contour_administratif (
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    id smallint PRIMARY KEY CHECK (id=1),
    nom text,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    surface_km2 double precision GENERATED ALWAYS AS (ST_Area(geom) / 1000000.0) STORED,
    cree_le timestamptz,
    cree_par text,
    date_modification timestamptz,
    modifie_par text,
    CONSTRAINT contour_administratif_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTIPOLYGON'))
);

CREATE TABLE gemapi.bassin_hydrographique (
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    id smallint PRIMARY KEY CHECK (id=1),
    nom text,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    surface_km2 double precision GENERATED ALWAYS AS (ST_Area(geom) / 1000000.0) STORED,
    cree_le timestamptz,
    cree_par text,
    date_modification timestamptz,
    modifie_par text,
    CONSTRAINT bassin_hydrographique_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTIPOLYGON'))
);

CREATE TABLE gemapi.troncons_virtuels (
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    digue_id uuid NOT NULL REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    debut_m double precision NOT NULL,
    cree_le timestamptz,
    cree_par text,
    date_modification timestamptz,
    modifie_par text,
    UNIQUE (digue_id,debut_m),
    CHECK (0 <= debut_m AND debut_m < 'Infinity'::double precision)
);

-- Index des géométries et des clés de rattachement.

CREATE INDEX ON gemapi.types_prestations (categorie_id) WHERE categorie_id IS NOT NULL;
CREATE INDEX ON gemapi.types_desordre (categorie_id) WHERE categorie_id IS NOT NULL;
CREATE INDEX ON gemapi.communes USING gist (geom);
CREATE INDEX ON gemapi.cours_eau USING gist (geom);
CREATE INDEX ON gemapi.ah USING gist (geom) WHERE geom IS NOT NULL;
CREATE INDEX ON gemapi.systemes USING gist (geom) WHERE geom IS NOT NULL;
CREATE INDEX ON gemapi.ah (cours_eau_id) WHERE cours_eau_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_stockage (ah_id) WHERE ah_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_stockage USING gist (geom);
CREATE INDEX ON gemapi.ah_ouvrage (ah_id) WHERE ah_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_ouvrage USING gist (geom);
CREATE INDEX ON gemapi.milieux_naturels USING gist (geom);
CREATE INDEX ON gemapi.digues (cours_eau_id) WHERE cours_eau_id IS NOT NULL;
CREATE INDEX ON gemapi.digues (systeme_endiguement_id) WHERE systeme_endiguement_id IS NOT NULL;
CREATE INDEX ON gemapi.digues USING gist (geom);
CREATE INDEX ON gemapi.ah_sections (ah_id) WHERE ah_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_sections USING gist (geom_reference);
CREATE INDEX ON gemapi.parties_physiques (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (cote_id);
CREATE INDEX ON gemapi.parties_physiques (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (type_partie_id) WHERE type_partie_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques USING gist (geometry);
CREATE INDEX ON gemapi.cheminements (cote_id);
CREATE INDEX ON gemapi.cheminements (position_id);
CREATE INDEX ON gemapi.cheminements (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (type_cheminement_id) WHERE type_cheminement_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements USING gist (geometry);
CREATE INDEX ON gemapi.vegetation (cote_id);
CREATE INDEX ON gemapi.vegetation (position_id);
CREATE INDEX ON gemapi.vegetation (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (famille_vegetation) WHERE famille_vegetation IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation USING gist (geometry);
CREATE INDEX ON gemapi.ouvrages_particuliers (cote_id);
CREATE INDEX ON gemapi.ouvrages_particuliers (position_id);
CREATE INDEX ON gemapi.ouvrages_particuliers (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (type_id) WHERE type_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers USING gist (geometry);
CREATE INDEX ON gemapi.equipements_mesure (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (cote_id);
CREATE INDEX ON gemapi.equipements_mesure (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (position_id);
CREATE INDEX ON gemapi.equipements_mesure (type_id) WHERE type_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure USING gist (geometry);
CREATE INDEX ON gemapi.ouvrages_hydrauliques (cote_id);
CREATE INDEX ON gemapi.ouvrages_hydrauliques (position_id);
CREATE INDEX ON gemapi.ouvrages_hydrauliques (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_hydrauliques (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_hydrauliques (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_hydrauliques (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_hydrauliques (type_id) WHERE type_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_hydrauliques USING gist (geometry);
CREATE INDEX ON gemapi.structures_constitutives (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives (cote_id);
CREATE INDEX ON gemapi.structures_constitutives (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives (fonction_id) WHERE fonction_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives (materiau_id) WHERE materiau_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives (position_id);
CREATE INDEX ON gemapi.structures_constitutives (type_structure_id) WHERE type_structure_id IS NOT NULL;
CREATE INDEX ON gemapi.structures_constitutives USING gist (geometry);
CREATE INDEX ON gemapi.desordres (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (categorie_desordre_id) WHERE categorie_desordre_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (cheminement_id) WHERE cheminement_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (cote_id);
CREATE INDEX ON gemapi.desordres (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (equipement_mesure_id) WHERE equipement_mesure_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (ouvrage_hydraulique_id) WHERE ouvrage_hydraulique_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (ouvrage_particulier_id) WHERE ouvrage_particulier_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (partie_physique_id) WHERE partie_physique_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (position_id);
CREATE INDEX ON gemapi.desordres (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (structure_id) WHERE structure_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (type_desordre_id) WHERE type_desordre_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (vegetation_id) WHERE vegetation_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres USING gist (geometry);
CREATE INDEX ON gemapi.observations (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (cheminement_id) WHERE cheminement_id IS NOT NULL;
CREATE INDEX ON gemapi.observations USING gist (geometry) WHERE geometry IS NOT NULL;
CREATE INDEX ON gemapi.observations (desordre_id) WHERE desordre_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (equipement_mesure_id) WHERE equipement_mesure_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ouvrage_hydraulique_id) WHERE ouvrage_hydraulique_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ouvrage_particulier_id) WHERE ouvrage_particulier_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (partie_physique_id) WHERE partie_physique_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (structure_id) WHERE structure_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (suite_apporter_id) WHERE suite_apporter_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (urgence_id);
CREATE INDEX ON gemapi.observations (vegetation_id) WHERE vegetation_id IS NOT NULL;
CREATE INDEX ON gemapi.photos (observation_id, date_photo DESC, id) WHERE observation_id IS NOT NULL;
CREATE INDEX ON gemapi.photos (prestation_id, date_photo DESC, id) WHERE prestation_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (cote_id);
CREATE INDEX ON gemapi.prestations (position_id);
CREATE INDEX ON gemapi.prestations (rive_id);
CREATE INDEX ON gemapi.prestations (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (cheminement_id) WHERE cheminement_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (cours_eau_id) WHERE cours_eau_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (equipement_mesure_id) WHERE equipement_mesure_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (ouvrage_hydraulique_id) WHERE ouvrage_hydraulique_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (ouvrage_particulier_id) WHERE ouvrage_particulier_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (partie_physique_id) WHERE partie_physique_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (prestataire_id) WHERE prestataire_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (statut_id) WHERE statut_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (structure_id) WHERE structure_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (technicien_id) WHERE technicien_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (type_prestation_id) WHERE type_prestation_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (vegetation_id) WHERE vegetation_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations USING gist (geom);
CREATE INDEX ON gemapi.contour_administratif USING gist (geom);
CREATE INDEX ON gemapi.bassin_hydrographique USING gist (geom);
CREATE INDEX ON gemapi.troncons_virtuels (digue_id) WHERE digue_id IS NOT NULL;

CREATE INDEX ON gemapi.prestations_objets (prestation_id);
CREATE UNIQUE INDEX ON gemapi.prestations_objets (partie_physique_id, prestation_id) WHERE partie_physique_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (structure_id, prestation_id) WHERE structure_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (ouvrage_hydraulique_id, prestation_id) WHERE ouvrage_hydraulique_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (ouvrage_particulier_id, prestation_id) WHERE ouvrage_particulier_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (reseau_equipement_id, prestation_id) WHERE reseau_equipement_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (equipement_mesure_id, prestation_id) WHERE equipement_mesure_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (cheminement_id, prestation_id) WHERE cheminement_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (vegetation_id, prestation_id) WHERE vegetation_id IS NOT NULL;
CREATE UNIQUE INDEX ON gemapi.prestations_objets (desordre_id, prestation_id) WHERE desordre_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (reseau_equipement_id) WHERE reseau_equipement_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (reseau_equipement_id) WHERE reseau_equipement_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (reseau_equipement_id) WHERE reseau_equipement_id IS NOT NULL;
CREATE INDEX ON gemapi.reseaux_equipements (cote_id);
CREATE INDEX ON gemapi.reseaux_equipements (position_id);
CREATE INDEX ON gemapi.reseaux_equipements (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.reseaux_equipements (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.reseaux_equipements (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.reseaux_equipements (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.reseaux_equipements (milieu_naturel_id) WHERE milieu_naturel_id IS NOT NULL;
CREATE INDEX ON gemapi.reseaux_equipements USING gist (geometry);
CREATE INDEX ON gemapi.reseaux_equipements (nature_id);
CREATE INDEX ON gemapi.reseaux_equipements (service_id);
CREATE INDEX ON gemapi.reseaux_equipements (implantation_id);

CREATE FUNCTION gemapi.composer(formes geometry[]) RETURNS geometry
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    WITH dimensions AS (
        SELECT ST_Dimension(g) d, ST_UnaryUnion(ST_Collect(g ORDER BY i)) AS partie
        FROM unnest(formes) WITH ORDINALITY AS f(g,i) GROUP BY 1
    )
    SELECT CASE WHEN cardinality(formes)=1 THEN formes[1]
        WHEN count(*)=1 THEN (array_agg(partie))[1] ELSE ST_Collect(partie ORDER BY d) END FROM dimensions
$$;
CREATE VIEW gemapi.desordres_effectifs WITH (security_invoker=true) AS
SELECT t.reseau_equipement_id, t.equipement_mesure_id, t.ouvrage_hydraulique_id, t.ouvrage_particulier_id, t.partie_physique_id, t.digue_id, t.ah_ouvrage_id, t.ah_section_id, t.ah_stockage_id, t.milieu_naturel_id, t.id, t.type_desordre_id, t.categorie_desordre_id, t.designation, t.commentaire, t.cote_id, t.position_id, t.date_debut, t.date_fin, t.valid, t.version, t.cree_le, t.cheminement_id, t.vegetation_id, t.modifie_par, t.date_modification, t.structure_id, t.cree_par,
    t.geometry AS geometry_propre, coalesce(t.geometry, CASE
        WHEN t.reseau_equipement_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.reseaux_equipements o WHERE o.id=t.reseau_equipement_id)
        WHEN t.equipement_mesure_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.equipements_mesure o WHERE o.id=t.equipement_mesure_id)
        WHEN t.ouvrage_hydraulique_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.ouvrages_hydrauliques o WHERE o.id=t.ouvrage_hydraulique_id)
        WHEN t.ouvrage_particulier_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.ouvrages_particuliers o WHERE o.id=t.ouvrage_particulier_id)
        WHEN t.partie_physique_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.parties_physiques o WHERE o.id=t.partie_physique_id)
        WHEN t.digue_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.digues o WHERE o.id=t.digue_id)
        WHEN t.ah_ouvrage_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.ah_ouvrage o WHERE o.id=t.ah_ouvrage_id)
        WHEN t.ah_section_id IS NOT NULL THEN (SELECT o.geom_reference FROM gemapi.ah_sections o WHERE o.id=t.ah_section_id)
        WHEN t.ah_stockage_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.ah_stockage o WHERE o.id=t.ah_stockage_id)
        WHEN t.milieu_naturel_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.milieux_naturels o WHERE o.id=t.milieu_naturel_id)
        WHEN t.cheminement_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.cheminements o WHERE o.id=t.cheminement_id)
        WHEN t.vegetation_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.vegetation o WHERE o.id=t.vegetation_id)
        WHEN t.structure_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.structures_constitutives o WHERE o.id=t.structure_id) END) AS geometry
FROM gemapi.desordres t;

CREATE VIEW gemapi.sources_contributives WITH (security_invoker=true) AS
SELECT t.id,t.prestation_id, CASE
        WHEN t.partie_physique_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.parties_physiques o WHERE o.id=t.partie_physique_id)
        WHEN t.structure_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.structures_constitutives o WHERE o.id=t.structure_id)
        WHEN t.ouvrage_hydraulique_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.ouvrages_hydrauliques o WHERE o.id=t.ouvrage_hydraulique_id)
        WHEN t.ouvrage_particulier_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.ouvrages_particuliers o WHERE o.id=t.ouvrage_particulier_id)
        WHEN t.reseau_equipement_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.reseaux_equipements o WHERE o.id=t.reseau_equipement_id)
        WHEN t.equipement_mesure_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.equipements_mesure o WHERE o.id=t.equipement_mesure_id)
        WHEN t.cheminement_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.cheminements o WHERE o.id=t.cheminement_id)
        WHEN t.vegetation_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.vegetation o WHERE o.id=t.vegetation_id)
        WHEN t.desordre_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.desordres_effectifs o WHERE o.id=t.desordre_id) END AS geometry
FROM gemapi.prestations_objets t WHERE contribue_emprise;

CREATE VIEW gemapi.prestations_effectives WITH (security_invoker=true) AS
SELECT t.reseau_equipement_id, t.cours_eau_id, t.digue_id, t.ah_stockage_id, t.ah_ouvrage_id, t.milieu_naturel_id, t.partie_physique_id, t.cheminement_id, t.vegetation_id, t.id, t.designation, t.type_prestation_id, t.prestataire_id, t.statut_id, t.date_debut, t.date_fin, t.quantite, t.unite, t.description, t.technicien_id, t.cote_id, t.position_id, t.rive_id, t.cree_le, t.modifie_par, t.date_modification, t.mode_geometrique, t.origine_mesures, t.ah_section_id, t.structure_id, t.ouvrage_particulier_id, t.ouvrage_hydraulique_id, t.equipement_mesure_id, t.capture_le, t.cree_par,
    t.geom AS geometry_propre, e.geom,
    CASE WHEN t.mode_geometrique='PROPRE' THEN t.nombre_points ELSE CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(e.geom,1)) THEN ST_NPoints(ST_CollectionExtract(e.geom,1)) END END AS nombre_points,
    CASE WHEN t.mode_geometrique='PROPRE' THEN t.longueur_m ELSE CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(e.geom,2)) THEN ST_Length(ST_CollectionExtract(e.geom,2)) END END AS longueur_m,
    CASE WHEN t.mode_geometrique='PROPRE' THEN t.surface_m2 ELSE CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(e.geom,3)) THEN ST_Area(ST_CollectionExtract(e.geom,3)) END END AS surface_m2,
    CASE WHEN t.mode_geometrique='PROPRE' THEN t.surface_ha ELSE CASE WHEN NOT ST_IsEmpty(ST_CollectionExtract(e.geom,3)) THEN ST_Area(ST_CollectionExtract(e.geom,3))/10000.0 END END AS surface_ha,
    CASE WHEN t.mode_geometrique='PROPRE' THEN t.type_geometrie ELSE CASE WHEN GeometryType(e.geom)='GEOMETRYCOLLECTION' THEN 'Mixte' ELSE CASE ST_Dimension(e.geom) WHEN 0 THEN 'Point' WHEN 1 THEN 'Ligne' WHEN 2 THEN 'Polygone' END END END AS type_geometrie,
    CASE WHEN t.mode_geometrique='PROPRE' THEN t.type_geometrie_postgis ELSE ST_GeometryType(e.geom) END AS type_geometrie_postgis
FROM gemapi.prestations t CROSS JOIN LATERAL (SELECT CASE t.mode_geometrique
    WHEN 'PROPRE' THEN t.geom
    WHEN 'PARENT' THEN CASE
        WHEN t.reseau_equipement_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.reseaux_equipements o WHERE o.id=t.reseau_equipement_id)
        WHEN t.equipement_mesure_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.equipements_mesure o WHERE o.id=t.equipement_mesure_id)
        WHEN t.ouvrage_hydraulique_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.ouvrages_hydrauliques o WHERE o.id=t.ouvrage_hydraulique_id)
        WHEN t.ouvrage_particulier_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.ouvrages_particuliers o WHERE o.id=t.ouvrage_particulier_id)
        WHEN t.partie_physique_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.parties_physiques o WHERE o.id=t.partie_physique_id)
        WHEN t.digue_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.digues o WHERE o.id=t.digue_id)
        WHEN t.ah_ouvrage_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.ah_ouvrage o WHERE o.id=t.ah_ouvrage_id)
        WHEN t.ah_section_id IS NOT NULL THEN (SELECT o.geom_reference FROM gemapi.ah_sections o WHERE o.id=t.ah_section_id)
        WHEN t.ah_stockage_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.ah_stockage o WHERE o.id=t.ah_stockage_id)
        WHEN t.milieu_naturel_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.milieux_naturels o WHERE o.id=t.milieu_naturel_id)
        WHEN t.cheminement_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.cheminements o WHERE o.id=t.cheminement_id)
        WHEN t.vegetation_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.vegetation o WHERE o.id=t.vegetation_id)
        WHEN t.structure_id IS NOT NULL THEN (SELECT o.geometry FROM gemapi.structures_constitutives o WHERE o.id=t.structure_id)
        WHEN t.cours_eau_id IS NOT NULL THEN (SELECT o.geom FROM gemapi.cours_eau o WHERE o.id=t.cours_eau_id) END
    WHEN 'ASSOCIATIONS' THEN (SELECT gemapi.composer(array_agg(c.geometry ORDER BY c.id)) FROM gemapi.sources_contributives c WHERE c.prestation_id=t.id)
    END AS geom) e;

CREATE VIEW gemapi.prestations_fiches WITH (security_invoker=true) AS
SELECT
    p.id,
    p.designation,
    tp.libelle AS type_prestation,
    pr.nom AS prestataire,
    s.libelle AS statut,
    NULLIF(trim(coalesce(trim(t.prenom),'') || ' ' || coalesce(trim(t.nom),'')), '') AS technicien,
    p.date_debut,
    p.date_fin,
    p.quantite,
    p.unite,
    p.description,
    p.type_prestation_id,
    p.prestataire_id,
    p.statut_id,
    p.technicien_id,
    p.date_modification,
    p.type_geometrie,
    p.type_geometrie_postgis,
    p.longueur_m,
    p.surface_m2,
    p.surface_ha,
    p.modifie_par,
    p.cree_par,
    p.cree_le,
    p.cote_id,
    p.position_id,
    p.rive_id,
    p.cours_eau_id, p.digue_id, p.ah_stockage_id, p.ah_ouvrage_id, p.milieu_naturel_id, p.partie_physique_id, p.structure_id, p.ouvrage_particulier_id,
    p.reseau_equipement_id, p.ouvrage_hydraulique_id, p.equipement_mesure_id, p.capture_le, p.cheminement_id, p.vegetation_id,
    p.nombre_points,
    p.origine_mesures, p.mode_geometrique,
    p.ah_section_id
FROM gemapi.prestations_effectives AS p
JOIN gemapi.types_prestations AS tp ON tp.id = p.type_prestation_id
JOIN gemapi.prestataires AS pr ON pr.id = p.prestataire_id
JOIN gemapi.statuts_prestations AS s ON s.id = p.statut_id
JOIN gemapi.techniciens AS t ON t.id = p.technicien_id;

CREATE VIEW gemapi.prestations__ah WITH (security_invoker=true) AS
SELECT h::uuid AS id, prestation_id, ah_id
FROM (
SELECT md5('prestations__ah:' || links.prestation_id || ':' || links.ah_id) AS h,
       links.prestation_id, links.ah_id
FROM (
    SELECT l.id AS prestation_id, s.ah_id
    FROM gemapi.prestations AS l
    JOIN gemapi.ah_stockage AS s ON s.id = l.ah_stockage_id
    UNION
    SELECT l.id AS prestation_id, o.ah_id
    FROM gemapi.prestations AS l
    JOIN gemapi.ah_ouvrage AS o ON o.id = l.ah_ouvrage_id
    UNION
    SELECT l.id AS prestation_id, s.ah_id
    FROM gemapi.prestations AS l
    JOIN gemapi.ah_sections AS s ON s.id = l.ah_section_id
) AS links
);

CREATE VIEW gemapi.prestations__milieux_naturels WITH (security_invoker=true) AS
SELECT h::uuid AS id, prestation_id, milieu_naturel_id
FROM (
SELECT md5('prestations__milieux_naturels:' || links.prestation_id || ':' || links.milieu_naturel_id) AS h,
       links.prestation_id, links.milieu_naturel_id
FROM (
    SELECT id AS prestation_id, milieu_naturel_id FROM gemapi.prestations WHERE milieu_naturel_id IS NOT NULL
    UNION ALL
    SELECT p.id, enfant.milieu_naturel_id FROM gemapi.prestations p
    JOIN gemapi.ouvrages_particuliers enfant ON enfant.id=p.ouvrage_particulier_id WHERE enfant.milieu_naturel_id IS NOT NULL
    UNION ALL
    SELECT p.id, enfant.milieu_naturel_id FROM gemapi.prestations p
    JOIN gemapi.cheminements enfant ON enfant.id=p.cheminement_id WHERE enfant.milieu_naturel_id IS NOT NULL
    UNION ALL
    SELECT p.id, enfant.milieu_naturel_id FROM gemapi.prestations p
    JOIN gemapi.vegetation enfant ON enfant.id=p.vegetation_id WHERE enfant.milieu_naturel_id IS NOT NULL
) AS links
);

CREATE VIEW gemapi.troncons_virtuels_carte WITH (security_invoker=true) AS
WITH bornes AS (
    SELECT t.*, coalesce(lead(t.debut_m) OVER (PARTITION BY t.digue_id ORDER BY t.debut_m),
                          ST_Length(d.geom)) AS fin_m
    FROM gemapi.troncons_virtuels t JOIN gemapi.digues d ON d.id=t.digue_id
)
SELECT b.*, ST_LineSubstring(d.geom,b.debut_m/ST_Length(d.geom),b.fin_m/ST_Length(d.geom))::geometry(LineString,__STORAGE_SRID__) AS geom
FROM bornes b JOIN gemapi.digues d ON d.id=b.digue_id;

-- Le périmètre des écritures de photos suit les ACL de leur parent.
-- pg_typeof lie les types de lignes qualifiés au schéma dès l'installation,
-- même si une autre application possède des tables de même nom.
CREATE FUNCTION gemapi.photo_parent_editable(parent_prestation boolean, operation text) RETURNS boolean
LANGUAGE SQL STABLE STRICT SECURITY INVOKER SET search_path = pg_catalog, pg_temp
RETURN CASE WHEN operation IN ('INSERT', 'UPDATE', 'DELETE') THEN (
    SELECT bool_and(has_table_privilege(t.typrelid, operation))
    FROM pg_catalog.pg_type AS t
    WHERE t.oid IN (pg_typeof(NULL::gemapi.photos),
                    CASE WHEN parent_prestation THEN pg_typeof(NULL::gemapi.prestations)
                         ELSE pg_typeof(NULL::gemapi.observations) END)
) ELSE false END;
REVOKE ALL ON FUNCTION gemapi.photo_parent_editable(boolean,text) FROM PUBLIC;

ALTER TABLE gemapi.photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY photos_lecture ON gemapi.photos FOR SELECT USING (true);
CREATE POLICY photos_creation ON gemapi.photos FOR INSERT
    WITH CHECK (gemapi.photo_parent_editable(prestation_id IS NOT NULL, 'INSERT'));
CREATE POLICY photos_modification ON gemapi.photos FOR UPDATE
    USING (gemapi.photo_parent_editable(prestation_id IS NOT NULL, 'UPDATE'))
    WITH CHECK (gemapi.photo_parent_editable(prestation_id IS NOT NULL, 'UPDATE'));
CREATE POLICY photos_suppression ON gemapi.photos FOR DELETE
    USING (gemapi.photo_parent_editable(prestation_id IS NOT NULL, 'DELETE'));

-- Les écritures web et PostgreSQL directes utilisent les mêmes auteurs et révisions.
CREATE FUNCTION gemapi.stamp_modification() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP='UPDATE' THEN
        IF NEW.id IS DISTINCT FROM OLD.id OR NEW.cree_le IS DISTINCT FROM OLD.cree_le OR NEW.cree_par IS DISTINCT FROM OLD.cree_par THEN
            RAISE EXCEPTION 'Attribution de création immuable' USING ERRCODE='23514';
        END IF;
        NEW.date_modification := greatest(clock_timestamp(), OLD.date_modification + interval '1 microsecond');
    ELSE
        -- Simple contexte de saisie local à la transaction, sans effet sur les ACL.
        IF to_jsonb(NEW) ? 'valid' AND current_setting('gemapi.contexte_creation',true) IN ('terrain','reprise') THEN
            NEW := jsonb_populate_record(NEW,'{"valid":false}'::jsonb);
        END IF;
        NEW.cree_le := clock_timestamp();
        NEW.cree_par := session_user;
        NEW.date_modification := NEW.cree_le;
    END IF;
    NEW.modifie_par := session_user;
    RETURN NEW;
END $$;

CREATE FUNCTION gemapi.avancer_version_ressource() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    NEW.version := CASE WHEN TG_OP='INSERT' THEN 1 ELSE OLD.version + 1 END;
    RETURN NEW;
END $$;

CREATE FUNCTION gemapi.cours_eau_qualification() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF ST_AsEWKB(NEW.geom) IS DISTINCT FROM ST_AsEWKB(OLD.geom) THEN
        NEW.direction := NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER hydro_qual_direction BEFORE UPDATE OF geom ON gemapi.cours_eau
FOR EACH ROW EXECUTE FUNCTION gemapi.cours_eau_qualification();

-- La cible finale peut être renseignée en plusieurs instructions dans une transaction.
CREATE FUNCTION gemapi.valider_rattachement_prestation() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE p gemapi.prestations%ROWTYPE;
BEGIN
    SELECT * INTO p FROM gemapi.prestations WHERE id=NEW.id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF num_nonnulls(p.reseau_equipement_id,p.digue_id,p.ah_section_id,p.ah_ouvrage_id,p.ah_stockage_id,
                    p.partie_physique_id,p.structure_id,p.ouvrage_particulier_id,
                    p.ouvrage_hydraulique_id,p.equipement_mesure_id,p.cheminement_id,
                    p.vegetation_id,p.milieu_naturel_id,p.cours_eau_id) <> 1 THEN
        RAISE EXCEPTION 'Rattachement unique obligatoire' USING ERRCODE='23514';
    END IF;
    IF p.rive_id <> 'RefRive:99' AND p.cours_eau_id IS NULL THEN
        RAISE EXCEPTION 'Une rive définie exige un cours d’eau comme parent direct' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER prestation_relations_parent AFTER INSERT OR UPDATE ON gemapi.prestations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gemapi.valider_rattachement_prestation();

-- Le verrou matérialisé par digue rend les changements de découpage concurrents
-- visibles même en REPEATABLE READ (conflit de sérialisation à rejouer).
CREATE TABLE gemapi._verrous_traces (
    digue_id uuid PRIMARY KEY REFERENCES gemapi.digues(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE FUNCTION gemapi.verrouiller_trace(cible uuid) RETURNS void
LANGUAGE sql SET search_path FROM CURRENT AS $$
    INSERT INTO gemapi._verrous_traces (digue_id) VALUES (cible)
    ON CONFLICT (digue_id) DO UPDATE SET digue_id=excluded.digue_id;
$$;
REVOKE ALL ON FUNCTION gemapi.verrouiller_trace(uuid) FROM PUBLIC;

CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.types_prestations
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.statuts_prestations
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.techniciens
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.communes
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.prestataires
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.cours_eau
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.ah
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.ah_stockage
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.ah_ouvrage
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.milieux_naturels
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.systemes
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.systemes
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.digues
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.ah_sections
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.ah_sections
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.parties_physiques
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.parties_physiques
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.cheminements
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.cheminements
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.vegetation
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.vegetation
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.ouvrages_particuliers
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.ouvrages_particuliers
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.equipements_mesure
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.equipements_mesure
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.ouvrages_hydrauliques
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.structures_constitutives
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.structures_constitutives
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.desordres
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.desordres
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.observations
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.observations
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.photos
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.photos
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.prestations
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();

CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.troncons_virtuels
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.contour_administratif
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.bassin_hydrographique
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();

CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.reseaux_equipements
FOR EACH ROW EXECUTE FUNCTION gemapi.stamp_modification();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.troncons_virtuels
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.bassin_hydrographique
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.contour_administratif
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();
CREATE TRIGGER tr_version BEFORE INSERT OR UPDATE ON gemapi.reseaux_equipements
FOR EACH ROW EXECUTE FUNCTION gemapi.avancer_version_ressource();

-- Le visa est lié au tracé proposé, à la transaction et à la révision du découpage.
ALTER TABLE gemapi._verrous_traces ADD COLUMN accord bytea, ADD COLUMN transaction_trace xid8;

CREATE FUNCTION gemapi.confirmer_trace(cible uuid, trace geometry, revision text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE actuelle text;
BEGIN
    PERFORM 1 FROM gemapi.digues WHERE id=cible FOR UPDATE;
    PERFORM gemapi.verrouiller_trace(cible);
    SELECT encode(sha256(convert_to(coalesce(string_agg(
        encode(sha256(record_send(v)||xidsend(v.xmin)),'hex'),'' ORDER BY id),''),'UTF8')),'hex')
    INTO actuelle FROM gemapi.troncons_virtuels v WHERE digue_id=cible;
    IF actuelle IS DISTINCT FROM revision THEN
        RAISE EXCEPTION 'Découpage modifié' USING ERRCODE='40001';
    END IF;
    UPDATE gemapi._verrous_traces SET accord=sha256(ST_AsEWKB(trace)),transaction_trace=pg_current_xact_id()
    WHERE digue_id=cible;
END $$;
REVOKE ALL ON FUNCTION gemapi.confirmer_trace(uuid,geometry,text) FROM PUBLIC;

CREATE FUNCTION gemapi.revalider_trace() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
    IF ST_AsEWKB(NEW.geom) IS DISTINCT FROM ST_AsEWKB(OLD.geom) THEN
        PERFORM gemapi.verrouiller_trace(OLD.id);
        UPDATE gemapi._verrous_traces SET accord=NULL,transaction_trace=NULL WHERE digue_id=OLD.id
            AND transaction_trace=pg_current_xact_id() AND accord=sha256(ST_AsEWKB(NEW.geom));
        IF NOT FOUND AND EXISTS (SELECT FROM gemapi.troncons_virtuels WHERE digue_id=OLD.id) THEN
            RAISE EXCEPTION 'Revalidez les tronçons avant de corriger le tracé' USING ERRCODE='23514';
        END IF;
        IF EXISTS (SELECT FROM gemapi.troncons_virtuels WHERE digue_id=OLD.id AND debut_m>=ST_Length(NEW.geom)) THEN
            RAISE EXCEPTION 'Tracé plus court que le découpage' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.revalider_trace() FROM PUBLIC;
CREATE TRIGGER tr_revalider_trace BEFORE UPDATE OF geom ON gemapi.digues
FOR EACH ROW EXECUTE FUNCTION gemapi.revalider_trace();

CREATE FUNCTION gemapi.verrouiller_troncons() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE cible uuid := coalesce(NEW.digue_id,OLD.digue_id);
    longueur double precision;
    premier boolean;
BEGIN
    SELECT ST_Length(geom) INTO longueur FROM gemapi.digues WHERE id=cible FOR SHARE;
    PERFORM gemapi.verrouiller_trace(cible);
    UPDATE gemapi._verrous_traces SET accord=NULL,transaction_trace=NULL WHERE digue_id=cible AND accord IS NOT NULL;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF NEW.debut_m >= longueur THEN
        RAISE EXCEPTION 'Début hors tracé' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' THEN
        SELECT NOT EXISTS (SELECT FROM gemapi.troncons_virtuels WHERE digue_id=cible AND debut_m<OLD.debut_m)
        INTO premier;
        IF OLD.digue_id<>cible OR (premier AND NEW.debut_m<>0)
           OR EXISTS (SELECT FROM gemapi.troncons_virtuels WHERE digue_id=cible AND id<>OLD.id
                      AND debut_m BETWEEN least(NEW.debut_m,OLD.debut_m) AND greatest(NEW.debut_m,OLD.debut_m)) THEN
            RAISE EXCEPTION 'Ordre ou origine du découpage modifié' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.verrouiller_troncons() FROM PUBLIC;
CREATE TRIGGER tr_verrouiller_troncons BEFORE INSERT OR UPDATE OR DELETE ON gemapi.troncons_virtuels
FOR EACH ROW EXECUTE FUNCTION gemapi.verrouiller_troncons();

-- Après suppression, la ligne disparue ne participe plus au contrôle de voisinage.
CREATE FUNCTION gemapi.redistribuer_intervalle() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    UPDATE gemapi.troncons_virtuels
    SET debut_m=CASE WHEN OLD.debut_m=0 THEN 0 ELSE (OLD.debut_m+debut_m)/2 END
    WHERE digue_id=OLD.digue_id AND debut_m=(
        SELECT min(debut_m) FROM gemapi.troncons_virtuels
        WHERE digue_id=OLD.digue_id AND debut_m>OLD.debut_m);
    RETURN NULL;
END $$;
CREATE TRIGGER tr_redistribuer AFTER DELETE ON gemapi.troncons_virtuels
FOR EACH ROW EXECUTE FUNCTION gemapi.redistribuer_intervalle();

CREATE FUNCTION gemapi.valider_troncon() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF (SELECT min(debut_m) FROM gemapi.troncons_virtuels
        WHERE digue_id=coalesce(NEW.digue_id,OLD.digue_id)) <> 0 THEN
        RAISE EXCEPTION 'Première borne obligatoire à zéro' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER tr_valider_troncon AFTER INSERT OR UPDATE OR DELETE ON gemapi.troncons_virtuels
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gemapi.valider_troncon();

CREATE FUNCTION gemapi.troncon_virtuel_a(cible uuid, abscisse double precision) RETURNS uuid
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT id FROM gemapi.troncons_virtuels_carte WHERE digue_id=cible AND abscisse BETWEEN debut_m AND fin_m
    ORDER BY debut_m DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION gemapi.troncon_virtuel_a(uuid,double precision) FROM PUBLIC;

-- Correspondance fermée entre les FK de gestion et leurs tables.
CREATE FUNCTION gemapi.cibles() RETURNS TABLE(cle text, famille text)
LANGUAGE sql IMMUTABLE AS $$
    VALUES ('partie_physique_id','parties_physiques'), ('structure_id','structures_constitutives'),
           ('ouvrage_hydraulique_id','ouvrages_hydrauliques'), ('ouvrage_particulier_id','ouvrages_particuliers'),
           ('reseau_equipement_id','reseaux_equipements'), ('equipement_mesure_id','equipements_mesure'),
           ('cheminement_id','cheminements'), ('vegetation_id','vegetation'), ('desordre_id','desordres')
$$;

CREATE FUNCTION gemapi.support(fiche jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
    SELECT jsonb_strip_nulls(jsonb_build_object('digue_id',fiche->'digue_id',
        'ah_section_id',fiche->'ah_section_id', 'ah_ouvrage_id',fiche->'ah_ouvrage_id',
        'ah_stockage_id',fiche->'ah_stockage_id','milieu_naturel_id',fiche->'milieu_naturel_id'))
$$;

CREATE FUNCTION gemapi.perimetre_serie(fiche jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path FROM CURRENT AS $$
DECLARE support jsonb := gemapi.support(fiche); cible record; parent uuid;
BEGIN
    IF support='{}' THEN
        SELECT * INTO cible FROM gemapi.cibles() WHERE fiche->>cle IS NOT NULL AND famille<>'desordres';
        IF NOT FOUND THEN RETURN NULL; END IF;
        EXECUTE format('SELECT support(to_jsonb(o)) FROM %I o WHERE id=$1',cible.famille)
        INTO support USING (fiche->>cible.cle)::uuid;
    END IF;
    IF support->>'digue_id' IS NOT NULL THEN RETURN 'digue:'||(support->>'digue_id'); END IF;
    IF support->>'milieu_naturel_id' IS NOT NULL THEN RETURN 'site:'||(support->>'milieu_naturel_id'); END IF;
    SELECT ah_id INTO parent FROM (
        SELECT ah_id FROM gemapi.ah_sections WHERE id=(support->>'ah_section_id')::uuid
        UNION ALL SELECT ah_id FROM gemapi.ah_ouvrage WHERE id=(support->>'ah_ouvrage_id')::uuid
        UNION ALL SELECT ah_id FROM gemapi.ah_stockage WHERE id=(support->>'ah_stockage_id')::uuid
    ) parents;
    RETURN 'ah:'||parent;
END $$;

CREATE FUNCTION gemapi.nommer_objet() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE prefixe text; zone text; suivant numeric; fiche jsonb := to_jsonb(NEW);
BEGIN
    IF TG_OP='UPDATE' AND NEW.designation IS NOT DISTINCT FROM OLD.designation THEN RETURN NEW; END IF;
    zone := gemapi.perimetre_serie(fiche);
    IF NEW.designation ~ '[^[:space:]]' THEN
        -- Une désignation personnalisée peut aussi occuper un suffixe.
        prefixe := substring(NEW.designation FROM '^(.*)-[0-9]+$');
        IF prefixe IS NULL THEN RETURN NEW; END IF;
    ELSIF TG_OP='UPDATE' THEN
        RAISE EXCEPTION 'Désignation vide' USING ERRCODE='23514';
    ELSIF TG_TABLE_NAME='desordres' THEN
        SELECT code INTO prefixe FROM gemapi.types_desordre WHERE id=NEW.type_desordre_id;
        prefixe := coalesce(prefixe,'IND');
    ELSIF TG_TABLE_NAME='reseaux_equipements' THEN
        prefixe := NEW.nature_id;
    ELSIF TG_TABLE_NAME='ouvrages_particuliers' AND fiche->>'type_id'='BAR' THEN
        prefixe := 'Barrière';
    ELSE
        EXECUTE format('SELECT nullif(nullif(trim(libelle),''''),''Indéfini'') FROM %I WHERE id=$1',TG_ARGV[0])
        INTO prefixe USING fiche->>TG_ARGV[1];
        IF TG_TABLE_NAME='equipements_mesure' AND fiche->>'type_id'='IND' THEN prefixe := NULL; END IF;
        prefixe := coalesce(prefixe,TG_ARGV[2]);
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(TG_RELID,zone,prefixe)::text,0));
    IF NEW.designation ~ '[^[:space:]]' THEN RETURN NEW; END IF;
    EXECUTE format($serie$
        SELECT 1+coalesce(max(substr(designation,length($1)+2)::numeric),0)
        FROM %I.%I o WHERE starts_with(designation,$1||'-')
          AND substr(designation,length($1)+2) ~ '^[0-9]+$'
          AND perimetre_serie(to_jsonb(o))=$2
    $serie$,TG_TABLE_SCHEMA,TG_TABLE_NAME) INTO suivant USING prefixe,zone;
    NEW.designation := prefixe||'-'||suivant;
    RETURN NEW;
END $$;

CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.parties_physiques
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('types_partie_physique','type_partie_id','Partie physique');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.structures_constitutives
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('types_structure','type_structure_id','Structure constitutive');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.ouvrages_hydrauliques
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('types_ouvrage_hydraulique','type_id','Ouvrage hydraulique');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.ouvrages_particuliers
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('types_ouvrage_particulier','type_id','Ouvrage particulier');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.equipements_mesure
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('types_equipement_mesure','type_id','Équipement de mesure');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.cheminements
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('types_cheminement','type_cheminement_id','Cheminement');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.vegetation
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet('familles_vegetation','famille_vegetation','Végétation');
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.desordres
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet();
CREATE TRIGGER tr_nom BEFORE INSERT OR UPDATE ON gemapi.reseaux_equipements
FOR EACH ROW EXECUTE FUNCTION gemapi.nommer_objet();

-- Deux états privés à durée de vie transactionnelle, sans journal historique.
CREATE TABLE gemapi._compositions (
    prestation_id uuid PRIMARY KEY REFERENCES gemapi.prestations(id) ON DELETE CASCADE
);

CREATE TABLE gemapi._reclassement (
    processus integer PRIMARY KEY,
    objet uuid NOT NULL,
    ancienne text NOT NULL,
    nouvelle text NOT NULL,
    cree_par text,
    cree_le timestamptz NOT NULL
);
REVOKE ALL ON gemapi._compositions, gemapi._reclassement FROM PUBLIC;

CREATE FUNCTION gemapi.controler_lien() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
    pid uuid := coalesce(NEW.prestation_id,OLD.prestation_id);
    principal jsonb; cible record; precedente record; parent jsonb;
BEGIN
    -- Une prestation verrouillée matérialise aussi une collection initialement vide.
    SELECT gemapi.support(to_jsonb(p)) INTO principal FROM gemapi.prestations p WHERE id=pid FOR UPDATE;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    SELECT c.*, (to_jsonb(NEW)->>c.cle)::uuid AS objet INTO cible
    FROM gemapi.cibles() c WHERE to_jsonb(NEW)->>c.cle IS NOT NULL;
    IF TG_OP='UPDATE' THEN
        IF (NEW.id,NEW.prestation_id,NEW.cree_par,NEW.cree_le)
            IS DISTINCT FROM (OLD.id,OLD.prestation_id,OLD.cree_par,OLD.cree_le) THEN
            RAISE EXCEPTION 'Identité et attribution du lien immuables' USING ERRCODE='23514';
        END IF;
        SELECT c.*, (to_jsonb(OLD)->>c.cle)::uuid AS objet INTO precedente
        FROM gemapi.cibles() c WHERE to_jsonb(OLD)->>c.cle IS NOT NULL;
        IF (cible.cle,cible.objet) IS DISTINCT FROM (precedente.cle,precedente.objet) THEN
            IF cible.objet IS DISTINCT FROM precedente.objet OR NEW.contribue_emprise<>OLD.contribue_emprise
               OR NOT EXISTS (SELECT FROM gemapi._reclassement WHERE processus=pg_backend_pid()
                 AND objet=cible.objet AND ancienne=precedente.cle AND nouvelle=cible.cle) THEN
                RAISE EXCEPTION 'Substitution de cible interdite' USING ERRCODE='23514';
            END IF;
            RETURN NEW;
        END IF;
        IF OLD.contribue_emprise OR NOT NEW.contribue_emprise THEN RETURN NEW; END IF;
    END IF;
    IF cible.famille IS NULL THEN RAISE EXCEPTION 'Cible absente' USING ERRCODE='23514'; END IF;
    IF NOT has_table_privilege(session_user,format('%I.%I',TG_TABLE_SCHEMA,cible.famille),'SELECT') THEN
        RAISE EXCEPTION 'Lecture de la cible requise' USING ERRCODE='42501';
    END IF;
    EXECUTE format('SELECT support(to_jsonb(o)) FROM %I o WHERE id=$1 FOR SHARE',cible.famille)
    INTO parent USING cible.objet;
    IF cible.famille<>'desordres' AND (principal='{}' OR principal IS DISTINCT FROM parent) THEN
        RAISE EXCEPTION 'Le composant doit relever directement du principal' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.controler_lien() FROM PUBLIC;
CREATE TRIGGER tr_admission BEFORE INSERT OR UPDATE OR DELETE ON gemapi.prestations_objets
FOR EACH ROW EXECUTE FUNCTION gemapi.controler_lien();

-- Sentinelle MVCC par prestation : les transactions à instantané ancien échouent
-- en sérialisation lors de modifications concurrentes de la collection.
CREATE FUNCTION gemapi.toucher_collection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE pid uuid;
BEGIN
    IF TG_TABLE_NAME='prestations' THEN pid:=NEW.id;
    ELSE
        pid:=coalesce(NEW.prestation_id,OLD.prestation_id);
        IF TG_OP='INSERT' THEN
            NEW.cree_par:=session_user;
            NEW.cree_le:=clock_timestamp();
        END IF;
    END IF;
    INSERT INTO gemapi._compositions VALUES(pid) ON CONFLICT(prestation_id)
        DO UPDATE SET prestation_id=excluded.prestation_id;
    RETURN coalesce(NEW,OLD);
END $$;
REVOKE ALL ON FUNCTION gemapi.toucher_collection() FROM PUBLIC;
CREATE TRIGGER tr_capture BEFORE INSERT OR UPDATE OR DELETE ON gemapi.prestations_objets
FOR EACH ROW EXECUTE FUNCTION gemapi.toucher_collection();
CREATE TRIGGER tr_mode AFTER UPDATE OF mode_geometrique ON gemapi.prestations
FOR EACH ROW WHEN (OLD.mode_geometrique IS DISTINCT FROM NEW.mode_geometrique)
EXECUTE FUNCTION gemapi.toucher_collection();

CREATE FUNCTION gemapi.verifier_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
    ancien jsonb; nouveau jsonb; substitution boolean := false;
BEGIN
    IF TG_OP='UPDATE' THEN
        SELECT jsonb_object_agg(k,v) INTO ancien FROM jsonb_each(to_jsonb(OLD)) f(k,v)
        WHERE k IN (SELECT cle FROM gemapi.cibles()) OR k IN ('cours_eau_id','digue_id','milieu_naturel_id','ah_section_id','ah_stockage_id','ah_ouvrage_id');
        SELECT jsonb_object_agg(k,v) INTO nouveau FROM jsonb_each(to_jsonb(NEW)) f(k,v)
        WHERE k IN (SELECT cle FROM gemapi.cibles()) OR k IN ('cours_eau_id','digue_id','milieu_naturel_id','ah_section_id','ah_stockage_id','ah_ouvrage_id');
        IF ancien IS DISTINCT FROM nouveau THEN
            SELECT EXISTS(SELECT FROM gemapi._reclassement WHERE processus=pg_backend_pid()
                AND ancien->>ancienne=objet::text AND nouveau->>nouvelle=objet::text) INTO substitution;
            IF NOT substitution AND EXISTS (SELECT FROM gemapi.prestations_objets
                WHERE prestation_id=OLD.id AND desordre_id IS NULL) THEN
                RAISE EXCEPTION 'Retirer les composants avant de changer de principal' USING ERRCODE='23514';
            END IF;
        END IF;
    END IF;
    IF TG_OP='INSERT' AND NEW.mode_geometrique='PROPRE' AND NEW.geom IS NOT NULL THEN
        NEW.origine_mesures:=coalesce(NEW.origine_mesures,'Prestation');
        NEW.capture_le:=coalesce(NEW.capture_le,clock_timestamp());
    END IF;
    IF TG_OP='UPDATE' AND NEW.mode_geometrique='PROPRE'
       AND ST_AsEWKB(NEW.geom) IS DISTINCT FROM ST_AsEWKB(OLD.geom) THEN
        -- Refuser un instant hors domaine avant le renouvellement de la capture.
        IF NEW.capture_le NOT BETWEEN make_timestamptz(1,1,1,0,0,0,'UTC')
                                  AND make_timestamptz(9999,12,31,23,59,59.999999,'UTC') THEN
            RAISE EXCEPTION 'Instant de capture hors domaine UTC' USING ERRCODE='23514', CONSTRAINT='ck_capture_le';
        END IF;
        IF NEW.origine_mesures IS NOT DISTINCT FROM OLD.origine_mesures THEN
            NEW.origine_mesures:='Prestation';
        END IF;
        NEW.capture_le:=clock_timestamp();
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.verifier_capture() FROM PUBLIC;
CREATE TRIGGER tr_capture BEFORE INSERT OR UPDATE ON gemapi.prestations
FOR EACH ROW EXECUTE FUNCTION gemapi.verifier_capture();

-- Contrôle final : le mode parent exige des liens informatifs. En mode propre,
-- les liens contributifs conservés restent sans effet sur la forme effective.
CREATE FUNCTION gemapi.clore_composition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE pid uuid; mode text;
BEGIN
    IF TG_TABLE_NAME='prestations' THEN pid:=NEW.id;
    ELSE pid:=coalesce(NEW.prestation_id,OLD.prestation_id); END IF;
    SELECT mode_geometrique INTO mode FROM gemapi.prestations WHERE id=pid FOR UPDATE;
    IF mode='ASSOCIATIONS' AND NOT EXISTS (SELECT FROM gemapi.prestations_objets WHERE prestation_id=pid AND contribue_emprise) THEN
        RAISE EXCEPTION 'Une prestation associative exige un contributeur' USING ERRCODE='23514';
    ELSIF mode='PARENT' AND EXISTS (SELECT FROM gemapi.prestations_objets WHERE prestation_id=pid AND contribue_emprise) THEN
        RAISE EXCEPTION 'Rôle contributif incompatible avec le mode PARENT' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gemapi.clore_composition() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER tr_clore_prestation AFTER INSERT OR UPDATE ON gemapi.prestations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gemapi.clore_composition();
CREATE CONSTRAINT TRIGGER tr_clore_liens AFTER INSERT OR UPDATE OR DELETE ON gemapi.prestations_objets
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gemapi.clore_composition();

-- Révision de la fiche et de ses dépendances directes. Les FK non différées
-- et FOR UPDATE sur la source empêchent aussi une première insertion concurrente.
CREATE FUNCTION gemapi.revision_reclassement(source text, cible uuid) RETURNS text
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE cle_source text; enfant text; empreinte bytea; lot bytea;
BEGIN
    SELECT cle INTO STRICT cle_source FROM gemapi.cibles() WHERE famille=source;
    EXECUTE format('SELECT sha256(record_send(o)||xidsend(o.xmin)) FROM %I o WHERE id=$1',source)
        INTO STRICT empreinte USING cible;
    FOREACH enfant IN ARRAY ARRAY['observations','desordres','prestations','prestations_objets'] LOOP
        IF source='desordres' AND enfant IN ('desordres','prestations') THEN CONTINUE; END IF;
        EXECUTE format('SELECT sha256(string_agg(sha256(record_send(o)||xidsend(o.xmin)),empty_bytea ORDER BY o.id))
            FROM %I o CROSS JOIN (SELECT decode('''',''hex'') AS empty_bytea) b WHERE %I=$1',enfant,cle_source)
        INTO lot USING cible;
        empreinte:=sha256(empreinte||coalesce(lot,decode('','hex')));
        IF enfant='observations' THEN
            EXECUTE format('SELECT sha256(string_agg(sha256(record_send(p)||xidsend(p.xmin)),decode('''',''hex'') ORDER BY p.id))
                FROM photos p JOIN observations o ON o.id=p.observation_id WHERE o.%I=$1',cle_source)
                INTO lot USING cible;
            empreinte:=sha256(empreinte||coalesce(lot,decode('','hex')));
        END IF;
    END LOOP;
    RETURN encode(empreinte,'hex');
END $$;
REVOKE ALL ON FUNCTION gemapi.revision_reclassement(text,uuid) FROM PUBLIC;

-- Seule la primitive propriétaire peut ouvrir ce mandat limité à une ligne.
CREATE FUNCTION gemapi.conserver_creation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE origine gemapi._reclassement%ROWTYPE;
BEGIN
    SELECT * INTO origine FROM gemapi._reclassement r WHERE processus=pg_backend_pid()
        AND objet=NEW.id AND nouvelle=(SELECT cle FROM gemapi.cibles() WHERE famille=TG_TABLE_NAME);
    IF FOUND THEN
        NEW.cree_le:=origine.cree_le;
        NEW.cree_par:=origine.cree_par;
        NEW.valid:=false;
        NEW.modifie_par:=session_user;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.conserver_creation() FROM PUBLIC;
DO $$
DECLARE f text;
BEGIN
    FOR f IN SELECT famille FROM gemapi.cibles() WHERE famille<>'desordres' LOOP
        EXECUTE format('CREATE TRIGGER tr_z_creation BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION conserver_creation()',f);
    END LOOP;
END $$;

CREATE FUNCTION gemapi.reclasser(source text, destination text, cible uuid, revision text,
                                  qualification jsonb, conserver_details boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
    depart text; arrivee text; enfant text; fiche jsonb; attributs jsonb;
    residu jsonb; support jsonb; champs text; date_initiale timestamptz;
    forme geometry; recevables text[]; col text;
BEGIN
    SELECT cle INTO STRICT depart FROM gemapi.cibles() WHERE famille=source;
    SELECT cle INTO STRICT arrivee FROM gemapi.cibles() WHERE famille=destination
        AND famille NOT IN ('desordres',source);
    IF NOT has_table_privilege(session_user,format('%I',source),'DELETE')
       OR NOT has_table_privilege(session_user,format('%I',destination),'INSERT') THEN
        RAISE EXCEPTION 'Droits de reclassement requis' USING ERRCODE='42501';
    END IF;
    EXECUTE format('SELECT to_jsonb(o),geometry,cree_le FROM %I o WHERE id=$1 FOR UPDATE',source)
        INTO STRICT fiche,forme,date_initiale USING cible;
    IF forme IS NULL THEN RAISE EXCEPTION 'Acquérez explicitement un dessin propre avant reclassement' USING ERRCODE='23514'; END IF;
    FOREACH enfant IN ARRAY ARRAY['observations','desordres','prestations','prestations_objets'] LOOP
        IF source='desordres' AND enfant IN ('desordres','prestations') THEN CONTINUE; END IF;
        EXECUTE format('SELECT id FROM %I WHERE %I=$1 ORDER BY id FOR UPDATE',enfant,depart) USING cible;
        IF NOT has_table_privilege(session_user,format('%I',enfant),'UPDATE') THEN
            RAISE EXCEPTION 'Dépendance en lecture seule' USING ERRCODE='42501';
        END IF;
    END LOOP;
    EXECUTE format('SELECT p.id FROM photos p JOIN observations o ON o.id=p.observation_id
        WHERE o.%I=$1 ORDER BY p.id FOR SHARE OF p',depart) USING cible;
    IF gemapi.revision_reclassement(source,cible) IS DISTINCT FROM revision THEN
        RAISE EXCEPTION 'Fiche ou dépendances modifiées' USING ERRCODE='40001';
    END IF;
    support:=gemapi.support(fiche);
    IF support='{}' THEN
        FOR col,enfant IN SELECT cle,famille FROM gemapi.cibles() WHERE fiche->>cle IS NOT NULL LOOP
            EXECUTE format('SELECT support(to_jsonb(o)) FROM %I o WHERE id=$1 FOR SHARE',enfant)
                INTO STRICT support USING (fiche->>col)::uuid;
        END LOOP;
    END IF;
    IF support='{}' OR NOT EXISTS (SELECT FROM pg_attribute
        WHERE attrelid=format('%I',destination)::regclass AND support ? attname::text) THEN
        RAISE EXCEPTION 'Support incompatible' USING ERRCODE='23514';
    END IF;
    recevables:=CASE destination
        WHEN 'parties_physiques' THEN ARRAY['type_partie_id']
        WHEN 'structures_constitutives' THEN ARRAY['type_structure_id','fonction_id','materiau_id']
        WHEN 'reseaux_equipements' THEN ARRAY['nature_id','service_id','implantation_id']
        WHEN 'cheminements' THEN ARRAY['type_cheminement_id']
        WHEN 'vegetation' THEN ARRAY['famille_vegetation','invasive']
        ELSE ARRAY['type_id'] END;
    IF source='desordres' THEN
        recevables:=array_append(recevables,'date_debut');
        IF jsonb_typeof(qualification->'date_debut') IS DISTINCT FROM 'string'
           OR qualification->>'date_debut' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
            RAISE EXCEPTION 'Renseignez le début du suivi patrimonial.' USING ERRCODE='23514';
        END IF;
    END IF;
    IF jsonb_typeof(qualification) IS DISTINCT FROM 'object' OR NOT qualification ?& recevables
       OR qualification-recevables<>'{}' THEN
        RAISE EXCEPTION 'Qualification de destination incomplète ou interdite' USING ERRCODE='23514';
    END IF;
    attributs:=support||qualification||jsonb_build_object('id',cible,'designation',fiche->'designation',
        'commentaire',fiche->'commentaire','cote_id',fiche->'cote_id',
        'date_debut',CASE WHEN source='desordres' THEN qualification->'date_debut' ELSE fiche->'date_debut' END,
        'date_fin',CASE WHEN source='desordres' THEN NULL ELSE fiche->'date_fin' END);
    IF destination<>'parties_physiques' AND fiche ? 'position_id' THEN
        attributs:=attributs||jsonb_build_object('position_id',fiche->'position_id');
    END IF;
    -- Conserver aussi les qualifications dont le nom de colonne coïncide
    -- mais dont le référentiel change, en particulier type_id.
    residu:=jsonb_strip_nulls(fiche - ARRAY['id','geometry','designation','commentaire','cote_id',
        'date_debut','date_fin','valid','version','cree_par','cree_le','modifie_par','date_modification']
        - ARRAY(SELECT jsonb_object_keys(gemapi.support(fiche))));
    IF destination<>'parties_physiques' THEN residu:=residu-'position_id'; END IF;
    IF source='desordres' THEN
        residu:=residu||jsonb_strip_nulls(jsonb_build_object('date_debut',fiche->'date_debut','date_fin',fiche->'date_fin'));
    END IF;
    IF residu<>'{}' THEN
        IF conserver_details IS NOT TRUE THEN
            RAISE EXCEPTION 'Conservation explicite requise pour %',residu USING ERRCODE='23514';
        END IF;
        attributs:=jsonb_set(attributs,'{commentaire}',to_jsonb(concat_ws(E'\n',fiche->>'commentaire',source||' '||residu::text)));
    END IF;
    INSERT INTO gemapi._reclassement VALUES(pg_backend_pid(),cible,depart,arrivee,fiche->>'cree_par',date_initiale);
    SELECT string_agg(quote_ident(k),', ' ORDER BY k) INTO champs FROM jsonb_object_keys(attributs) f(k);
    EXECUTE format('INSERT INTO %I (%s,geometry) SELECT %s,$2 FROM jsonb_populate_record(NULL::%I,$1)',
                   destination,champs,champs,destination) USING attributs,forme;
    FOREACH enfant IN ARRAY ARRAY['observations','desordres','prestations','prestations_objets'] LOOP
        IF source='desordres' AND enfant IN ('desordres','prestations') THEN CONTINUE; END IF;
        EXECUTE format('UPDATE %I SET %I=NULL,%I=$1 WHERE %I=$1',enfant,depart,arrivee,depart) USING cible;
    END LOOP;
    EXECUTE format('DELETE FROM %I WHERE id=$1',source) USING cible;
    EXECUTE format('SELECT 1 FROM %I WHERE id=$1 AND ST_AsEWKB(geometry)=ST_AsEWKB($2)
        AND cree_le=$3 AND cree_par IS NOT DISTINCT FROM $4 AND modifie_par=session_user AND valid IS FALSE',destination)
        INTO STRICT col USING cible,forme,date_initiale,fiche->>'cree_par';
    DELETE FROM gemapi._reclassement WHERE processus=pg_backend_pid();
END $$;
REVOKE ALL ON FUNCTION gemapi.reclasser(text,text,uuid,text,jsonb,boolean) FROM PUBLIC;

-- Cohérence chronologique, y compris avec un instantané REPEATABLE READ.
-- Le verrou matérialisé ne change ni la révision ni les auteurs du désordre.
CREATE TABLE gemapi._verrous_chronologie (
    desordre_id uuid PRIMARY KEY REFERENCES gemapi.desordres(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE FUNCTION gemapi.verrouiller_chronologie(cible uuid) RETURNS date
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE debut date;
BEGIN
    SELECT date_debut INTO STRICT debut FROM gemapi.desordres WHERE id=cible FOR NO KEY UPDATE;
    INSERT INTO gemapi._verrous_chronologie (desordre_id) VALUES (cible)
    ON CONFLICT (desordre_id) DO UPDATE SET desordre_id=excluded.desordre_id;
    RETURN debut;
END $$;
REVOKE ALL ON FUNCTION gemapi.verrouiller_chronologie(uuid) FROM PUBLIC;

CREATE FUNCTION gemapi.verifier_date_observation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE cible uuid; debut date; ancien uuid; nouveau uuid;
BEGIN
    IF TG_OP <> 'INSERT' THEN ancien := OLD.desordre_id; END IF;
    IF TG_OP <> 'DELETE' THEN nouveau := NEW.desordre_id; END IF;
    IF TG_OP = 'UPDATE' AND ancien IS NOT DISTINCT FROM nouveau
        AND OLD.date_observation IS NOT DISTINCT FROM NEW.date_observation THEN
        RETURN NEW;
    END IF;
    FOR cible IN SELECT DISTINCT id FROM unnest(ARRAY[ancien,nouveau]) AS ids(id)
                 WHERE id IS NOT NULL ORDER BY id LOOP
        debut := gemapi.verrouiller_chronologie(cible);
        IF cible = nouveau AND NEW.date_observation < debut THEN
            RAISE EXCEPTION 'Une observation ne peut pas précéder le début de son désordre.'
                USING ERRCODE='23514', CONSTRAINT='observation_date_desordre';
        END IF;
    END LOOP;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.verifier_date_observation() FROM PUBLIC;

CREATE FUNCTION gemapi.verifier_date_desordre() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
    IF NEW.date_debut IS DISTINCT FROM OLD.date_debut THEN
        PERFORM gemapi.verrouiller_chronologie(OLD.id);
        IF EXISTS (SELECT FROM gemapi.observations
                   WHERE desordre_id=OLD.id AND date_observation < NEW.date_debut) THEN
            RAISE EXCEPTION 'Le début du désordre ne peut pas être postérieur à une observation.'
                USING ERRCODE='23514', CONSTRAINT='observation_date_desordre';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.verifier_date_desordre() FROM PUBLIC;

CREATE TRIGGER tr_chronologie BEFORE INSERT OR UPDATE OR DELETE ON gemapi.observations
FOR EACH ROW EXECUTE FUNCTION gemapi.verifier_date_observation();
CREATE TRIGGER tr_chronologie BEFORE UPDATE OF date_debut ON gemapi.desordres
FOR EACH ROW EXECUTE FUNCTION gemapi.verifier_date_desordre();
