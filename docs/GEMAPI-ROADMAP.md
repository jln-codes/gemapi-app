# gemapi-dev — Feuille de route de dérivation

> **Feuille de route active après la recette 902 :** [ROADMAP.md à la racine](../ROADMAP.md). Ce document conserve les contrats et l'historique des chantiers antérieurs ; pour les prochaines missions et les arbitrages métier récents, suivre la feuille de route active.

## ARCHITECTURE-WEB-01 — Indépendance architecturale de gemapi-app

gemapi-app est une application web métier centralisée sur PostgreSQL/PostGIS et FastAPI, avec une interface de bureau et une PWA de terrain. gemapi-qgis est un projet indépendant sur SQLite/SpatiaLite et QGIS. La convergence porte sur le contrat métier et les scénarios pertinents. Chaque projet définit ses schémas physiques, ses versions et ses mécanismes techniques.

Pour tout chantier futur, établir l’intérêt de chaque apport de gemapi-qgis pour la webapp en l’absence de QGIS. Distinguer les évolutions du contrat métier et les innovations fonctionnelles, admissibles après analyse, des solutions spécifiques à SQLite, SpatiaLite, QGIS ou QField, exclues de toute transposition automatique. Concevoir les évolutions de gemapi-app à partir de ses besoins propres et privilégier PostgreSQL/PostGIS et FastAPI. [Règles permanentes](../AGENTS.md#règles-prioritaires--indépendance-architecturale-de-gemapi-app)

L’extension QGIS PostgreSQL est un client complémentaire qui s’adapte à gemapi-app. Son rôle futur, éventuellement cartographique et analytique en lecture seule, reste à arbitrer. Les développements spécifiques à QGIS sont suspendus. Toute intégration QField/PostgreSQL exige une décision explicite.

Le téléchargement du kit via Base est suspendu temporairement. La commande et les méthodes GET et HEAD de `/api/qgis/archive` sont désactivées. Le menu Outils reste disponible lorsqu’il propose une commande. Les sources de l’extension, le QGZ, leurs générateurs, les mécanismes de distribution et l’accès SQL direct autorisé sont conservés. La construction, l’actualisation et la qualification du kit relèvent de la filière QGIS et sont indépendantes de la livraison web. Une éventuelle reprise de la distribution exigera un kit dont la compatibilité avec l’instance aura été vérifiée.

## GEMAPI-STATISTIQUES-01 — Statistiques patrimoniales dans Base

Le modèle PostgreSQL 0.9.2 (902) porte la catégorie sur l’AH, calcule les surfaces des stockages et des périmètres territoriaux et rend l’urgence obligatoire. La synthèse AH additionne les surfaces de stockage. La démonstration se reconstruit dans un schéma neuf. Les anciens dossiers terrain sont conservés pour rapprochement.

Base utilise la filiation PostgreSQL pour ses statistiques globales et celles des systèmes, des digues, des AH et des sites terrestres. Les compteurs ouvrent les Vues avec le même périmètre et les mêmes exclusions patrimoniales. La filiation de gestion conserve les objets autonomes et distingue les références hydrographiques et les appartenances analytiques. La qualification du kit QGIS relève d’un arbitrage distinct. [Modèle](../model/README.md) · [Contrat de lecture](GEMAPI-READ-CONTRACTS-PROPOSAL.md)

## GEMAPI-RAPPORTS-01 — Fiches de prestations et synthèse cartographique

Base → Outils propose les fiches détaillées de prestations et le rapport synthétique cartographique, aux côtés du catalogue PDF des désordres. Les rapports utilisent le modèle PostgreSQL 902. [Utilisation et exploitation](GEMAPI-RAPPORTS-PRESTATIONS.md) Prendre pour référence fonctionnelle GEMAPI-RAPPORTS-01A de gemapi-qgis 0.9.9 (`f759a38`), les générateurs et les exemples PDF produits. Le catalogue et les fiches de désordres de gemapi-app sont conservés. Le registre « Visites du patrimoine » et le rapport indépendant « Bilan des tronçons virtuels » sont exclus du portage. [RAPPORTS-01A et exemples PDF](https://github.com/jln-codes/gemapi-qgis/blob/f759a38/docs/GEMAPI-RAPPORTS-01A.md)

La présélection patrimoniale utilise neuf familles. Cours d’eau, systèmes d’endiguement, digues, tronçons virtuels, AH, ouvrages AH, sections AH, stockages AH et sites terrestres. Les prestations des sept familles secondaires sont incluses par filiation et gardent leur véritable rattachement dans les fiches. Ces familles restent pleinement utilisables dans Patrimoine, les formulaires et les Vues. Le cours d’eau sélectionne ses prestations directement rattachées. La filiation des prestations par tronçon exige d’abord la même digue, puis la rencontre entre la géométrie historique et le tracé du tronçon selon les conventions métriques qualifiées. Les prestations sans unité structurante sont traitées explicitement, avec un éventuel filtre spécifique soumis à validation utilisateur.

Prévoir des filtres métier combinables, le comptage préalable, un OU entre valeurs d’un même critère et un ET entre critères. Les synthèses proposent jusqu’à trois niveaux compatibles, avec les chaînes SE → Digue → Tronçon virtuel ou AH → une famille de composantes AH et des axes métier intercalables. Une prestation peut contribuer à plusieurs groupes, avec un seul UUID au total général. Distinguer les mesures historiques de celles d’intersection, conserver intégralement les quantités déclarées et calculer les totaux de périmètres recouvrants sur les UUID distincts. Préserver les cartes de situation et le choix du fond, les photographies et commentaires, les proportions des images, les mentions d’indisponibilité, la pagination automatique et le suivi de progression.

Réutiliser ReportLab, PostGIS, le renderer, `gemapi/reports/` et le stockage filesystem des photographies. Concevoir le portage indépendamment de PyQGIS, PyQt et SpatiaLite. Examiner les licences avant toute reprise de code GPL dans le socle Apache 2.0. [Dialogue de référence](https://github.com/jln-codes/gemapi-qgis/blob/0cda2ee/plugin/gemapi_qgis/report_dialog.py) · [Données](https://github.com/jln-codes/gemapi-qgis/blob/0cda2ee/plugin/gemapi_qgis/report_data.py) · [Fiches PDF](https://github.com/jln-codes/gemapi-qgis/blob/0cda2ee/plugin/gemapi_qgis/report_pdf.py) · [Synthèse PDF](https://github.com/jln-codes/gemapi-qgis/blob/0cda2ee/plugin/gemapi_qgis/report_synthetic_portrait.py)

## Chantiers patrimoniaux suivants

- **GEMAPI-FICHES-01** enrichit les fiches SE et AH avec les synthèses contextuelles et les listes de composantes structurantes. Réutiliser le moteur statistique et étudier l’extension aux digues et sites terrestres.
- **GEMAPI-NAVIGATION-01** étend le fil d’Ariane et les parcours ascendants et descendants. L’harmonisation des périmètres des rapports attend un arbitrage fonctionnel.
- **GEMAPI-SURVEILLANCE-01** traite l’historique chronologique des observations, la dernière observation, la galerie et la navigation entre désordre, patrimoine et observations. Examiner au préalable les résultats définitifs de FORMULAIRES-03 et les capacités de gemapi-app.
- Les recettes sur téléphone physique et sur serveur PostgreSQL réellement distant restent à conduire.
- **GEMAPI-IMPORT-01**, en fin de feuille de route, traite l’importation massive des patrimoines structurants et l’aide à l’initialisation des données.

## Convergence vers 901 sur development

Le constructeur et la démonstration ont installé directement 901 lors de ce chantier. Le lot a repris les apports métier de la livraison `e613acd1110fc520023fd22af1e779c7a15da9bf` de gemapi-qgis. La priorité est la recette de la webapp, du terrain et de la synchronisation sur PostgreSQL. Le bilan local et les preuves de recette sont dans `audits/GEMAPI-APP-CONVERGENCE-03.md`. [Catalogue PostgreSQL](../model/README.md) · [Données de Montagny](../demo/README.md)

## Historique des chantiers

**État des chantiers.** INIT-00 à 04 sont clos à `e0240ff`. INIT-05, INIT-06 et QGIS-01 ont intégré la livraison `90bf36947be15f834905f20f73148adc9c45d197`. Le bilan de ces trois chantiers est à `56c1f49`. PUBLICATION-01 est clos à `1d417bd`. La mise en ligne, le déploiement et les chantiers suivants restent soumis à validation.

Chaque instance utilise une seule destination PostgreSQL/PostGIS et un seul schéma configurable au déploiement. La démo permanente sur gemapi.dev et les productions indépendantes partagent le code. L’accueil est un écran de connexion simple. La configuration propre à la démo peut préremplir ses identifiants web de démonstration. Les comptes de production et les secrets PostgreSQL du backend sont exclus. Aucune sélection d’environnement, découverte, administration ou sélection de bases. Le migrateur reste externe. PostgreSQL est l’autorité d’authentification et de permissions de gemapi-app. L’utilisateur saisit uniquement ses identifiants PostgreSQL individuels, également utilisables dans le client QGIS PostgreSQL lorsque l’accès direct est autorisé. Le serveur fixe hôte, port, base et schéma.

La cible 05 accepte un schéma vide attribué dans une base partagée. La qualification couvre deux destinations coexistantes, deux emplacements de PostGIS, le refus d’une destination occupée, les objets tiers, les profils SQL et le démarrage sans DDL. Le port, le serveur, la base, le schéma et les paramètres privés sont indépendants. En 06, reconstruire depuis le clone et comparer les empreintes des données livrées.

**Portabilité PostgreSQL/PostGIS, applicable à tous les chantiers.** Le même code et les mêmes images Docker précompilées doivent fonctionner avec PostgreSQL en conteneur local, installé directement sur la machine hôte, sur un serveur distant, en service managé (dont Supabase) ou dans un schéma dédié d’une base institutionnelle partagée. La DSI peut héberger PostgreSQL et la webapp sur une même machine ou sur des machines distinctes. Le passage d’une implantation à l’autre relève uniquement de la configuration du déploiement et de l’accès réseau, sans adaptation du code, branche spécifique, recompilation ni recours à une API propriétaire du fournisseur.

Maintenir des réglages de connexion indépendants du modèle métier, de l’authentification web et du stockage des médias. Réserver l’installation et la maintenance SQL aux opérations explicites. Les parcours applicatifs doivent fonctionner avec le schéma configuré et les droits du compte de fonctionnement, y compris sur une connexion à forte latence. Pour les listes et leurs relations, regrouper les lectures afin d’éviter un aller-retour SQL par objet.

| Filière QGIS | Acceptation |
|---|---|
| QGIS-01, réalisé | Reprendre le plugin 0.8.6, reconstruire le ZIP, générer le projet de référence et tester sous PyQGIS les couches, relations, widgets, éditions, rapports, exports et droits sur la démo. |
| QGIS-02, suspendu | Adapter connexions et schémas dans les couches, widgets, plugin et générateur. Décider avec le SIG de la connexion directe au réel. |
| QGIS-03, suspendu | Distribuer le ZIP et le QGZ configuré depuis la webapp pour l’unique environnement de l’instance. Exclure les secrets du backend. |
| QGIS-04, suspendu | Qualifier séparément le client QGIS PostgreSQL avec le modèle de gemapi-app. |

**Évolution différée des rapports.** Chaque installation de production pourra fournir son propre logo institutionnel. Le fichier sera stocké hors du dépôt Git. Le logo fictif fourni sert de valeur par défaut. Les modalités de configuration seront définies dans un chantier ultérieur.

La reprise de la filière QGIS dépend d’un arbitrage distinct.

| Disponibilité | Chantiers | Résultat attendu |
|---|---|---|
| Avant le SQL définitif et la démo actualisée | 01 à 04 | Sources traçables, pile monobase, identité visuelle, socle testé en environnement local isolé. L’ouverture des accès protégés dépend de la validation puis de la qualification des sessions et des opérations. |
| À réception du SQL stabilisé | 05 | Installation neuve et exploitation sans DDL par le runtime. Peut précéder la livraison des données. |
| À réception de la démo alignée | 06 à 09 | Jeu de référence reproductible, consultation puis édition en ligne, enfin travail terrain avec reprise. |
| Après recette et accord d’hébergement | 10 | Démonstration qualifiée et déploiement explicitement autorisé. |

### 01 — Reprendre le socle et ses témoins de comportement

**Objectif et périmètre.** Dans gemapi-dev, reprendre par lots revus frontend, FastAPI, cartographie, médias, composants PWA, packaging et tests utiles. Garder les modules métier nécessaires à l’adaptation ultérieure identifiables à leur révision source. Aucun import même transitoire du migrateur, de contenu privé ou de jeux réels. Privilégier la copie du code éprouvé aux nouvelles abstractions.

**Prérequis et dépendances.** INIT-00 validé. Relever l’état des trois dépôts, confirmer le SHA disponible de digues-app et revoir les fichiers à copier à partir de l’arbre Git de cette révision. Distinguer dépendances Python communes, JS, bibliothèques tierces embarquées et binaires du renderer. L’authentification et le SQL métier peuvent encore être en discussion.

**Acceptation et tests.** Retrouver la provenance, les notices et les modifications à partir de la livraison. Construire ou charger les sous-ensembles autonomes, dont le renderer, et exécuter ses tests de géométrie/cache et le test Node d’ordre des plans Leaflet. Comparer les fichiers repris et leurs différences intentionnelles à la source. Contrôler que branding, données sources et fichiers locaux préexistants restent intacts. Une route encore couplée peut attendre 02 ou 07 sans être publiée.

**Arrêt et décision humaine.** Confirmer le commit audité. Les 14 commits initialement en avance dans le donneur figurent dans sa référence de suivi locale au contrôle final. Suspendre la copie d’un élément dont l’origine, la licence ou la dépendance privée est incertaine. Reprendre les autres lots indépendants.

### 02 — Retirer multibase et import, rétablir une frontière d’accès monobase

**Objectif et périmètre.** Une connexion métier par instance, fixée côté déploiement. Reprendre l’injection des connexions et gardes des handlers, supprimer annuaire de bases, sélecteur, routage contextualisé, provisioning, opérations de parc, quotas par base, UI et documentation exclusivement associées. Éliminer les appels et dépendances résiduels du migrateur dans le build, les routes, les marqueurs SQL, les scripts frontend, les listes du SW, les tests et Compose. Conserver droits, révocation, rôle de lecture spécialisé si nécessaire et capacités de cache/diagnostic utiles.

**Prérequis et dépendances.** 01. Suivre pour chaque méthode/route ses contrôles, ses lecteurs et ses producteurs. Inventorier la clé d’identité des médias, canaux, paquets et intentions. Exécuter tout de suite le retrait de l’infrastructure dédiée, la construction locale et les tests de refus. Brancher l’identité effective après arbitrage.

**Acceptation et tests.** Tester depuis la wheel et l’image installée. Le build et le démarrage fonctionnent sans `digues_control`, fichier de profils, worker, catalogue SIRS ou modèle Digues obligatoire au démarrage. Vérifier les routes réellement enregistrées, les commandes de l’image, le Compose résolu et les requêtes du navigateur. Un sélecteur d’URL ne change jamais de base. Vérifier anonymat refusé, lecture autorisée, écriture interdite au lecteur, contrôle d’origine, révocation pendant une session et un flux. Tester deux utilisateurs successifs sur le même navigateur. Adapter `test_auth.py`, `test_business_context.py`, `business-startup.spec.js` et les contrôles de déploiement. Si l’identité reste indécise, maintenir les fonctions protégées fermées et déclarer cette partie du lot en attente.

**Arrêt et décision humaine.** Appliquer le contrat INIT-06B de connexion PostgreSQL individuelle et d’attribution native. Qualifier les droits nécessaires avant ouverture de chaque opération. Si une voie exige de réintroduire le contrôle, un accès anonyme ou un second schéma métier, arrêter cette voie. Les réglages photo, LiDAR et cache auparavant administrés restent à raccorder à un support approuvé.

### 03 — Intégrer le branding validé

**Objectif et périmètre.** Relier cartouche, favicon, icône Apple, manifeste et icônes PWA de `branding/` aux pages et à l’installation mobile. Respecter leurs proportions, couleurs, usages et emplacements. Préserver les notices d’origine du code.

**Prérequis et dépendances.** Shell et routes statiques de 01–02, conventions décrites dans `branding/README.md`. Le manifeste du branding prévoit `/` comme URL de départ et scope. La source Digues démarre à `/carte`. Vérifier l’entrée racine et ses redirections dans le flux monobase.

**Acceptation et tests.** Pages, dialogue d’accès et PWA présentent gemapi.dev. Une réponse valide pour chaque actif sur installation neuve et après mise à jour du Service Worker (SW). Contrôler tailles normales et maskables, accès hors ligne au shell, vue étroite, absence de logo tronqué. Exécuter les scénarios dérivés de `pwa-shell.spec.js` et `mobile-viewport-layout.spec.js`. Diff vide sur les fichiers sources du branding.

**Arrêt et décision humaine.** Un déploiement sous chemin ou une modification graphique demandant de changer les éléments validés appelle une décision. Le raccordement des actifs existants relève de Codex.

### 04 — Qualifier le socle technique indépendamment du métier

**Objectif et périmètre.** Valider localement FastAPI, pages Carte/Base, navigation, Docker Compose, Leaflet, MapLibre natif, IGN, caches, LiDAR sur échantillon, météo/hydro simulées, acquisition GPS, dessin/correction, conversions CRS, traitement binaire photo, bus inter-pages, installation et shell hors ligne. Les fixtures se limitent aux contrats techniques (position, tuile, image synthétique, réponse fournisseur).

**Prérequis et dépendances.** 01–03 pour une qualification intégrée. Les tests unitaires indépendants peuvent avancer dès 01. Utiliser les verrous de dépendances existants, une base jetable vide si nécessaire et des volumes de test isolés. Aucune base permanente comme cible de recette.

**Acceptation et tests.** Démarrer puis redémarrer l’image, ouvrir les deux pages par le proxy, vérifier disponibilité des assets et refus des chemins internes. Tester tuile froide/chaude, fournisseur lent ou absent, quotas de cache, lecture d’un bloc LiDAR, chronologie météo, pagination hydro, permission GPS refusée, fin de suivi, annulation d’un polygone, invalidation entre deux onglets, mise à jour SW et relance sans réseau. Exécuter les tests de `services/plan-ign-raster/`, les tests unitaires ciblés de `webapp/tests/` et les specs pertinentes du tableau PWA de l’audit. Rapporter ce qui a été simulé, testé sur navigateur et constaté sur appareil.

**Arrêt et décision humaine.** Masques patrimoniaux, emprise effective, persistance hydrométrique, fiches et replay métier passent aux lots suivants. Si un service nécessite une clé, l’automatisation travaille sur des réponses contrôlées. La qualification contre un fournisseur réel et sur les appareils cibles nécessite des accès et appareils convenus.

### 05 — Installer le schéma PostgreSQL/PostGIS stabilisé

**Objectif et périmètre.** Intégrer la livraison SQL métier identifiée par sa révision. Distinguer installation neuve, éventuelle mise à niveau technique explicite et exploitation courante. Vérifier extensions et schémas d’installation, SRID, permissions, fonctions, tables techniques de cache, versions, reçus et journal nécessaires aux parcours approuvés.

**Prérequis et dépendances.** SQL livré et validé par le responsable du modèle. Connexion monobase de 02. Un DBA identifie le rôle d’installation et les droits du rôle applicatif. La démo définitive est facultative pour ce lot.

**Acceptation et tests.** Reconstruire deux installations neuves indépendantes sur PG/PostGIS jetable. Vérifier par introspection les contrats livrés. Démarrer deux fois l’application sous un rôle non propriétaire sans SUPERUSER, CREATEDB, CREATEROLE ni CREATE sur les schémas, vérifier le schéma avant/après et le refus contrôlé quand un prérequis manque. Tester connectivité, lecture et transformations sans créer d’objets au démarrage. Les droits d’écriture réels seront éprouvés en 08.

**Arrêt et décision humaine.** SQL absent ou en contradiction avec sa documentation, extension indisponible, versionnement/attribution/journal non définis ou DDL imposé au runtime. Soumettre le manque au responsable du modèle et au DBA. Une évolution technique du schéma se fait sur mandat explicite, indépendamment des données historiques.

### 06 — Intégrer le jeu de démonstration de référence

**Objectif et périmètre.** Intégrer dans gemapi-dev la livraison fictive alignée, ses médias de démo autorisés et son mode de chargement reproductible. Elle devient la référence commune du développement, des tests métier et de la qualification.

**Prérequis et dépendances.** 05 et livraison démo identifiée, compatible avec cette version du SQL. Recevoir les résultats de référence connus (identifiants stables, relations, géométries, médias et effectifs disponibles).

**Acceptation et tests.** Charger deux bases jetables neuves, comparer effectifs, identifiants et relations, vérifier contraintes, SRID/types, objets sans géométrie lorsque permis, disponibilité et empreintes des médias fournis. Rejouer le chargement selon son mode documenté. Le clone cible suffit pour reconstituer la démo sans lire les dépôts voisins.

**Arrêt et décision humaine.** Provenance incertaine, donnée identifiable réelle, incohérence avec 05 ou résultat attendu manquant pour qualifier un parcours. Faire corriger ou préciser la livraison par son propriétaire. Ne pas réparer les données du donneur.

### INIT-06B — Authentification PostgreSQL commune et sessions

Conserver dans `model/` les trois profils Consultation, Prestations et Patrimoine. Les deux interfaces exploitent les permissions SQL effectives et leurs opérations conservent leurs contrôles applicatifs. Aucun annuaire, mot de passe applicatif indépendant, service externe, SSO ou administration de comptes web. Préremplissage exclusivement par configuration explicite de l’instance de démonstration avec son compte public dédié.

L’option A validée affecte une connexion SCRAM physique à chaque session, dans un processus HTTP unique. À la clôture d’INIT-06B les 144 opérations métier héritées étaient fermées. Les paramètres initiaux sont 20 sessions, 3 par compte, 2 heures d’inactivité et 12 heures absolues. La recette INIT-06B couvre le socket Unix et le TCP/TLS entre hôtes Docker du même ordinateur. [Étude](../audits/GEMAPI-INIT-06B-AUDIT.md) · [Contrat](GEMAPI-AUTH.md) · [Recette](../audits/GEMAPI-INIT-06B-IMPLEMENTATION.md)

Pour toute évolution du modèle métier ou des permissions PostgreSQL, analyser les impacts sur le SQL, le diagramme Mermaid, la documentation, les données de démonstration et les parcours web et PWA. Adapter et qualifier les éléments concernés avant validation de l’évolution web. Documenter les incompatibilités identifiées dans le plugin ou le QGZ pour la filière QGIS. Préserver les périmètres Apache 2.0 du socle web et GPL-2.0-or-later des apports originaux du plugin.

### MODEL-07 — Réintégrer les systèmes d’endiguement

La v0.7.0 rétablit la hiérarchie système → digues → tronçons. Une digue a un système obligatoire. Le projet QGIS et le formulaire Digue utilisent ce lien. Le [bilan MODEL-07](../audits/GEMAPI-MODEL-07.md) documente les contrôles et les propositions de consultation rectifiées. La validation de MODEL-07 à `972bd0e` a autorisé INIT-07B. Les arbitrages indépendants d’INIT-07A restent ouverts.

### INIT-07B — Consultation de Carte

La v0.7.0 alimente 16 couches, les fiches de 21 familles, quatre branches patrimoniales, la recherche et la sélection communale. Les contrats de lecture, les captures, les mesures locales et les limites de recette figurent dans le [bilan INIT-07B](../audits/GEMAPI-INIT-07B.md). Le point d’arrêt précède toute adaptation fonctionnelle de Base.

### INIT-07C — Relier les tableaux et fiches de Base

**Livraison locale pour validation humaine.** Statistiques, Vues, Patrimoine, fiches de consultation, aide et restitutions CSV, GeoPackage et PDF sont raccordés au modèle v0.7.0. Les 19 racines des Vues conservent une ligne par identité. Les objets à cinq parents apparaissent dans Éléments patrimoniaux. La [recette INIT-07C](../audits/GEMAPI-INIT-07C.md) détaille les contrôles et limites. Le responsable a validé INIT-07C à `8b0b347` et autorisé INIT-08 puis INIT-09 sous condition de qualification intermédiaire.

La refonte de la démonstration constitue un chantier ultérieur. Simplifier et enrichir le jeu fictif pour mieux couvrir les possibilités du DDL, et retenir un territoire disposant d’une couverture pluviométrique suffisante.

**Objectif et périmètre.** Pour chaque parcours de lecture validé, relier catalogue de couches, requête SQL, API/GeoJSON, filtres, légende, fiche Base, relations et sélection Carte/Base. Raccorder les services territoriaux, les masques LiDAR et les exports de lecture retenus.

**Prérequis et dépendances.** 05–06, connexion et droits de lecture qualifiés. Faire préciser les objets à afficher, leur hiérarchie éventuelle, le contour autorisé et les attentes sur les géométries absentes. Utiliser les données réellement livrées.

**Acceptation et tests.** Sur la même démo, sélectionner un objet dans chaque page puis retrouver l’identifiant et ses relations dans l’autre. Comparer effectifs API/SQL, CRS, emprises et résultats des filtres. Contrôler état vide, objet non spatial, accès interdit, territoires sans résultat et crédits des fonds. Adapter `reader-spatial-detail.spec.js`, `base-related-entities.spec.js`, `lidar-map.spec.js` et les tests SQL d’hydrométrie. Tester les exports approuvés sur une sélection connue.

**Arrêt et décision humaine.** Un champ analogue à un champ Digues ne suffit pas à définir une couche, un parent, une couleur de classement ou une limite territoriale. Soumettre le seul point ambigu et poursuivre les lectures établies.

### 08 — Adapter formulaires et édition en ligne

Le [contrat des écritures](GEMAPI-MUTATIONS.md) et la [recette INIT-08](../audits/GEMAPI-INIT-08.md) suivent les formulaires Carte/Base, les opérations ouvertes et les réserves. Le verrouillage au niveau de la ligne et les contraintes du modèle protègent les mutations en ligne.


**Objectif et périmètre.** Adapter un parcours à la fois, du formulaire aux mutations SQL et aux invalidations. Inclure création, correction des géométries, coordonnées/GPS et médias selon les règles livrées. Conserver l’ergonomie d’édition et la protection des brouillons.

**Prérequis et dépendances.** 06–07, matrice des ressources/actions, contraintes, référentiels, règles de version et d’auteur confirmés. Support SQL des mutations et des reçus approuvé. Attribution des droits selon 02.

**Acceptation et tests.** Créer, consulter puis modifier depuis les entrées Carte et Base, contrôler les données et relations en SQL puis rouvrir une nouvelle session. Tester point, ligne et polygone lorsqu’autorisés, saisie invalide conservée, édition concurrente, doublon de requête, rollback SQL, upload interrompu et rafraîchissement inter-onglets. Adapter les specs `form-regression-live`, `form-geometry-interactions`, `resource-concurrency` et `photos` et les intégrations PostGIS correspondantes.

**Arrêt et décision humaine.** Absence de règle sur la géométrie faisant autorité, le rattachement ou une action destructive, le devenir d’un brouillon ou l’auteur. Demander l’arbitrage métier avant d’activer l’action.

### 09 — Adapter et qualifier le travail métier hors ligne

**Objectif et périmètre.** Qualifier successivement préparation de périmètre, consultation IndexedDB, création/modification autorisée, photo locale, reconnexion et rattrapage du journal. Maintenir l’isolation du terrain par instance, utilisateur et génération des données.

Le dossier personnel chiffré accueille les fiches préparées, brouillons, intentions et originaux. Le replay confirmé vérifie l’identité PostgreSQL, la génération et les droits. La résolution automatique des émissions sans reçu reste suspendue pour arbitrage. Les essais sur appareils physiques restent à effectuer. [Contrat terrain](GEMAPI-TERRAIN.md) · [Recette INIT-09](../audits/GEMAPI-INIT-09.md)

**Prérequis et dépendances.** 04 pour le SW et les cartes locales, 07–08 pour un parcours en ligne de référence et la concurrence SQL. Valider le périmètre préparé, les mutations éligibles, la durée des accès locaux, la conservation des originaux et le traitement humain d’un conflit.

**Acceptation et tests.** Avec cache vide préparer la démo en ligne, passer en mode avion, fermer et rouvrir la PWA, lire une fiche, enregistrer une intention et une photo. Interrompre l’upload, perdre une réponse après commit, rejouer deux fois et depuis deux onglets. Vérifier une seule mutation confirmée, blob récupérable, curseur cohérent et brouillon visible en cas de conflit. Tester quota épuisé, révocation, nouvel utilisateur, changement de génération après restauration, mise à jour de l’application avec intentions pendantes. Exécuter les scénarios adaptés de `offline-operations`, `offline-projection`, `photo-offline-lot4*`, `sync-audit-fixes` puis vérifier le cycle sur un appareil cible.

**Arrêt et décision humaine.** Perte d’original ou d’intention, écrasement concurrent, réutilisation d’un contexte expiré, résultat ambigu après reprise. Suspendre la recette de la fonction touchée et convenir de la résolution des cas métier non définis.

### 10 — Qualifier et déployer la démonstration

**Objectif et périmètre.** Livrer une démonstration reproductible sur le scénario approuvé. Préparer l’image, la configuration de déploiement non secrète, la sauvegarde/restauration cohérente base + médias et les contrôles d’exploitation.

La future démonstration publique sera modifiable. Conditionner son ouverture à une restauration périodique coordonnée des données fictives, médias et sessions, à des quotas de photographies et de connexions, à des contrôles d’abus et à une politique de conservation publiée. Isoler le compte public et son réseau des productions.

**Prérequis et dépendances.** Lots antérieurs qualifiés pour le périmètre retenu. Décisions d’hébergement, exposition de la démo, domaine, réseau et TLS vers PostgreSQL, accès fournisseurs, comptes d’exploitation et responsabilités de sauvegarde validés. Le scénario prioritaire est VPS applicatif et PostgreSQL/PostGIS de la collectivité. Tester le scénario retenu, sans dépendre d’API d’hébergeur.

**Acceptation et tests.** Vérifier la construction des images depuis un clone propre. Reconstruire le même modèle et la même démo sur deux bases jetables, l’une locale et l’autre sur un serveur distant. Rejouer les mêmes parcours applicatifs avec les mêmes images précompilées, en changeant uniquement la configuration et les accès réseau. Consigner les digests de chaque image dans les deux essais, les résultats fonctionnels et l’effet de la latence sur les parcours de liste. Recette complète Playwright, API/PostGIS, cartes, photos, impressions/exports retenus, GPS/PWA sur matériels convenus, coupure et reprise du réseau vers PG, contrôle de droits, redémarrage sans DDL et restauration isolée. Vérifier Caddy, certificats, flux SSE, caches et persistance après redémarrage. Présenter résultats et réserves avant publication. Après accord explicite, déployer **la démo** et vérifier les accès et parcours sur l’instance livrée.

**Arrêt et décision humaine.** Tout effet sur un environnement permanent, toute publication et la mise en service demandent une autorisation visant cet environnement. Un échec d’intégrité, de confidentialité, de reprise ou de restauration suspend la diffusion. Les données historiques réelles relèvent d’un chantier externe ultérieur à la qualification de la webapp.

### GEMAPI-DEPLOY-01 — Automatiser l’installation de la démonstration

L’installateur prépare explicitement la base de démonstration sur PostgreSQL/PostGIS indépendant, les permissions SQL, le compte public de démonstration, les médias, la configuration Compose et les identifiants PWA. La recette couvre la connexion individuelle TLS/SCRAM depuis Docker, le préremplissage et les lectures protégées, ainsi que la préservation de la base et des médias lors des redémarrages. [Parcours d’installation](GEMAPI-DEPLOY.md)

### GEMAPI-DEPLOY-02 — Préparer PostgreSQL sur le poste local

La préparation autorisée sélectionne le cluster Ubuntu, qualifie le socket Docker ou prépare une instance native TLS dédiée, sauvegarde le HBA et fournit son retour arrière. [Installation locale et parcours DBA](GEMAPI-DEPLOY.md)

### GEMAPI-DEPLOY-03 — Profil du compte de démonstration

Les nouvelles installations attribuent au compte prérempli le profil Gestion du patrimoine. La recette vérifie ses écritures métier et l’absence de privilèges d’administration SQL.

### Construction et publication des images Docker (chantier futur)

Après autorisation, automatiser la construction des images applicatives avec GitHub Actions et leur publication sur GitHub Container Registry (GHCR). Pour chaque version, associer les digests publiés à la révision source afin que les déploiements locaux et distants puissent récupérer exactement les images qualifiées. Les paramètres de connexion PostgreSQL sont fournis au déploiement. Reprendre la recette sur une machine PostgreSQL jetable physiquement distante avec les mêmes images que la recette locale, empreintes consignées. Mesurer les délais réels de connexion, d’admission et de détection de coupure.

## Intégration de l’interface et des projections

UI-01 (`56f8e92`, `ae0df48`) et UI-02 (`2b80041`) apportent le bandeau commun, les menus ancrés, la navigation et la sélection patrimoniale. INTEGRATION-01 a fusionné les cinq commits CRS-01 jusqu’à `6bfd64c` sur cette interface, à `4c1dbbc`. Les nouvelles installations utilisent Lambert-93 par défaut ou CC42 à CC50 sur demande. La webapp et QGIS détectent le CRS installé. La démonstration permanente des Hauts-de-France utilise CC50. La qualification intégrée couvre les dix installations PostgreSQL et projets QGIS, 34 parcours Chromium groupés sur CC50, les essais dédiés GPS et terrain sur Lambert-93 et CC50, le préremplissage et l’expiration de session, ainsi que trois parcours UI-02 sous Firefox.

## GEMAPI-TERRITOIRE-01 — Gestion territoriale

Depuis Carte → Outils → Territoire…, les trois profils consultent les communes, le contour administratif et le bassin hydrographique. Patrimoine peut remplacer chaque ensemble séparément avec un GeoPackage ou un Shapefile ZIP. L’installation explicite ajoute deux tables de configuration dans le CRS du schéma. Le remplacement conserve les identifiants des communes retenues et les objets patrimoniaux.

Le lot de Montagny (64 communes et deux contours distincts) a été qualifié sur bases jetables en Lambert-93 et CC50, avec schéma personnalisé. Le contrôle couvre les droits individuels, les trous et îlots, la reprojection, le rollback et les projets QGIS. Carte honore la position ou l’objet demandé dans l’adresse. Si le lien contient les deux, l’objet prévaut lorsqu’il est accessible et localisable. Sans focus utilisable, le cadrage descend du contour administratif au bassin hydrographique, à l’emprise patrimoniale calculée par le serveur, puis à la vue de France métropolitaine. Les coordonnées explicites fonctionnent hors ligne. Un déplacement, un focus ou un fix GPS intervenu pendant le chargement conserve la main. « Afficher et localiser » demeure la commande de cadrage à la demande.

Lors du raccordement des services environnementaux, employer par défaut le bassin hydrographique, puis le territoire administratif à défaut. Qualifier ce choix séparément pour les pluviomètres, les polygones de Thiessen, les prévisions météo et les stations hydrométriques. La caméra ne détermine aucune emprise fournisseur. Reprendre le moteur de stations optimisé de Digues App à partir de `ebd35689`, qui consulte Hub’Eau sans passer par le graphe TOPAGE pour le catalogue cartographique. Étudier séparément les usages exigeant une sélection amont/aval et la politique de cache. L’ouverture des services relève de leur qualification dédiée.

## GEMAPI-TERRITOIRE-02 — Masque du contexte dans Carte et la PWA

La légende présente dans l’ordre Masque extérieur, Bassin versant, Contour administratif et Communes. Le masque extérieur couvre tout ce qui se trouve hors de l’union des territoires cochés. Sans territoire coché, il couvre tout le contexte. Les trois cases sont cochées à la première ouverture. L’opacité extérieure est de 100 % et celles du bassin et du contour administratif de 0 %. Décocher le masque extérieur ou régler son opacité à 0 % rend le contexte extérieur visible.

Le remplissage administratif couvre sa surface entière. Celui du bassin couvre sa surface hors du contour administratif. Cette répartition conserve une seule opacité intérieure dans les recouvrements et respecte les trous et les îlots. Les traits restent visibles quand leur remplissage est transparent, avec le trait rouge administratif au-dessus du trait noir du bassin.

Les fonds IGN, les communes, les stations Hub’Eau, les prévisions AROME et ARPEGE et le LiDAR passent sous le masque. Les futures couches radar, pluviomètres et interpolations pluviométriques doivent utiliser un plan Leaflet sous le masque extérieur. Les objets métier, la position GPS et les géométries en cours de saisie restent au premier plan. La navigation reste libre hors des contours. Une bascule réutilise les contours en mémoire, conserve le cadrage et enregistre la préférence du compte. Les emprises d’acquisition des services suivent les règles de TERRITOIRE-01.

## Démonstration GEMAPI et validation locale

DEMO-02 livre sur `development` le jeu de données de démonstration situé autour de Montagny en Lambert-93. Les trois GeoPackages validés fournissent les 64 communes, le contour administratif et le bassin hydrographique. Les six cours d’eau du scénario reprennent des formes et des noms de l’ancien réseau fictif. La fourniture et la qualification du réseau réel relèvent du responsable.

DEMO-HYDRO-06 transpose le jeu QGIS validé de Montagny. Les 105 cours d’eau réels servent de contexte aux cinq digues, cinq aménagements hydrauliques, cinq sites terrestres et 100 prestations. [Sources de la démonstration](../demo/data/SOURCES.md)

| Chantier | Résultat attendu | Qualification attendue |
|---|---|---|
| **DEMO-02** | 2 systèmes, 3 digues, 7 tronçons, 3 aménagements et 3 sites. Les 100 prestations conservent leurs UUID. Les 100 désordres, les 161 observations et leurs 215 illustrations couvrent les parcours de suivi. | Examiner la carte, les fiches et les rapports de la candidate locale. Le remplacement de la démonstration permanente CC50 attend la validation humaine et la sauvegarde conjointe de la base et des médias. |
| **Panneau Patrimoine** | L’arbre Carte et Base affiche un cours d’eau s’il porte un repère de digue, une section hydraulique ou une prestation directe. La carte, Vues et les sélecteurs proposent tous les cours d’eau. | Vérifier le premier lien, les liens multiples, le transfert, la suppression du dernier lien et la réouverture de l’arbre après une modification depuis l’autre interface. |
| **Sélecteurs de cours d’eau** | Étudier le filtrage spatial des cours d’eau à partir des besoins des formulaires web. Définir les règles métier, les candidats et le comportement de repli utiles à ces parcours. | Faire valider le filtre et qualifier les choix proches, éloignés et dépourvus de géométrie de référence avant activation. |

Le clone contient les GeoPackages, leurs exports SQL et les médias. Les reconstructions indépendantes, le projet QGIS, les essais web et la procédure de bascule sont décrits dans le [bilan local DEMO-02](../audits/GEMAPI-DEMO-02.md). Les services environnementaux, les réponses perdues après commit, la recette physique PWA et GPS, QGIS-02 à QGIS-04, INIT-10 et DEPLOY-01 gardent leurs propres critères de qualification.

## Suites de GEMAPI-SERVICES-01

L’audit de reprise a identifié les composants disponibles dans GEMAPI et les évolutions du donneur. Carte propose les prévisions AROME/ARPEGE, les stations et mesures Hub’Eau/Vigicrues et les blocs LiDAR IGN à la demande. Carte et Base proposent l’assistant de consultation sous la session PostgreSQL individuelle. Les sources, paramètres privés, limites de qualification et étapes de mise à jour figurent dans le [contrat des services avancés](GEMAPI-SERVICES.md). [Inventaire et preuves de qualification (rapport local)](../audits/GEMAPI-SERVICES-01.md)

**Suites de qualification.** TESTS-01 a restauré des sondes et la collecte des tests utiles aux services. Soixante erreurs de collecte historiques subsistent dans les suites globales. Poursuivre leur traitement par dépendance et périmètre métier. Le parcours LiDAR en ligne est qualifié pour les systèmes d’endiguement et aménagements hydrauliques. Une préparation du relief dans le dossier terrain chiffré demanderait sa propre recette. Une prévision Vigicrues disponible a été exercée par simulation. La disponibilité réelle dépend du site et du bulletin.

### GEMAPI-SQL-01 — Annulé

Les **Vues de Base** constituent l’interface privilégiée pour choisir des colonnes, filtrer, explorer les relations et exporter les résultats. L’entrée « Requêtes SQL » est retirée du menu. L’éditeur interactif ne sera pas restauré.

Prévoir un nettoyage ciblé du panneau dormant de Base, de `sql-tool.js`, des styles propres à l’éditeur, des deux routes historiques `/api/sql/query` et `/api/sql/presets`, des exemples de `sql_presets.py`, de l’exécuteur `interactive_sql.py` et de leurs contrats et tests exclusifs. Avant chaque retrait, vérifier les appelants, y compris ceux des Vues et de leurs exports. Conserver `readonly_sql.py`, les contrôles de lecture et de privilèges, les bornes de durée et de résultat, ainsi que les tests correspondants et la restitution des requêtes réellement utilisées par l’assistant.

### GEMAPI-IA-01 — Assistant de consultation métier

**Statut.** La route de consultation est ouverte pour les projections métier qualifiées. La mémoire conserve les thèmes des quatre derniers tours dans la session. La transmission de textes libres, des médias ou d’un résumé narratif reste exclue du contrat qualifié.

**Périmètre.** Couvrir toutes les familles du schéma GEMAPI configuré, leurs référentiels et leurs relations, dans la limite des lectures effectives du login PostgreSQL individuel. Cela inclut les aménagements hydrauliques et leurs composants, les sites terrestres, les prestations et leurs dix cibles, les observations et leurs douze cibles, ainsi que les associations multiples des désordres. Appliquer les exclusions à la donnée concernée en gardant accessibles les autres attributs et relations. Le schéma installé et ses droits font autorité.

**Exécution.** Pour chaque consultation, y compris la résolution de la sélection et l’introspection utile, utiliser la connexion individuelle de la session GEMAPI dans une transaction PostgreSQL `READ ONLY`, quel que soit le profil. Interdire les mutations, le DDL et l’accès aux autres schémas métier, même si le login possède des droits plus étendus dans QGIS. Imposer côté serveur les relations, colonnes, fonctions de lecture et opérations autorisées, y compris dans les jointures, prédicats et agrégats. Qualifier les fonctions PostGIS utilisées indépendamment du schéma d’installation de l’extension. Résoudre les références contre le catalogue autorisé avant exécution, y compris celles des vues et des expressions calculées. Une expression dont les sources ou les effets ne peuvent pas être établis est refusée. Le `search_path` et le prompt seuls ne garantissent pas cette isolation. Revalider les droits et la session avant chaque lecture et restitution. Tout DDL ou changement de privilèges communs nécessite une validation préalable.

**Données personnelles.** Construire la projection consultable à partir du [DDL métier](../model/schema_v0.9.2.sql) et des droits effectifs. Examiner aussi les vues et expressions dérivées. Lorsqu’un champ peut contenir des informations personnelles, exposer uniquement une représentation dont l’innocuité est établie ou omettre ce champ. Appliquer ce contrôle avant qu’un outil, Mistral ou la mémoire de conversation puisse recevoir la valeur. Une colonne nouvelle reste à qualifier.

| Champs à traiter dans le modèle actuel | Règle à qualifier |
|---|---|
| `techniciens.nom`, `prenom`, `login`, identifiant du technicien et FK `prestations.technicien_id` | Exclure noms, logins et identifiants permettant de retrouver une personne, y compris la colonne calculée `prestations_fiches.technicien`. La prestation reste consultable par sa cible, son statut et ses mesures. |
| `modifie_par`, `ah_sections.valide_par`, `observations.observateur` et leurs reprises dans les vues | Exclure les identités d’auteur, de validateur et d’observateur. Réserver l’identité SQL au contrôle interne de la session. |
| `prestataires.nom`, noms, désignations ou identifiants externes saisis librement, `prestations.intitule`, `description`, commentaires, `observations.evolution` et `suite` | Examiner les noms de personnes physiques, mentions nominatives et coordonnées de contact dans les contenus libres. Distinguer les libellés métier de référentiel validés des textes saisis. |
| `photos.storage_key`, images, légendes, commentaires, `prestations.photo_1`, `photo_2` et commentaires associés | Écarter les chemins, métadonnées et contenus pouvant identifier des personnes. Préserver les informations non personnelles utiles, par exemple l’effectif de photos d’une observation autorisée. |

**Contexte et outils.** Carte et Base fournissent la famille et l’identifiant de l’objet sélectionné. Le serveur résout cet objet dans la session courante, avec la même projection que pour une lecture IA. Une sélection absente, modifiée, périmée ou devenue inaccessible donne lieu à une clarification ou à un état explicite. Isoler historique, résumé et caches entre utilisateurs et générations. Le prompt de dialogue et celui de résumé se réfèrent au modèle GEMAPI actuel. La qualification de **GEMAPI-METEO-01** conditionne l’activation de l’outil de prévisions. Celle de **GEMAPI-HYDRO-01** conditionne l’activation des outils de sites et de mesures. Appliquer le périmètre bassin puis administratif défini dans TERRITOIRE-01. L’assistant métier peut être qualifié indépendamment de ces flux.

**Recette avant ouverture.** Sur une base jetable avec schéma applicatif personnalisé et schéma métier voisin, exercer Consultation, Prestations et Patrimoine, un retrait de privilège et deux sessions successives. Vérifier la lecture des attributs non personnels dans chaque famille, les jointures entre objets et les sélections Carte/Base. Vérifier le refus des mutations, du DDL, des accès au schéma voisin et des accès directs ou indirects aux champs personnels. Placer des valeurs personnelles synthétiques reconnaissables dans les colonnes, vues et textes à risque. Avec un fournisseur simulé, contrôler leur absence des appels sortants, résultats, historiques, résumés, caches et journaux, y compris après révocation. Tester les outils environnementaux absents puis disponibles après leur qualification. Conditionner l’ouverture de la route IA à la réussite de ces contrôles techniques.

### GEMAPI-RENAME-01 — Nomenclature technique

La distribution générale est `gemapi-dev` et le backend est distribué sous le nom `gemapi-webapp`. Les imports utilisent `gemapi_dev` et `gemapi_webapp`. Les clés de connexion, le modèle, le nom du projet Compose de chaque installation et l’identité des dossiers terrain sont indépendants de ces noms. La mise à jour d’une installation conserve son origine web, ses volumes, ses médias et sa configuration privée. [Procédure de mise à jour](GEMAPI-NOMENCLATURE.md)

### GEMAPI-RENAME-02 — Stabilisation de la distribution

Le produit GEMAPI est préparé pour le dépôt `gemapi-app`. Le projet indépendant sur SQLite/SpatiaLite et QGIS porte le nom de dépôt `gemapi-qgis`. La distribution Python principale devient `gemapi-app` et s’importe par `gemapi`. Les images de distribution sont `gemapi-app` et `gemapi-basemap`. Le domaine `gemapi.dev`, les identités d’installation et les formats persistants du navigateur sont conservés. [Nomenclature et procédure de mise à jour](GEMAPI-NOMENCLATURE.md)

## GHCR-01 — Images de démonstration

Le workflow Images GEMAPI construit, qualifie et publie la paire amd64 sur `main`. Les tests frontend, PostgreSQL/PostGIS et Chromium s’exécutent sur `development`. Le pilote de démonstration accepte la paire GHCR du commit installé avec `--ghcr`. La première promotion et le passage des packages en visibilité publique relèvent du responsable de publication. [Installation et publication](GEMAPI-DEPLOY.md#images-précompilées)


## DIST-01 — Kit de démonstration autonome

Le kit associe une révision, les deux images par digest et l’inventaire des fichiers nécessaires à la démonstration. La mise à jour sur le même chemin vérifie le modèle et le jeu de référence et conserve l’identité de l’installation. [Guide utilisateur](GEMAPI-DISTRIBUTION.md)

### DEPLOY-PRODUCTION-01 — Comptes individuels et remise des accès

L’installateur de production utilise le modèle PostgreSQL de gemapi-app et la cible préparée par le DBA. Le CLI gère les logins PostgreSQL nominatifs utilisés par la webapp et par les clients SQL directs autorisés. Le téléchargement du kit depuis Base est suspendu par ARCHITECTURE-WEB-01. L’arbitrage réserve un cluster à la démonstration publique. La future ouverture QGIS publique attend sa recette de sécurité et une validation distincte. [Procédure et critères de qualification](GEMAPI-DEPLOY-PRODUCTION-01.md)

### DEPLOY-PUBLIC-01 — démonstration HTTPS sur VPS dédié

Le mode public du kit autonome conserve l’origine HTTPS, l’état Caddy, les médias et les identités lors des mises à jour compatibles. La promotion attend la validation du rapport de qualification. [Installation et exploitation](GEMAPI-DISTRIBUTION.md#vps-dédié-à-gemapidev) · [Analyse de l’accès public](GEMAPI-DEPLOY.md#deploy-public-01--exposition-de-la-démonstration)

### BRANDING-02 — nomenclature textuelle

L’application s’appelle **gemapi.app** et sa démonstration publique est accessible sur https://gemapi.dev. Le dépôt principal est `jln-codes/gemapi-app`. La recette INIT-03 ci-dessus retrace la livraison initiale de l’identité visuelle. [Nomenclature](GEMAPI-NOMENCLATURE.md)
