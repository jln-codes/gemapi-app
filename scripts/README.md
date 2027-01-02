# Catalogue des scripts

Lancer les commandes depuis la racine du clone. Les scripts d’installation
modifient l’instance désignée. Conserver les résultats de diagnostic dans
`audits/`. Les suites de qualification résident dans `tests/` et `webapp/tests/`.

## Contrôle du contenu publiable

Depuis la racine du clone, exécuter `python3 scripts/check_public_content.py` après indexation et avant le commit. Le contrôle utilise Git et la bibliothèque standard de Python. Il lit les fichiers de l’index, y compris les ajouts forcés, ou ceux d’une révision avec `--revision SHA`. Il vérifie les exclusions, les noms sensibles, les signatures de secrets et les ressources approuvées par empreinte dans `scripts/ressources-publiables.sha256`. Les contrôles automatiques complètent la revue des sources et de leur provenance.

Exécuter les tests avec `python3 -m unittest discover -s tests -p test_public_content.py`.

La charte cartographique embarquée se vérifie avec `python scripts/check_cartographic_charter.py` (jsonschema). La commande contrôle le manifeste SHA-256, la version, le modèle, le schéma JSON, l’ordre des familles/dimensions et la projection JavaScript. L’option `--write-js` régénère celle-ci exclusivement depuis les fichiers contractuels vérifiés.

## Installation et exploitation locale

| Script | Usage, entrées et dépendances | Effets et sorties |
|---|---|---|
| `install_production.py` | `--target FICHE install\|check\|qgis\|start`. Poste de maintenance PostgreSQL 16+ avec psycopg 3. La commande facultative `qgis DOSSIER` construit le kit de l’instance avec PyQGIS 3.44. Le téléchargement Web est suspendu. | Installe le modèle sous son propriétaire, vérifie les ACL et le HBA, démarre la pile après contrôle. [Procédure](../docs/GEMAPI-DEPLOY-PRODUCTION-01.md) |
| `production_accounts.py` | `--target FICHE` puis `list`, `create`, `profile`, `rotate` ou `revoke`. | Gère les seuls logins individuels de la cible. Saisie masquée ou tube privé, révocation des sessions SQL. |
| `production.py` | Module commun aux deux commandes de production. | Lit la fiche TOML et vérifie destination, propriétaires, groupes, permissions et HBA. |
| `install-demo.sh` | Point d’entrée Bash. Transmet tous ses arguments à Python. `bash scripts/install-demo.sh --help` | Avec les options d’installation, prépare et vérifie la démonstration GEMAPI. |
| `install_demo.py` | Même commande en Python, par exemple `python3 scripts/install_demo.py --start-local`. Ubuntu ou WSL2, Python 3.11+, Docker Compose, client PostgreSQL 16+, PostGIS et accès DBA pour une installation. | Installe modèle, données fictives, compte public, médias et pile Compose. Écrit la configuration privée et l’état de reprise. Le redémarrage réutilise l’installation. |
| `export_montagny.py` | `python3 scripts/export_montagny.py CHEMIN/montagny-920.sqlite --sqlite-923 CHEMIN/montagny-923.sqlite --emprises-924 CHEMIN/emprises-gemapi.csv --output demo/sql --verifier`. Python avec mod_spatialite et bases authentifiées. | Compare les sept lots de la démonstration 911 à la source 920 et aux tronçons et fiches photo qualifiés de la source 923 et aux seules emprises transmises de la référence 924. Sans `--verifier`, écrit les sources SQL. |
| `demo_images.py` | Auxiliaire de `install-demo.sh --ghcr`. Vérifie la révision du clone, récupère les deux images amd64 et vérifie leurs labels OCI. | Enregistre les digests ensemble dans `.gemapi-demo/images.json` et les transmet aux commandes Compose du pilote. |
| `prepare_qgis_demo.py` | `python3 scripts/prepare_qgis_demo.py alice --port-tunnel 55432` depuis la démo installée. | Émet un login SQL individuel et un service libpq privé dont les transactions sont en lecture seule par défaut. L’extension encadre les écritures. Profil Patrimoine par défaut. |
| `qgis_bundle.py` | Sur le poste SIG doté de PyQGIS et du clone de la livraison, `/usr/bin/python3 scripts/qgis_bundle.py --montagny UUID_INSTANCE DOSSIER`. La commande de production utilise le même constructeur après vérification SQL. | Produit le ZIP nommé par l’instance et le SCR, son manifeste et son empreinte. [Accès QGIS à la démo](../docs/GEMAPI-DISTRIBUTION.md#accès-qgis-postgresql) |
| `build-demo-kit.py` | `python3 scripts/build-demo-kit.py SHA APP@DIGEST BASEMAP@DIGEST SORTIE` sur le poste de publication. | Joint les données de Montagny PostgreSQL 911 et produit l’archive du commit et son empreinte SHA-256 selon l’inventaire explicite de `demo_distribution.py`. |
| `demo_distribution.py` et `demo_update.py` | Modules de l’installateur pour le manifeste, les contrôles d’intégrité et `--update-kit INSTALLATION` lancé depuis le nouveau kit. | Remplacent les seuls fichiers distribués et conservent un journal de reprise jusqu’à la vérification finale. |
| `demo_env.py` | Module de l’installateur, appelé à la préparation et à la reprise. Lit le format littéral documenté dans `.env.example`. | La reprise inclut les préférences hydrométéorologiques et la clé radar du backend. La lecture littérale et l’écriture privée atomique sont réutilisables. Les valeurs techniques protégées et les règles de récupération sont propres à la démonstration. |
| `demo_reset.py` | Auxiliaire de `--reset-demo`. Vérifie le volume Docker dédié et prépare le rechargement transactionnel du jeu de données 911. | Recharge les données et médias à partir des sources versionnées, sous le contrôle du pilote. Les reçus suivent leur génération d’origine. |
| `local_postgres.py` | Module auxiliaire de l’installateur. Reçoit le cluster, les paramètres réseau et l’état d’installation du pilote Python. Utilise les outils PostgreSQL, Docker et, selon le cluster, sudo. | Détecte le transport, prépare les règles HBA ou un cluster privé, conserve les sauvegardes locales et recharge PostgreSQL selon le mode. |
| `demo_runtime.py` | Module du pilote et contrôle interne exécuté dans le conteneur avec le mode, le marqueur de base et le groupe patrimonial fournis par l’installateur. Le pilote monte le script puis appelle `python /mnt/demo-runtime.py MODE MARQUEUR GROUPE` avec `seed` ou `verify` dans son environnement SQL et média. | Vérifie la connexion individuelle et les JPEG, initialise le volume média en mode `seed`, retourne l’identifiant de la photographie témoin. Le contrôle HTTP vérifie aussi la lecture protégée. |

Sur un clone neuf, `cp .env.example .env` puis `nano .env` permettent de configurer les fournisseurs avant `bash scripts/install-demo.sh`. Le fichier est créé automatiquement s’il manque. Pour récupérer un ancien fichier local ou externe, utiliser `bash scripts/install-demo.sh --recover-env CHEMIN`. Avec `--prepare-env-only`, la commande sauvegarde l’original, prépare `.env` et quitte avant toute installation. Après rotation des clés, `bash scripts/install-demo.sh --start-local` applique les valeurs aux conteneurs concernés en réutilisant leurs images.

Pour réparer les images ou conteneurs manquants d’une installation terminée, utiliser la commande habituelle `bash scripts/install-demo.sh`. Pour remplacer les données et les médias avec les images existantes, utiliser `bash scripts/install-demo.sh --reset-demo` et confirmer le nom de la base. Les parcours A à F et les commandes de mise à jour séparée ou combinée sont détaillés dans le [guide de déploiement](../docs/GEMAPI-DEPLOY.md).

Le kit accepte `--public-origin https://gemapi.dev` pour enregistrer l’origine HTTPS et sélectionner Caddy public sur socket PostgreSQL natif. Pour une reconstruction publique explicite, `--tls-project PROJET` reprend les volumes TLS existants. L’installateur accepte `--local`, `--private-cluster`, `--prepared`, `--start-local`, `--reset-demo` ou `--rollback-local`. Les options `--cluster`, `--approve-local`, `--database`, `--maintenance-db`, `--db-host`, `--db-port`, `--ca`, `--web-port` et `--env-file` configurent le parcours correspondant. Le retour arrière désactive le login public et restaure le HBA sous conditions. Les prérequis, sauvegardes et procédures de reprise sont décrits dans le [guide d’installation](../docs/GEMAPI-DEPLOY.md).

## Diagnostic météorologique

Utiliser Python avec `requests`, `python-dotenv` et les bindings GDAL (`osgeo`). Lancer en mode module pour résoudre les imports du dépôt. Fournir les clés privées dans l’environnement ou avec `--env-file`. Les sondes interrogent les API WCS Météo-France et consomment des requêtes fournisseur. Donner une petite emprise WGS84 avec `--bbox=ouest,sud,est,nord`. Le défaut historique concerne le Nord de la France.

| Script | Paramètres et résultats |
|---|---|
| `weather/arpege_precipitation_probe.py` | Clé `ARPEGE_API_KEY`. Compare les périodes et échéances ARPEGE. `--find-rain`, `--rain-threshold`, `--max-search-samples`, `--comparison-tolerance`, `--temporal-samples`, `--verify-p1d-sum` et `--verbose` règlent les diagnostics. Synthèse sur la sortie standard et JSON facultatif par `--json-output`. |
| `weather/arome_precipitation_probe.py` | Clés `AROME_API_KEY` et `ARPEGE_API_KEY`, ou une clé ARPEGE autorisée aux deux services. Compare le catalogue AROME et le repli ARPEGE. Accepte `--bbox-source`, `--verify-p1d-sum`, `--verbose`. Écrit les XML, GeoTIFF et le rapport JSON dans un nouveau `--output-dir`. Réutilise les fonctions de la sonde ARPEGE. |

```sh
mkdir -p audits
python3 -m scripts.weather.arpege_precipitation_probe --bbox=4.72,45.61,4.76,45.64 --json-output audits/arpege.json
python3 -m scripts.weather.arome_precipitation_probe --bbox=4.72,45.61,4.76,45.64 --bbox-source Montagny --output-dir audits/arome-montagny
```

## Inventaire photographique des formulaires de Carte

Prérequis : une démonstration avec compte public prérempli et profil Patrimoine, les dépendances Node du clone, Chromium Playwright et Python 3 avec Pillow. Installer les dépendances avec `npm ci`, `npx playwright install chromium` et, si nécessaire, `python3 -m pip install Pillow` dans un environnement virtuel.

```sh
node scripts/form-snapshots/inventaire.cjs --url http://127.0.0.1:8081 --output audits/formulaires-revue
```

Cette commande génère les séries puis l’index comparatif. Ouvrir `audits/formulaires-revue/index.html`. La largeur et la hauteur historiques sont de 1440 × 1000 pixels CSS, au zoom de 100 %. Utiliser la même fenêtre pour comparer deux révisions. L’origine par défaut est celle de la recette historique, sur le port 8081. Employer l’origine indiquée par son propre installateur. La sortie doit être nouvelle et se trouver sous `audits/`. Si elle est omise, le script réserve lui-même un répertoire unique.

| Script | Conditions, options et résultats |
|---|---|
| `form-snapshots/inventaire.cjs` | `--url`, `--output`, `--width`, `--height` et, pour cibler une famille, `--family prestations`. Lit les capacités du modèle PostgreSQL actif et examine les créations permises et l’édition d’un objet représentatif, archives comprises. Produit les PNG, `inventaire.json` et `index.html`. Renvoie un échec en cas d’anomalie de couverture ou de requête interdite. |
| `form-snapshots/probe.cjs` | `node scripts/form-snapshots/probe.cjs --url http://127.0.0.1:8081`. Ouvre puis ferme une session de démonstration et affiche en JSON les capacités de création et d’édition du compte. Accepte aussi les dimensions de fenêtre. |
| `form-snapshots/indexer.py` | `python3 scripts/form-snapshots/indexer.py audits/formulaires-revue`. Relit le manifeste et les PNG, vérifie leurs dimensions, régénère uniquement l’index HTML de la campagne. Requiert Pillow. |
| `form-snapshots/session.cjs` | Module partagé. Analyse les options, crée la destination, ouvre Chromium avec le Service Worker bloqué. Restreint les requêtes à l’origine et aux méthodes de lecture, avec exception pour les POST de session et le calcul des statistiques Base en lecture seule. |
| `form-snapshots/coverage.cjs` | Module Playwright appelé par l’inventaire. Observe les zones imbriquées, y compris le texte multiligne et les listes visibles sur plusieurs lignes, puis les champs et sections, relève leur couverture et produit les vues successives et le PNG intégral à largeur native. Restaure les sections, styles, défilements et la fenêtre après chaque formulaire. |

Les images et le manifeste reflètent les données visibles par le compte de démonstration. La capture n’enregistre aucun formulaire. Pour un mode indisponible ou une famille sans objet d’exemple, consulter la note correspondante dans l’index.

Le test de suppression en édition couvre des témoins dans la CI. Pour
contrôler le point d’entrée pour toutes les familles habilitées sur Montagny
jetable, activer la couverture étendue. Le test annule la confirmation.

```sh
GEMAPI_DELETE_FAMILY_CHECK=1 python tests/model/qualify_base_browser.py gemapi-ui-consolidation.spec.js --grep 'Suppression accessible'
```

### Catalogue graphique à la demande

Depuis la racine du dépôt, utiliser le lanceur [montagny.py](form-snapshots/montagny.py)
avec l’environnement Python de développement et les prérequis locaux des tests
intégrés (PostgreSQL/PostGIS, dépendances de la webapp, Node et Chromium Playwright).
Le lanceur prépare Montagny dans une base jetable, démarre la webapp sur un port
de boucle locale et libère ces ressources à la fin. Il appelle le générateur
[catalogue.cjs](form-snapshots/catalogue.cjs), configuré par
[catalogue.config.cjs](form-snapshots/catalogue.config.cjs). Le navigateur ouvre
les fiches sans enregistrer les formulaires. Installer la locale Linux
`fr_FR.UTF-8` pour garantir les contrôles natifs en français.

Pour les aperçus cartographiques, le navigateur éphémère privilégie
PLANIGNV2 raster. La démonstration autonome lance seulement la webapp.
Indiquer le service cartographique de recette déjà démarré sur la boucle
locale, par exemple avec `--basemap-url http://127.0.0.1:8788`. En appel
direct, le générateur utilise le service de la même origine si aucun
`--basemap-url` n’est fourni. Ce choix se limite à la session de capture.

Le catalogue attend un conteneur Leaflet dimensionné, les géométries visibles
et les tuiles raster chargées et stabilisées avant l’aperçu et avant la vue
intégrale. Un rendu indisponible est signalé dans l’index et le manifeste.
En mise à jour, les PNG précédents de la déclinaison en échec sont conservés.
Les réglages des références Playwright sont indépendants.


Pour une recette générale, générer le catalogue complet, puis ouvrir son
`index.html`. Les déclinaisons applicables apparaissent côte à côte et chaque
famille conserve ses témoins communs. Les PNG s’ouvrent à leur taille originale.
Chaque configuration du catalogue courant utilise une référence. La dernière
capture intégrale valide est prioritaire. La vue écran sert de référence
seulement en l’absence d’intégrale. Un ancien manifeste peut encore mentionner
les deux vues jusqu’au remplacement de la configuration concernée.

```sh
.venv/bin/python scripts/form-snapshots/montagny.py --output audits/catalogue-formulaires
```

Combiner les filtres `--family`, `--mode` et `--interface` pour une
génération ciblée. Ajouter `--update` pour corriger les captures correspondantes
dans une campagne existante en préservant les témoins et les PNG hors sélection.
L’index général et les planches par mode déjà présentes sont régénérés
ensemble. Les PNG précédents devenus obsolètes sont retirés après contrôle
de la couverture conservée, des PNG et de leurs liens dans les index.
En cas de capture en échec, conserver le dernier PNG valide et consigner
l’échec. Une vue écran ne remplace jamais une intégrale existante. Les
exports de revue autonomes et les historiques utiles restent dans un dossier
d’audit distinct, identifié par chantier et révision Git.

Le lanceur peut rouvrir Montagny sur un nouveau port de boucle locale. En cas
d’utilisation directe de `catalogue.cjs --url` avec une démonstration locale
fictive et le compte Patrimoine prérempli, l’origine doit rester identique.

```sh
.venv/bin/python scripts/form-snapshots/montagny.py --output audits/catalogue-formulaires --update --family desordres --mode edition --interface pwa-paysage
python3 scripts/form-snapshots/indexer.py audits/catalogue-formulaires --catalogue
```

Pour relire uniquement les consultations d’une campagne existante, réindexer les
captures par mode. Cette commande produit `catalogue-consultation.html` à côté
de l’index général, sans ouvrir de navigateur ni toucher aux PNG.

```sh
python3 scripts/form-snapshots/indexer.py audits/catalogue-formulaires --catalogue --catalogue-mode consultation
```


Modes : `creation`, `consultation`, `edition`. Interfaces : `base`, `carte`,
`pwa-portrait` (390 × 844) et `pwa-paysage` (844 × 390). Les fenêtres
Desktop utilisent 1440 × 1000 par défaut, réglables par `--width` et
`--height`. Le catalogue ignore les configurations qui ne disposent pas
du parcours demandé. Les objets témoins manquants et les erreurs de
capture figurent dans `catalogue.json` et dans l’index. L’indexeur peut
réassembler le HTML sans ouvrir Chromium. Le manifeste enregistre le SHA Git du
dépôt, la date et la présence de modifications locales pour chaque génération.
Une capture conservée garde sa propre provenance après une mise à jour ciblée.
Pour rattacher la validation à une révision exacte, lancer depuis une copie
propre contenant les sources de la webapp servie.
Les anciens manifestes sans provenance individuelle gardent cette indication.
Un verrou interdit deux mises à jour concurrentes du même catalogue. Après
un arrêt forcé, vérifier que le processus est terminé avant de retirer
`.catalogue.lock`.

```sh
node --test tests/catalogue-storage.test.cjs
```


Le catalogue et ses captures restent hors Git dans `audits/`. Il ne
contient pas la section Navigation PWA. Les références Playwright sont
un jeu distinct de cas représentatifs approuvés pour la non-régression.

La bascule RELEASE-02 appartient au kit historique 800. Le constructeur PostgreSQL 911 installe une base neuve.


### Témoins Montagny par situation

La [matrice commune](../demo/data/temoins_montagny.json) décrit les témoins
par famille et UUID, les situations qu’ils couvrent et les effectifs
vérifiés après reconstruction. Le catalogue et le comparateur utilisent
le même lanceur. Chaque situation remplace le choix de témoin uniquement
pour la configuration ciblée, en conservant les témoins par défaut ailleurs.

```sh
.venv/bin/python scripts/form-snapshots/montagny.py --situation historique-long \
  --mode consultation --interface carte --output audits/historique-montagny

.venv/bin/python scripts/form-snapshots/montagny.py --comparator --situation suivi-mixte \
  --mode edition --interface carte --output audits/edition-berge

.venv/bin/python scripts/form-snapshots/montagny.py --comparator --situation historique-long \
  --mode creation --family observations --interface carte --output audits/creation-visite
```

Le mode est `consultation` par défaut avec `--situation`. En création,
`--family` indique l’objet à créer et le témoin désigne son parent.
Le formulaire doit autoriser le rattachement dans l’interface choisie.
En consultation et édition, `--family` peut préciser la famille du témoin.
`--witness UUID` et `--family` restent utilisables pour viser un autre objet
dans les deux outils. Utiliser un dossier distinct pour comparer deux objets
dans une même configuration du catalogue, ou `--update` pour remplacer la
capture concernée. Toute actualisation conserve les configurations hors sélection.

## Comparaison des consultations

Sur la démonstration jetable, `--mode consultation` conserve les UUID du
comparateur pour ses témoins. Avec `GEMAPI_TEMOINS_SEULS=1`, la campagne
se limite à ces familles. Conserver à part la référence approuvée issue de
la révision avant travaux. Copier son seul dossier `variante-B/` (PNG intégraux
et `index.json` des métadonnées du comparateur avec le nom de fichier `image`)
dans la campagne finale. Réindexer sans nouvelle acquisition.

```bash
lot=audits/GEMAPI-UI-CONSULTATION-02B
.venv/bin/python scripts/form-snapshots/montagny.py --mode consultation --output "$lot/catalogue"
cp -r audits/GEMAPI-UI-CONSULTATION-02A-B-3817609-Linux/variante-B "$lot/catalogue/"
.venv/bin/python scripts/form-snapshots/indexer.py "$lot/catalogue" --catalogue
```

Le rapprochement exige la même famille, le même UUID, le même mode et
la même interface. L’index propose bascule, juxtaposition et taille originale.
Distribuer uniquement l’index, le manifeste et les deux dossiers d’images.
Pour une correction ciblée, ajouter `--update --family digues --interface base`
à la génération. Ne jamais modifier les PNG approuvés.

## Comparateur de maquettes prospectives

Le [comparateur](form-snapshots/comparator.cjs) réutilise le
[lanceur Montagny](form-snapshots/montagny.py), les sessions Chromium et
les parcours du catalogue. Sa [configuration](form-snapshots/comparator.config.cjs)
définit les dimensions et les UUID des témoins de revue 02A. La désignation et
les champs viennent des services et des vues rendues par ce rôle de démonstration.
Le DOM fournit les commandes et les dimensions des aperçus Leaflet. Le service
de consultation fournit la fiche, ses relations et les lectures différées de
suivi. Le navigateur bloque les mutations et les destinations externes.

Depuis la racine, la commande suivante produit les consultations de tous les
témoins configurés, dans les quatre interfaces. `--mode all` couvre les trois
modes et signale les parcours indisponibles pour le rôle. Ajouter
`--all-families` pour parcourir les familles disponibles du registre de
l’application. Réserver ces générations larges à une revue générale.

```sh
.venv/bin/python scripts/form-snapshots/montagny.py --comparator --output audits/comparateur --references audits/catalogue-formulaires/catalogue.json
```

Combiner `--family`, `--mode` et `--interface` pour limiter les parcours.
Une famille hors de la liste de revue utilise la sélection du catalogue.
En consultation et en édition, `--witness UUID` choisit un objet précis de la
famille. En création, le lanceur suit le parcours et le rattachement applicables
découverts par le catalogue. `--update` conserve les cases hors sélection et
la dernière source valide en cas d'échec. Le SHA et la date sont propres à
chaque case. Ouvrir `index.html` ou extraire `comparateur.zip` dans un dossier
quelconque pour le lire sans serveur.

```sh
.venv/bin/python scripts/form-snapshots/montagny.py --comparator --output audits/comparateur --update --family desordres --mode consultation --interface base --basemap-url http://127.0.0.1:8788
```

Comme pour le catalogue, `--basemap-url` peut indiquer un distributeur raster
de recette sur la boucle locale. Les aperçus capturés sont repérés et
dimensionnés par les conteneurs Leaflet rendus. Un aperçu indisponible est
signalé. Pour conserver un accès à une image de référence existante, passer
`--references audits/CAMPAGNE/catalogue.json`. Le comparateur reprend la
référence intégrale ou écran correspondant au même mode, à la même interface
et au même UUID. Cette commande laisse le catalogue et ses PNG en place.
Omettre `--references` si le catalogue local n’existe pas. Pour la revue 02A,
les huit témoins configurés comprennent la commune de Beauvallon, le Béal de
Mons, le SE, l’aménagement, la digue, la vanne de régulation, le désordre et
la prestation. Les désignations et les actions restent celles de l’extraction.

Pour réviser seulement la composition dans un dossier de travail déjà extrait,
reconditionner les ressources et le ZIP sans démarrer PostgreSQL ni Chromium.
La provenance des fiches reste intacte. La révision globale identifie le rendu.

```sh
node scripts/form-snapshots/comparator.cjs --render-only --output audits/comparateur
```

Le dossier [comparator/](form-snapshots/comparator/) contient le rendu commun.
Ajouter une variante dans `variants.js` et ses règles de présentation dans
`variants.css`. Chaque variante reçoit la même fiche extraite dans `data.js`.
Les transformations autorisées du lot 02A sont déclarées dans
`consultationPolicy`. Documenter tout nouvel arbitrage métier avant de changer
cette politique. Les opérations d'écriture, de rapport et de navigation vers
l'application sont représentées dans l'archive. Les informations et médias
embarqués peuvent être consultés localement.

#### Revue de composition et préparation de la comparaison 02B

La revue courante se trouve dans `audits/GEMAPI-UI-CONSULTATION-02A-B/`.
La page d’accès **locale** distingue les propositions et le catalogue exhaustif
de l’existant. Elle reste hors du ZIP autonome, qui embarque uniquement les
références des témoins. Le dossier antérieur `GEMAPI-UI-CONSULTATION-02A-final`
conserve la revue de départ.

```sh
revue=audits/GEMAPI-UI-CONSULTATION-02A-B
xdg-open "$revue/acces.html"
xdg-open "$revue/index.html"
xdg-open audits/GEMAPI-UI-CONSOLIDATION-01/catalogue-montagny-exhaustif/index.html
# Après une modification de présentation du comparateur
node scripts/form-snapshots/comparator.cjs --render-only --output "$revue"
GEMAPI_COMPARATOR_CHECK="$revue" node --test tests/comparator.test.cjs
```

1. Choisir le témoin et l’interface. B est l’orientation approuvée. Base
   s’adapte à la fenêtre et **Taille de référence** restitue 1440 × 1000.
   Base et PWA paysage (844 × 390) affichent une proposition à la fois.
   Carte (448 px) et PWA portrait (390 × 844) permettent la juxtaposition
   explicite. Le changement de variante individuelle conserve les ouvertures
   et la galerie courante. Le lien Application ouvre le PNG original.
2. Examiner B et, au besoin, A et C dans les deux thèmes. Se référer au
   [contrat de composition](../webapp/README.md#contrat-de-composition-graphique).
   Choisir `--update --family ... --interface ...` uniquement lorsqu’une
   extraction doit changer. Pour les cartes Base et PWA, le distributeur IGN de
   recette est nécessaire au nouveau cadrage Leaflet avant capture.
3. La fiche de revue trace les déplacements et retraits de commandes.
   « Ouvrir dans Vues » rejoint la navigation. Les créations rejoignent
   le patrimoine ou le suivi concerné. Les actions terrain rapides restent
   en pied. Dans le menu ⋮ de consultation, ordonner la disposition,
   Ouvrir dans Vues, Éditer un rapport (Desktop) et les opérations métier,
   selon les capacités. La suppression se trouve dans le formulaire d’édition.
   La commande Reclasser en PWA est une
   proposition explicitement tracée dans la fiche de revue, issue de la
   capacité de reclassement réellement extraite et de la fiche modifiable.
   Elle ne correspond pas encore à une mutation terrain disponible.
   Carte Desktop omet l’aperçu ; la PWA portrait et paysage le
   présentent en haut. Carte et PWA omettent Localiser. Pour une ancienne
   extraction sans PNG PWA, réutiliser uniquement l’aperçu Base de la même
   fiche et des mêmes capacités. Ne pas recapturer pour un simple changement
   de composition. La fiche de revue indique l’origine et le fichier de
   l’aperçu ; les commandes extraites figurent dans `source.transformations`.
   Les autres interfaces
   peuvent compléter un libellé ou une date à partir du même objet, à fiche
   et capacités identiques. Les positions de repérage (point, début/fin,
   centroïde, centre d’emprise) sont dérivées de la géométrie effective brute
   en utilisant les projections métier existantes et proj4 livré. Le manifeste
   conserve ces valeurs dérivées séparément des extraits, y compris en
   `--render-only`. Aucun niveau de précision n’est déduit d’une chaîne
   arrondie ; les anciens inventaires de sommets ne sont pas restitués.
   Le suivi compact utilise les historiques et albums lus indépendamment
   de leur présence dans le DOM. Les anciens extraits peuvent être complétés
   à partir du même témoin dans les autres interfaces si lecture, capacités
   et relations concordent. Les albums de patrimoine gardent le périmètre
   direct ou explicitement associé du service de suivi. Un extrait partiel
   ne doit pas recevoir les médias du dossier complet. La fiche de revue
   identifie les compléments et les commandes prospectives. Les tests
   comparent les contenus et commandes communs de Carte et PWA sans PNG
   supplémentaires.
4. Choisir B seule et ouvrir **Fiche de revue**. Vérifier UUID, famille, mode,
   interface, dimensions cibles et effectives, thème, volets, photographie
   active et propriétaire, révisions et état Git du rendu et des extractions.
   La hauteur cible libre de Carte vaut `null`. L’option `--references`
   accepte aussi le rendu seul pour renseigner les provenances du manifeste
   sur identité et empreinte PNG identiques. Laisser inconnue toute information
   absente. Ne figer que les fiches B approuvées explicitement sur un rendu
   propre, avec le ZIP inchangé et leur fiche de revue dans un audit distinct.
5. En 02B seulement, rapprocher la proposition retenue et la capture réelle
   du `catalogue.json` par famille, `witness.id` et case `mode:interface`.
   Vérifier les dimensions de `viewport`, le thème et le même état de lecture
   avant comparaison à largeur native par bascule ou juxtaposition. Limiter
   cette présentation dans le catalogue aux témoins approuvés. Ne produire
   aucune nouvelle référence Playwright à partir de ces maquettes.

```sh
node --test tests/comparator.test.cjs
GEMAPI_COMPARATOR_CHECK=audits/comparateur node --test tests/comparator.test.cjs
```

Le contrôle Chromium est destiné à un échantillon comprenant au moins deux
configurations, dont une fiche Base avec relations et photos. Il vérifie le
contenu commun, l'identité des commandes, les dimensions cibles, les liens
d'images, les empreintes des ressources et le fonctionnement autonome. Une
passe ciblée répétée doit retrouver les mêmes données, capacités et commandes
pour les mêmes témoins, hors métadonnées de génération.

Le comparateur présente des **propositions**. Le [catalogue](#catalogue-graphique-à-la-demande)
présente des captures de **l'application existante**. Ces deux productions de
revue restent dans `audits/`. Les références graphiques Playwright constituent
le jeu représentatif approuvé et versionné pour la **non-régression**.

#### Revue des panneaux de suivi B1/B2

Utiliser `--comparator --followup` avec une ou plusieurs options `--situation`
de la [matrice Montagny](../demo/data/temoins_montagny.json). Un seul lancement
reconstruit et vérifie la démonstration jetable, puis extrait les mêmes UUID
dans Base, Carte, PWA portrait et PWA paysage. La désignation brute provient
de `champs.designation` dans le service de consultation, y compris si le
libellé de navigation a été complété par l’API. La même fiche alimente B1
(désignation, puis date ou période) et B2 (date ou période, puis désignation
si elle existe). B2 est la référence validée et le choix affiché par défaut.
B1 reste disponible pour la comparaison. Les en-têtes principaux utilisent
la désignation comme titre et les alignements R2 dans les deux vues.

Pour les prochaines maquettes, réutiliser `followupEntry` et ses styles
responsives. Le composant reçoit l’identité de l’objet et les propriétés
extraites, puis compose date, désignation et états selon la largeur
disponible. Les en-têtes restent dans le compositeur des fiches. Présenter
directement l’observation unique et ses photos. Ouvrir les historiques
multiples en liste avec accès à la galerie V4. Utiliser `photoGallery` et `photoFiliation` pour
afficher les liens métier et la date d’observation indépendamment des
métadonnées de prise de vue. [Source DOM](../webapp/frontend/js/entity-graphics.js) ·
[CSS commun](../webapp/frontend/css/entity-graphics.css) ·
[Adaptateur de revue](form-snapshots/comparator/followup.js)

La composition 03D, dont les listes B2, vaut aussi hors `--followup`.
Le comparateur remonte la structure effectivement consultable et utilise
`entity-graphics.js` et `entity-graphics.css` embarqués par `packageBundle`.
Les anciennes extractions et variantes gardent leur présentation indépendante.
Vérifier sur chaque témoin les informations techniques, relations, commandes,
modes, changements de propriétaire et dispositions paysage, en distinguant
capture applicative et simulation. Vérifier la propagation DOM puis CSS
dans la copie isolée avec `GEMAPI_GRAPHICS_CHECK=1 node --test tests/comparator.test.cjs`.
Une mise à jour du rendu seul ne remplace jamais les PNG réels.
Le profil dédié permet de comparer B1 et B2. Le cadre A/B/C reste disponible.
Pour un ajustement approuvé, modifier une seule fois la source dans
`webapp/frontend`. La fonction `packageBundle` copie automatiquement ces deux
ressources dans le dossier autonome et le ZIP. Vérifier les imports et la
propagation d’un changement isolé avec `node --test tests/comparator.test.cjs`.
Les adaptations spécifiques à une proposition restent dans le comparateur
jusqu’à validation. [Répartition des responsabilités](../webapp/README.md#socle-graphique-partagé).

```sh
revue=audits/suivi-montagny-candidat
.venv/bin/python scripts/form-snapshots/montagny.py --comparator --followup \
  --output "$revue" --basemap-url http://127.0.0.1:8788 \
  --situation observation-unique-sans-photo --situation observation-unique-avec-album \
  --situation historique-long --situation suivi-mixte --situation listes-longues \
  --situation prestation-multi-rattachements --situation prestation-sans-designation
xdg-open "$revue/index.html"
GEMAPI_FOLLOWUP_CHECK="$revue" node --test tests/comparator.test.cjs
```

Pour une seule fiche, limiter la commande à `--situation historique-long`
et éventuellement `--interface pwa-portrait`. Ajouter `--update` sur un dossier
candidat existant. Pour le style seul, réutiliser ses données avec
`node scripts/form-snapshots/comparator.cjs --render-only --output "$revue"`.
Garder les références validées figées dans un dossier distinct avant modification.
Pour la revue V4, ajouter à la commande des sept situations ci-dessus les options suivantes.

```sh
  --followup-states \
  --situation observation-sans-designation-avec-photo \
  --followup-witness observations:5d0eebc5-25f2-500d-ab1d-e29985b0c480
```

Le dernier UUID est celui de l’observation directe à plusieurs photos liée au
témoin de suivi mixte. L’option répétable `--followup-witness famille:UUID`
complète la matrice pour examiner une fiche liée. `--followup-states` ajoute
les captures applicatives pertinentes au même ZIP pour chaque fiche sélectionnée.
La fiche initiale, l’observation dépliée, la galerie et le changement de photo
restent accessibles depuis la barre du comparateur. Les identifiants des
photos et propriétaires ainsi que les fichiers manquants figurent dans
`states` de chaque cellule de `data.js`. Sans cette option, `--references`
permet de reprendre une capture du catalogue de même UUID et interface.
Le rendu seul conserve les captures. Pour les actualiser après une modification
applicative, relancer la sélection concernée avec `--update --followup-states`.

`GEMAPI_FOLLOWUP_CHECK` attend les sept situations initiales dans les quatre
interfaces et contrôle aussi les fiches supplémentaires de cette revue.
`GEMAPI_GRAPHICS_CHECK=1 node --test tests/comparator.test.cjs` suffit pour
vérifier dans Chromium qu’une modification isolée de la légende commune
se propage au rendu avec les styles des hôtes et à l’archive extraite.
Les tests ne réécrivent aucune référence.

## Qualification des rapports de prestations

Le banc `python tests/model/qualify_prestation_reports.py audits/rapports-01-nouvelle-recette` reconstruit Montagny sous PostgreSQL/PostGIS jetable, produit les fiches et synthèses PDF et mesure une charge de 500 prestations supplémentaires sur sa copie locale. Il demande l’environnement Python de la webapp, PostgreSQL, PostGIS et un dossier de résultats neuf. [Contrats et recette manuelle](../docs/GEMAPI-RAPPORTS-PRESTATIONS.md)


Pour assembler les PNG existants d’une revue Playwright, utiliser le mode
`--playwright`. Les chemins du dossier de captures, du rapport et de l’archive
sont relatifs à la campagne. La commande écrit `index.html`. Si `--archive`
est indiqué, elle assemble aussi l’index, les PNG, leurs empreintes SHA-256
et le rapport facultatif. Elle préserve les octets des captures et ne lance
aucune qualification. Pour présenter côte à côte plusieurs interfaces, nommer
les fichiers `base-sujet.png`, `carte-sujet.png` et `pwa-sujet.png`. Les
résultats restent dans `audits/`.

```bash
python3 scripts/form-snapshots/indexer.py audits/MA-CAMPAGNE --playwright references-revue --title "Revue graphique des fiches" --archive revue-graphique.zip --report finalisation.md
```

### Frontal externe

`proxy.py` valide le nom HTTPS et les adresses privées de la fiche du frontal. `install_demo.py` lit `.gemapi-demo/proxy.toml` et `install_production.py start --proxy FICHIER` applique le même contrat. `build-demo-kit.py` et `demo_distribution.py` embarquent et contrôlent les trois fichiers du [mode externe](../docs/GEMAPI-DISTRIBUTION.md#frontal-https-externe).
