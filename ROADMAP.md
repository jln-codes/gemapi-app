# gemapi-app — Feuille de route active

**État au 12 décembre 2026 — suites de la recette intermédiaire 902.**

Ce fichier est l'unique feuille de route du dépôt. Il décrit le travail restant, les anomalies ouvertes, les dépendances, les décisions métier utiles aux prochains chantiers et les arbitrages en attente. Il n'est ni un journal de développement, ni un historique exhaustif, ni une collection de rapports de qualification. Les règles permanentes relèvent d'[AGENTS.md](AGENTS.md) et les contrats techniques durables de leur documentation spécialisée.

**Entretien obligatoire.** Au début et à la fin de chaque mission, relire et actualiser cette feuille de route. Lorsqu'un chantier est terminé, retirer son descriptif devenu inutile. Si un bref rappel est nécessaire aux travaux suivants, conserver uniquement son intitulé, la date de clôture et éventuellement la référence du commit ou du contrat pérenne, pendant **30 jours calendaires maximum après sa clôture**. Supprimer ce rappel plus tôt dès que son contexte n'est plus utile ; à chaque entretien, retirer toute entrée dont la rétention a expiré. Ne jamais reporter artificiellement la date de clôture. Les anomalies, réserves et travaux réellement restants sont des entrées ouvertes autonomes, non soumises à cette purge tant qu'ils ne sont pas résolus ou explicitement abandonnés. Ne conserver ni chantiers annulés ni anciennes orientations remplacées comme entrées actives. Les décisions encore applicables doivent être intégrées aux contrats ou au chantier ouvert concerné, et non prolonger indéfiniment une entrée clôturée. L'historique Git permet de retrouver les versions anciennes, sans créer de seconde feuille de route ni de fichier d'archives des chantiers.

## 1. Socle de reprise

- Branche de travail : `development`. Dernière livraison applicative de référence : `f00af87b88d915afd95eb08183505d865c0abbfe` (GEMAPI-RAPPORTS-01).
- Modèle canonique PostgreSQL 0.9.2 (902) : 46 tables métier, territoriales et de référence, 437 colonnes dont 19 géométriques ; objets techniques séparés. Le futur 903 reste à implémenter.
- Socle applicatif 902 livré ; la CI de non-régression s'exécute sur development, la publication GHCR sur main. Ne pas confondre qualification automatisée et recette humaine.
- [AGENTS.md](AGENTS.md) fixe les règles permanentes. [Modèle](model/README.md), [DDL 902](model/schema_v0.9.2.sql), [déploiement](docs/GEMAPI-DEPLOY.md), [rapports de prestations](docs/GEMAPI-RAPPORTS-PRESTATIONS.md).
- Les rapports locaux `audits/GEMAPI-APP-CONVERGENCE-03.md`, `audits/GEMAPI-STATISTIQUES-01.md` et `audits/GEMAPI-RAPPORTS-01.md` et leurs preuves ne sont pas nécessairement versionnés. Les récupérer depuis les postes de travail si nécessaire ; ne pas supposer qu'ils sont disponibles après un clone. Conserver les PDF témoins de la recette 902 hors Git si disponibles. Pas de secrets, de journaux sensibles ni de données réelles dans le dépôt.

### Règles d'architecture non négociables

gemapi-app est une webapp/PWA autonome sur PostgreSQL/PostGIS et FastAPI (Apache-2.0). gemapi-qgis est un produit indépendant SQLite/SpatiaLite/QGIS. Seuls les concepts métier, nomenclatures, scénarios, règles de calcul et fonctionnalités pertinentes pour la webapp sont partageables. **Une évolution serait-elle justifiée si QGIS n'existait pas ?** Si non, elle ne doit pas être transposée.

Conserver les géométries natives PostGIS : une colonne `geom`, `geometry` ou `geom_reference` par table spatiale, contraintes de dimension/validité et index adaptés ; aucune division en colonnes points/lignes/polygones motivée par QGIS. Conserver les dix SCR métriques (2154, 3942 à 3950), les mesures générées et les calculs historiques. Ne pas importer les vues QGIS, contextes d'écriture SpatiaLite, schémas physiques ou numérotations SQLite. Les numéros de modèle restent indépendants. Pas de reprise de code GPL sans examen de licence.

La filière QGIS PostgreSQL est suspendue : conserver sources, QGZ, générateurs, permissions SQL et mécanismes de distribution. Ne pas développer/qualifier ce kit pour livrer la webapp ; documenter les incompatibilités éventuelles, maintenir son téléchargement désactivé. Pas d'intégration QField/PostgreSQL sans décision spécifique.

Préserver l'authentification individuelle PostgreSQL et les profils Consultation, Prestations, Patrimoine ; schéma et destination définis côté serveur ; sessions, contrôles transactionnels, révisions, reçus idempotents, SSE et conservation des dossiers terrain. Les médias restent des fichiers hors base, servis par des accès autorisés. Aucune rétrocompatibilité ou migration générique des anciens modèles n'est demandée ; la migration des données réelles est un travail externe distinct. Ne jamais effacer les anciens dossiers terrain pour masquer une incompatibilité.

## 2. Ordre de travail

| Chantier | État / résultat attendu |
|---|---|
| **MODELE-SEMANTIQUE-01** | **Prochaine mission** — modèle PostgreSQL 903 proposé, consommateurs Web/PWA |
| ERGONOMIE-01 | Conception préalable : Carte, Base, Patrimoine, Vues, Statistiques, Outils |
| FICHES-01 | Fiches enrichies SE/AH, extension digues/sites à étudier, transfert patrimonial |
| NAVIGATION-01 | Fil d'Ariane, parcours parents/descendants, transitions Carte/Base |
| VUES-01 | Constructeur relationnel et regroupements : définir le grain des résultats et les agrégations ; cadrage après le modèle et ERGONOMIE-01 |
| MEDIAS-01 | Modèle photographique commun ; étude SQLite préalable, arbitrages en attente |
| SURVEILLANCE-01 | Désordres, observations, historique, galeries, catalogues |
| RAPPORTS-02 | Charte et expérience documentaire communes |
| IMPORT-01 | Import massif et initialisation du patrimoine |
| IA-02 | Non prioritaire — reconnaissance vocale et saisie assistée de prestations et désordres ; après stabilisation des parcours métier |
| RECETTE-02 | Qualification intégrale de la candidate, PWA physique et multiutilisateur |

ENVIRONNEMENT-01 (lot correctif proposé) et les diagnostics techniques indépendants peuvent être réalisés sans attendre la refonte des fiches ; regrouper les petits correctifs lorsque cela évite une mission ou un build inutile. ERGONOMIE-01 précède FICHES-01 ; MEDIAS-01 précède SURVEILLANCE-01 et RAPPORTS-02. La branche photographique peut avancer indépendamment de FICHES/NAVIGATION selon les décisions métier. Les intitulés, l'ordre fin et les versions prévisionnelles peuvent être ajustés explicitement.

## 3. Anomalies ouvertes issues de la recette 902

RECETTE-01 clôturée le 11 décembre 2026 avec réserves. Les observations nécessaires au diagnostic sont conservées ci-dessous en tant que contexte des anomalies ouvertes. Supprimer les observations et entrées résolues selon la règle de rétention ; ne pas conserver un bilan exhaustif. La qualification intégrale relève de RECETTE-02.

| Domaine | Observation |
|---|---|
| Authentification | Fonctionnelle ; sur Ubuntu, ancien état navigateur : logo gemapi.dev et « Serveur inaccessible », mais navigation privée fonctionnelle |
| Prestations | Rapport généré ; composition compacte et travaillée, métadonnées/carte/deux photos sur une page dans le cas testé |
| Fonds IGN | Orthophotos conformes ; IGN Épuré vide dans un rapport de prestations, comportement intermittent déjà rencontré avec QGIS ; cartes IGN présentes dans le catalogue de désordres testé |
| Cartouche | Bordure irrégulière dans le PDF selon observation humaine, source apparemment correcte |
| Catalogue des désordres | Fonctionne après clic sur la désignation d'un SE ; les cases cochées ne suffisent pas. Carte jugée trop grande, pas de photos dans le catalogue testé ; couleurs plus cohérentes avec le thème de la webapp |
| Progression PDF | Processus historique des désordres très différent du dialogue récent de prestations |
| Services environnementaux | Infoclimat non configuré/invalide, aucune station et pourtant overlay gris ; Hub'Eau et Météo-France indisponibles ; messages et typographie hétérogènes |
| PWA | Recette physique non effectuée dans cet environnement local ; pas de validation hors connexion/GPS réel/multiutilisateur distant |

### Anomalies à conserver et traiter

| ID | Anomalie et critère de correction | Destination |
|---|---|---|
| REC-01 | Cache/service worker ancien après réinstallation : établir la cause, qualifier renouvellement des assets/session et conservation IndexedDB des dossiers terrain ; ne pas confondre purge des caches avec suppression des données | Prochain chantier technique |
| REC-02 | IGN Épuré intermittent : diagnostiquer fournisseur, renderer, cache, réponse vide, timeout ; comparer orthophoto, froid/chaud et fonds réels ; ne pas livrer silencieusement une carte sans le fond demandé | Diagnostic indépendant |
| REC-03 | Cartouche PDF mal bordé : comparer source et rendu, transparence, échelle et recadrage ; ne pas redessiner le logo sans raison | RAPPORTS-02 |
| REC-04 | Catalogue des désordres : requiert un objet consulté et non les cases de périmètre ; limité à SE, digues, AH et parties physiques. Après premier message, commande signalée comme ne s'ouvrant plus : non reproduit/diagnostiqué. Généraliser la portée avec filiation et sélection explicite | ERGONOMIE-01 / SURVEILLANCE-01 |
| REC-05 | Progression PDF, charte graphique, sélection et composition hétérogènes | RAPPORTS-02 |
| REC-06 | Overlay de pluie sans station / calcul impossible | ENVIRONNEMENT-01 |
| REC-07 | Messages de services environnementaux incohérents | ENVIRONNEMENT-01 |
| REC-08 | Services externes indisponibles en recette locale : configuration et journaux à vérifier, causes Hub'Eau/Météo-France non établies | ENVIRONNEMENT-01 / recette réelle |

### ENVIRONNEMENT-01 — Correctifs proposés

Cause de REC-06 localisée dans `webapp/backend/gemapi_webapp/rain_surface.py` : si `reason` est renseigné, une Feature couvrant le territoire, `mm=null`, est produite même sans site. `webapp/frontend/js/rain-surface.js` la remplit en gris `#acb4ba` (opacité 0,58). Supprimer ce polygone de repli, retourner une collection vide si le calcul est impossible (Thiessen sans station, IDW impossible), nettoyer toute ancienne couche, adapter la légende et invalider les anciens produits calculés (version de cache backend et mémos frontend). Ne pas confondre :
- aucun pluviomètre / aucune donnée exploitable faute de configuration : aucune surface ;
- stations existantes et complétude < 80 % : gouttes barrées et véritables cellules Thiessen grises ; pas de fausse pluie ;
- complétude >= 80 % : cumul admissible et représentation normale, y compris 0 mm ;
- IDW : conserver ses critères de calcul, notamment trois sites admissibles non alignés, sans polygone fictif si non réalisable.

Activer Thiessen par défaut dès l'activation des pluviomètres ; ligne compacte Méthode + Période, sans titre redondant « Pluviométrie observée ». Ne pas réintroduire « Aucune » comme méthode de calcul. Garder la distinction entre couches de prévisions et observations.

Uniformiser les états Infoclimat, Hub'Eau et Météo-France (et étudier les autres services utilisant la légende) : taille, alignement, indentation, vocabulaire bref, sans répéter le fournisseur. **Indisponibilités et erreurs : texte rouge foncé, fin fond rouge très léger semi-transparent, petite icône d'avertissement ; bordure discrète proposée.** Ne pas transformer les états informatifs en alertes rouges. Messages proposés : « Configuration manquante. », « Accès refusé. », « Service indisponible. », « Aucune donnée disponible. », « Données non actualisées. », « Chargement… ». Les états doivent correspondre à la cause réelle ; ne pas annoncer un cache ancien s'il n'existe pas. Déterminer le rendu des caches encore utilisables et des contrôles désactivés sans ajouter de complexité inutile.

Configuration locale : `INFOCLIMAT_API_KEY`, `AROME_API_KEY`, `ARPEGE_API_KEY` (et éventuellement paramètres INFOCLIMAT, Mistral/Légifrance). Infoclimat exige aussi une IP de sortie autorisée. Hub'Eau public ne nécessite normalement pas de clé ; diagnostiquer sa panne indépendamment. Ne pas remplacer le .env de l'instance par le .env.vps complet ; reporter seulement les paramètres externes nécessaires sans afficher leurs valeurs. Vérifier les journaux et tester les API réelles avec configuration valide ; ne pas inventer la cause d'une indisponibilité.

Dossier hydro différé : préserver la récupération et l'affichage Hub'Eau sans les bloquer sur le calcul du graphe TOPAGE. Étudier séparément la qualification des connexions amont/aval, son coût, les éventuels paramètres territoriaux et l'actualisation en arrière-plan uniquement quand le réseau de stations change ; aucune réactivation lourde sans étude.

## 4. MODELE-SEMANTIQUE-01 — Contrat métier à implémenter

Référence métier qualifiée SQLite 905 : gemapi-qgis 0.9.12, commit `a51fc9d`, [rapport](https://github.com/jln-codes/gemapi-qgis/blob/a51fc9d/docs/GEMAPI-MODELE-905.md) et [handover PostgreSQL](https://github.com/jln-codes/gemapi-qgis/blob/a51fc9d/docs/GEMAPI-MODELE-905-POSTGRESQL.md). Qualification automatisée SQL/QGIS Linux, 548 identités et 429 liens conservés ; Windows et recette humaine n'étaient pas validés par ce rapport. Le handover complémentaire sur les sections AH issu de la recette 0.9.13 prévaut sur l'ancienne convention de désignation calculée composite. Consulter les dernières corrections métier validées avant exécution. Le schéma physique 905 n'est jamais un modèle SQL pour PostgreSQL.

### Filiation obligatoire

Quatre racines exclusivement : `systemes`, `ah`, `cours_eau`, `sites_terrestres`. Tous les autres objets métier possèdent exactement un parent parmi les FK patrimoniales préexistantes ; les références descriptives au cours d'eau sur AH/digue restent facultatives et ne sont pas des parents. Supprimer l'autonomie de `ouvrages_particuliers` et `equipements_mesure` (CHECK num_nonnulls = 1). Les prestations conservent le contrôle transactionnel différé garantissant un parent final unique. Ne pas modifier arbitrairement la matrice.

| Enfant | Parents autorisés |
|---|---|
| Digue | SE |
| Tronçon virtuel | Digue |
| Section/ouvrage/stockage AH | AH |
| Partie physique | Digue, section AH, ouvrage AH |
| Structure constitutive, ouvrage hydraulique, équipement de mesure | Digue, section/ouvrage/stockage AH |
| Ouvrage particulier, cheminement, végétation | Digue, section/ouvrage/stockage AH, site terrestre |
| Désordre | Digue, section/ouvrage/stockage AH, site terrestre, sept familles secondaires |
| Observation | Les douze parents du désordre ou un désordre |
| Prestation | Les douze parents du désordre ou un cours d'eau |
| Photographie | Observation (inchangé jusqu'à MEDIAS-01) |

Les tronçons virtuels restent des unités analytiques, non des supports directs de suivi/prestation. Aucun rattachement automatique inventé pour un objet autonome existant. Adapter filiation, racines, statistiques, rapports, formulaires, PWA, vues, sélecteurs et tests. Conserver les cas légitimes « sans unité structurante de ce type » des rapports qui ne signifient pas autonomie.

### Localisation relative

La nature, l'appartenance, la géométrie et la localisation physique relative sont distinctes. Un piézomètre sur une digue peut être « Talus / Côté terre » sans création d'une entité Talus. Les parties physiques sont des objets cartographiables indépendants. Aucun héritage/synchronisation automatique entre parent et enfant, aucune dépendance nouvelle entre Côté et Position, aucune limitation selon le parent sauf Rive des prestations.

| Famille | cote_id | position_id | rive_id |
|---|---|---|---|
| Parties physiques | oui | non | non |
| Structures constitutives, ouvrages hydrauliques, ouvrages particuliers, équipements de mesure, cheminements, végétation | oui | oui | non |
| Désordres | oui | oui | non |
| Prestations | oui | oui | oui, saisissable uniquement sur cours d'eau direct |
| Observations, photos, patrimoines structurants | non | non | non |

Chaque FK applicable est NOT NULL, défaut clé 99 de son référentiel, sans valeur « Non applicable ». Pour les prestations hors cours d'eau, rive = RefRive:99, champ non proposé ; changement de parent réévalue cette règle. Enlever les listes textuelles historiques `position`/`rive` des prestations et la restriction combinée de leur déclencheur ; supprimer le CHECK imposant NULL à la crête des parties physiques.

| Référentiel | Clés et libellés exacts |
|---|---|
| Côté | RefCote:1 Côté eau ; :2 Côté terre ; :5 Les deux côtés ; :99 Indéfini |
| Position | RefPosition:11 Berge ; :6 Talus ; :8 Crête ; :16 Risberme ; :10 Franc-bord ; :17 Lit ; :7 Plusieurs parties ; :99 Indéfini |
| Rive | RefRive:1 Gauche ; :2 Droite ; :3 Les deux ; :99 Indéfini |

Correspondances : anciens côtés 1/3/4 → 1, 2 et 5 conservés, NULL/99 → 99 dans les colonnes conservées ; anciens 6 Crête, 7 Amont, 8 Aval supprimés, arbitrage des usages réels. Positions 6/7 généralisées, 8/10/11/99 conservées, 16/17 nouvelles ; anciennes 3/4/5/9/12/13/14/15 supprimées sans reclassement automatique. Ne pas inventer de correspondance « Pied d'ouvrage ». Les textes de prestation Berge/Crête/Indéfini → position 11/8/99, côté 99 ; Talus côté rivière / stockage → position 6 côté 1 ; Talus côté terre → position 6 côté 2. Rive hors cours d'eau → 99 dans la reprise fictive documentée. Ne pas appliquer aveuglément aux données réelles.

Supprimer `parties_physiques.type_rive_id`, `position_id` et `typologie_troncon_id` ainsi que le référentiel `typologies_troncon` (sans remplacement). Conserver le type de partie physique distinct de Position : Berge, Talus, Crête, Risberme, Franc-bord, Lit, Indéterminé. Conserver les types de structures constitutives.

### Désignation et mesures des sections AH

Toutes les vingt familles de l'inventaire ont un unique champ métier `designation`, libellé UI « Désignation ». Renommer `nom` pour cours d'eau, AH, digues, ouvrages/stockages AH et sites terrestres ; `intitule` pour prestations ; supprimer le doublon `libelle`/ `designation` des systèmes. Ajouter `designation` aux sections AH et tronçons virtuels. Conserver les codes, identifiants externes, commentaires et descriptions ; personnes, communes, prestataires, référentiels et périmètres territoriaux gardent leurs conventions.

Pour les tronçons virtuels, désignation personnelle facultative et identification métrique calculée en son absence (convention 905), bornes conservées indépendamment. Pour les sections AH, ne plus concaténer systématiquement désignation du parent, longueur et commentaire ; afficher la désignation concise. Le caractère obligatoire d'une désignation personnelle pour les sections AH et le repli si vide doivent être arrêtés à partir de la qualification complémentaire, sans réintroduire la concaténation historique. Les cinq sections fictives doivent avoir une désignation validée commune aux deux démos.

Ajouter une longueur géométrique en mètres distincte de la désignation, non éditable. Proposition native : `longueur_m double precision GENERATED ALWAYS AS (ST_Length(geom_reference)) STORED`. Conserver la géométrie LineString, ses contraintes et les SCR métriques. Ne pas créer de longueur déclarative. Les autres mesures et géométries ne changent pas.

### Montagny et migration

La référence du scénario métier est gemapi-qgis, non son format physique. Les corrections validées sont reportées par UUID depuis `demo/data/14_patrimoine.json`, `15_prestations.json`, `16_suivi.json` vers les lots `demo/sql/` appropriés. Les démonstrations restent autonomes, sans dépendance d'exécution ou synchronisation permanente. Les désignations définitives des cinq sections AH restent à obtenir/contrôler depuis SQLite avant reprise ; aucune invention indépendante.

Dans les fixtures PostgreSQL 902 vérifiées : 6 ouvrages particuliers et 2 équipements déjà rattachés ; quatre SE avec libelle et designation NULL ; dix parties physiques avec côté/position/typologie NULL, trois rives renseignées (une gauche, deux droites) à inventorier avant suppression ; côté/position NULL sur 3 structures, 2 équipements et 100 désordres. Sur 100 prestations : Berge 3, Crête 1, Indéfini 96 ; rives Gauche 2, Droite 2, Indéfinie 96, dont deux valeurs renseignées hors cours d'eau à ramener à 99 comme dans la reprise SQLite. Cinq sections AH : supprimer les trois commentaires « Section de suivi fictive », conserver les deux « Traversée complète du stockage » s'ils ne sont pas remplacés par un arbitrage validé. Préserver UUID, filiation, géométries, mesures historiques et dates/traçabilité des autres objets. Conserver les cinq JPEG, les références résolues et volontairement absentes des scénarios PDF.

Avant toute modification, inventorier le catalogue, les valeurs utilisées et les dépendances. Les valeurs historiques ambiguës et le choix entre libelle et designation institutionnels restent à arbitrer lors de la migration réelle. Aucune migration générique ni destruction silencieuse. Les effectifs prévisionnels du modèle PostgreSQL 903 : 45 tables, 441 colonnes, 19 géométriques, à confirmer sur le catalogue installé.

### Lots, consommateurs et acceptation

A : DDL, référentiels, dictionnaire/diagramme et signature du catalogue ; B : Montagny et comparaison avant/après ; C : API/Carte/Base/Vues/statistiques, formulaires, assistant (préserver ses protections des données personnelles), filtres, exports/imports, rapports PDF, PWA et brouillons ; D : tests SQL/PostGIS (10 SCR, schéma configurable, droits), API, Chromium ciblés, révisions/conflits et non-régression des rapports. Conserver les quatre vues métier pertinentes en adaptant leurs projections ; aucune nouvelle vue de compatibilité QGIS. Qualifier les valeurs par défaut, FK inconnues, NULL explicite, rattachement absent/multiple, changements de parent, localisation sur chaque famille, mesures générées, absence de géométrie ou de données historiques perdues. Actualiser le modèle, la documentation et les scripts de construction ; refus explicite d'une ancienne base incompatible et conservation des dossiers terrain pour rapprochement.

Ne pas anticiper MEDIAS-01 dans 903 : les quatre colonnes photo des prestations restent en place. Ne pas réorganiser Base ni refaire les PDF dans cette mission, hors adaptations nécessaires au nouveau contrat. Le transfert ergonomique complet relève de FICHES-01 ; sécuriser les opérations de changement de parent existantes dès ce chantier.

## 5. ERGONOMIE-01 — Arbitrage préalable à FICHES et NAVIGATION

Question ouverte : le panneau Patrimoine doit-il encore piloter l'ensemble de la webapp ? Distinguer (1) périmètre cartographique coché, (2) objet individuel consulté, (3) filtres métier propres à Vues, Statistiques, rapports et exports. Aujourd'hui `heritage-panel.js` distingue déjà cases d'inclusion/exclusion et clic de consultation ; `disorder-reports.js` attend un seul objet consulté. Le dialogue prestations offre une sélection multicritère indépendante. Cette différence est source de confusion.

Examiner sans développement initial trois options : filtre global sur Carte/Base ; panneau seulement sur Carte ; panneau Carte avec filtre et Base avec rôle de navigateur hiérarchique. L'élégance du panneau existant et la puissance du formulaire multicritère doivent être préservées. Une sélection contextuelle éventuellement préremplie depuis la fiche, mais explicitement affichée/modifiable, est une piste, pas une décision. Évaluer impacts sur Vues/Statistiques, synchronisation interpages, exclusions, navigation, mobile, liens et rapports. Ne pas supprimer le panneau de Base avant arbitrage.

## 6. FICHES-01 et NAVIGATION-01

FICHES : enrichir en priorité SE et AH dans les fiches existantes ; listes des composantes structurantes, caractéristiques et synthèses contextuelles issues du même moteur de filiation/statistiques que les Vues. Étudier extension aux digues/sites terrestres. Éviter les écrans et compteurs redondants. Le clic sur un compteur doit conserver exactement son périmètre.

Transfert patrimonial validé : un objet déjà rattaché ne doit pas être proposé dans une commande ordinaire de rattachement depuis une autre fiche. Opération explicite depuis sa propre fiche, caractéristiques en lecture seule, parent actuel réellement enregistré, nouveau parent proposé, confirmation. Remplacer toutes les FK en une transaction avec révision/concurrence, aucun détachement intermédiaire. Annulation/échec préservent l'ancien rattachement. Pour les sept familles secondaires, conserver UUID, géométrie, attributs, descendants, historique ; seuls parent et traçabilité normale changent. Réutiliser invalidations SSE. Conserver la création depuis le parent avec préremplissage. Le comportement spécifique de recapture des prestations historiques lors d'un changement de parent reste à arbitrer : ne pas le modifier implicitement.

NAVIGATION : fil d'Ariane, liens vers parents/descendants, circulation entre fiches et Carte/Base, navigation contextuelle selon les choix ERGONOMIE-01. Préserver les parcours vers les géométries et les états de consultation ; ne pas imposer le retour au panneau pour chaque action.

### VUES-01 — Construction relationnelle et regroupements

Chantier majeur identifié lors de la recette 902, distinct des statistiques déjà livrées. Le constructeur actuel est hérité de digues-app ; dans le backend actif `base_reads.py`, une famille de départ fixe le grain (une ligne par UUID de cette famille), les relations compatibles sont projetées par sous-requêtes latérales et les valeurs multiples concaténées. Cette logique ne constitue pas un véritable constructeur de regroupements. Le sélecteur « Famille racine » doit trouver sa fonction métier dans la cible : distinguer racine patrimoniale (quatre familles dans le modèle cible), famille de départ d'une vue (potentiellement toute famille métier), grain des lignes, parcours relationnel et axes de regroupement. Ne pas conclure de la seule présence du sélecteur que toutes ces possibilités sont déjà réalisées.

Prévoir une phase de conception et d'arbitrage avant développement, après stabilisation du modèle 903 et les choix d'ERGONOMIE-01. Examiner les usages concrets : liste détaillée d'objets, affichage de leurs parents, détail de descendants, tableau de synthèse par patrimoine, regroupements par attributs métier. Définir les cardinalités, les chemins autorisés et leur signification, les cas ambigus, les filtres, les lignes sans correspondance et les règles de conservation/déduplication des identités. Distinguer une liste de valeurs liées, une jointure qui change le grain et une agrégation ; ne pas choisir automatiquement l'un de ces modes. Par exemple, plusieurs prestations et plusieurs désordres liés à une même digue ne doivent pas produire un produit cartésien ni gonfler les comptes et quantités. Distinguer filiation, références descriptives au cours d'eau et appartenances analytiques aux tronçons virtuels ; aucune relation inventée par proximité spatiale. Ne pas figer la politique de regroupement, les agrégats disponibles ou leur ergonomie avant validation métier.

Capitaliser sur la filiation PostgreSQL, les statistiques et les regroupements des rapports de prestations déjà qualifiés, sans transposer automatiquement leurs règles spécifiques aux Vues. Préserver les tableaux simples, les compteurs contextuels et leurs périmètres, la navigation vers les fiches et les objets géographiques. Définir la sémantique des effectifs, des tris, filtres, pages, sélections et exports CSV/GPKG pour chaque grain ; ne pas imposer de géométrie à une ligne de synthèse non spatiale. Les agrégats devront respecter unités et mesures historiques ; aucune addition d'unités incompatibles ni double comptage. SQL produit côté serveur à partir d'un catalogue fermé, droits PostgreSQL individuels, paramétrage, bornes de complexité et performances qualifiées ; pas de réintroduction de l'éditeur SQL libre.

Cadrage recommandé avec Astra (effort élevé), puis lots d'implémentation et qualification selon la complexité. Critères de clôture à arrêter au cadrage : scénarios sur les cardinalités et branches multiples de Montagny, absence de doublons et de totaux artificiels, concordance de la vue, des compteurs pertinents et des exports, non-régression des consultations existantes et contrôle des accès. Position indicative après FICHES/NAVIGATION ; coordination avec MEDIAS-01 si les relations photographiques concernent le périmètre. Aucun changement de code ni de contrat de regroupement autorisé par cette inscription.

## 7. MEDIAS-01 — Évolution distincte, à qualifier côté SQLite d'abord

Signalement architectural validé pour étude, pas encore contrat technique final. Unifier les deux mécanismes : aujourd'hui prestations.photo_1/photo_2 et deux commentaires, surveillance via table photos rattachée à observation. Cible : une table `photos` et exactement un parent parmi prestation et observation (CHECK num_nonnulls = 1 proposé en PostgreSQL), nombre libre de fiches photo par parent. Supprimer à terme les quatre champs historiques après reprise documentée. Préserver le stockage filesystem, les fichiers et leurs références, sécurité des accès, droits, cohérence transactionnelle et hors connexion, métadonnées, commentaires, ordonnancement éventuel, synchronisation et exports. Distinguer fichier physique et enregistrement : plusieurs fiches peuvent référencer un même JPEG ; garder les cinq fichiers sources et les références absentes intentionnelles de Montagny.

Arbitrer la sélection des photos en PDF : le modèle ne limite plus le nombre enregistré, mais les fiches prestations actuelles sont conçues pour une ou deux photos. Conserver cette composition ; étudier ordre manuel, chronologie, sélection à la génération ou priorité sans inventer prématurément de champ « principale ». Même réflexion pour les observations successives d'un désordre. Galerie Web complète. Annexe photo éventuelle à décider. Ne pas inclure dans 903 ; version PostgreSQL suivante à arrêter après qualification du contrat métier SQLite. Aucune contrainte QGIS/QField importée automatiquement.

## 8. SURVEILLANCE-01 et RAPPORTS-02

SURVEILLANCE : examiner les fonctionnalités historiques de SIRS-Suite déjà présentes (fiches, historique, dernière observation, galeries et liens vers le patrimoine) avant de développer. Revoir la sélection des catalogues de désordres avec le moteur générique de filiation et les choix d'ERGONOMIE-01, couvrir les patrimoines susceptibles de porter des désordres directement ou indirectement, dédupliquer les UUID. Ne pas confondre catalogue et fiche individuelle. Respecter chronologie, urgence (défaut Indéfini) et données de suivi.

RAPPORTS-02 : conserver la richesse des deux générations de PDF, mais harmoniser l'identité visuelle et le processus de génération. Référence humaine : composition des prestations (métadonnées, carte équilibrée, jusqu'à deux photos sur une page dans les cas adaptés), palette des désordres plus proche du thème gemapi.app. Réduire la carte excessive du catalogue des désordres, étudier place des photos et de l'historique ; une page synthétique suivie de pages chronologiques est une piste à valider, pas un format imposé. Charte commune : cartouche, couleurs, typographies, marges, bandeaux, tableaux, légendes, pieds de page. Corriger le défaut du cartouche sans modifier les sources validées arbitrairement. Uniformiser progression/annulation/erreurs/téléchargement, signaler un fond indisponible. Préserver la sélection multicritère des prestations, ne pas refaire les documents avant MEDIAS-01 et SURVEILLANCE-01.

Acquis RAPPORTS-01 à préserver : filtres combinables (OU au sein d'un critère, ET entre critères), comptage avant génération, neuf unités structurantes de sélection, sept familles secondaires prises par filiation, cours d'eau direct uniquement. Synthèse jusqu'à trois regroupements compatibles, chaînes SE→digue→tronçon ou AH→composante ; quantités historiques intégrales, mesure d'intersection distincte, déduplication globale par UUID même si plusieurs groupes, bornes de tronçons et intersection avec géométrie historique sur la même digue. Fonds IGN Épuré, ortho et sans fond ; proportions et commentaires des photos ; absence de référence signalée ; accès PDF protégé et revalidation de session. Ne pas réintroduire les rapports exclus « Visites du patrimoine » ou « Bilan des tronçons virtuels » en tant que documents indépendants.

## 9. Autres sujets ouverts à vérifier

Quelques suites antérieurement différées restent à examiner, sans créer de chantier supplémentaire ni présumer qu'elles sont encore nécessaires :

- Nettoyage de l'ancien éditeur SQL interactif retiré de l'interface : vérifier les appels et dépendances des modules résiduels `sql-tool.js`, `interactive_sql.py`, `sql_presets.py` et leurs routes/tests exclusifs. Conserver les protections et capacités de lecture utiles aux Vues, exports et assistant. Ne pas réintroduire l'éditeur SQL.
- Étudier le logo institutionnel propre à une installation de production, stocké hors Git ; le logo fictif reste le défaut. À intégrer à RAPPORTS-02 ou au chantier de configuration pertinent, après arbitrage.
- Étudier les filtres spatiaux des sélecteurs de cours d'eau uniquement en réponse à des usages Web identifiés ; ne pas restreindre arbitrairement la liste ni inventer de rattachement.
- Vérifier les réserves de qualification des services avancés et de l'assistant IA, notamment les accès réels aux fournisseurs et l'absence de données personnelles dans les projections, appels sortants, caches et journaux. Préserver les contrats documentés dans [GEMAPI-SERVICES.md](docs/GEMAPI-SERVICES.md) et AGENTS.md. Réintégrer seulement les écarts réellement ouverts dans les missions concernées.

## 10. IMPORT-01, RECETTE-02 et livraison

### IMPORT-01 — Importation SIG et initialisation du patrimoine

Orientation proposée lors de la recette du 11 décembre 2026, à préciser dans ERGONOMIE-01 puis à mettre en œuvre sur le modèle stabilisé : remplacer la modale Territoire (Carte → Outils) par un outil exclusivement consacré à l'import des données. La recherche (loupe du bandeau) prend en charge la recherche et la localisation des objets ; la légende gère la visibilité et l'opacité des contours ; la loupe possède déjà un filtre communal. Vérifier la parité fonctionnelle du filtre communal avant de retirer son doublon de la modale Territoire. Ne pas supprimer l'accès aux fonctions utiles ni anticiper une réorganisation non validée.

Étendre progressivement l'import existant des communes, contour administratif et bassin hydrographique aux cours d'eau, systèmes d'endiguement, digues, tronçons virtuels, AH, sections/ouvrages/stockages AH et sites terrestres. Étudier ensuite les sept familles secondaires (parties physiques, structures, ouvrages particuliers/hydrauliques, équipements de mesure, cheminements, végétation). Les prestations, observations, désordres et médias ne font pas partie du premier périmètre.

Format privilégié : GeoPackage (GPKG), sans dépendance QGIS. Sélection explicite de la table cible, inventaire et choix de la couche source, correspondance configurable entre colonnes source et champs métier cibles, prévisualisation, validation préalable puis confirmation. Proposer les correspondances évidentes sans les appliquer silencieusement ; distinguer champs obligatoires, facultatifs, référentiels, FK patrimoniales, identifiants, valeurs par défaut et champs calculés ou techniques non éditables. Vérifier types, valeurs, géométries, SCR et reprojection vers le SCR de l'instance. Les SE et AH sont des objets sans géométrie propre dans PostgreSQL ; ne pas leur en ajouter pour faciliter l'import. Les tronçons virtuels sont définis par leur digue et leurs bornes métriques, et non par une géométrie indépendante ; la reprise éventuelle de lignes source exige une règle de projection/contrôle explicite à valider.

Proposer un import par famille, dans l'ordre des dépendances, avec choix ou résolution explicite du parent (UUID ou clé métier non ambiguë, ou parent commun si approprié). Ne pas inventer de rattachement spatial ou textuel, ne pas autoriser les descendants autonomes. Distinguer création de nouveaux objets, mise à jour par identité stable et remplacement ; les modes de mise à jour/remplacement du patrimoine restent à arbitrer. Ne jamais effacer les objets existants, leurs descendants ou leur historique implicitement. Conserver les modalités territoriales existantes, notamment le rapprochement des communes par INSEE et les protections du remplacement, tant que leur évolution n'est pas validée.

Réutiliser le lecteur GDAL/OGR et les contrôles d'import territorial existants lorsque pertinents. Concevoir une prévalidation sans écriture (effectifs, erreurs par ligne, doublons, parents et géométries incompatibles), puis un import transactionnel sous les droits SQL de l'utilisateur, avec contrôle de concurrence et bilan explicite. Préserver la destination/schéma configurés, les contraintes métier, les révisions et invalidations de lecture, la sécurité des fichiers et les limites de ressources. Ne pas réintroduire le migrateur historique ou une administration multibase. La migration institutionnelle, les correspondances ambiguës, les rattachements manquants et les chemins historiques sont traités explicitement hors du scénario de démonstration ; pas de données professionnelles dans ce dépôt public. L'ergonomie exacte, les règles de mise à jour et l'ordre fin des lots restent à arbitrer.

RECETTE-02 : installer un modèle neuf isolé et vérifier la carte, les fiches, la filiation, les statistiques et leurs Vues, rapports (PDF témoins, pagination et fonds réels), exports CSV/GPKG, services externes configurés, GPS et édition géométrique. Qualifier la PWA sur téléphone physique en environnement accessible et sécurisé (origine appropriée, permissions GPS, dossier terrain, photos, hors ligne, reprise, conflits, révision, redémarrage et changement de modèle). Tester comptes/profils, révocation, multiutilisateur et PostgreSQL réellement distant. Ne pas annoncer une validation des usages réels sur la seule base de fixtures.

### IA-02 — Assistant IA : reconnaissance vocale et saisie métier assistée

Chantier de faible priorité, à engager en fin de feuille de route, après stabilisation du modèle, des formulaires et des parcours de prestations et de surveillance. Ne pas retarder une livraison utile de la webapp pour cette évolution. La qualification de base peut intervenir avant IA-02 si ce lot est différé.

Étudier les progrès fonctionnels de l'agent IA de gemapi-qgis à sa révision qualifiée au moment du chantier, puis reprendre les apports pertinents pour gemapi-app :
- reconnaissance vocale et transcription des consignes métier ;
- préparation et saisie assistée d'une prestation ;
- préparation et saisie assistée d'un désordre.

Évaluer les usages sur ordinateur et en PWA de terrain. Ne pas transposer les mécanismes propres à PyQGIS, Qt, SQLite, SpatiaLite ou QField. Réutiliser l'assistant existant, les formulaires et API métier de gemapi-app, le modèle PostgreSQL alors en vigueur et ses contrôles de droits. La consultation IA existante conserve son contrat de lecture seule ; toute nouvelle capacité d'écriture exige une frontière explicite, distincte, contrôlée côté serveur. Prévoir une proposition de saisie modifiable et une confirmation explicite avant écriture ; ne pas inventer de rattachement, de géométrie ou de valeur métier manquante. Respecter les transactions, révisions et reçus idempotents, l'identité PostgreSQL individuelle et les règles de confidentialité. Le fournisseur de transcription, les modalités d'accès au microphone, le traitement des données vocales et le comportement hors connexion restent à étudier et valider.

Critères de clôture à préciser lors du cadrage : transcription exploitable, préparation des deux types de saisie, contrôle des champs et rattachements, confirmation/annulation, respect des permissions et absence d'écriture inattendue ou de doublon. Qualifier les parcours sur le modèle courant, y compris les refus et erreurs de service. Aucun développement IA engagé par cette inscription.

### Exploitation et méthode

- Développer et qualifier sur `development`, commits et push sur cette branche uniquement. Aucun passage sur `main`, déploiement VPS ou publication sans validation explicite.
- Limiter les builds Docker par Codex lorsque la recette Docker est effectuée manuellement, sans éluder les tests SQL/API/Chromium pertinents. Consigner ce qui est testé, simulé, non testé et les échecs préexistants. Mettre à jour cette feuille de route et les contrats versionnés au fil des travaux ; placer les preuves volumineuses/non publiques dans audits locaux.
- Pour une recette locale neuve : `bash scripts/install-demo.sh --private-cluster`. Pour une installation compatible déjà achevée (marqueur `.gemapi-demo/installed` et .env) : `bash scripts/install-demo.sh --start-local`. Avant de reconstruire, vérifier git, conteneurs, images, fichiers de configuration et état PostgreSQL. Ne pas toucher aux autres projets Docker ou clusters PostgreSQL. Ne pas réinitialiser une ancienne base incompatible en prétendant la migrer. Voir [guide de déploiement](docs/GEMAPI-DEPLOY.md).
- Si nécessaire, récupérer les seuls paramètres externes depuis un ancien .env lors de la préparation d'un clone neuf avec la procédure documentée ; une instance existante exige un report ciblé préservant ses paramètres techniques. Aucun secret dans les rapports ou les conversations.
- Après livraison du modèle sémantique : qualifier la nouvelle installation, puis arbitrer l'ergonomie avant les nouveaux développements de fiches/navigation. Garder les autres décisions ouvertes explicites.

