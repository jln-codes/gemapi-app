# gemapi-app — Feuille de route active

**État au 18 décembre 2026 — socle PostgreSQL 905.**

Ce fichier est l'unique feuille de route du dépôt. Il décrit le travail restant, les anomalies ouvertes, les dépendances, les décisions métier utiles aux prochains chantiers et les arbitrages en attente. Il n'est ni un journal de développement, ni un historique exhaustif, ni une collection de rapports de qualification. Les règles permanentes relèvent d'[AGENTS.md](AGENTS.md) et les contrats techniques durables de leur documentation spécialisée.

**Entretien obligatoire.** Au début et à la fin de chaque mission, relire et actualiser cette feuille de route. Lorsqu'un chantier est terminé, retirer son descriptif devenu inutile. Si un bref rappel est nécessaire aux travaux suivants, conserver uniquement son intitulé, la date de clôture et éventuellement la référence du commit ou du contrat pérenne, pendant **30 jours calendaires maximum après sa clôture**. Supprimer ce rappel plus tôt dès que son contexte n'est plus utile ; à chaque entretien, retirer toute entrée dont la rétention a expiré. Ne jamais reporter artificiellement la date de clôture. Les anomalies, réserves et travaux réellement restants sont des entrées ouvertes autonomes, non soumises à cette purge tant qu'ils ne sont pas résolus ou explicitement abandonnés. Ne conserver ni chantiers annulés ni anciennes orientations remplacées comme entrées actives. Les décisions encore applicables doivent être intégrées aux contrats ou au chantier ouvert concerné, et non prolonger indéfiniment une entrée clôturée. L'historique Git permet de retrouver les versions anciennes, sans créer de seconde feuille de route ni de fichier d'archives des chantiers.

## 1. Socle de reprise

- La branche `development` installe le modèle PostgreSQL 0.9.5 (905) sur schéma neuf. Le catalogue contient 45 tables, 475 colonnes, 118 clés étrangères et quatre vues métier.
- Les deux instances HTTPS exécutent la [distribution qualifiée 1b9ced9](https://github.com/jln-codes/gemapi-app/actions/runs/49095761645) du 13 décembre 2026 derrière un [frontal commun](docs/GEMAPI-DISTRIBUTION.md#frontal-https-externe). [Montagny](https://gemapi.dev) conserve sa base, ses médias et ses identités terrain. La [production privée](https://digues-app.fr) a été initialisée vierge en EPSG:3950. RECETTE-02 reste à mener sur téléphone physique et en situation multiutilisateur.
- La CI de non-régression s'exécute sur development, la publication GHCR sur main. Ne pas confondre qualification automatisée et recette humaine.
- [AGENTS.md](AGENTS.md) fixe les règles permanentes. [Modèle](model/README.md), [DDL 905](model/schema_v0.9.5.sql), [traçabilité](docs/GEMAPI-TRACABILITE.md), [import SIG](docs/GEMAPI-IMPORT-SIG.md), [déploiement](docs/GEMAPI-DEPLOY.md), [rapports de prestations](docs/GEMAPI-RAPPORTS-PRESTATIONS.md).

### Règles d'architecture non négociables

gemapi-app est une webapp/PWA autonome sur PostgreSQL/PostGIS et FastAPI (Apache-2.0). gemapi-qgis est un produit indépendant SQLite/SpatiaLite/QGIS. Seuls les concepts métier, nomenclatures, scénarios, règles de calcul et fonctionnalités pertinentes pour la webapp sont partageables. **Une évolution serait-elle justifiée si QGIS n'existait pas ?** Si non, elle ne doit pas être transposée.

Conserver les géométries natives PostGIS : une colonne `geom`, `geometry` ou `geom_reference` par table spatiale, contraintes de dimension/validité et index adaptés ; aucune division en colonnes points/lignes/polygones motivée par QGIS. Conserver les dix SCR métriques (2154, 3942 à 3950), les mesures générées et les calculs historiques. Ne pas importer les vues QGIS, contextes d'écriture SpatiaLite, schémas physiques ou numérotations SQLite. Les numéros de modèle restent indépendants. Pas de reprise de code GPL sans examen de licence.

La filière QGIS PostgreSQL est suspendue : conserver sources, QGZ, générateurs, permissions SQL et mécanismes de distribution. Ne pas développer/qualifier ce kit pour livrer la webapp ; documenter les incompatibilités éventuelles, maintenir son téléchargement désactivé. Pas d'intégration QField/PostgreSQL sans décision spécifique.

Préserver l'authentification individuelle PostgreSQL et les profils Consultation, Prestations, Patrimoine ; schéma et destination définis côté serveur ; sessions, contrôles transactionnels, révisions, reçus idempotents, SSE et conservation des dossiers terrain. Les médias restent des fichiers hors base, servis par des accès autorisés. Aucune rétrocompatibilité ou migration générique des anciens modèles n'est demandée ; la migration des données réelles est un travail externe distinct. Ne jamais effacer les anciens dossiers terrain pour masquer une incompatibilité.

## 2. Ordre de travail

| Chantier | État / résultat attendu |
|---|---|
| GEMAPI-MODELE-PG-01 | En attente de la publication qualifiée du modèle SQLite 919 (édition GEMAPI complète) et de son contrat métier canonique. Audit comparatif avec PostgreSQL 905 et arbitrages avant implémentation. |
| GEMAPI-REUTILISATION-01 | Après GEMAPI-MODELE-PG-01 et avant la convergence : audit de réutilisabilité du socle applicatif et des apports fonctionnels pertinents de gemapi-qgis. |
| Convergence PostgreSQL | Définir les lots d'implémentation à l'issue des deux audits et les soumettre à validation. |
| RECETTE-02 | Qualification intégrale de la candidate, PWA physique et multiutilisateur |
| IA-02 | Non prioritaire — reconnaissance vocale et saisie assistée de prestations et désordres ; après stabilisation des parcours métier, sans retarder la recette ni la livraison |

Les réserves environnementales et cartographiques entrent dans la recette de l’instance cible.

## 3. Réserves environnementales et techniques

| ID | Réserve | Destination |
|---|---|---|
| REC-02 | Épuré et BD ORTHO ont été affichés sur le VPS 905. Épuré a encore atteint 60 s à froid au zoom 14. Les deux registres demandés avec orthophotos ont produit le repli signalé au premier essai, puis le fond réel à la reprise. Vérifier la constance des fonds sur les emprises de recette. | RECETTE-02 |
| REC-08 | Le VPS 905 a renvoyé les mesures Hub’Eau, les cumuls Infoclimat et les grilles AROME et ARPEGE. Une première demande de pluie et de météo a dépassé le délai client de 105 s pendant une interruption de résolution sur le poste. La réserve porte sur la latence d’amorçage et la reprise de ces acquisitions. | RECETTE-02 |
| REC-11 | Correctif déployé le 13 décembre 2026 et vérifié sur les deux domaines avec Chromium. [Contrat de session](docs/GEMAPI-AUTH.md) | Validation de la relance de la PWA sur smartphone physique lors de RECETTE-02 |
| REC-12 | **Bloquante pour la recette opérationnelle terrain.** [Carte hors connexion](docs/GEMAPI-TERRAIN.md) intègre préparation groupée, estimation et plafond par album, brouillons, actualisation SSE, reprise automatique et récupération des anciens dossiers. Vérifier la réouverture de la PWA, les interruptions en cours de saisie GPS et de transfert, la pression de stockage, les conflits et le rapprochement des originaux sur appareil réel. | Examen du bilan et validation humaine sur smartphone avant clôture |

Le réseau TOPAGE reste un sujet d’architecture distinct. Une réutilisation éventuelle suppose de versionner le territoire, la source, les qualifications hydrauliques locales et les références de stations. L’acquisition et l’affichage Hub’Eau utilisent leur parcours indépendant.

## 4. Autres sujets ouverts à vérifier

### GEMAPI-MODELE-PG-01 — Audit comparatif PostgreSQL 905 / futur SQLite 919

Attendre la publication qualifiée du modèle SQLite 919, édition GEMAPI complète, et de son contrat métier canonique. Relever leur révision exacte au démarrage de l'audit. Ne pas engager de convergence intermédiaire ni présumer que le modèle 919 est déjà livré.

Les évolutions métier validées à confronter au contrat publié comprennent le pivot unique `prestations_objets` à neuf familles avec clés étrangères alternatives, les trois origines d'emprise et les contributions mixtes, la continuité protégée des associations après transfert ou reclassement, la conservation de l'identité et des captures historiques, ainsi que l'évolution des champs des cours d'eau.

Comparer les familles, filiations, associations, emprises et mesures historiques des prestations, nomenclatures, référentiels, traçabilité, médias et règles d'intégrité au modèle PostgreSQL 905. Examiner les conséquences sur les droits, transactions, révisions et reçus, les lectures et mutations Web/PWA, la projection terrain, les Vues, rapports et exports. Inclure la nomenclature des désordres dans la comparaison.

Identifier les règles communes et les besoins propres à la webapp, puis soumettre les écarts et arbitrages. Le numéro et la définition physique du futur modèle PostgreSQL seront décidés à l'issue de cet audit.

### GEMAPI-REUTILISATION-01 — Audit de réutilisabilité fonctionnelle et technique

À engager après la qualification du modèle SQLite 919 et l'audit GEMAPI-MODELE-PG-01, avant toute implémentation de la convergence. Partir du code réellement utilisé par gemapi-app pour maximiser la conservation du socle existant, non d'une reproduction de l'interface QGIS.

- Examiner les formulaires génériques et spécifiques, les descripteurs de champs, les sélecteurs de rattachement et d'associations, les observations et photographies, l'édition géométrique et les emprises de prestations.
- Examiner les Vues relationnelles (catalogue, filtres, agrégations et exports), les fiches de Base, la carte, les rapports et les parcours PWA. Vérifier la réutilisation des composants communs et les adaptations nécessaires aux nouvelles familles, filiations et associations, sans double comptage.
- Évaluer en priorité les transferts patrimoniaux existants et le reclassement individuel (désordre vers composant patrimonial, composant vers une autre famille secondaire compatible). Étudier l'intérêt d'un module commun de réorganisation du patrimoine, en distinguant transfert et reclassement. Préserver UUID, géométrie, création, observations, photographies, dépendances admissibles, associations et captures historiques ; refuser toute perte de données, y compris d'urgence significative. Prévoir des opérations protégées, transactionnelles, respectant les permissions et la concurrence, et examiner les conséquences sur les données terrain en attente.
- Retenir uniquement les innovations de gemapi-qgis utiles indépendamment de QGIS. Ne pas reprendre les solutions spécifiques à QGIS, Qt, SQLite, SpatiaLite ou QField, ni introduire un historique ou un traitement collectif des reclassements. Préserver les parcours Web/PWA et leurs protections existantes.

Produire une matrice argumentée des composants conservables en l'état, à adapter, à enrichir ou à reconstruire, avec références aux sources, dépendances au modèle, apports fonctionnels, risques, tests et estimation de charge. Présenter les lots de convergence et les décisions à valider. Cet audit ne comporte aucune implémentation ; ses preuves et inventaires restent dans `audits/` hors Git.

### Autres arbitrages

- Arbitrer le maintien à long terme de l’export CSV des [Vues relationnelles](webapp/README.md#vues-relationnelles). Conserver le CSV et le GeoPackage dans l’intervalle.
- Import SIG, évolution non prioritaire. Prévoir un sélecteur dédié permettant d’attribuer à un lot un parent patrimonial commun lorsque la couche source ne fournit pas son rattachement. Proposer uniquement des parents existants et compatibles, respecter la filiation et conserver la prévalidation suivie d’une confirmation explicite. Ce sélecteur est spécifique aux rattachements patrimoniaux.

Quelques suites antérieurement différées restent à examiner, sans créer de chantier supplémentaire ni présumer qu'elles sont encore nécessaires :

- Soumettre au responsable la dissociation des préférences de fiche et de visibilité entre cartes. Mesurer les relectures répétées entre `edition-validee` et SSE avant toute simplification. Conserver les protections de session et la reprise du dossier terrain.
- Arbitrer la recapture lors d’un changement de cible d’une prestation historique dans GEMAPI-MODELE-PG-01, en distinguant un changement réel des contributeurs d'un reclassement préservant leur identité et leur géométrie. Le [transfert patrimonial actuel](docs/GEMAPI-MUTATIONS.md#transfert-patrimonial) sera examiné dans GEMAPI-REUTILISATION-01.
- Étudier le logo institutionnel propre à une installation de production, stocké hors Git ; le logo fictif reste le défaut. À examiner dans le chantier de configuration pertinent après arbitrage.
- Étudier les filtres spatiaux des sélecteurs de cours d'eau uniquement en réponse à des usages Web identifiés ; ne pas restreindre arbitrairement la liste ni inventer de rattachement.
- Vérifier les réserves de qualification des services avancés et de l'assistant IA, notamment les accès réels aux fournisseurs et l'absence de données personnelles dans les projections, appels sortants, caches et journaux. Préserver les contrats documentés dans [GEMAPI-SERVICES.md](docs/GEMAPI-SERVICES.md) et AGENTS.md. Réintégrer seulement les écarts réellement ouverts dans les missions concernées.

## 5. RECETTE-02 et livraison

Les modes de mise à jour ou de remplacement du patrimoine par import et la conversion de lignes source en bornes de tronçons virtuels restent soumis à arbitrage. Les reprises historiques institutionnelles relèvent d’une opération administrative externe. RECETTE-02 doit également éprouver l’import de création sur un volume représentatif de l’instance cible.

RECETTE-02 inclut la [réinstallation manuelle de la démonstration Docker isolée](demo/README.md#recette-humaine-de-linstallateur-sur-un-poste-distinct) et la vérification des albums de prestations et d’observations. Sur un modèle neuf isolé, vérifier la carte, le retour vers Base, les fiches, la filiation, les transferts, l’indépendance des périmètres, les statistiques et leurs Vues, rapports (PDF témoins, pagination et fonds réels), exports CSV/GPKG, services externes configurés, GPS et édition géométrique. Qualifier la PWA sur téléphone physique en environnement accessible et sécurisé (origine appropriée, permissions GPS, dossier terrain, photos, hors ligne, reprise, conflits, révision, redémarrage et changement de modèle). Tester comptes/profils, révocation, multiutilisateur et PostgreSQL réellement distant. Ne pas annoncer une validation des usages réels sur la seule base de fixtures.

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
