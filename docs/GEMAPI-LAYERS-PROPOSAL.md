# Carte — catalogue de consultation INIT-07B

Le shell affiche les outils techniques publics dès son ouverture. Une session admise donne accès à la légende, au panneau Patrimoine, à la recherche depuis l’icône de l’en-tête et au filtre communal. La sélection d’un système cadre et surligne ses descendants. Un repère conserve sa propre fiche et un lien vers sa digue. La structure des menus, le détail des symboles et les limites de volume sont illustrés dans le [rapport de recette](../audits/GEMAPI-INIT-07B.md).

Les contrôles Fonds de carte et Légende occupent la barre d’actions de la carte. Dans Créer, les huit familles regroupent les commandes admises par la session. Le repère se crée dans le parcours de sa digue. Les entrées du panneau Patrimoine suivent leurs relations effectives. La fiche et l’arbre utilisent `localisable` pour proposer le cadrage d’une géométrie disponible, y compris celle des descendants d’un système, d’une digue ou d’un aménagement. Un objet sans emprise reste sélectionnable. Le catalogue des désordres part de la sélection du système, de la digue, du tronçon ou de l’aménagement. Il fonctionne depuis Carte et Base sans cadrage préalable.

## Du gestionnaire hérité au gestionnaire proposé

| Avant dans Carte | Décision | Après proposé |
| --- | --- | --- |
| Fonds, paquets hors ligne et sélecteur technique | CONSERVER | Fonds de carte et crédits existants. Même commande en mode terrain. |
| Tronçons, tronçons de lit, éléments morphologiques | ADAPTER / SUPPRIMER | Groupe **Hydrographie**, cours d’eau. Groupe **Digues et tronçons**, repères de digues et tronçons. Retirer les deux catégories de lit dépourvues de modèle. |
| AH réglementaire et zones de stockage | ADAPTER | Groupe **Aménagements hydrauliques**, ouvrages d’aménagement, zones de stockage et sections référencées. L’AH lui-même se choisit dans Patrimoine. |
| Végétation, mobilier, cheminements | COMPLÉTER | Groupe **Éléments patrimoniaux**, indépendant de **Milieux terrestres**, qui regroupe les sites terrestres. L’arbre rattache les éléments à leur parent réel. |
| Équipements, ouvrages particuliers et réseaux techniques | ADAPTER / SUPPRIMER | Groupe **Ouvrages et équipements**, ajouter les ouvrages hydrauliques. Retirer les réseaux techniques sans table dans le modèle. |
| Prestations et désordres | ADAPTER | Groupe **Suivi**. Conserver maître/détails et formes des symboles. Les observations et photos restent accessibles dans la fiche et dans Base. |
| Territoire administratif importé | ADAPTER | **Territoire**, contours des communes et sélection par nom ou INSEE. |
| Hub’Eau, Météo-France et LiDAR | CONSERVER | Conserver les sources et les styles. L’activation des services liés au territoire historique attend leur raccordement. Le GPS conserve son plan technique. |

## Catalogue actif

Les sources ci-dessous sont relatives au schéma privé de l’instance. Un clic conserve l’identité de la représentation et ouvre la fiche de la famille indiquée. Pour un repère, transmettre aussi bien son ID que celui de la digue. La colonne « départ » concerne la première ouverture avec lecture autorisée. Les choix individuels du gestionnaire restent prioritaires.

| Famille | Avant | Après, au clic | Source et colonne | Style | Départ | Attributs |
| --- | --- | --- | --- | --- | --- | --- |
| Territoire | outil Territoire | Limites communales | `communes.geom` | contour discret du QGZ | à la demande | insee, nom |
| Hydrographie | segments de lit retirés, contrôle de lignes repris | Cours d’eau | `cours_eau.geom` | trait bleu du projet QGIS, type en fiche | initial | nom, type_ecoulement, direction, valide |
| Digues et tronçons | digues dans l’arbre | Repères de digues | `digues_carte.geom` | rive et état du QGZ | à la demande | digue_nom, riviere_nom, rive, etat_referentiel |
| Digues et tronçons | Tronçons | Tronçons | `troncons.geometry` | gris Leaflet #5b6470 adapté au type | initial | designation, type_troncon_id, valid |
| Aménagements hydrauliques | Zones de stockage | Zones de stockage | `ah_stockage.geom` | bleu Leaflet #1769aa | initial | nom, categorie, surface_ha |
| Aménagements hydrauliques | AH agrégé | Ouvrages d’aménagement | `ah_ouvrage.geom` | trait QGIS ouvrage AH | initial | nom, ah_id |
| Aménagements hydrauliques | AH agrégé | Sections référencées | `ah_sections_carte.geom` | couleur QGIS par état | à la demande | ah_id, cours_eau_id, etat_reference |
| Milieux terrestres | patrimoine sans couche site | Sites terrestres | `sites_terrestres.geom` | remplissage et contour QGIS du site | initial | nom |
| Éléments patrimoniaux | Végétation | Végétation | `vegetation.geometry` | vert Leaflet #3f7d44 | à la demande | designation, famille_vegetation |
| Éléments patrimoniaux | Mobilier | Mobilier | `mobilier.geometry` | brun Leaflet #8a5a2b | à la demande | designation, type_id |
| Éléments patrimoniaux | Cheminements | Cheminements | `cheminements.geometry` | ocre Leaflet #7a6f22 | à la demande | designation, type_cheminement_id |
| Ouvrages et équipements | objets liés du patrimoine | Ouvrages hydrauliques | `ouvrages_hydrauliques.geometry` | symbole géométrique Leaflet de la famille ouvrages, distinction à valider | à la demande | designation, type_id, longueur |
| Ouvrages et équipements | Ouvrages particuliers | Ouvrages particuliers | `ouvrages_particuliers.geometry` | violet Leaflet #6f4a8e | à la demande | designation, type_id |
| Ouvrages et équipements | Équipements de mesure | Équipements de mesure | `equipements_mesure.geometry` | bleu-vert Leaflet #00838f | à la demande | designation, type_id |
| Interventions | Prestations | Prestations | `prestations_carte.geom` | rouge #ff0000 des quatre statuts QGIS, trois formes | à la demande | intitule, statut_id, quantite, unite, origine_mesures |
| Suivi | Désordres | Désordres | `desordres.geometry` | formes Leaflet, couleur de l’urgence récente | à la demande | designation, type_desordre_id, date_debut, date_fin |

Le CSV décrit pour chaque entrée SQL les colonnes, le type déclaré, la contrainte spatiale, les géométries effectivement rencontrées et les droits observés. Les six vues y donnent leurs sources. Pour chaque couche, demander USAGE sur les schémas concernés, SELECT sur la projection et les relations lues, EXECUTE sur les fonctions utilisées. Le catalogue de lecture détaille les dépendances supplémentaires si un filtre utilise les communes, les référentiels ou une vue invocatrice.

## Gestes et conventions

- Les cinq couches initiales sont cours d’eau, tronçons, ouvrages d’aménagement, zones de stockage et sites terrestres. Les autres sont activables dans les dépliants. Les préférences locales de visibilité, par compte et origine, priment sur ces cinq valeurs. Les données des objets restent en mémoire.
- Les surfaces précèdent les lignes, puis les points et la surbrillance. Le GPS conserve son plan supérieur. Le clic ouvre le panneau de consultation. Les cases de l’arbre conservent la visibilité des tronçons par descendance. Le cadrage peut utiliser un repère même si sa couche n’est pas activée.
- Une prestation utilise le GeoJSON et l’origine de mesures de `prestations_carte`. Les surfaces et longueurs mesurées restent distinctes de la quantité déclarée. Les quatre catégories du projet QGIS ont le même rouge dans les trois rendus. Le dépliant permet de choisir les formes et la fiche donne le statut en toutes lettres.
- L’urgence d’un désordre provient de la dernière observation, triée par date décroissante puis UUID décroissant. Faible (1), Intermédiaire (3), Élevée (4) et Indéfini (99) reprennent la palette du composant historique. Le niveau 99 est gris, la catégorie sans observation claire. La légende et la fiche distinguent aussi une observation dont l’urgence est NULL. Une date de fin classe le désordre dans les archives. Le filtre « Inclure les désordres archivés » étend la recherche et la couche.
- Le système, la digue et l’AH disposent d’une emprise calculée à la demande. Leurs géométries sources et les identifiants des descendants sont conservés. Un désordre sans géométrie reste consultable par la recherche et ses relations. « Localiser le rattachement » ouvre le cadrage de l’objet choisi. Une photo renvoie à son observation et à la localisation effective de sa cible.
- Le dialogue Territoire recherche les communes par nom ou INSEE. L’intersection s’applique sur la géométrie effective. La requête EXISTS compte une seule fois un objet qui traverse plusieurs communes sélectionnées. Le cadrage explicite d’un objet porte sur ses descendants complets.
- L’arbre fournit systèmes → digues → tronçons/repères, aménagements → ouvrages/zones/sections, sites terrestres et cours d’eau → repères/sections. Végétation, mobilier et cheminements sont accessibles sous leur parent effectif, parmi site terrestre, tronçon, ouvrage d’aménagement, zone de stockage et section hydraulique. La fiche affiche ce rattachement. Les fiches complètent ces parcours avec les autres FK, associations et observations.
- Le catalogue et les réponses privées exigent la connexion SQL individuelle. La carte recharge les couches actives sur changement d’emprise et interrompt les lectures obsolètes. La commande de recherche demeure disponible au-delà de la limite de l’arbre. [Contrats de lecture](GEMAPI-READ-CONTRACTS-PROPOSAL.md)

Les outils techniques conservent leur périmètre de qualification antérieur. Le raccordement complet des fiches Base relève d’INIT-07C. Les formulaires d’édition conservés relèvent d’INIT-08.
