-- Modèle PostgreSQL GEMAPI 905. Provenance et évolutions : model/README.md.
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
    libelle text,
    abrege text,
    designation text
);

CREATE TABLE gemapi.cotes (
    id text PRIMARY KEY,
    designation text,
    abrege text,
    libelle text
);

CREATE TABLE gemapi.fonctions_structure (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    designation text,
    UNIQUE (code)
);

CREATE TABLE gemapi.materiaux_structure (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    designation text,
    UNIQUE (code)
);

CREATE TABLE gemapi.types_structure (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    designation text,
    UNIQUE (code)
);

CREATE TABLE gemapi.positions (
    id text PRIMARY KEY,
    designation text,
    abrege text,
    libelle text
);

CREATE TABLE gemapi.rives (
    id text PRIMARY KEY,
    designation text,
    abrege text,
    libelle text
);

CREATE TABLE gemapi.sources_information (
    id text PRIMARY KEY,
    designation text,
    abrege text,
    libelle text
);

CREATE TABLE gemapi.suites_apporter (
    id text PRIMARY KEY,
    designation text,
    abrege text,
    libelle text
);

CREATE TABLE gemapi.types_desordre (
    id text PRIMARY KEY,
    categorie_id text REFERENCES gemapi.categories_desordre(id) ON DELETE RESTRICT,
    libelle text,
    abrege text,
    designation text
);

CREATE TABLE gemapi.types_equipement_mesure (
    id text PRIMARY KEY,
    code text NOT NULL,
    abrege text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (abrege),
    UNIQUE (code)
);

CREATE TABLE gemapi.types_ouvrage_hydraulique (
    id text PRIMARY KEY,
    code text NOT NULL,
    abrege text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (abrege),
    UNIQUE (code)
);

CREATE TABLE gemapi.types_ouvrage_particulier (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    designation text,
    UNIQUE (code)
);

CREATE TABLE gemapi.types_partie_physique (
    id text PRIMARY KEY,
    code text,
    libelle text NOT NULL,
    designation text,
    UNIQUE (code)
);

CREATE TABLE gemapi.urgences (
    id text PRIMARY KEY,
    libelle text,
    abrege text,
    designation text
);

CREATE TABLE gemapi.types_cheminement (
    id text PRIMARY KEY,
    code text NOT NULL,
    abrege text NOT NULL,
    libelle text NOT NULL,
    UNIQUE (abrege),
    UNIQUE (code)
);

CREATE TABLE gemapi.familles_vegetation (
    id text PRIMARY KEY,
    code text NOT NULL,
    libelle text NOT NULL,
    designation text,
    UNIQUE (code)
);

CREATE TABLE gemapi.techniciens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nom text NOT NULL,
    prenom text,
    login text,
    actif boolean NOT NULL DEFAULT true,
    cree_le timestamptz,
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
    cree_le timestamptz,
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
    cree_le timestamptz,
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
    source text NOT NULL,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT cours_eau_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTILINESTRING'))
);

CREATE TABLE gemapi.ah (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cours_eau_id uuid REFERENCES gemapi.cours_eau(id) ON DELETE RESTRICT,
    designation text NOT NULL,
    categorie text,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text
);

CREATE TABLE gemapi.ah_stockage (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ah_id uuid NOT NULL REFERENCES gemapi.ah(id) ON DELETE RESTRICT,
    designation text NOT NULL,
    geom geometry(Polygon,__STORAGE_SRID__) NOT NULL,
    surface_m2 double precision GENERATED ALWAYS AS (ST_Area(geom)) STORED,
    surface_ha double precision GENERATED ALWAYS AS (ST_Area(geom) / 10000.0) STORED,
    surface_km2 double precision GENERATED ALWAYS AS (ST_Area(geom) / 1000000.0) STORED,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT ah_stockage_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('POLYGON'))
);

CREATE TABLE gemapi.ah_ouvrage (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ah_id uuid NOT NULL REFERENCES gemapi.ah(id) ON DELETE RESTRICT,
    designation text,
    geom geometry(LineString,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT ah_ouvrage_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('LINESTRING'))
);

CREATE TABLE gemapi.sites_terrestres (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    CONSTRAINT sites_terrestres_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('MULTIPOLYGON'))
);

CREATE TABLE gemapi.systemes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL,
    commentaire text,
    population_protegee integer,
    classement text,
    niveau_protection text,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text
);

CREATE TABLE gemapi.digues (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    systeme_endiguement_id uuid NOT NULL REFERENCES gemapi.systemes(id) ON DELETE RESTRICT,
    cours_eau_id uuid REFERENCES gemapi.cours_eau(id) ON DELETE RESTRICT,
    designation text NOT NULL CHECK (trim(designation) <> ''),
    identifiant_externe text,
    commentaire text,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    geom geometry(LineString,__STORAGE_SRID__) NOT NULL,
    source_trace text,
    cree_par text,
    CONSTRAINT digues_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('LINESTRING') AND ST_Length(geom) > 0)
);

CREATE TABLE gemapi.ah_sections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    ah_id uuid NOT NULL REFERENCES gemapi.ah(id) ON DELETE RESTRICT,
    geom_reference geometry(LineString,__STORAGE_SRID__) NOT NULL,
    longueur_m double precision GENERATED ALWAYS AS (ST_Length(geom_reference)) STORED,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    valide_par text NOT NULL,
    date_validation timestamptz NOT NULL,
    commentaire text,
    cree_le timestamptz,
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
    date_debut date,
    date_fin date,
    commentaire text,
    designation text,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    source_id text REFERENCES gemapi.sources_information(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT parties_physiques_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.cheminements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL,
    type_cheminement_id text NOT NULL REFERENCES gemapi.types_cheminement(id) ON DELETE RESTRICT,
    commentaire text,
    date_debut date,
    date_fin date,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    site_terrestre_id uuid REFERENCES gemapi.sites_terrestres(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT cheminements_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('LINESTRING','MULTILINESTRING')),
    CHECK (date_fin >= date_debut),
    CHECK (designation ~ '[^[:space:]]'),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, site_terrestre_id) = 1)
);

CREATE TABLE gemapi.vegetation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text NOT NULL,
    famille_vegetation text NOT NULL REFERENCES gemapi.familles_vegetation(id) ON DELETE RESTRICT,
    commentaire text,
    date_debut date,
    date_fin date,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    site_terrestre_id uuid REFERENCES gemapi.sites_terrestres(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT vegetation_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CHECK (date_fin >= date_debut),
    CHECK (designation ~ '[^[:space:]]'),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, site_terrestre_id) = 1)
);

CREATE TABLE gemapi.ouvrages_particuliers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    commentaire text,
    date_debut date,
    date_fin date,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    type_id text REFERENCES gemapi.types_ouvrage_particulier(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    site_terrestre_id uuid REFERENCES gemapi.sites_terrestres(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT ouvrages_particuliers_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, site_terrestre_id) = 1)
);

CREATE TABLE gemapi.equipements_mesure (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_id text NOT NULL REFERENCES gemapi.types_equipement_mesure(id) ON DELETE RESTRICT,
    designation text,
    commentaire text,
    date_debut date,
    date_fin date,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    source_id text REFERENCES gemapi.sources_information(id) ON DELETE RESTRICT,
    dimension_horizontale double precision,
    dimension_verticale double precision,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz,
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
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.ouvrages_hydrauliques (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_id text REFERENCES gemapi.types_ouvrage_hydraulique(id) ON DELETE RESTRICT,
    designation text,
    commentaire text,
    date_debut date,
    date_fin date,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    valid boolean,
    longueur double precision,
    largeur_max double precision,
    hauteur double precision,
    annee_construction integer,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT ouvrages_hydrauliques_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.structures_constitutives (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    commentaire text,
    date_debut date,
    date_fin date,
    fonction_id text REFERENCES gemapi.fonctions_structure(id) ON DELETE RESTRICT,
    materiau_id text REFERENCES gemapi.materiaux_structure(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    source_id text REFERENCES gemapi.sources_information(id) ON DELETE RESTRICT,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz,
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
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id) = 1)
);

CREATE TABLE gemapi.desordres (
    equipement_mesure_id uuid REFERENCES gemapi.equipements_mesure(id) ON DELETE RESTRICT,
    ouvrage_hydraulique_id uuid REFERENCES gemapi.ouvrages_hydrauliques(id) ON DELETE RESTRICT,
    ouvrage_particulier_id uuid REFERENCES gemapi.ouvrages_particuliers(id) ON DELETE RESTRICT,
    partie_physique_id uuid REFERENCES gemapi.parties_physiques(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    site_terrestre_id uuid REFERENCES gemapi.sites_terrestres(id) ON DELETE RESTRICT,
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type_desordre_id text REFERENCES gemapi.types_desordre(id) ON DELETE RESTRICT,
    categorie_desordre_id text REFERENCES gemapi.categories_desordre(id) ON DELETE RESTRICT,
    designation text,
    commentaire text,
    lieu_dit text,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    source_id text REFERENCES gemapi.sources_information(id) ON DELETE RESTRICT,
    date_debut date,
    date_fin date,
    geometry geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    valid boolean,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz,
    cheminement_id uuid REFERENCES gemapi.cheminements(id) ON DELETE RESTRICT,
    vegetation_id uuid REFERENCES gemapi.vegetation(id) ON DELETE RESTRICT,
    modifie_par text,
    date_modification timestamptz,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    cree_par text,
    CONSTRAINT desordres_geometry_901 CHECK (
        NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)
        AND GeometryType(geometry) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, partie_physique_id, structure_id, ouvrage_particulier_id, ouvrage_hydraulique_id, equipement_mesure_id, cheminement_id, vegetation_id, site_terrestre_id) = 1)
);

CREATE TABLE gemapi.observations (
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
    date_observation date NOT NULL,
    evolution text,
    suite text,
    suite_apporter_id text REFERENCES gemapi.suites_apporter(id) ON DELETE RESTRICT,
    nombre_desordres integer,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    site_terrestre_id uuid REFERENCES gemapi.sites_terrestres(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    cree_par text,
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, partie_physique_id, structure_id, ouvrage_particulier_id, ouvrage_hydraulique_id, equipement_mesure_id, cheminement_id, vegetation_id, site_terrestre_id, desordre_id) = 1)
);

CREATE TABLE gemapi.prestations (
    cours_eau_id uuid REFERENCES gemapi.cours_eau(id) ON DELETE RESTRICT,
    digue_id uuid REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    ah_stockage_id uuid REFERENCES gemapi.ah_stockage(id) ON DELETE RESTRICT,
    ah_ouvrage_id uuid REFERENCES gemapi.ah_ouvrage(id) ON DELETE RESTRICT,
    site_terrestre_id uuid REFERENCES gemapi.sites_terrestres(id) ON DELETE RESTRICT,
    partie_physique_id uuid REFERENCES gemapi.parties_physiques(id) ON DELETE RESTRICT,
    cheminement_id uuid REFERENCES gemapi.cheminements(id) ON DELETE RESTRICT,
    vegetation_id uuid REFERENCES gemapi.vegetation(id) ON DELETE RESTRICT,
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    type_prestation_id uuid NOT NULL REFERENCES gemapi.types_prestations(id) ON DELETE RESTRICT,
    prestataire_id uuid NOT NULL REFERENCES gemapi.prestataires(id) ON DELETE RESTRICT,
    statut_id uuid NOT NULL REFERENCES gemapi.statuts_prestations(id) ON DELETE RESTRICT,
    date_debut date NOT NULL,
    date_fin date NOT NULL,
    quantite numeric,
    unite text,
    description text,
    geom geometry(Geometry,__STORAGE_SRID__) NOT NULL,
    technicien_id uuid NOT NULL REFERENCES gemapi.techniciens(id) ON DELETE RESTRICT,
    cote_id text NOT NULL DEFAULT 'RefCote:99' REFERENCES gemapi.cotes(id) ON DELETE RESTRICT,
    position_id text NOT NULL DEFAULT 'RefPosition:99' REFERENCES gemapi.positions(id) ON DELETE RESTRICT,
    rive_id text NOT NULL DEFAULT 'RefRive:99' REFERENCES gemapi.rives(id) ON DELETE RESTRICT,
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    nombre_points integer GENERATED ALWAYS AS (CASE WHEN ST_Dimension(geom)=0 THEN ST_NPoints(geom) END) STORED,
    longueur_m double precision GENERATED ALWAYS AS (CASE WHEN ST_Dimension(geom)=1 THEN ST_Length(geom) END) STORED,
    surface_m2 double precision GENERATED ALWAYS AS (CASE WHEN ST_Dimension(geom)=2 THEN ST_Area(geom) END) STORED,
    surface_ha double precision GENERATED ALWAYS AS (CASE WHEN ST_Dimension(geom)=2 THEN ST_Area(geom)/10000.0 END) STORED,
    type_geometrie text GENERATED ALWAYS AS (CASE ST_Dimension(geom) WHEN 0 THEN 'Point' WHEN 1 THEN 'Ligne' WHEN 2 THEN 'Polygone' END) STORED,
    type_geometrie_postgis text GENERATED ALWAYS AS (ST_GeometryType(geom)) STORED,
    origine_mesures text NOT NULL CHECK (origine_mesures IN ('Prestation','Patrimoine de rattachement')),
    ah_section_id uuid REFERENCES gemapi.ah_sections(id) ON DELETE RESTRICT,
    structure_id uuid REFERENCES gemapi.structures_constitutives(id) ON DELETE RESTRICT,
    ouvrage_particulier_id uuid REFERENCES gemapi.ouvrages_particuliers(id) ON DELETE RESTRICT,
    ouvrage_hydraulique_id uuid REFERENCES gemapi.ouvrages_hydrauliques(id) ON DELETE RESTRICT,
    equipement_mesure_id uuid REFERENCES gemapi.equipements_mesure(id) ON DELETE RESTRICT,
    capture_le timestamptz NOT NULL,
    cree_par text,
    CONSTRAINT prestations_geometry_901 CHECK (
        NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
        AND GeometryType(geom) IN ('POINT','MULTIPOINT','LINESTRING','MULTILINESTRING','POLYGON','MULTIPOLYGON')),
    CHECK (date_fin >= date_debut),
    CHECK (num_nonnulls(digue_id, ah_ouvrage_id, ah_stockage_id, ah_section_id, partie_physique_id, structure_id, ouvrage_particulier_id, ouvrage_hydraulique_id, equipement_mesure_id, cheminement_id, vegetation_id, site_terrestre_id, cours_eau_id) <= 1)
);

CREATE TABLE gemapi.photos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    observation_id uuid REFERENCES gemapi.observations(id) ON DELETE RESTRICT,
    prestation_id uuid REFERENCES gemapi.prestations(id) ON DELETE RESTRICT,
    ordre integer NOT NULL DEFAULT 1 CHECK (ordre > 0),
    date_photo date,
    designation text,
    commentaire text,
    valid boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    storage_key text CHECK (storage_key IS NULL OR storage_key ~ '[^[:space:]]'),
    cree_le timestamptz,
    modifie_par text,
    date_modification timestamptz,
    cree_par text,
    UNIQUE (storage_key),
    CHECK (num_nonnulls(observation_id, prestation_id) = 1)
);

CREATE TABLE gemapi.contour_administratif (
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
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    designation text,
    digue_id uuid NOT NULL REFERENCES gemapi.digues(id) ON DELETE RESTRICT,
    debut_m double precision NOT NULL,
    fin_m double precision NOT NULL,
    cree_le timestamptz,
    cree_par text,
    date_modification timestamptz,
    modifie_par text,
    UNIQUE (digue_id,debut_m),
    CHECK (0 <= debut_m AND debut_m < fin_m AND fin_m < 'Infinity'::double precision)
);

-- Index des géométries et des clés de rattachement.

CREATE INDEX ON gemapi.types_prestations (categorie_id) WHERE categorie_id IS NOT NULL;
CREATE INDEX ON gemapi.types_desordre (categorie_id) WHERE categorie_id IS NOT NULL;
CREATE INDEX ON gemapi.communes USING gist (geom);
CREATE INDEX ON gemapi.cours_eau USING gist (geom);
CREATE INDEX ON gemapi.ah (cours_eau_id) WHERE cours_eau_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_stockage (ah_id) WHERE ah_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_stockage USING gist (geom);
CREATE INDEX ON gemapi.ah_ouvrage (ah_id) WHERE ah_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_ouvrage USING gist (geom);
CREATE INDEX ON gemapi.sites_terrestres USING gist (geom);
CREATE INDEX ON gemapi.digues (cours_eau_id) WHERE cours_eau_id IS NOT NULL;
CREATE INDEX ON gemapi.digues (systeme_endiguement_id) WHERE systeme_endiguement_id IS NOT NULL;
CREATE INDEX ON gemapi.digues USING gist (geom);
CREATE INDEX ON gemapi.ah_sections (ah_id) WHERE ah_id IS NOT NULL;
CREATE INDEX ON gemapi.ah_sections USING gist (geom_reference);
CREATE INDEX ON gemapi.parties_physiques (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (cote_id);
CREATE INDEX ON gemapi.parties_physiques (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (source_id) WHERE source_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques (type_partie_id) WHERE type_partie_id IS NOT NULL;
CREATE INDEX ON gemapi.parties_physiques USING gist (geometry);
CREATE INDEX ON gemapi.cheminements (cote_id);
CREATE INDEX ON gemapi.cheminements (position_id);
CREATE INDEX ON gemapi.cheminements (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (site_terrestre_id) WHERE site_terrestre_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements (type_cheminement_id) WHERE type_cheminement_id IS NOT NULL;
CREATE INDEX ON gemapi.cheminements USING gist (geometry);
CREATE INDEX ON gemapi.vegetation (cote_id);
CREATE INDEX ON gemapi.vegetation (position_id);
CREATE INDEX ON gemapi.vegetation (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (famille_vegetation) WHERE famille_vegetation IS NOT NULL;
CREATE INDEX ON gemapi.vegetation (site_terrestre_id) WHERE site_terrestre_id IS NOT NULL;
CREATE INDEX ON gemapi.vegetation USING gist (geometry);
CREATE INDEX ON gemapi.ouvrages_particuliers (cote_id);
CREATE INDEX ON gemapi.ouvrages_particuliers (position_id);
CREATE INDEX ON gemapi.ouvrages_particuliers (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (site_terrestre_id) WHERE site_terrestre_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers (type_id) WHERE type_id IS NOT NULL;
CREATE INDEX ON gemapi.ouvrages_particuliers USING gist (geometry);
CREATE INDEX ON gemapi.equipements_mesure (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (cote_id);
CREATE INDEX ON gemapi.equipements_mesure (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.equipements_mesure (position_id);
CREATE INDEX ON gemapi.equipements_mesure (source_id) WHERE source_id IS NOT NULL;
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
CREATE INDEX ON gemapi.structures_constitutives (source_id) WHERE source_id IS NOT NULL;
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
CREATE INDEX ON gemapi.desordres (site_terrestre_id) WHERE site_terrestre_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (source_id) WHERE source_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (structure_id) WHERE structure_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (type_desordre_id) WHERE type_desordre_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres (vegetation_id) WHERE vegetation_id IS NOT NULL;
CREATE INDEX ON gemapi.desordres USING gist (geometry);
CREATE INDEX ON gemapi.observations (ah_ouvrage_id) WHERE ah_ouvrage_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ah_section_id) WHERE ah_section_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ah_stockage_id) WHERE ah_stockage_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (cheminement_id) WHERE cheminement_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (desordre_id) WHERE desordre_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (digue_id) WHERE digue_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (equipement_mesure_id) WHERE equipement_mesure_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ouvrage_hydraulique_id) WHERE ouvrage_hydraulique_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (ouvrage_particulier_id) WHERE ouvrage_particulier_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (partie_physique_id) WHERE partie_physique_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (site_terrestre_id) WHERE site_terrestre_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (structure_id) WHERE structure_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (suite_apporter_id) WHERE suite_apporter_id IS NOT NULL;
CREATE INDEX ON gemapi.observations (urgence_id);
CREATE INDEX ON gemapi.observations (vegetation_id) WHERE vegetation_id IS NOT NULL;
CREATE INDEX ON gemapi.photos (observation_id, ordre, id) WHERE observation_id IS NOT NULL;
CREATE INDEX ON gemapi.photos (prestation_id, ordre, id) WHERE prestation_id IS NOT NULL;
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
CREATE INDEX ON gemapi.prestations (site_terrestre_id) WHERE site_terrestre_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (statut_id) WHERE statut_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (structure_id) WHERE structure_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (technicien_id) WHERE technicien_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (type_prestation_id) WHERE type_prestation_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations (vegetation_id) WHERE vegetation_id IS NOT NULL;
CREATE INDEX ON gemapi.prestations USING gist (geom);
CREATE INDEX ON gemapi.contour_administratif USING gist (geom);
CREATE INDEX ON gemapi.bassin_hydrographique USING gist (geom);
CREATE INDEX ON gemapi.troncons_virtuels (digue_id) WHERE digue_id IS NOT NULL;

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
    p.cours_eau_id, p.digue_id, p.ah_stockage_id, p.ah_ouvrage_id, p.site_terrestre_id, p.partie_physique_id, p.structure_id, p.ouvrage_particulier_id,
    p.ouvrage_hydraulique_id, p.equipement_mesure_id, p.capture_le, p.cheminement_id, p.vegetation_id,
    p.nombre_points,
    p.origine_mesures,
    p.ah_section_id
FROM gemapi.prestations AS p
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

CREATE VIEW gemapi.prestations__sites_terrestres WITH (security_invoker=true) AS
SELECT h::uuid AS id, prestation_id, site_terrestre_id
FROM (
SELECT md5('prestations__sites_terrestres:' || links.prestation_id || ':' || links.site_terrestre_id) AS h,
       links.prestation_id, links.site_terrestre_id
FROM (
    SELECT id AS prestation_id, site_terrestre_id FROM gemapi.prestations WHERE site_terrestre_id IS NOT NULL
    UNION ALL
    SELECT p.id, enfant.site_terrestre_id FROM gemapi.prestations p
    JOIN gemapi.ouvrages_particuliers enfant ON enfant.id=p.ouvrage_particulier_id WHERE enfant.site_terrestre_id IS NOT NULL
    UNION ALL
    SELECT p.id, enfant.site_terrestre_id FROM gemapi.prestations p
    JOIN gemapi.cheminements enfant ON enfant.id=p.cheminement_id WHERE enfant.site_terrestre_id IS NOT NULL
    UNION ALL
    SELECT p.id, enfant.site_terrestre_id FROM gemapi.prestations p
    JOIN gemapi.vegetation enfant ON enfant.id=p.vegetation_id WHERE enfant.site_terrestre_id IS NOT NULL
) AS links
);

CREATE VIEW gemapi.troncons_virtuels_carte WITH (security_invoker=true) AS
SELECT t.*, ST_LineSubstring(d.geom,t.debut_m/ST_Length(d.geom),t.fin_m/ST_Length(d.geom))::geometry(LineString,__STORAGE_SRID__) AS geom
FROM gemapi.troncons_virtuels t JOIN gemapi.digues d ON d.id=t.digue_id;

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
        IF NEW.cree_le IS DISTINCT FROM OLD.cree_le OR NEW.cree_par IS DISTINCT FROM OLD.cree_par THEN
            RAISE EXCEPTION 'Attribution de création immuable' USING ERRCODE='23514';
        END IF;
        NEW.date_modification := greatest(clock_timestamp(), OLD.date_modification + interval '1 microsecond');
    ELSE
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
    IF num_nonnulls(p.digue_id,p.ah_section_id,p.ah_ouvrage_id,p.ah_stockage_id,
                    p.partie_physique_id,p.structure_id,p.ouvrage_particulier_id,
                    p.ouvrage_hydraulique_id,p.equipement_mesure_id,p.cheminement_id,
                    p.vegetation_id,p.site_terrestre_id,p.cours_eau_id) <> 1 THEN
        RAISE EXCEPTION 'Rattachement unique obligatoire' USING ERRCODE='23514';
    END IF;
    IF p.rive_id <> 'RefRive:99' AND p.cours_eau_id IS NULL THEN
        RAISE EXCEPTION 'Une rive définie exige un cours d’eau comme parent direct' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER prestation_relations_parent AFTER INSERT OR UPDATE ON gemapi.prestations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gemapi.valider_rattachement_prestation();

-- Le compte Prestations peut capturer le patrimoine en lecture. Le verrou empêche
-- un redessin concurrent pendant la vérification du cliché en octets WKB.
CREATE FUNCTION gemapi.verifier_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
    parent uuid;
    famille text;
    colonne text;
    emprise geometry;
BEGIN
    IF NEW.origine_mesures <> 'Patrimoine de rattachement' THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' THEN
        IF ST_AsEWKB(NEW.geom) = ST_AsEWKB(OLD.geom)
           AND (NEW.capture_le,NEW.origine_mesures,NEW.digue_id,NEW.ah_ouvrage_id,NEW.ah_stockage_id,NEW.ah_section_id,
                NEW.partie_physique_id,NEW.structure_id,NEW.ouvrage_particulier_id,NEW.ouvrage_hydraulique_id,
                NEW.equipement_mesure_id,NEW.cheminement_id,NEW.vegetation_id,NEW.site_terrestre_id,NEW.cours_eau_id)
           IS NOT DISTINCT FROM
               (OLD.capture_le,OLD.origine_mesures,OLD.digue_id,OLD.ah_ouvrage_id,OLD.ah_stockage_id,OLD.ah_section_id,
                OLD.partie_physique_id,OLD.structure_id,OLD.ouvrage_particulier_id,OLD.ouvrage_hydraulique_id,
                OLD.equipement_mesure_id,OLD.cheminement_id,OLD.vegetation_id,OLD.site_terrestre_id,OLD.cours_eau_id) THEN
            RETURN NEW;
        END IF;
    END IF;
    SELECT v.id,v.table_parent,v.geom_parent INTO parent,famille,colonne FROM (VALUES
        (NEW.digue_id,'digues','geom'), (NEW.ah_ouvrage_id,'ah_ouvrage','geom'),
        (NEW.ah_stockage_id,'ah_stockage','geom'), (NEW.ah_section_id,'ah_sections','geom_reference'),
        (NEW.partie_physique_id,'parties_physiques','geometry'), (NEW.structure_id,'structures_constitutives','geometry'),
        (NEW.ouvrage_particulier_id,'ouvrages_particuliers','geometry'), (NEW.ouvrage_hydraulique_id,'ouvrages_hydrauliques','geometry'),
        (NEW.equipement_mesure_id,'equipements_mesure','geometry'), (NEW.cheminement_id,'cheminements','geometry'),
        (NEW.vegetation_id,'vegetation','geometry'), (NEW.site_terrestre_id,'sites_terrestres','geom'),
        (NEW.cours_eau_id,'cours_eau','geom')
    ) v(id,table_parent,geom_parent) WHERE v.id IS NOT NULL LIMIT 1;
    IF parent IS NOT NULL THEN
        IF NOT has_table_privilege(session_user,format('%I.%I',TG_TABLE_SCHEMA,famille),'SELECT') THEN
            RAISE EXCEPTION 'Lecture du rattachement requise' USING ERRCODE='42501';
        END IF;
        EXECUTE format('SELECT %I FROM %I.%I WHERE id=$1 FOR SHARE',colonne,TG_TABLE_SCHEMA,famille)
        INTO emprise USING parent;
        IF ST_AsEWKB(NEW.geom) IS DISTINCT FROM ST_AsEWKB(emprise) THEN
            RAISE EXCEPTION 'La géométrie capturée diffère du patrimoine sélectionné' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.verifier_capture() FROM PUBLIC;
CREATE TRIGGER tr_capture BEFORE INSERT OR UPDATE ON gemapi.prestations
FOR EACH ROW EXECUTE FUNCTION gemapi.verifier_capture();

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

CREATE FUNCTION gemapi.revalider_trace() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
    IF ST_AsEWKB(NEW.geom) IS DISTINCT FROM ST_AsEWKB(OLD.geom) THEN
        PERFORM gemapi.verrouiller_trace(OLD.id);
        IF EXISTS (SELECT FROM gemapi.troncons_virtuels WHERE digue_id=OLD.id) THEN
            RAISE EXCEPTION 'Retirez et revalidez les tronçons virtuels avant de corriger le tracé' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.revalider_trace() FROM PUBLIC;
CREATE TRIGGER tr_revalider_trace BEFORE UPDATE OF geom ON gemapi.digues
FOR EACH ROW EXECUTE FUNCTION gemapi.revalider_trace();

CREATE FUNCTION gemapi.verrouiller_troncons() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE cible uuid;
BEGIN
    FOR cible IN SELECT DISTINCT id FROM unnest(ARRAY[OLD.digue_id,NEW.digue_id]) AS t(id)
                 WHERE id IS NOT NULL ORDER BY id LOOP
        PERFORM gemapi.verrouiller_trace(cible);
    END LOOP;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gemapi.verrouiller_troncons() FROM PUBLIC;
CREATE TRIGGER tr_verrouiller_troncons BEFORE INSERT OR UPDATE OR DELETE ON gemapi.troncons_virtuels
FOR EACH ROW EXECUTE FUNCTION gemapi.verrouiller_troncons();

CREATE FUNCTION gemapi.valider_troncon() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE t gemapi.troncons_virtuels%ROWTYPE;
BEGIN
    SELECT * INTO t FROM gemapi.troncons_virtuels WHERE id=NEW.id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF t.fin_m > (SELECT ST_Length(geom) FROM gemapi.digues WHERE id=t.digue_id) THEN
        RAISE EXCEPTION 'Tronçon virtuel hors du tracé de la digue' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT FROM gemapi.troncons_virtuels v WHERE v.digue_id=t.digue_id AND v.id<>t.id
               AND t.debut_m < v.fin_m AND v.debut_m < t.fin_m) THEN
        RAISE EXCEPTION 'Chevauchement intérieur de tronçons virtuels' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER tr_valider_troncon AFTER INSERT OR UPDATE ON gemapi.troncons_virtuels
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gemapi.valider_troncon();

-- À une borne commune, retenir le début. Une fin isolée appartient au tronçon.
CREATE FUNCTION gemapi.troncon_virtuel_a(cible uuid, abscisse double precision) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path FROM CURRENT AS $$
    SELECT id FROM gemapi.troncons_virtuels WHERE digue_id=cible
    AND debut_m <= abscisse AND abscisse <= fin_m ORDER BY debut_m DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION gemapi.troncon_virtuel_a(uuid,double precision) FROM PUBLIC;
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
CREATE TRIGGER tr_stamp BEFORE INSERT OR UPDATE ON gemapi.sites_terrestres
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
