# Nomenclature et mise à jour d’une installation

L’application s’appelle **gemapi.app**. La démonstration publique est accessible sur https://gemapi.dev.

| Composant | Nom |
|---|---|
| Dépôt principal et nom recommandé pour les nouveaux clones | `jln-codes/gemapi-app`, répertoire `gemapi-app` |
| Dépôt de l’extension QGIS autonome | `jln-codes/gemapi-qgis` |
| Dépôt historique | `jln-codes/gemapi-app-legacy` |
| Distribution et import Python principaux | `gemapi-app`, `gemapi` |
| Distribution et import du backend | `gemapi-webapp`, `gemapi_webapp` |
| Répertoire d’installation du plugin QGIS | `gemapi_app` |
| Images de distribution locales | `gemapi-app`, `gemapi-basemap` |
| Références prévues sur GHCR | `ghcr.io/jln-codes/gemapi-app`, `ghcr.io/jln-codes/gemapi-basemap` |

Le point d’entrée ASGI est `gemapi_webapp.app:app`. Installer les deux wheels issues de la même révision dans un environnement dédié ou utiliser l’image applicative. Le projet `gemapi` disponible sur PyPI appartient à un autre éditeur et utilise aussi le nom d’import `gemapi`. Un environnement Python neuf évite que ses fichiers recouvrent ceux de GEMAPI. Le dossier du plugin QGIS `gemapi_app` est indépendant des deux wheels. [Projet homonyme sur PyPI](https://pypi.org/project/gemapi/) · [Normalisation des noms de distributions](https://packaging.python.org/en/latest/specifications/name-normalization/)

## Préparer les images de distribution

Construire les deux images locales depuis la même révision. La surcharge de distribution fixe les noms d’images et la source OCI. L’installateur continue à utiliser les images propres au projet de chaque installation.

```sh
docker compose --env-file /dev/null -p gemapi-distribution \
  -f compose.yaml -f docker/compose.images.yaml build app basemap
```

Le projet historique `gemapi-dev` désigne la pile Compose sans nom explicite. Le conserver pour retrouver ses volumes. Les installations de démonstration gardent l’identifiant généré et enregistré dans leur configuration. Les tags d’images de distribution sont indépendants du nom du projet et de ses volumes.

## Préparer le renommage sur GitHub

Après validation du lot, comparer les identifiants des dépôts, les pointes des branches `development` et `main` et les tags avant et après l’opération. Renommer d’abord le dépôt QGIS autonome de `gemapi-app` vers `gemapi-qgis`, puis le dépôt principal de `gemapi-dev` vers `gemapi-app`. Utiliser l’opération de renommage GitHub sur chaque dépôt existant, ce qui conserve son historique et son identifiant. Le dépôt `gemapi-app-legacy` garde son URL. L’ancienne URL QGIS est réattribuée au dépôt principal. Les clones QGIS doivent donc actualiser leur remote explicitement. [Renommer un dépôt GitHub](https://docs.github.com/fr/repositories/creating-and-managing-repositories/renaming-a-repository)

Après les deux renommages, exécuter les commandes depuis chaque clone existant sous Ubuntu, WSL2 ou Git Bash. Examiner `git status --short --branch` et `git remote -v` avant la modification. Les commandes ci-dessous supposent un remote `origin` en HTTPS.

```sh
# Clone du produit principal, y compris si son répertoire s’appelle encore gemapi-dev
git remote set-url origin https://github.com/jln-codes/gemapi-app.git
git fetch origin
git branch -vv
git ls-remote --heads origin development main
```

```sh
# Clone de l’extension QGIS autonome
git remote set-url origin https://github.com/jln-codes/gemapi-qgis.git
git fetch origin
git branch -vv
git ls-remote --heads origin
```

Pour les remotes SSH, remplacer l’URL par `git@github.com:jln-codes/gemapi-app.git` ou `git@github.com:jln-codes/gemapi-qgis.git`. Si une URL de push distincte est configurée, appliquer le même changement avec `git remote set-url --push origin URL`, puis vérifier `git remote -v`. Sur la branche souhaitée et avec un arbre propre, intégrer uniquement une avance rapide avec `git merge --ff-only origin/development` ou `git merge --ff-only origin/main` selon la branche courante. Une divergence appelle une revue du travail local.

L’URL Git et le chemin du clone sont indépendants. Pour une installation existante, effectuer la mise à jour dans son répertoire actuel. Un cluster PostgreSQL privé et ses sauvegardes HBA référencent des chemins absolus, et Compose rattache ses conteneurs au chemin du projet. Le nom `gemapi-app` s’applique directement aux futurs clones. Le déplacement d’un clone déjà installé relève d’une opération de maintenance distincte avec sauvegarde SQL, médias et état local.

## Mise à jour de la configuration

1. Conserver le nom de projet Compose, l’origine publique (protocole, hôte et port), la destination PostgreSQL, le schéma, la génération des données et les chemins hôtes des médias. Relever les montages des services et leurs volumes existants avant la mise à jour. Une sauvegarde associant base et médias reste la procédure d’exploitation.
2. Dans un fichier d’exploitation contenant une ancienne variable spécifique au produit, remplacer le préfixe `DIGUES_` par `GEMAPI_` sur le **nom** de la variable, en conservant sa valeur privée. Examiner notamment les suffixes `ENVIRONMENT`, `HELP_ROOT` et `REPOSITORY_ROOT`. Si les deux noms figurent déjà dans le fichier, résoudre la différence avant de relancer le service. Les paramètres libpq, fournisseurs et identifiants d’authentification gardent leurs noms.
3. Pour un Compose personnalisé, mettre à jour les chemins sources des montages du catalogue et des produits cartographiques vers `webapp/backend/gemapi_webapp/`. Le rendu monte désormais le même volume de cache sous `/var/cache/gemapi/basemaps`. Conserver la source effective du montage. Le volume média reste monté sous `/var/lib/gemapi/media`. Comparer les sources rendues avec les montages relevés avant le remplacement des images. Ne jamais utiliser `down -v` pour cette mise à jour.
4. Depuis le répertoire installé, reconstruire avec `docker compose build app basemap`, puis appliquer avec `bash scripts/install-demo.sh --start-local`. Pour une installation enregistrée avec `.env.demo`, passer ce fichier à la construction via `docker compose --env-file .env.demo build app basemap`. Rouvrir Carte et Base sur leur origine habituelle après la reconnexion. Réserver `--reset-demo` à une remise à zéro voulue du jeu de données et des médias.
5. Ouvrir un dossier terrain déjà préparé avec son code personnel, contrôler les originaux et les opérations en attente avant toute synchronisation. Le coffre conserve son nom physique, son contexte chiffré et sa génération. Les cookies, les codes et les noms de fichiers photographiques conservés dans le SQL ne sont pas réécrits.

## Stockage sur un appareil

Les préférences de sélection, d’ouverture dans un autre onglet et de suivi GPS, l’identifiant client et la mémoire de conversation reprennent la valeur antérieure à la première lecture. Une valeur déjà enregistrée sous le nouveau nom prévaut. En cas de quota plein, la lecture de la valeur antérieure reste possible. Un suffixe de contexte est conservé à l’identique.

Pour les fonds préparés, les brouillons GPS historiques et la projection locale historique sans contexte, l’application conserve la base IndexedDB déjà présente. Les paquets conservent le préfixe de cache associé à leur base physique. Sur un navigateur proposant l’énumération IndexedDB, une installation neuve crée les stockages avec les nouveaux noms. Si les deux générations existent, l’application conserve les deux et signale le conflit. Sur un navigateur sans énumération, elle utilise le nom historique. Le coffre terrain personnel utilise déjà la nomenclature GEMAPI. Le Service Worker met à jour son shell public selon son identifiant de build.

Le plugin QGIS garde son répertoire installé `gemapi_app`, ses paramètres QGIS et les identifiants de relations du QGZ. Les noms des digues, de leurs repères et des objets PostgreSQL sont ceux du modèle métier. Les références au donneur et les mentions de licence restent attachées aux sources.

Le discriminant persistant du corpus documentaire historique est conservé. Les documents déjà indexés et leurs fragments gardent leurs identifiants SQL.
