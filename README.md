# gemapi.app

gemapi-app est une application web métier centralisée qui repose sur
PostgreSQL/PostGIS et FastAPI. Elle propose une interface web de bureau
avec Carte et Base, et une PWA de terrain. La cartographie s’appuie sur
Leaflet et MapLibre Native.

La démonstration publique est accessible sur https://gemapi.dev. Les fonds
publics restent accessibles. L’ouverture des accès aux données, aux médias
et aux outils protégés dépend de la qualification de chaque opération métier.

Les commandes d’installation, de diagnostic météo et de capture des formulaires sont regroupées dans le [catalogue des scripts](scripts/README.md).

## Démarrer sur la machine locale

### Installer la distribution

Télécharger l’archive et son empreinte depuis GitHub Releases. Vérifier l’empreinte, décompresser dans un répertoire permanent et lancer `bash scripts/install-demo.sh` depuis ce répertoire. Docker Compose, Python 3.11+ et PostgreSQL/PostGIS doivent être disponibles sur le poste Ubuntu ou WSL2 amd64. [Versions distribuées](https://github.com/jln-codes/gemapi-app/releases) · [Archives antérieures à REBASELINE-01](https://github.com/jln-codes/gemapi-app-legacy/releases) · [Guide utilisateur](docs/GEMAPI-DISTRIBUTION.md)

### Développement depuis les sources

Depuis un clone neuf sous Ubuntu ou WSL2, vous pouvez renseigner les clés de vos services externes avant de charger le jeu de données de démonstration.

```bash
cp .env.example .env
nano .env
bash scripts/install-demo.sh
```

Les deux premières commandes sont facultatives. L’installateur crée ou complète `.env` et génère le compte public de démonstration. Après un changement de clé, exécutez `bash scripts/install-demo.sh --start-local` pour appliquer la configuration. [Préparation locale et parcours DBA distant](docs/GEMAPI-DEPLOY.md)

Pour réutiliser les clés d’une ancienne démonstration, lancez `bash scripts/install-demo.sh --recover-env .env` ou indiquez le chemin du fichier source hors du clone. Ajoutez `--prepare-env-only` pour sauvegarder l’original et préparer le fichier maintenant, puis installer plus tard avec la commande habituelle.

Une démonstration installée peut être remise à zéro avec `bash scripts/install-demo.sh --reset-demo`. La confirmation efface les données modifiées et les médias ajoutés, recharge le jeu de référence et renouvelle la génération hors ligne. Les images, le compte et les clés API sont conservés. [Commandes de mise à jour et de réinitialisation](docs/GEMAPI-DEPLOY.md#mettre-à-jour-lapplication-ou-réinitialiser-une-démonstration-existante)

L’image FastAPI utilise Python et GDAL de Debian trixie dans un environnement
virtuel dédié à l’application.

Ouvrir l’adresse indiquée par l’installateur (par défaut http://127.0.0.1:8080/) pour se connecter. Les pages /carte et /base servent aussi le shell technique public. Pour réserver un autre
port à l’installation, utiliser `--web-port`. Le proxy publie seulement sur la boucle
locale. Le renderer et FastAPI restent sur le réseau Compose. Les fonds IGN
nécessitent un accès aux services cartographiques publics. Le sélecteur signale
l’indisponibilité d’un fond et dispose du repli OpenStreetMap. Dans le réseau
Compose, le renderer distingue la vivacité (`/live`) de la disponibilité du
moteur Épuré (`/health`). Les catalogues WMTS restent consultables pendant
une panne d’Épuré.

Le socle démarre sans PostgreSQL. La connexion métier de chaque instance utilise `DATABASE_URL` et
`DATABASE_SCHEMA` dans sa configuration privée. Les DSN facultatifs
`DATABASE_READONLY_URL` et `DATABASE_AI_READONLY_URL` doivent viser la même
base avec les rôles restreints correspondants. La production démarre sans connexion SQL. Seul le préremplissage optionnel de démonstration vérifie son compte public au démarrage. L’installation SQL est explicite. Voir le [contrat de connexion et d’exploitation](docs/GEMAPI-AUTH.md). Les instances démo et réelle
auront chacune leur origine, leur configuration et leurs volumes.

Le volume `media` est privé et distinct du volume de cache cartographique.
`GET /api/health` mesure la vivacité HTTP. Les conditions et résultats de
qualification propres à chaque poste figurent dans son répertoire local `audits/`, exclu de Git.

## Administrer une installation de production

La DSI configure le service et l’accès à une seule destination PostgreSQL/PostGIS. Le DBA installe le modèle de gemapi-app et gère les comptes et les concessions. [Contrat d’exploitation](docs/GEMAPI-AUTH.md) · [Modèle et permissions](model/README.md)

## Modèle, démonstration et QGIS

La branche `development` installe le modèle PostgreSQL 904 (v0.9.4) dans un schéma neuf. La reconstruction locale de Montagny charge les sources PostgreSQL et produit 90 fichiers indépendants à partir des cinq JPEG du clone pour 110 fiches photo dont 20 absences volontaires. La webapp vérifie le catalogue à la connexion. [Installation et permissions](model/README.md) · [Démonstration](demo/README.md) · [Contrat de saisie](docs/GEMAPI-MUTATIONS.md) · [Dossier terrain](docs/GEMAPI-TERRAIN.md)

L’extension QGIS PostgreSQL intégrée est un client complémentaire qui s’adapte au modèle de gemapi-app. Le téléchargement du kit depuis Base est temporairement suspendu. Les connexions PostgreSQL directes autorisées restent possibles.

gemapi-qgis est un projet indépendant qui repose sur SQLite/SpatiaLite et QGIS. Les deux projets partagent un contrat métier, notamment les concepts et règles de rattachement, et font évoluer indépendamment leur architecture, leurs schémas physiques et leurs versions de modèle. gemapi-app conçoit ses fonctionnalités indépendamment de QGIS et de QField. [Règles d’architecture](AGENTS.md#règles-prioritaires--indépendance-architecturale-de-gemapi-app)

## Licences

Le socle web dérivé de Digues App relève de la licence Apache 2.0. L’extension QGIS GEMAPI-App est diffusée sous GPL-2.0-or-later pour ses apports originaux. Les composants tiers conservent leurs licences et attributions. [Licence du socle](LICENSE) · [Mentions](NOTICE) · [Licence incluse dans le ZIP du plugin](plugin/gemapi_app/LICENSE)

[Packages Python, stockages et mise à jour d’une installation](docs/GEMAPI-NOMENCLATURE.md)
