# gemapi-app — Feuille de route active

**État au 20 décembre 2026 — socle PostgreSQL 907, contrat métier GEMAPI 920.**

Ce fichier est l'unique feuille de route du dépôt. Il décrit le travail restant, les anomalies ouvertes, les dépendances, les décisions métier utiles aux prochains chantiers et les arbitrages en attente. Il n'est ni un journal de développement, ni un historique exhaustif, ni une collection de rapports de qualification. Les règles permanentes relèvent d'[AGENTS.md](AGENTS.md) et les contrats techniques durables de leur documentation spécialisée.

**Entretien obligatoire.** Appliquer les règles de rétention d'[AGENTS.md](AGENTS.md#conception-et-qualification) au début et à la fin de chaque mission. Vérifier le statut de chaque entrée et distinguer les réalisations des travaux restants.

- **Prévu, en cours, en attente de validation, à arbitrer, différé, suspendu ou réserve ouverte** — conserver tant que le besoin demeure.
- **Clôturé le…** — conserver uniquement un rappel utile, daté de la clôture réelle, pendant **30 jours calendaires maximum**. Retirer le rappel dès qu'il devient inutile ou atteint cette limite.
- **Référence courante** — actualiser les informations de socle et les liens vers les contrats en vigueur lorsque leur contenu évolue.

Retirer les travaux abandonnés et les orientations remplacées. Les réserves encore ouvertes disposent de leurs propres entrées. L'historique Git conserve les décisions et versions antérieures.

## 1. Socle de reprise — référence courante

- La branche `development` installe le modèle PostgreSQL 0.9.7 (907) sur schéma neuf. Le catalogue métier contient 49 tables, 500 colonnes, 137 clés étrangères et quatre vues métier.
- [Montagny](https://gemapi.dev) en EPSG:2154 et la [production privée](https://digues-app.fr) en EPSG:3950 exécutent la [distribution REC-12 128c8a9](https://github.com/jln-codes/gemapi-app/actions/runs/49122391007) derrière le [frontal HTTPS commun](docs/GEMAPI-DISTRIBUTION.md#frontal-https-externe). Le modèle 905, les données, les médias et les identités terrain ont été conservés. RECETTE-02 reste à mener sur téléphone physique et en situation multiutilisateur.
- La CI de non-régression s'exécute sur development, la publication GHCR sur main. Ne pas confondre qualification automatisée et recette humaine.
- [AGENTS.md](AGENTS.md) fixe les règles permanentes. [Modèle](model/README.md), [DDL 907](model/schema_v0.9.7.sql), [traçabilité](docs/GEMAPI-TRACABILITE.md), [import SIG](docs/GEMAPI-IMPORT-SIG.md), [déploiement](docs/GEMAPI-DEPLOY.md), [rapports de prestations](docs/GEMAPI-RAPPORTS-PRESTATIONS.md).

### Règles d'architecture — référence courante

gemapi-app est une webapp/PWA autonome sur PostgreSQL/PostGIS et FastAPI (Apache-2.0). gemapi-qgis est un produit indépendant SQLite/SpatiaLite/QGIS. Les deux implémentations partagent un seul modèle métier canonique. Justifier chaque écart par une nécessité technique.

Conserver les géométries natives PostGIS : une colonne `geom`, `geometry` ou `geom_reference` par table spatiale, contraintes de dimension/validité et index adaptés ; aucune division en colonnes points/lignes/polygones motivée par QGIS. Conserver les dix SCR métriques (2154, 3942 à 3950), les mesures générées et les calculs historiques. Ne pas importer les vues QGIS, contextes d'écriture SpatiaLite, schémas physiques ou numérotations SQLite. Les numéros de modèle restent indépendants. Pas de reprise de code GPL sans examen de licence.

La filière QGIS PostgreSQL est suspendue : conserver sources, QGZ, générateurs, permissions SQL et mécanismes de distribution. Ne pas développer/qualifier ce kit pour livrer la webapp ; documenter les incompatibilités éventuelles, maintenir son téléchargement désactivé. Pas d'intégration QField/PostgreSQL sans décision spécifique.

Préserver l'authentification individuelle PostgreSQL et les profils Consultation, Prestations, Patrimoine ; schéma et destination définis côté serveur ; sessions, contrôles transactionnels, révisions, reçus idempotents, SSE et conservation des dossiers terrain. Les médias restent des fichiers hors base, servis par des accès autorisés. Aucune rétrocompatibilité ou migration générique des anciens modèles n'est demandée ; la migration des données réelles est un travail externe distinct. Ne jamais effacer les anciens dossiers terrain pour masquer une incompatibilité.

## 2. Ordre de travail

| Chantier | Statut | Travail restant / dépendance |
|---|---|---|
| GEMAPI-PG-03 | Clôturé le 19 décembre 2026 | [Interfaces Base et Carte](docs/GEMAPI-MUTATIONS.md) raccordées aux commandes 906, captures mixtes et acquisitions photographiques par filiation. |
| GEMAPI-PG-920 | Clôturé le 20 décembre 2026 | Modèle 907 et Montagny comparés au contrat 920 qualifié. Chronologie concurrente, observations localisées, dates civiles locales et reclassements qualifiés sous SQL, API, Base, Carte et PWA. |
| GEMAPI-PG-04 | Clôturé le 20 décembre 2026 | Vues, statistiques, rapports et exports alignés sur le contrat 920. Associations explicites, agrégations UUID, mesures historiques et restitutions géométriques qualifiées. |
| GEMAPI-PG-05 | Prévu après validation de PG-04 | PWA, concurrence et réconciliation terrain. |
| GEMAPI-PG-06 | Prévu après PG-05 | Qualification intégrée des parcours. |
| GEMAPI-CANONIQUE-01 | Prévu après PG-06 | Formaliser le modèle métier commun et les différences techniques justifiées après qualification des deux implémentations. |
| RECETTE-02 | Prévu après GEMAPI-CANONIQUE-01 | Recette opérationnelle, PWA physique et multiutilisateur. |

Les réserves environnementales et cartographiques entrent dans la recette de l’instance cible.

## 3. Réserves environnementales et techniques

| ID | Statut | Acquis et constats utiles | Travail restant |
|---|---|---|---|
| REC-02 | Réserve ouverte | Épuré et BD ORTHO affichés sur le VPS 905. Épuré a encore atteint 60 s à froid au zoom 14. Deux registres avec orthophotos ont produit le repli signalé au premier essai, puis le fond réel à la reprise. | Vérifier la constance des fonds sur les emprises de RECETTE-02. |
| REC-08 | Réserve ouverte | Le VPS 905 a renvoyé les mesures Hub’Eau, les cumuls Infoclimat et les grilles AROME et ARPEGE. Une première demande de pluie et de météo a dépassé 105 s pendant une interruption de résolution sur le poste. | Vérifier la latence d’amorçage et la reprise des acquisitions lors de RECETTE-02. |
| REC-11 | Réserve ouverte | Correctif déployé le 13 décembre 2026 et vérifié sur les deux domaines avec Chromium. [Contrat de session](docs/GEMAPI-AUTH.md) | Validation de la relance de la PWA sur smartphone physique lors de RECETTE-02. |
| REC-12 | Réserve ouverte jusqu’à la recette opérationnelle terrain | Correctif déployé sur les deux instances. [Carte hors connexion](docs/GEMAPI-TERRAIN.md) intègre préparation groupée, estimation et plafond par album, brouillons, actualisation SSE, reprise automatique et récupération des anciens dossiers. | Examen du bilan et validation humaine sur smartphone avant clôture. Vérifier la réouverture de la PWA, les interruptions de saisie GPS et de transfert, la pression de stockage, les conflits et le rapprochement des originaux. |

**TOPAGE — à arbitrer.** Une réutilisation éventuelle du réseau suppose de versionner le territoire, la source, les qualifications hydrauliques locales et les références de stations. L’acquisition et l’affichage Hub’Eau utilisent leur parcours indépendant.

## 4. Autres sujets ouverts à vérifier

### Convergence — référence courante

Le [contrat canonique GEMAPI 920 complet](https://github.com/jln-codes/gemapi-qgis/blob/cd44a96474c2e07e16fab180d0e45acfdbb1048b/docs/CONTRAT-METIER-CANONIQUE.md) est la référence de convergence, qualifiée côté SQLite le 20 décembre 2026. La [validation](docs/GEMAPI-TRACABILITE.md) est proposée à la création au bureau. Les fiches issues de collecte terrain, de reprise ou de reclassement restent à vérifier. La synchronisation ne valide rien. Le contexte est indépendant du terminal et du réseau.

- **PG-05 — prévu.** Qualifier le rejeu des originaux PWA vers l’arborescence Web par filiation et UUID, les interruptions et la conservation des références lors des transferts et reclassements.
- **PG-05 — prévu.** Rapprocher la projection et les révisions des collections de liens et des découpages. Vérifier les dépendances initiales et proposées au retour terrain, confirmer explicitement le changement de famille admissible et préserver les intentions ambiguës et les originaux.
- **Prévu — longueur calculée des digues (prochaine évolution de schéma autorisée).** Harmoniser avec GEMAPI-QGIS l'ajout à `digues` de `longueur_m`, calculée automatiquement en mètres à partir de la géométrie de référence, non des tronçons, non éditable et actualisée à chaque modification du tracé. Prendre pour référence le champ généré d'`ah_sections`, qualifier les dix SCR métriques et restituer la mesure dans les fiches, Vues et rapports. Ne pas modifier le modèle 907 avant autorisation.
- **Prévu — arrondi des longueurs et repères métriques.** Harmoniser avec GEMAPI-QGIS l'affichage à l'unité près, sans décimales, des longueurs des digues et tronçons, bornes métriques de début et de fin et autres longueurs métier exprimées en mètres dans Base, Carte, PWA, Vues et PDF. L'arrondi au mètre le plus proche concerne uniquement la présentation ; préserver intégralement la précision des géométries, mesures calculées et bornes stockées, notamment dans les calculs et exports de données. Aucun changement de modèle.
- **À arbitrer — politique géométrique des désordres, observations et prestations (priorité de conception, décision différée).** Auditer conjointement les trois objets : le contrat 920 impose un dessin propre aux désordres, permet l'héritage dynamique des observations sans dessin propre et conserve une capture historique pour les prestations d'origine patrimoniale ou associative. Comparer héritage dynamique (préférence exprimée, non validée), capture figée et différences justifiées métier. Une géométrie propre reste indépendante du parent ; distinguer explicitement localisation dessinée, héritée et capturée, et rendre leurs conséquences compréhensibles à la création et à la consultation. Évaluer les impacts sur emprises et mesures historiques des prestations, observations de désordres, filiation, reclassements, rapports, concurrence, échanges terrain et migrations. Arbitrer un contrat commun SQLite/PostgreSQL avec GEMAPI-QGIS avant toute évolution. Préserver le modèle 907 et toutes les captures historiques dans l'intervalle.
- **À arbitrer — dates de suivi des tronçons (validation explicite obligatoire).** Réexaminer avec GEMAPI-QGIS la pertinence de `date_debut` et `date_fin`. Les tronçons sont des subdivisions analytiques continues et interdépendantes d'une digue ; leur archivage individuel ne permet pas de modifier valablement le découpage. Étudier la suppression des deux champs et ses impacts sur les données, rapports, formulaires, échanges terrain et modèles SQLite/PostgreSQL, en préservant UUID, désignations, bornes, segmentation, révisions et traçabilité, sans introduire d'historisation des découpages. Redemander explicitement la validation de l'utilisateur avant toute suppression de champ ou de donnée. Conserver les champs et leur comportement actuel.

Ces quatre sujets sont coordonnés avec la [ROADMAP de GEMAPI-QGIS](https://github.com/jln-codes/gemapi-qgis/blob/development/ROADMAP.md). Leur inscription n'engage aucun développement, ne rouvre pas PG-04 et ne modifie ni le modèle 907 ni l'ordre de qualification en cours.
- **Intégrations différées après stabilisation Web/PWA.** Kraaft en lecture seule et qualification métier, adaptateur IA OpenAI, Mistral et DeepSeek, IA-02, Pl@ntNet, Seek et iNaturalist, import photographique en masse non prioritaire, GEMAPI-SERVICES-01. Réexamen de QGIS/PostgreSQL suspendu jusqu’à arbitrage. Aucun de ces sujets ne conditionne la convergence.

### Autres arbitrages

- **À arbitrer — export CSV.** Statuer sur le maintien à long terme de l’export CSV des [Vues relationnelles](webapp/README.md#vues-relationnelles). Conserver le CSV et le GeoPackage dans l’intervalle.
- **Différé — parent patrimonial commun à l’import SIG.** Prévoir un sélecteur dédié permettant d’attribuer à un lot un parent patrimonial commun lorsque la couche source ne fournit pas son rattachement. Proposer uniquement des parents existants et compatibles, respecter la filiation et conserver la prévalidation suivie d’une confirmation explicite. Ce sélecteur est spécifique aux rattachements patrimoniaux.
- **À arbitrer — autres modes d’import SIG.** Examiner les modes de mise à jour ou de remplacement du patrimoine et la conversion de lignes source en bornes de tronçons virtuels.

### Autres sujets à examiner

- **À arbitrer — communication interpages.** Soumettre au responsable la dissociation des préférences de fiche et de visibilité entre cartes. Mesurer les relectures répétées entre `edition-validee` et SSE avant toute simplification. Conserver les protections de session et la reprise du dossier terrain.
- **Différé — logo institutionnel.** Étudier un logo propre à une installation de production, stocké hors Git. Le logo fictif reste le défaut. À examiner dans le chantier de configuration pertinent après arbitrage.
- **Différé — sélecteurs de cours d'eau.** Étudier les filtres spatiaux uniquement en réponse à des usages Web identifiés. Ne pas restreindre arbitrairement la liste ni inventer de rattachement.
- **Réserve ouverte — services avancés et assistant IA.** Vérifier les accès réels aux fournisseurs et l'absence de données personnelles dans les projections, appels sortants, caches et journaux lors des missions concernées. Préserver les contrats documentés dans [GEMAPI-SERVICES.md](docs/GEMAPI-SERVICES.md) et AGENTS.md.

## 5. RECETTE-02 et livraison — prévu

Les reprises historiques institutionnelles relèvent d’une opération administrative externe. RECETTE-02 doit également éprouver l’import de création sur un volume représentatif de l’instance cible.

RECETTE-02 inclut la [réinstallation manuelle de la démonstration Docker isolée](demo/README.md#recette-humaine-de-linstallateur-sur-un-poste-distinct) et la vérification des albums de prestations et d’observations. Sur un modèle neuf isolé, vérifier la carte, le retour vers Base, les fiches, la filiation, les transferts, l’indépendance des périmètres, les statistiques et leurs Vues, rapports (PDF témoins, pagination et fonds réels), exports CSV/GPKG, services externes configurés, GPS et édition géométrique. Qualifier la PWA sur téléphone physique en environnement accessible et sécurisé (origine appropriée, permissions GPS, dossier terrain, photos, hors ligne, reprise, conflits, révision, redémarrage et changement de modèle). Tester comptes/profils, révocation, multiutilisateur et PostgreSQL réellement distant. Ne pas annoncer une validation des usages réels sur la seule base de fixtures.

### IA-02 — différé — reconnaissance vocale et saisie métier assistée

Chantier de faible priorité, à engager en fin de feuille de route, après stabilisation du modèle, des formulaires et des parcours de prestations et de surveillance. Ne pas retarder une livraison utile de la webapp pour cette évolution. La qualification de base peut intervenir avant IA-02 si ce lot est différé.

Étudier les progrès fonctionnels de l'agent IA de gemapi-qgis à sa révision qualifiée au moment du chantier, puis reprendre les apports pertinents pour gemapi-app :
- reconnaissance vocale et transcription des consignes métier ;
- préparation et saisie assistée d'une prestation ;
- préparation et saisie assistée d'un désordre.

Évaluer les usages sur ordinateur et en PWA de terrain. Ne pas transposer les mécanismes propres à PyQGIS, Qt, SQLite, SpatiaLite ou QField. Réutiliser l'assistant existant, les formulaires et API métier de gemapi-app, le modèle PostgreSQL alors en vigueur et ses contrôles de droits. La consultation IA existante conserve son contrat de lecture seule ; toute nouvelle capacité d'écriture exige une frontière explicite, distincte, contrôlée côté serveur. Prévoir une proposition de saisie modifiable et une confirmation explicite avant écriture ; ne pas inventer de rattachement, de géométrie ou de valeur métier manquante. Respecter les transactions, révisions et reçus idempotents, l'identité PostgreSQL individuelle et les règles de confidentialité. Le fournisseur de transcription, les modalités d'accès au microphone, le traitement des données vocales et le comportement hors connexion restent à étudier et valider.

Critères de clôture à préciser lors du cadrage : transcription exploitable, préparation des deux types de saisie, contrôle des champs et rattachements, confirmation/annulation, respect des permissions et absence d'écriture inattendue ou de doublon. Qualifier les parcours sur le modèle courant, y compris les refus et erreurs de service. Aucun développement IA engagé par cette inscription.

### Exploitation et méthode — référence courante

- Développer et qualifier sur `development`, commits et push sur cette branche uniquement. Aucun passage sur `main`, déploiement VPS ou publication sans validation explicite.
- Limiter les builds Docker par Codex lorsque la recette Docker est effectuée manuellement, sans éluder les tests SQL/API/Chromium pertinents. Consigner ce qui est testé, simulé, non testé et les échecs préexistants. Mettre à jour cette feuille de route et les contrats versionnés au fil des travaux ; placer les preuves volumineuses/non publiques dans audits locaux.
- Pour une recette locale neuve : `bash scripts/install-demo.sh --private-cluster`. Pour une installation compatible déjà achevée (marqueur `.gemapi-demo/installed` et .env) : `bash scripts/install-demo.sh --start-local`. Avant de reconstruire, vérifier git, conteneurs, images, fichiers de configuration et état PostgreSQL. Ne pas toucher aux autres projets Docker ou clusters PostgreSQL. Ne pas réinitialiser une ancienne base incompatible en prétendant la migrer. Voir [guide de déploiement](docs/GEMAPI-DEPLOY.md).
- Si nécessaire, récupérer les seuls paramètres externes depuis un ancien .env lors de la préparation d'un clone neuf avec la procédure documentée ; une instance existante exige un report ciblé préservant ses paramètres techniques. Aucun secret dans les rapports ou les conversations.
