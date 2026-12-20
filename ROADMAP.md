# gemapi-app — Feuille de route active

**État au 20 décembre 2026 — socle PostgreSQL 909, convergence GEMAPI 922.**

Ce fichier est l'unique feuille de route du dépôt. Il décrit le travail restant, les anomalies ouvertes, les dépendances, les décisions métier utiles aux prochains chantiers et les arbitrages en attente. Il n'est ni un journal de développement, ni un historique exhaustif, ni une collection de rapports de qualification. Les règles permanentes relèvent d'[AGENTS.md](AGENTS.md) et les contrats techniques durables de leur documentation spécialisée.

**Entretien obligatoire.** Appliquer les règles de rétention d'[AGENTS.md](AGENTS.md#conception-et-qualification) au début et à la fin de chaque mission. Vérifier le statut de chaque entrée et distinguer les réalisations des travaux restants.

- **Prévu, en cours, en attente de validation, à arbitrer, différé, suspendu ou réserve ouverte** — conserver tant que le besoin demeure.
- **Clôturé le…** — conserver uniquement un rappel utile, daté de la clôture réelle, pendant **30 jours calendaires maximum**. Retirer le rappel dès qu'il devient inutile ou atteint cette limite.
- **Référence courante** — actualiser les informations de socle et les liens vers les contrats en vigueur lorsque leur contenu évolue.

Retirer les travaux abandonnés et les orientations remplacées. Les réserves encore ouvertes disposent de leurs propres entrées. L'historique Git conserve les décisions et versions antérieures.

## 1. Socle de reprise — référence courante

- La branche `development` installe le modèle PostgreSQL 0.9.9 (909) sur schéma neuf. Le catalogue métier contient 49 tables, 502 colonnes, 137 clés étrangères et sept vues métier.
- [Montagny](https://gemapi.dev) en EPSG:2154 et la [production privée](https://digues-app.fr) en EPSG:3950 exécutent la [distribution REC-12 128c8a9](https://github.com/jln-codes/gemapi-app/actions/runs/49122391007) derrière le [frontal HTTPS commun](docs/GEMAPI-DISTRIBUTION.md#frontal-https-externe). Le modèle 905, les données, les médias et les identités terrain ont été conservés. RECETTE-02 reste à mener sur téléphone physique et en situation multiutilisateur.
- La CI de non-régression s'exécute sur development, la publication GHCR sur main. Ne pas confondre qualification automatisée et recette humaine.
- [AGENTS.md](AGENTS.md) fixe les règles permanentes. [Modèle](model/README.md), [DDL 909](model/schema_v0.9.9.sql), [traçabilité](docs/GEMAPI-TRACABILITE.md), [import SIG](docs/GEMAPI-IMPORT-SIG.md), [déploiement](docs/GEMAPI-DEPLOY.md), [rapports de prestations](docs/GEMAPI-RAPPORTS-PRESTATIONS.md).

### Règles d'architecture — référence courante

gemapi-app est une webapp/PWA autonome sur PostgreSQL/PostGIS et FastAPI (Apache-2.0). gemapi-qgis est un produit indépendant SQLite/SpatiaLite/QGIS. Les deux implémentations partagent un seul modèle métier canonique. Justifier chaque écart par une nécessité technique.

Conserver les géométries natives PostGIS : une colonne `geom`, `geometry` ou `geom_reference` par table spatiale, contraintes de dimension/validité et index adaptés ; aucune division en colonnes points/lignes/polygones motivée par QGIS. Conserver les dix SCR métriques (2154, 3942 à 3950), les mesures générées et les calculs historiques. Ne pas importer les vues QGIS, contextes d'écriture SpatiaLite, schémas physiques ou numérotations SQLite. Les numéros de modèle restent indépendants. Pas de reprise de code GPL sans examen de licence.

L'extension d'accès QGIS/PostgreSQL reste suspendue et masquée : conserver ses sources, générateurs, permissions SQL et mécanismes de distribution, sans la développer, la qualifier ni réactiver son téléchargement pour livrer la webapp. Distinguer de cette extension l'export d'un projet QGIS autonome, à proposer par défaut après qualification du parcours décrit en section 4. Les modalités d'accès aux données du projet exporté restent à qualifier. Pas d'intégration QField/PostgreSQL sans décision spécifique.

Préserver l'authentification individuelle PostgreSQL et les profils Consultation, Prestations, Patrimoine ; schéma et destination définis côté serveur ; sessions, contrôles transactionnels, révisions, reçus idempotents, SSE et conservation des dossiers terrain. Les médias restent des fichiers hors base, servis par des accès autorisés. Aucune rétrocompatibilité ou migration générique des anciens modèles n'est demandée ; la migration des données réelles est un travail externe distinct. Ne jamais effacer les anciens dossiers terrain pour masquer une incompatibilité.

## 2. Ordre de travail

| Chantier | Statut | Travail restant / dépendance |
|---|---|---|
| GEMAPI-PG-06 | Clôturé le 20 décembre 2026 | Qualification intégrée locale sur bases et médias jetables, reconstruction, restauration, parcours transversaux et mesures représentatives réussis. |
| GEMAPI-CANONIQUE-01 | Clôturé le 20 décembre 2026 | Formalisation du modèle métier commun et des différences techniques. Deux écarts démontrés et arbitrés, dont la correction effective relève de GEMAPI-DOMAINES-01. |
| GEMAPI-DOMAINES-01 — Harmonisation des domaines de valeurs | Clôturé côté PostgreSQL le 20 décembre 2026 | Modèle 909 : 38 contraintes calendaires, références photographiques non blanches (Unicode White_Space), domaine UTC de `capture_le` à la microseconde, conservation des données fictives et nouvelle empreinte qualifiées. |
| Concordance des domaines SQLite 922 | Réserve ouverte | Comparer les domaines calendaires, photographiques et d’acquisition géométrique (`capture_le`) dès disponibilité des ressources 922 qualifiées ; coordonner avec [gemapi-qgis](https://github.com/jln-codes/gemapi-qgis/blob/f0132faec0817b66b8c0e4e8113a8985561ac857/ROADMAP.md#2-évolutions-à-examiner) et les constructeurs externes avant RECETTE-02. |
| RECETTE-02 | En cours — préparation et première recette locale 02A ; recette finale après levée de la réserve SQLite 922 et validation de l’utilisateur | Constats de recette locale à traiter ou arbitrer (section 4). RECETTE-02B : PostgreSQL réellement distant et performances opérationnelles ; RECETTE-02C : recette PWA physique et multiutilisateur, dont parcours complet sur une base vierge isolée. Aucun déploiement des instances actives. |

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

Le [contrat canonique GEMAPI 921 complet](https://github.com/jln-codes/gemapi-qgis/blob/439070ad790dd90457e1430de7867b04b1459513/docs/CONTRAT-METIER-CANONIQUE.md) constitue la référence qualifiée de départ du socle 909. Les catalogues 921/908 et les principales règles métier ont été comparés. Les [différences techniques et règles de convergence](model/README.md#contrat-métier-commun-et-différences-techniques) sont formalisées. Les domaines de valeurs arbitrés sont garantis par PostgreSQL 909. Il reste à comparer les ressources SQLite 922 qualifiées pour lever la réserve de concordance avant RECETTE-02. Les [règles canoniques de domaines validées](https://github.com/jln-codes/gemapi-qgis/blob/f0132faec0817b66b8c0e4e8113a8985561ac857/docs/CONTRAT-METIER-CANONIQUE.md#domaines-de-valeurs) complètent ce contrat ; elles sont implémentées et qualifiées dans PostgreSQL 909. La [validation](docs/GEMAPI-TRACABILITE.md) est proposée à la création au bureau. Les fiches issues de collecte terrain, de reprise ou de reclassement restent à vérifier. La synchronisation ne valide rien. Le contexte est indépendant du terminal et du réseau.

- **Prévu — arrondi des longueurs et repères métriques.** Harmoniser avec GEMAPI-QGIS l'affichage à l'unité près, sans décimales, des longueurs des digues et tronçons, bornes métriques de début et de fin et autres longueurs métier exprimées en mètres dans Base, Carte, PWA, Vues et PDF. L'arrondi au mètre le plus proche concerne uniquement la présentation ; préserver intégralement la précision des géométries, mesures calculées et bornes stockées, notamment dans les calculs et exports de données. Aucun changement de modèle.
- **À arbitrer — dates de suivi des tronçons (validation explicite obligatoire).** Réexaminer avec GEMAPI-QGIS la pertinence de `date_debut` et `date_fin`. Les tronçons sont des subdivisions analytiques continues et interdépendantes d'une digue ; leur archivage individuel ne permet pas de modifier valablement le découpage. Étudier la suppression des deux champs et ses impacts sur les données, rapports, formulaires, échanges terrain et modèles SQLite/PostgreSQL, en préservant UUID, désignations, bornes, segmentation, révisions et traçabilité, sans introduire d'historisation des découpages. Redemander explicitement la validation de l'utilisateur avant toute suppression de champ ou de donnée. Conserver les champs et leur comportement actuel.

- **Intégrations différées après stabilisation Web/PWA.** Kraaft en lecture seule et qualification métier, adaptateur IA OpenAI, Mistral et DeepSeek, IA-02, Pl@ntNet, Seek et iNaturalist, import photographique en masse non prioritaire, GEMAPI-SERVICES-01. Réexamen de l'extension QGIS/PostgreSQL suspendu jusqu’à arbitrage ; l'export de projet QGIS est traité séparément ci-dessous. Aucun de ces sujets ne conditionne la convergence.

### Ergonomie, restitution et cartographie — constats de RECETTE-02A

Les constats du premier tour de recette locale du 20 décembre 2026 sont des travaux à traiter, non des corrections livrées. Réexaminer les acquis de GEMAPI-QGIS dans sa révision qualifiée au moment de chaque chantier (notamment les parcours de mission terrain 16 et les rapports), sans transposer ses contraintes physiques ni reproduire mécaniquement ses interfaces. Conserver le modèle 909 et ses invariants ; demander un arbitrage si une évolution métier apparaît nécessaire.

| Réf. | Sujet | Statut | Travail restant / critères |
|---|---|---|---|
| RECETTE-02A-01 | Contexte de saisie automatique | Prévu — décision validée | Retirer le sélecteur Bureau/Collecte terrain de tous les formulaires. WebApp = bureau, PWA = collecte terrain, y compris PWA connectée ; aucune sélection manuelle du contexte. Préserver la politique de validation, les imports/reprises et les protections du serveur. |
| RECETTE-02A-02 | Création des tronçons par carte | Prévu — décision validée | En plus de la saisie métrique, sélectionner la borne de début sur la carte, accrocher à l'axe de la digue choisie, calculer la borne depuis le tracé et prévisualiser le tronçon résultant. Réutiliser le bornage existant ; préserver précision, découpage continu, bornes de fin dérivées et protections transactionnelles. |
| RECETTE-02A-03 | Géométrie des désordres | Prévu — décision validée | Regrouper Dessiner et Effacer la géométrie propre dans une rubrique cohérente, avec style homogène et effacement indisponible sans dessin. Expliquer sobrement l'héritage effectif du patrimoine en l'absence de dessin et l'indépendance du dessin propre lorsqu'il existe. Pas de bandeau décoratif imposé. Examiner la cohérence des formulaires analogues. |
| RECETTE-02A-04 | Préparation hors connexion | À préciser | Simplifier la sélection par ensembles patrimoniaux (systèmes d'endiguement, aménagements hydrauliques), inclure automatiquement leurs descendants ; examiner les milieux naturels et la préparation d'un dossier vierge. Comparer les parcours du constructeur QField après qualification du format 16 ; conserver périmètres, dépendances hors sélection, permissions et réconciliation. |
| RECETTE-02A-05 | Hydrographie | À arbitrer | Distinguer la couche de contexte cartographique, toujours visible par défaut, des cours d'eau effectivement suivis affichés dans le panneau patrimonial. Éviter les longues listes de centaines de cours d'eau ; examiner un affichage par défaut limité aux cours d'eau faisant l'objet d'enregistrements métier, sans faire disparaître les autres de la carte ni empêcher recherche et sélection. Vérifier la limitation actuelle à dix entrées, préciser les critères de suivi, les filtres spatiaux et la sélection hors connexion. Conserver les rattachements canoniques, notamment celui des prestations aux cours d'eau génériques ; ne pas inventer de relation. |
| RECETTE-02A-06 | Accès aux rapports | Prévu — à traiter | Examiner et supprimer les doublons injustifiés entre Catalogue des désordres depuis Carte et rapports Prestations/Désordres depuis Base ; privilégier un moteur et un parcours communs, avec accès contextuel si utile. Ne supprimer aucune capacité métier ; arbitrer l'emplacement définitif avec le point 07. |
| RECETTE-02A-07 | Organisation Base, Carte et PWA | À arbitrer — chantier ultérieur | Réexaminer globalement les onglets, menus et fonctions selon les usages de gestion, cartographie et collecte ; supprimer les doublons injustifiés sans dégrader les parcours métier. Ne pas anticiper une refonte avant les retours de recette PWA. |
| RECETTE-02A-08 | Onglets redondants | Prévu — anomalie à corriger | Réutiliser/réactiver l'onglet Carte ou Base existant lorsque l'ouverture dans un nouvel onglet est activée ; n'ouvrir un onglet que s'il manque. Préserver la navigation dans le même onglet lorsque l'option est désactivée. |
| RECETTE-02A-09 | Paramètres et communication interpages | À arbitrer avec le point 07 | Réexaminer les options d'ouverture d'onglet, de synchronisation des patrimoines et de la fiche consultée, leur pertinence et leurs valeurs par défaut ; distinguer si nécessaire préférences de fiche et visibilité entre cartes. Mesurer les relectures répétées entre édition-validee et SSE avant simplification ; conserver protections de session et reprise terrain. |
| RECETTE-02A-10 | Rapports Prestations/Désordres | À examiner | Comparer les rapports synthétiques (écart ergonomique constaté) et vérifier les fiches détaillées (encore non examinées) avec les rapports de GEMAPI-QGIS ; harmoniser structure, tableaux, présentation cartographique et photographique, titres, pagination et identité documentaire, tout en préservant les particularités métier. |

### Projets QGIS et cartographie — à cadrer après la recette

- **Prévu — export de projet QGIS autonome.** Proposer par défaut un export de projet QGIS utilisable sans l'extension d'accès PostgreSQL de GEMAPI-App, qui reste masquée et suspendue. Le projet doit permettre les traitements SIG et la production de cartes complémentaires. Examiner la génération des mises en page natives de QGIS à partir des acquis de GEMAPI-QGIS, notamment la cartographie automatique des SE, AH, milieux naturels et cartes territoriales. Qualifier les données, styles, sources et modalités d'accès (export de données ou accès direct autorisé, à arbitrer) ; ne jamais exporter de secret ni contourner les permissions. Ne pas réactiver le kit de l'extension.
- **À examiner — édition et impression de cartes dans GEMAPI-App.** Vérifier les fonctionnalités de création/édition/impression cartographique présentes dans Digues-App, identifier ce qui manque réellement dans le socle actuel puis proposer la restauration des capacités utiles. Examiner la faisabilité de cartes automatiques natives simples, inspirées des mises en page QGIS courantes (ensemble territorial, SE, AH et milieux naturels selon le besoin ; titre, légende, échelle et nord). Privilégier les fonctions cartographiques et le renderer existants, sans reproduire QGIS ni imposer un éditeur complexe. Les choix de formats, périmètres, personnalisation et impression restent à arbitrer. Aucun développement ni copie de code non qualifiée par cette inscription.

### Autres arbitrages

- **À arbitrer — export CSV.** Statuer sur le maintien à long terme de l’export CSV des [Vues relationnelles](webapp/README.md#vues-relationnelles). Conserver le CSV et le GeoPackage dans l’intervalle.
- **Différé — parent patrimonial commun à l’import SIG.** Prévoir un sélecteur dédié permettant d’attribuer à un lot un parent patrimonial commun lorsque la couche source ne fournit pas son rattachement. Proposer uniquement des parents existants et compatibles, respecter la filiation et conserver la prévalidation suivie d’une confirmation explicite. Ce sélecteur est spécifique aux rattachements patrimoniaux.
- **À arbitrer — autres modes d’import SIG.** Examiner les modes de mise à jour ou de remplacement du patrimoine et la conversion de lignes source en bornes de tronçons virtuels.

### Autres sujets à examiner

- **Différé — logo institutionnel.** Étudier un logo propre à une installation de production, stocké hors Git. Le logo fictif reste le défaut. À examiner dans le chantier de configuration pertinent après arbitrage.
- **Réserve ouverte — services avancés et assistant IA.** Vérifier les accès réels aux fournisseurs et l'absence de données personnelles dans les projections, appels sortants, caches et journaux lors des missions concernées. Préserver les contrats documentés dans [GEMAPI-SERVICES.md](docs/GEMAPI-SERVICES.md) et AGENTS.md.

## 5. RECETTE-02 et livraison — recette locale commencée

Les reprises historiques institutionnelles relèvent d’une opération administrative externe. RECETTE-02 doit également éprouver l’import de création sur un volume représentatif de l’instance cible.

- **RECETTE-02A — en cours.** Instance locale isolée 909 prête, premier tour humain de Base/Carte effectué ; constats en section 4. Cette phase ne valide pas les usages terrain sur smartphone ni la qualification finale.
- **RECETTE-02B — prévu.** Après concordance SQLite 922 et validation de l'utilisateur, préparer les environnements de recette isolés sur VPS et comparer les mêmes images localement et avec PostgreSQL distant. Réutiliser exactement les images Docker candidates retenues après correction (identifiants immuables et contrôle des empreintes ; transfert des images sans reconstruction ni publication si possible). Ne pas intervenir sur les deux installations actives.
- **RECETTE-02C — prévu.** Réaliser sur smartphone physique, dans un environnement de recette HTTPS, un parcours métier complet depuis une base vierge de données métier avec référentiels, en créant les patrimoines et les objets un par un ; compléter par Montagny pour les parcours existants et la volumétrie. Tester les échanges hors ligne, les photos, le retour terrain et la multiutilisation. La base vierge est un scénario de recette, pas un mécanisme de création de base dans l'application.

RECETTE-02 inclut la [réinstallation manuelle de la démonstration Docker isolée](demo/README.md#recette-humaine-de-linstallateur-sur-un-poste-distinct) et la vérification des albums de prestations et d’observations. Sur un modèle neuf isolé, vérifier la carte, le retour vers Base, les fiches, la filiation, les transferts, l’indépendance des périmètres, les statistiques et leurs Vues, rapports (PDF témoins, pagination et fonds réels), exports CSV/GPKG, services externes configurés, GPS et édition géométrique. Qualifier la PWA sur téléphone physique en environnement accessible et sécurisé (origine appropriée, permissions GPS, dossier terrain, photos, hors ligne, reprise, conflits, révision, redémarrage et changement de modèle). Tester comptes/profils, révocation, multiutilisateur et PostgreSQL réellement distant. Rejouer les parcours intégrés en configuration locale et distante sur bases jetables avec les mêmes images applicatives, en vérifier les empreintes, mesurer les performances en conditions opérationnelles et les effets de la latence réseau. Examiner en particulier la planification des statistiques patrimoniales et le coût cumulé des contrôles d’identité, de droits et de versions lors de la préparation paginée des dossiers terrain. Ces contrôles et la validation humaine constituent des prérequis au déploiement. Ne pas annoncer une validation des usages réels sur la seule base de fixtures.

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
