-- roles.sql — PostgreSQL 16+ / schéma applicatif gemapi
-- À exécuter par l'administrateur de la base, APRÈS model/install.py.
-- Ne crée aucun utilisateur individuel et ne modifie aucune fiche technicien.
BEGIN;
SELECT pg_catalog.set_config('search_path',pg_catalog.format('pg_catalog,%I,gemapi,pg_temp',n.nspname),true)
FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace
WHERE e.extname='postgis';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='milieux_consultation') THEN
    CREATE ROLE milieux_consultation NOLOGIN INHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='milieux_prestations') THEN
    CREATE ROLE milieux_prestations NOLOGIN INHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='milieux_patrimoine') THEN
    CREATE ROLE milieux_patrimoine NOLOGIN INHERIT;
  END IF;
END $$;

-- Hiérarchie ; les droits sont cumulés.
GRANT milieux_consultation TO milieux_prestations;
GRANT milieux_prestations TO milieux_patrimoine;

GRANT USAGE ON SCHEMA gemapi TO milieux_consultation;
-- PostGIS peut être installé dans public ou extensions : ne pas le supposer.
DO $$ DECLARE extension_schema text; BEGIN
  SELECT n.nspname INTO STRICT extension_schema FROM pg_extension e
  JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='postgis';
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO milieux_consultation',extension_schema);
END $$;

-- Droit de lecture commun aux trois profils.
GRANT SELECT ON TABLE
    gemapi.prestations_categorie, gemapi.types_prestations, gemapi.statuts_prestations,
    gemapi.categories_desordre, gemapi.cotes, gemapi.fonctions_structure,
    gemapi.materiaux_structure, gemapi.types_structure, gemapi.positions, gemapi.rives,
    gemapi.natures_reseau, gemapi.services_reseau, gemapi.implantations_reseau, gemapi.suites_apporter, gemapi.types_desordre,
    gemapi.types_equipement_mesure, gemapi.types_ouvrage_hydraulique,
    gemapi.types_ouvrage_particulier, gemapi.types_partie_physique,
    gemapi.urgences, gemapi.types_cheminement, gemapi.familles_vegetation, gemapi.techniciens,
    gemapi.communes, gemapi.prestataires, gemapi.cours_eau, gemapi.ah, gemapi.ah_stockage,
    gemapi.ah_ouvrage, gemapi.milieux_naturels, gemapi.systemes, gemapi.digues,
    gemapi.ah_sections, gemapi.parties_physiques, gemapi.cheminements, gemapi.vegetation,
    gemapi.ouvrages_particuliers, gemapi.equipements_mesure, gemapi.ouvrages_hydrauliques,
    gemapi.structures_constitutives, gemapi.desordres, gemapi.observations, gemapi.photos,
    gemapi.prestations, gemapi.prestations_objets, gemapi.reseaux_equipements, gemapi.contour_administratif, gemapi.bassin_hydrographique,
    gemapi.troncons_virtuels, gemapi.prestations_fiches, gemapi.prestations_effectives, gemapi.desordres_effectifs, gemapi.sources_contributives,
    gemapi.prestations__ah,
    gemapi.prestations__milieux_naturels, gemapi.troncons_virtuels_carte
TO milieux_consultation;
GRANT INSERT, UPDATE, DELETE ON TABLE
    gemapi.prestations, gemapi.prestations_objets, gemapi.photos
TO milieux_prestations;
GRANT INSERT, UPDATE, DELETE ON TABLE
    gemapi.systemes, gemapi.digues, gemapi.ah, gemapi.ah_sections, gemapi.ah_ouvrage,
    gemapi.ah_stockage, gemapi.cours_eau, gemapi.milieux_naturels, gemapi.parties_physiques,
    gemapi.structures_constitutives, gemapi.ouvrages_hydrauliques, gemapi.ouvrages_particuliers,
    gemapi.equipements_mesure, gemapi.cheminements, gemapi.vegetation, gemapi.desordres,
    gemapi.observations, gemapi.reseaux_equipements, gemapi.troncons_virtuels
TO milieux_patrimoine;
GRANT EXECUTE ON FUNCTION gemapi.photo_parent_editable(boolean,text) TO milieux_consultation;
GRANT EXECUTE ON FUNCTION gemapi.troncon_virtuel_a(uuid,double precision) TO milieux_consultation;
GRANT EXECUTE ON FUNCTION gemapi.confirmer_trace(uuid,geometry,text) TO milieux_patrimoine;
GRANT EXECUTE ON FUNCTION gemapi.reclasser(text,text,uuid,text,jsonb,boolean),
    gemapi.revision_reclassement(text,uuid) TO milieux_patrimoine;
COMMIT;
