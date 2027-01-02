# AGENTS.md — Contrat de travail pour le dépôt principal de GEMAPI

## Rétrocompatibilité

**Aucune rétrocompatibilité n’est nécessaire à ce stade du développement.**

Maintenir une seule implémentation active du modèle courant et remplacer les versions candidates obsolètes. Ne pas introduire de mécanismes de compatibilité avec les versions antérieures, notamment de conversion entre versions intermédiaires ou de maintenance d’anciens formats, sans autorisation explicite de l’utilisateur.

Les mécanismes existants devenus inutiles doivent être identifiés et supprimés.

Lorsque la rétrocompatibilité deviendra nécessaire, cette règle sera remplacée par une exigence explicite définissant son périmètre et les versions et formats à prendre en charge.

Cette règle ne concerne pas la conservation de l’historique Git ni les migrations de données expressément autorisées.

## Règles prioritaires — Un seul modèle métier, deux implémentations techniques

- Le [contrat métier canonique de l’édition GEMAPI complète sur SQLite](model/README.md#contrat-métier-commun-et-différences-techniques) est la référence. Avant toute modification du schéma PostgreSQL, examiner sa révision qualifiée et les ressources officielles correspondantes. Décider d’abord toute évolution métier au niveau canonique avec le responsable, la coordonner avec gemapi-qgis et les constructeurs externes concernés, puis l’intégrer aux deux implémentations. Maintenir l’équivalence des familles, attributs, nomenclatures et identités, relations, contraintes, calculs, opérations et règles de traçabilité. Toute modification, introduction ou suppression d’un attribut métier exige cette décision commune.
- gemapi-app reste une webapp et une PWA autonomes sur PostgreSQL/PostGIS et FastAPI. Les innovations fonctionnelles utiles à la webapp respectent le contrat commun. Chaque différence de schéma doit répondre à une nécessité technique démontrée et documentée dans le contrat du modèle PostgreSQL. Après chaque évolution du modèle, contrôler la concordance des catalogues installés et des invariants métier, signaler les divergences au responsable et attendre l’arbitrage avant toute correction structurelle. Employer les géométries natives, permissions, transactions et protections de synchronisation PostgreSQL. Écarter les solutions de stockage, vues et mécanismes propres à QGIS, QField ou SpatiaLite. Les numéros de modèle restent indépendants.
- L’extension QGIS PostgreSQL intégrée au dépôt est un client complémentaire et secondaire. Son rôle futur reste à arbitrer. Un usage principalement cartographique et analytique, éventuellement en lecture seule, est envisagé. Préserver l’extension et ses fonctionnalités existantes.
- Adapter l’extension et le projet QGIS au modèle PostgreSQL de gemapi-app. Traiter leur mise à niveau et leur qualification dans le périmètre du kit QGIS. La livraison de la webapp suit ses propres critères de qualification et une difficulté spécifique à QGIS ne bloque pas une évolution métier pertinente. Réserver la distribution du kit QGIS aux versions dont la compatibilité avec l’instance est vérifiée. Toute intégration QField/PostgreSQL exige une décision explicite.
- Suspendre temporairement la distribution Web du kit QGIS. Retirer la commande de Base et désactiver la route de téléchargement. Masquer Outils si aucune commande ne reste visible. La construction, l’actualisation et la qualification du kit sont indépendantes de toute livraison web. Conserver intégralement les sources de l’extension, le QGZ, leurs générateurs, les mécanismes de distribution, les permissions PostgreSQL et les possibilités de connexion directe autorisée. Suspendre les nouveaux développements spécifiques à QGIS jusqu’à arbitrage.

Les mutations s’exécutent sous le login PostgreSQL individuel, avec contrôle de concurrence et des droits. Carte utilise la projection IndexedDB préparée sur l’appareil. Le code historique sert uniquement à la récupération d’anciens dossiers. Le replay exige une session valide, la même identité, le même modèle, la même génération et les permissions courantes. Conserver les émissions ambiguës et les originaux ; vérifier le reçu transactionnel de la même intention. [Authentification](docs/GEMAPI-AUTH.md) · [Mutations](docs/GEMAPI-MUTATIONS.md) · [Dossier terrain](docs/GEMAPI-TERRAIN.md)

## Périmètre et sources

- Travailler dans le dépôt principal indépendant de GEMAPI, dont le nom cible est `gemapi-app`. Consulter digues-app et le worktree historique gemapi-app-sirs en lecture seule. Préserver leur branche et leur état local. Ne pas lancer chez eux de tests, de génération, d’installation ou de commande de synchronisation susceptible d’écrire.
- Au début d’un lot autorisé, relever branches, SHA et états Git pertinents ; actualiser ces informations si le contexte change. Respecter les fichiers locaux, y compris non suivis. Signaler une révision différente de celle validée avant de l’utiliser comme source. Ne pas fusionner les dépôts, importer leur historique ou rendre le fonctionnement du clone dépendant des répertoires voisins.
- Dériver le socle existant par copie sélective et simplification dans le dépôt principal. Conserver comportement et ergonomie des fonctionnalités techniques et les témoins de test associés. Exclure le multibase et le migrateur dès que leur périmètre est identifié. Une fonction supplémentaire découverte reste candidate à la reprise jusqu’à décision humaine.
- Conserver la provenance de chaque lot repris (dépôt, commit, chemins et changements) et les indications de modification. Le socle web hérité de Digues App relève de la licence Apache 2.0. Conserver `LICENSE` et `NOTICE` à la racine. Les apports originaux du plugin QGIS GEMAPI-App relèvent de la GPL-2.0-or-later. Distribuer les fichiers `plugin/gemapi_app/LICENSE` et `plugin/gemapi_app/COPYING` avec le plugin. Préserver les licences et attributions de chaque composant tiers ainsi que les crédits des fournisseurs de fonds. Respecter le contenu validé de `branding/` et l’utiliser tel que fourni.
- Ne copier que des sources et ressources redistribuables revues. Écarter fichiers privés, secrets, configurations d’exploitation, identifiants de connexion, données ou photos réelles, sorties de tests et historiques locaux. Préserver les fichiers préexistants indépendants du chantier.

## Discipline du dépôt

- Réserver l’arborescence suivie aux sources et ressources nécessaires à la compréhension, à la construction, à l’installation, à l’exploitation, à la qualification et au développement du logiciel courant. Utiliser Git pour retrouver les décisions, contrats et versions antérieurs.
- Actualiser les documents de référence existants. Ajouter un fichier Markdown uniquement sur demande explicite de l’utilisateur ou pour remplacer un document canonique dans le cadre d’un chantier autorisé. Décrire le fonctionnement courant avec une seule version active de chaque contrat. Garder hors des répertoires versionnés les comptes rendus de chantier, journaux de développement, historiques d’évolution, passations et inventaires temporaires.
- Réserver `audits/` aux rapports de travail, inventaires techniques, résultats intermédiaires, journaux de tests, captures, diagnostics et preuves détaillées de qualification. Réserver `dist/` aux distributions reconstruites, archives de livraison, manifestes et rapports finaux de qualification associés. Y conserver les livrables courants et retirer les versions obsolètes selon les procédures applicables.
- Exclure intégralement `audits/` et `dist/` du suivi Git, à toute profondeur et sans exception. Interdire l’ajout forcé de fichiers ignorés et les assouplissements opportunistes de `.gitignore`. Soumettre chaque nouvelle exception à la validation explicite de l’utilisateur. Inscrire les ressources approuvées par chemin exact, justification d’usage et empreinte.
- Avant chaque commit, examiner l’index avec `git diff --cached` et exécuter le [contrôle de contenu publiable](scripts/README.md#contrôle-du-contenu-publiable). Rejouer ce contrôle dans la CI et les constructions de publication concernées. Tenir à jour [ROADMAP.md](ROADMAP.md), seule feuille de route, selon les règles de rétention ci-dessous.
- Appliquer la règle de rétrocompatibilité tout en préservant l’intégrité, la sécurité et les données métier. Conserver les sources, tests automatisés, migrations SQL autorisées et documents techniques nécessaires au logiciel courant.

- Pour la bibliothèque photographique fictive commune de Montagny, viser 6 000 000 octets et respecter le plafond de 8 000 000 octets cumulés des JPEG originaux distribués. Contrôler automatiquement ce budget lors de la construction et de la qualification de la distribution. Les copies générées à l’installation sont exclues de ce budget. Tout dépassement du plafond requiert une validation explicite du responsable.

## Architecture et données

- Le dépôt maintient une seule définition SQL du modèle PostgreSQL/PostGIS de gemapi-app, utilisée par la webapp et sa démonstration. Le plugin QGIS PostgreSQL et le générateur QGZ sont des composants complémentaires qui se raccordent à ce modèle.
- Avant toute évolution du modèle métier ou des permissions PostgreSQL, analyser les impacts sur le SQL, le diagramme Mermaid, la documentation du modèle, les données de démonstration et les parcours web et PWA. Adapter et qualifier les éléments concernés avant de valider l’évolution web. Documenter les incompatibilités identifiées dans le plugin ou le QGZ et les traiter dans le périmètre de la distribution du kit QGIS.
- Toute modification des relations, filiations, rattachements, cardinalités, contraintes d’admissibilité ou règles d’identification patrimoniale, ainsi que tout ajout ou suppression de table, impose une vérification documentée de son incidence sur l’arborescence photographique. En l’absence d’incidence, une justification succincte dans le bilan suffit. En cas d’incidence, actualiser la convention et les mécanismes concernés, examiner la compatibilité des références historiques et de la synchronisation hors connexion, puis effectuer des tests ciblés. Toute nouvelle convention de classement nécessite un arbitrage humain explicite. Une évolution du modèle n’autorise jamais implicitement une régularisation des données professionnelles.
- Chaque instance utilise une seule destination PostgreSQL/PostGIS et un seul schéma applicatif configurés au déploiement. La démonstration permanente sur gemapi.dev et chaque production utilisent le même code avec des configurations indépendantes.
- L’accueil est un écran de connexion simple. Seule la configuration du déploiement de démonstration permet de préremplir les identifiants PostgreSQL du seul compte public dédié à la démonstration. Les identifiants PostgreSQL du backend et les comptes de production sont exclus du préremplissage. Aucun sélecteur de base ou d’environnement, catalogue, routage dynamique ni administration multibase. PostgreSQL authentifie les utilisateurs avec leurs identifiants individuels. Ces identifiants sont aussi utilisables via le client QGIS PostgreSQL lorsque l’accès direct est autorisé. Le navigateur transmet uniquement le login et le mot de passe. Le serveur fixe la destination SQL.
- La cible est un schéma dédié dans une base éventuellement partagée. Hôte, port, base, schéma et authentification se règlent indépendamment. Le DBA choisit l’emplacement de PostGIS et les groupes de cluster. L’installation explicite conserve le DDL v0.9.11 comme référence unique.
- Le mécanisme de distribution QGIS conservé vérifie le projet de l’instance et le ZIP de l’extension avant toute remise en service du téléchargement. Les secrets du backend restent exclus des fichiers distribués. Les modalités réseau d’accès direct de QGIS au réel restent à arbitrer.
- Conserver FastAPI, la structure frontend Carte/Base, Leaflet, le service de rendu MapLibre, les fonds IGN, caches, météo, hydrométrie, LiDAR, fonctionnalités GPS, géométries, photos, communication inter-pages, PWA, SW, hors ligne et tests. Préserver Docker et Docker Compose. Toute refonte, nouvelle dépendance de principe, remplacement de framework ou suppression hors périmètre C requiert validation.
- Exclure base de contrôle, tenants, découverte/routage de bases, provisioning, quotas par base, écrans et opérations de création, suppression ou restauration de bases dans l’application. Le budget global d’un cache, la limite d’un upload, le contrôle d’accès et la supervision technique répondent à des besoins distincts à préserver.
- La v0.9.11 et sa démonstration fictive alignée constituent la référence PostgreSQL/PostGIS de gemapi-app. Les contrats Carte, Base, mutations et dossier terrain délimitent les opérations raccordées et leurs réserves.
- Aucun schéma métier intermédiaire, modèle concurrent, correction du jeu source, fixture dérivée de données réelles ou correspondance historique exhaustive. Un besoin technique de journal, de version ou d’index se soumet au responsable du schéma. Les éventuelles installations et mises à niveau techniques de versions SQL sont explicites et dissociées du démarrage.
- L’intégration des données historiques réelles se traite en dernier, hors de ce dépôt. Exclure migrateur, diagnostics, jobs, transferts et scripts associés, y compris de l’image, des tests et de la documentation d’exploitation. Ne pas étudier de données réelles ni élaborer de contrat de migration historique.

## Accès et exploitation

- La définition des profils et des permissions PostgreSQL appartient au modèle de gemapi-app, dans le répertoire `model/`. PostgreSQL constitue l’autorité de référence concernant les droits d’accès aux données métier.
- La webapp et le plugin QGIS PostgreSQL doivent exploiter les permissions effectives de l’utilisateur, sans maintenir de matrices de droits métier concurrentes. Toute évolution des permissions PostgreSQL requiert une qualification SQL et une vérification des parcours web et PWA concernés. La qualification des usages du plugin relève de celle du kit QGIS.
- Le retrait du contrôle multibase conserve l’obligation d’authentifier, d’autoriser chaque opération côté serveur et de protéger les données. Conserver les trois profils SQL Consultation, Prestations et Patrimoine. Exclure annuaire web, base de mots de passe web, administration des comptes, SSO, Supabase Auth et identification externe. Une session web authentifiée possède sa connexion SCRAM exclusive, exécutée sous le login individuel. Le registre volatil réside dans le processus HTTP unique. Les auteurs SQL restent attribués par `session_user`. Pour chaque couple historique, conserver la fermeture tant que son contrat individuel n’a pas été adapté et qualifié. La démonstration publique utilise un compte dédié et un jeu fictif isolé. Le contrat terrain définit la réouverture locale et les conditions du replay. Préserver révocation, défense CSRF lorsque pertinente, isolation des sessions et lecture restreinte pour SQL/IA si retenus.
- Le code applicatif et les images Docker précompilées sont communs à toutes les implantations de PostgreSQL/PostGIS. Le serveur peut fonctionner dans un conteneur local, directement sur la machine hôte, sur un serveur distant ou chez un fournisseur managé tel que Supabase. Une instance peut aussi utiliser un schéma dédié dans une base institutionnelle partagée. Seuls la configuration de déploiement et les accès réseau changent. Aucune modification du code, branche spécifique, recompilation d’image ni dépendance à une API propriétaire du fournisseur. La DSI peut héberger la webapp et PostgreSQL/PostGIS sur une même machine ou sur des machines distinctes. Ce choix d’infrastructure se règle au déploiement avec le même code applicatif. La portabilité ne requiert aucune opération Supabase, abstraction multimoteur, second backend ni solution de repli SQLite/SpatiaLite.
- Configurer la connexion PostgreSQL indépendamment du modèle métier, de l’authentification web et du stockage des médias. Concevoir chaque parcours pour un serveur potentiellement distant, avec le nom de schéma configuré et les seuls privilèges attribués. Tenir compte de la latence en regroupant les lectures ou écritures qui s’y prêtent, en particulier pour éviter une requête SQL par objet d’une liste.
- Séparer le compte de fonctionnement non propriétaire des droits DBA. Installer extensions, schéma et changements de version par une action de maintenance autorisée. Le service HTTP peut vérifier les prérequis et signaler une incompatibilité. Il ne crée ni rôles, bases, extensions ni objets pour la masquer.
- Préserver la séparation entre fichiers médias durables, données SQL, caches publics régénérables et copies privées sur appareil. Vérifier la récupération conjointe base/médias. Les secrets résident dans la configuration privée d’exploitation, jamais dans le frontend, les fixtures ni les livrables.

## Conception et qualification

- Tout chantier touchant une fiche de consultation, de création ou d’édition doit lire et respecter le [contrat de factorisation des fiches métier](webapp/README.md#contrat-de-factorisation-des-fiches-métier). Réutiliser et, si nécessaire, étendre les composants, emplacements et styles communs. Tout gabarit concurrent ou dérogation importante doit être justifié et soumis à arbitrage avant implémentation. Corriger les défauts de présentation à la source. Maintenir les contrôles structurels et Playwright, les compléter pour toute nouvelle capacité et corriger les régressions avant livraison.
- Préserver les comparaisons Playwright des fiches métier et leurs références approuvées. Soumettre toute nouvelle référence ou modification de référence graphique à validation humaine avant adoption. Interdire la régénération automatique des références pour faire passer la CI. Conserver les preuves de différences du workflow en échec.

- Avant de développer un outil technique, consulter le [catalogue des scripts](scripts/README.md). Réutiliser et adapter les scripts existants en priorité. Conserver les scripts réutilisables dans `scripts/` et actualiser le catalogue à chaque ajout, suppression ou modification significative.

- Suivre l’ordre et les critères des chantiers autorisés dans [ROADMAP.md](ROADMAP.md), seule feuille de route du dépôt. Reprendre les mécanismes existants, adapter les dépendances techniques et différer les règles métier en attente de décision.
- Regrouper les chantiers autorisés en lots techniquement cohérents. Conserver leurs identifiants individuels pour la traçabilité, sans en faire systématiquement des cycles de livraison indépendants. Réutiliser les audits, essais et preuves antérieurs applicables à la révision, aux dépendances et aux conditions concernées. Ne pas relancer un chantier déjà engagé ni rejouer des essais probants si leur implémentation et leurs conditions sont inchangées. Préférer un diagnostic ciblé et une correction minimale à un nouvel audit exhaustif sans besoin identifié.
- Au début d’un lot autorisé, relire ROADMAP.md ; actualiser les statuts et le bilan en fin de lot, ou lorsqu’un arbitrage, une suspension ou un blocage le justifie. Ne pas imposer de mise à jour documentaire après chaque sous-tâche. Donner à chaque entrée un statut explicite qui détermine sa règle de conservation. Actualiser les chantiers ouverts, arbitrages, réserves et dépendances. Distinguer les travaux réalisés des réserves non levées et conserver ces dernières comme sujets ouverts distincts. Retirer les travaux terminés ou abandonnés, sauf rappel minimal utile à la poursuite des travaux. Tout rappel de clôture doit mentionner la date réelle de clôture et sa durée de rétention est limitée à 30 jours calendaires à compter de cette date. Lors de chaque entretien, vérifier les statuts, retirer les entrées clôturées devenues inutiles et purger les rappels ayant atteint leur durée maximale de rétention. Conserver les décisions durables dans les contrats spécialisés ou les règles permanentes. Utiliser Git pour l’historique des chantiers, sans créer de seconde feuille de route ni de registre historique.
- Pendant le développement, exécuter les tests automatisés et essais intégrés ciblés sur les comportements, dépendances et risques affectés : SQL/PostGIS, API, interface navigateur, PWA, synchronisation ou médias selon le périmètre. Mutualiser les prérequis, bases jetables, jeux fictifs, instances locales, navigateurs et scénarios ; élargir lorsqu’une dépendance ou un risque le justifie. Les modifications des transactions, permissions, sessions, mutations, opérations destructives ou mécanismes hors ligne exigent les contrôles d’intégrité et essais négatifs adaptés à leurs risques.
- Ne pas reconstruire systématiquement les images Docker, les kits de démonstration/installation ou le kit QGIS, incrémenter les versions, répéter les recettes générales ou produire de volumineux rapports intermédiaires après chaque correction. Une exception se justifie par un besoin technique concret, par exemple un défaut propre à l’image distribuée. Le kit QGIS suspendu n’entre pas dans la qualification de la webapp, conformément à son périmètre distinct.
- Prévoir un cycle global de qualification et de construction par jalon de publication, regroupant plusieurs lots si cohérents, sur la révision candidate exacte et les artefacts correspondants. Préserver la CI automatique existante, les contrôles de contenu publiable avant commit et dans les constructions concernées, les protections SQL, les tests de sécurité et les critères de publication. Ne pas désactiver les contrôles pour économiser des crédits, ni présenter une qualification ciblée comme exhaustive. Aucun déploiement sur instance permanente n’est un essai intermédiaire ; fusion, publication et déploiement nécessitent toujours leurs autorisations explicites.
- Distinguer et qualifier, au jalon pertinent ou lorsqu’ils sont directement affectés, installation PWA, shell, fonds locaux, GPS, projection métier, intentions, replay, conflits et photos locales. Une validation du cache de pages couvre seulement le shell. Préserver l’identité de l’instance et de l’utilisateur, la génération des données, l’idempotence, les versions, les brouillons et les originaux en cas de coupure.
- Au jalon de qualification finale, rejouer les parcours requis avec un PostgreSQL/PostGIS local puis distant, sur des bases jetables et avec strictement les mêmes images applicatives, sans reconstruire les images entre les environnements. Consigner les empreintes des images pour vérifier leur identité entre les deux essais.
- Les tests et constructions s’exécutent dans le dépôt principal et sur des ressources jetables identifiées. Aucun test sur base permanente. Avant le SQL final, utiliser uniquement des entrées techniques synthétiques bornées. Au jalon de qualification finale, reconstruire schéma et démo depuis le clone, tester API, UI sur navigateur, stockage et exploitation avec des rôles restreints ; pendant le lot, anticiper uniquement les vérifications nécessaires aux changements concernés. Distinguer tests simulés, tests intégrés et recette matérielle.
- Codex peut, dans un lot autorisé, choisir l’ordre interne des modifications, raccorder les composants, adapter le packaging et les tests, diagnostiquer et corriger les régressions techniques. Limiter les changements au périmètre convenu, vérifier l’état Git final et fournir un bilan consolidé et succinct par lot ou jalon : changements, preuves utiles, essais réellement exécutés, anomalies restantes et décisions attendues. Signaler le périmètre non qualifié sans multiplier les explorations ; ne pas créer de nouveaux comptes rendus versionnés ni répéter les rapports existants.
- Demander une décision pour une règle métier ou un choix d’architecture ouverts, la suppression d’une fonction non exclue, un changement du modèle ou du branding, un écart de licence, une action destructive, un accès à une base permanente ou une publication. Suspendre la partie concernée et avancer sur les travaux indépendants autorisés. Un accord sur cette feuille de route ne vaut pas autorisation de pousser, déployer, traiter des données réelles ou engager le chantier suivant.


### Composition graphique et validation humaine

Le [contrat de composition graphique](webapp/README.md#contrat-de-composition-graphique)
fait autorité et complète obligatoirement la factorisation historique.
Respecter la composition responsive commune et la variante B validée des consultations
dans Base, Carte et la PWA. Utiliser uniquement les données et capacités réelles
de Montagny pour les propositions. La direction retenue ne dispense pas de la
validation graphique préalable aux niveaux 2 et 3. Une évolution fonctionnelle
n’autorise aucune refonte graphique implicite.

- **Référence graphique verrouillée des fiches de consultation.** La recette
  humaine sur smartphone physique du 2 janvier 2027 valide définitivement
  GEMAPI-UI-PWA-01C. Révision candidate de référence
  `99a4e2581eb05bb63031513f2aa0a2f38a2f2615`. Révision déployée sur gemapi.dev
  `ed3c8ceaeba0312712c3eeb80a8e2896f7a71a18`, d’arbre identique, build frontend
  `6a8b68bad6bc`.
  Le verrouillage couvre Carte, Base et PWA, en portrait et paysage et en
  thèmes clair et sombre. Préserver la structure, la composition, la
  typographie, les espacements, la hiérarchie visuelle, les en-têtes et
  commandes, les sections, listes, filiations et rattachements, les galeries
  photographiques, les mini-cartes, les contenus et les comportements
  responsive et tactiles. Préserver le CSS et la structure propres à la
  consultation synthétique. Ne jamais la remplacer par un formulaire désactivé.
  Circonscrire les styles des formulaires à la création et à l’édition.
  La mutualisation reste possible sous réserve de préserver le rendu et le
  fonctionnement des consultations. Interdire toute altération indirecte par
  les styles globaux, sélecteurs partagés, composants, scripts ou dépendances.
  Pour tout changement susceptible d’affecter la consultation, identifier et
  figer la référence avant intervention, puis comparer avant et après sur les
  mêmes témoins, états, dimensions et thèmes avec captures comparables et
  contrôles fonctionnels ciblés. Examiner chaque écart et corriger toute
  régression avant livraison. Ne jamais renouveler silencieusement les
  références. Toute évolution volontaire du rendu de consultation exige un
  chantier dédié explicitement autorisé.

- **Mutualisation graphique permanente, tous chantiers.** Privilégier une
  source HTML/JS et CSS commune à l’application et au comparateur. Réutiliser
  les composants avant d’en créer. Interdire toute duplication manuelle sans
  justification technique documentée. Réserver les expérimentations au
  comparateur puis intégrer les évolutions validées au socle commun. La copie
  automatique des ressources dans les archives autonomes est autorisée.
  Garder les primitives indépendantes du mode et les réutiliser pour les
  futures maquettes de création et d’édition. Isoler les adaptateurs de données,
  droits, navigation et actions. Voir le [socle partagé](webapp/README.md#socle-graphique-partagé).
  Pour une évolution significative, valider graphiquement puis figer la
  référence avant intervention. Comparer ensuite les mêmes témoins Montagny
  avec cette référence indépendante. Vérifier les imports, les consommateurs,
  l’archive et les exceptions résiduelles. Une correction mineure se contrôle
  sur les seuls composants et témoins concernés.

- **Cohérence des sections de consultation (variante B).** Toute section métier
  affichée garde son fond légèrement teinté, même si sa liste ou son suivi est
  vide. Réduire les espacements verticaux de la section vide et conserver le
  libellé d’absence et les créations contextuelles autorisées. Le remplissage
  d’une section ne change pas son traitement graphique. Appliquer cette règle
  à toutes les familles et interfaces, sans ajouter de section inapplicable ni
  de cadre autour d’une commande isolée. Vérifier les états vides et renseignés
  en clair et sombre dans le comparateur puis lors de l’implémentation.
  Dans les listes de rattachements et de relations, distinguer les familles
  par leurs intitulés et leurs espacements, sans séparateur horizontal entre
  les objets d’une même famille.

- **Mise en œuvre des maquettes validées.** Reprendre leurs règles HTML et CSS
  dans les composants communs lorsqu’elles s’appliquent à l’interface réelle.
  Justifier les adaptations et vérifier visuellement la fidélité et la compacité
  aux largeurs utiles, en clair et sombre, en complément des tests. Mutualiser
  les en-têtes de section, galeries, listes progressives et volets techniques
  selon le [contrat de composition graphique](webapp/README.md#contrat-de-composition-graphique).

- **Localisation des consultations.** Garder l’encart cartographique visible
  dans Base et le réintroduire en haut de la PWA portrait et paysage, dont la
  fiche plein écran masque la carte. Adapter sa hauteur sans recadrage coupé ni
  commande Localiser redondante. Dans Carte Desktop, la carte principale reste
  visible : ne pas ajouter d’encart. Présenter les coordonnées seules en B
  dans un bloc teinté compact et replié par défaut ; les joindre à la carte
  ou au repérage métier lorsque celui-ci existe. Ne créer ni section vide ni
  titre redondant. Le comparateur privilégie l’aperçu IGN extrait de l’interface
  ou celui de Base du même témoin et de la même lecture, avec provenance ; dans
  l’application, garder le fond cartographique paramétré. Ne jamais présenter
  un aperçu réutilisé comme une nouvelle capture.
  Les coordonnées en consultation sont des positions de repérage, jamais
  l’inventaire des sommets ou des composantes : Point = Position ; Ligne et
  MultiLigne = Début/Fin (première et dernière extrémités dans l’ordre stocké,
  sans supposer de sens hydraulique) ; Polygone et MultiPolygone = centroïde
  global pondéré par les aires, trous déduits ; MultiPoint = centroïde global ;
  collection mixte = centre de l’emprise globale. Calculer dans le SCR métier
  lorsqu’il est disponible, à partir de la géométrie réelle effective, et
  projeter en WGS84. Arrondir X/Y au mètre, Lat/Lon à cinq décimales, indiquer
  chaque SCR une seule fois ; ne pas inventer de coordonnées. Appliquer aux
  quatre interfaces, indépendamment de l’encart cartographique. La règle ne
  concerne pas les sommets de saisie ni les données géométriques stockées.

- **Identité de la fiche.** Le fil d’Ariane des ascendants et la désignation
  sont sur des lignes distinctes dans toutes les interfaces, notamment PWA
  paysage. Le titre reste lisible et ne partage pas la ligne du fil d’Ariane,
  même si les deux textes sont courts. Les états métier se placent sous le
  titre. Préserver les cibles tactiles et la lisibilité des ascendants.

- **Validation en consultation.** Dans les quatre interfaces, présenter
  `valid` exclusivement dans Informations techniques, repliée par défaut.
  Pour les cours d’eau, y présenter aussi `valide`, indicateur de sens
  d’écoulement confirmé et de tracé d’un seul tenant. Omettre les champs
  inapplicables. L’en-tête conserve les statuts métier, l’archivage et l’urgence.

- **Consultation · listes B2 et galeries V4, avec R1 et R2.** B2 est validée pour les
  entrées de Désordres, Observations directes et Prestations dans les quatre
  interfaces. Réutiliser le même composant, sa structure HTML et ses styles
  responsives dans l’application et les maquettes, même hors profil de suivi. Les familles fournissent leurs
  données, dates ou périodes, états, urgences et photographies. Travailler sans
  gabarit propre à une famille ou à un témoin. Afficher date, désignation et
  état sur une ligne si la largeur le permet. Sur deux lignes, conserver la
  date et l’état en haut, puis la désignation si elle est renseignée. Autoriser
  les retours naturels et garder les libellés complets d’urgence. Utiliser la
  désignation enregistrée. Trier du plus récent au plus ancien, sous réserve
  d’un ordre métier justifié, en conservant l’ordre canonique des observations.
  Présenter une observation unique directement avec ses photos. Privilégier la
  liste quand plusieurs observations existent et conserver l’accès aux albums.
  Garder les observations d’un désordre sous ce désordre. Dans les galeries,
  distinguer les métadonnées de prise de vue de la filiation, avec la
  désignation et la date d’observation disponibles. Les en-têtes principaux
  conservent la désignation comme titre, le fil d’Ariane séparé sans
  soulignement permanent, les commandes alignées, les chevrons centrés et les
  états sous le titre. Les règles B2 concernent exclusivement les entrées de
  suivi. Appliquer le [contrat des composants communs](webapp/README.md#socle-graphique-partagé)
  à toutes les familles. Faire évoluer les sources uniques `entity-graphics.js`
  et `entity-graphics.css` de l’application et du comparateur. Éviter les
  duplications HTML/CSS, justifier toute exception et réutiliser les primitives
  pertinentes lors des futurs travaux de création et d’édition.
- **Consultation 03D.** Appliquer le [socle partagé](webapp/README.md#socle-graphique-partagé)
  aux fiches et à chaque nouvelle extraction, y compris hors profil suivi.
  Contrôler les clés et valeurs techniques autorisées avant/après et entre
  hôtes et revue. Tester séparément la propagation d’une modification DOM
  et CSS dans une copie isolée puis le ZIP extrait, styles calculés compris.
  Vérifier la référence indépendante et conserver les preuves hors Git.
- **Qualification du suivi.** À chaque évolution de champ, famille, relation
  ou règle photographique, contrôler les effets sur les trois panneaux. Pour
  toute évolution structurante, obtenir la validation humaine préalable dans le
  [comparateur](scripts/README.md#revue-des-panneaux-de-suivi-b1b2) et figer
  la référence avant intervention. Vérifier les états interactifs affectés
  sur les témoins Montagny pertinents, y compris dépliage, changement de mode,
  sélection, filiation et média indisponible. Une correction mineure se
  contrôle de façon ciblée, sans génération exhaustive systématique.

- **Parité fonctionnelle Carte Desktop / PWA.** Les consultations compactes
  partagent les mêmes contenus métier, relations, historiques et galeries,
  y compris la dernière observation et les métadonnées des photographies.
  Les mêmes opérations métier accessibles aux mêmes droits et au même état
  de l’objet doivent être proposées, dont Associer sur une prestation
  modifiable. Dans le menu ⋮ commun, placer la disposition si applicable,
  Ouvrir dans Vues, Éditer un rapport et les opérations autorisées. Réserver la
  suppression au formulaire d’édition selon les droits. Les rapports restent
  réservés à Base et Carte Desktop. L’arbitrage prospectif réintègre Reclasser
  sur PWA pour les familles et droits compatibles, comme Transférer :
  commencer par les fiches connectées, avec les protections métier intactes.
  Le comparateur identifie le reclassement terrain comme prospectif tant que
  l’API l’interdit ; ne pas contourner le contexte terrain. La disponibilité
  du transfert hors connexion ne signifie pas que le reclassement différé est
  qualifié : le cadrer séparément avant toute mutation. Seuls le contexte
  cartographique, la navigation, la collecte propre au terminal,
  les droits, la disponibilité hors connexion et les opérations explicitement
  réservées au bureau ou au terrain justifient un écart. Documenter ces écarts.
  Vérifier la parité sur les mêmes témoins dans les tests du comparateur,
  puis dans Playwright lors de l’implémentation, sans nouvelles références
  PNG systématiques. La PWA paysage adapte cette composition aux colonnes.

1. **Correction mineure** (marge, alignement, libellé, retour à une présentation approuvée). Dans le périmètre autorisé, corriger directement et cibler les contrôles ou captures utiles. Aucune nouvelle maquette obligatoire ni régénération exhaustive.
2. **Évolution significative** (disposition, hiérarchie, commandes, sections). Générer une ou plusieurs propositions ciblées sur Montagny avec le comparateur. Obtenir la validation humaine explicite avant de modifier les composants applicatifs communs. Implémenter la proposition retenue, comparer les captures du catalogue aux témoins approuvés et adapter les contrôles de non-régression.
3. **Refonte transversale majeure**. Soumettre au préalable des témoins représentatifs dans le comparateur. Après validation humaine, réaliser l’implémentation factorisée, produire le catalogue exhaustif des familles concernées, comparer les témoins approuvés, adapter Playwright et obtenir une validation graphique finale.

Réutiliser les commandes ciblées et `--update`. Préserver le hors sélection
et limiter les variantes aux choix à instruire. Conserver la CI habituelle.
Une CI verte ne vaut pas validation graphique humaine. Limiter les références
Playwright aux cas représentatifs approuvés et interdire leur régénération
automatique pour masquer une régression.

### Catalogue de recette graphique

- Générateur [scripts/form-snapshots/catalogue.cjs](scripts/form-snapshots/catalogue.cjs), lanceur jetable [scripts/form-snapshots/montagny.py](scripts/form-snapshots/montagny.py), configuration [scripts/form-snapshots/catalogue.config.cjs](scripts/form-snapshots/catalogue.config.cjs) et [documentation d’utilisation dans scripts/README.md](scripts/README.md#catalogue-graphique-à-la-demande).
- Réserver la génération exhaustive à la recette générale. Depuis la racine du dépôt, lancer `.venv/bin/python scripts/form-snapshots/montagny.py --output audits/catalogue-formulaires`.
- Lors d’un chantier ergonomique, régénérer uniquement les fiches affectées et préserver les captures hors sélection. Par exemple, lancer `.venv/bin/python scripts/form-snapshots/montagny.py --output audits/catalogue-formulaires --update --family desordres --mode edition --interface pwa-paysage`. Le manifeste doit conserver la provenance Git de chaque capture.
- Pour revoir un mode à partir de captures existantes, utiliser `scripts/form-snapshots/indexer.py` avec `--catalogue --catalogue-mode consultation` (ou `creation` / `edition`). Présenter l’intégrale en priorité, avec la vue écran comme référence secondaire ou comme repli lorsqu’aucune intégrale n’est disponible.
- Maintenir une référence par configuration dans le catalogue courant. Remplacer la capture après validation des nouvelles images, de la couverture et des liens. Conserver la dernière intégrale valide, ou la vue écran si aucune intégrale n’est disponible. En cas d’échec, garder la référence précédente avec sa date et son SHA Git. Une mise à jour ciblée préserve les références hors sélection. Si un historique est nécessaire, utiliser un dossier d’audit distinct identifié par le chantier et la révision Git.
- Pour un cas métier connu, choisir le témoin dans la [matrice commune de Montagny](demo/data/temoins_montagny.json) et utiliser le [filtre `--situation`](scripts/README.md#témoins-montagny-par-situation) du lanceur partagé. Vérifier ses effectifs sur la reconstruction avant de produire les captures.
- Le catalogue sert à la validation graphique humaine. Conserver intégralement ses PNG, planches, manifestes et archives dans `audits/`, hors Git. Les références de non-régression Playwright restent un jeu distinct de cas représentatifs approuvés et versionnés.


Avant implémentation, figer les références approuvées avec leur identité et
leur révision dans une campagne distincte. Ne jamais les réextraire depuis
l’application modifiée. Le [catalogue](scripts/README.md#comparaison-des-consultations) associe uniquement les témoins correspondants.

### Comparateur de maquettes prospectives

- Lors d’un chantier ergonomique, réutiliser le [comparateur `scripts/form-snapshots/comparator.cjs`](scripts/form-snapshots/comparator.cjs), son [lanceur `scripts/form-snapshots/montagny.py`](scripts/form-snapshots/montagny.py) avec `--comparator` et sa [configuration `scripts/form-snapshots/comparator.config.cjs`](scripts/form-snapshots/comparator.config.cjs). Suivre les [commandes et contrôles dans `scripts/README.md`](scripts/README.md#comparateur-de-maquettes-prospectives).
- Alimenter les variantes par extraction automatique et en lecture seule des véritables fiches fictives de Montagny. Utiliser les services, descripteurs et registres de l’application et ses permissions effectives dans chaque interface. Interdire les profils métier rédigés manuellement et la création de données, commandes ou relations fictives pour les maquettes. Partager une même source entre variantes et identifier les transformations demandées par l’arbitrage.
- Régénérer uniquement les maquettes concernées. Préserver les sources, ressources et provenances hors sélection. Conserver les productions sous `audits/`. Le comparateur prospectif, le catalogue de l’interface existante et les références approuvées de non-régression Playwright répondent à trois usages distincts.
