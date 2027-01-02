# Installer la démonstration GEMAPI

Le modèle métier définit les tables, les relations et les permissions communes à toutes les installations. L’installation de démonstration charge le jeu de données de démonstration et configure son compte public. Chaque installation de production utilise le même code et le même modèle avec sa propre base ou son schéma dédié, ses comptes et ses données.

## Installer le kit de démonstration

Le kit amd64 contient les fichiers de déploiement, le modèle et le jeu de référence. Télécharger le fichier `gemapi-demo-<SHA>.tar.gz` et son fichier `.sha256` dans une même [publication GitHub](https://github.com/jln-codes/gemapi-app/releases). Vérifier l’empreinte dans le répertoire de téléchargement, décompresser dans le répertoire choisi, puis exécuter `bash scripts/install-demo.sh` depuis le dossier extrait. Le manifeste désigne les digests OCI de la même révision, le modèle SQL et les empreintes des fichiers. Le pilote sélectionne les images précompilées automatiquement. [Commandes d’installation, d’arrêt et de mise à jour](GEMAPI-DISTRIBUTION.md)

### Mise à jour d’une démonstration installée par kit

Le remplacement en place exige les mêmes empreintes du catalogue SQL, des permissions, des compléments territoriaux et du plan photographique. Le jeu SQL de référence peut évoluer sans être chargé dans la base existante. Garder l’archive précédente et une copie intacte du nouveau kit pour appliquer l’ancienne paire avec `--kit-source`. Le remplacement refuse les fichiers distribués modifiés et préserve les fichiers locaux hors inventaire. Le journal de remplacement réserve l’installation jusqu’à la fin de la reprise du même kit. En cas d’interruption du redémarrage, revenir dans le répertoire installé et relancer la commande nominale. [Retour applicatif et reset](GEMAPI-DISTRIBUTION.md#retour-applicatif)

Le pilote exige une installation dotée d’un manifeste. Conserver le répertoire absolu de l’installation, son projet Compose, son origine HTTP, sa destination PostgreSQL et son schéma. Les montages et les configurations du cluster privé peuvent dépendre de chemins absolus. Relever les montages effectifs avant le changement d’images et préserver les volumes de médias et de caches. Une installation issue d’un clone utilise le parcours GHCR depuis ce clone.

### Publier une distribution par révision

Sur `main`, le workflow qualifie le kit de la révision. Après la publication réussie des deux images GHCR, un job génère l’archive et son empreinte à partir des digests vérifiés. La release `dist-<SHA complet>` est attachée à ce même commit. Le préfixe `dist-` distingue ces références des futurs tags applicatifs `app-v…`.

## Images précompilées

Distribuer ensemble les deux catalogues de la révision sous `webapp/backend/gemapi_webapp/`. Le fichier `basemaps.toml` décrit les fonds, leur diffusion et leurs droits. Le registre `cartographic_caches.json` définit seul les politiques de cache, les répertoires, les durées, la capacité et la réserve disque. Chaque fond utilise le produit de même identifiant. Le registre comprend aussi les produits techniques comme le LiDAR.

Le mode distribué nécessite Git, Bash, Python 3.11+, Docker Engine avec Compose prenant en charge `!reset` (utiliser Compose 2.24.4+), une machine linux/amd64 et les prérequis PostgreSQL/PostGIS du parcours choisi. Les dépendances système et les bibliothèques de l’application et du renderer sont installées sur le runner de construction. Le poste doit pouvoir télécharger depuis GHCR et Docker Hub. Les fonds publics nécessitent l’accès à leur fournisseur.

Après publication des deux packages, définir `REVISION` avec le SHA Git complet de la qualification de **main**. Sur un nouveau poste :

```bash
git clone https://github.com/jln-codes/gemapi-app.git
cd gemapi-app
git switch --detach "$REVISION"
bash scripts/install-demo.sh --ghcr
```

Le pilote télécharge `ghcr.io/jln-codes/gemapi-app:sha-<SHA>` et `ghcr.io/jln-codes/gemapi-basemap:sha-<SHA>`, vérifie la provenance OCI, l’architecture et la révision, puis fixe les deux digests dans `.gemapi-demo/images.json`. Les vérifications ultérieures utilisent ces digests et retéléchargent une image absente. La surcharge de distribution retire les deux instructions de build du modèle Compose. Le proxy utilise l’image officielle `caddy:2-alpine`. Les catalogues, le Caddyfile, le SQL et le jeu de démonstration proviennent du même checkout. Conserver les fichiers versionnés de déploiement propres et le répertoire privé de l’installation.

| Opération dans le répertoire installé | Commande |
|---|---|
| Vérifier ou reprendre la démonstration | `bash scripts/install-demo.sh` |
| Démarrer avec la paire enregistrée | `bash scripts/install-demo.sh --start-local` |
| Arrêter les services du projet, en conservant les volumes | `docker compose stop` (utiliser `--env-file .env.demo` pour un ancien fichier opérateur alternatif) |
| Réinitialiser volontairement données et médias | `bash scripts/install-demo.sh --reset-demo`, puis confirmer le nom de la base |
| Développer et construire localement | Dans un clone de développement distinct, `bash scripts/install-demo.sh` |

### Mise à jour, reprise et retour à une paire compatible

Vérifier la compatibilité du modèle et du stockage terrain de la révision visée. Noter le SHA actuellement installé. Fermer les sessions, conserver l’origine HTTP, le chemin du clone, le projet Compose, la configuration et les volumes. Une session web se reconnecte après remplacement du backend. Dans le clone installé :

```bash
git fetch origin main
git switch --detach "$REVISION"
bash scripts/install-demo.sh --ghcr
```

Pour revenir à la version précédente, répéter avec son SHA distribué compatible. La commande ordinaire vérifie l’installation existante et utilise ses médias et identités. Le changement de paire n’exécute aucune migration. Après un échec au build de basemap dans une installation depuis les sources, utiliser le même parcours dans le clone initial : le marqueur SQL identifie la base préparée, et l’amorçage des médias vérifie chaque original existant avant de compléter les fichiers manquants. Garder `.gemapi-demo/`, le fichier opérateur et les volumes. Pour les opérations Compose susceptibles de créer des conteneurs, utiliser l’installateur afin qu’il applique les digests. Le parcours de développement depuis les sources est détaillé plus bas.

### Qualification et première publication sur GHCR

Un push sur `development` lance les tests frontend, PostgreSQL/PostGIS et Chromium de `geometries.yml`. La chaîne **Images GEMAPI** s’exécute sur `main`, après un push ou un lancement manuel depuis cette branche. Elle construit les deux images amd64 depuis une archive Git propre, puis qualifie les installations sur un cluster PostgreSQL temporaire et un registre de boucle locale. Le workflow historique `rebaseline.yml` reste désactivé dans GitHub Actions.

Après validation humaine du rapport, ouvrir une PR de `development` vers `main`, examiner le diff, puis approuver la fusion. Le push sur `main` lance une qualification de **son propre SHA**. Seul le job de publication sur `main` reçoit `packages: write`. Il charge les images qualifiées transmises par le premier job et utilise le `GITHUB_TOKEN` de ce dépôt. Le label OCI source associe les packages à `jln-codes/gemapi-app`.

Les deux tags `sha-<SHA complet>` sont contrôlés avant la promotion de `latest`. GHCR traite chaque écriture de tag séparément : une coupure peut laisser un seul tag SHA ou un alias mobile partiellement promu. Utiliser uniquement une paire dont le job de publication est vert. Le pilote résout le même SHA pour les deux services et enregistre la paire seulement après les deux contrôles. Un tag SHA pointant déjà vers une autre construction bloque sa réécriture. En cas d’échec transitoire, relancer le job de publication avec les artefacts du même run. Si les artefacts ont expiré et qu’un tag fixe existe déjà avec un contenu différent, publier une nouvelle révision qualifiée. Les digests sont les identifiants immuables du registre.

Pour une version applicative décidée par les mainteneurs, créer le tag Git `app-vMAJEUR.MINEUR.CORRECTIF` sur le commit à promouvoir. La publication reconnaît ce préfixe et applique aux images le tag `vMAJEUR.MINEUR.CORRECTIF`. La version du modèle SQL est suivie séparément.

À la première publication, ouvrir chaque package dans le profil GitHub de `jln-codes`, vérifier le dépôt lié et l’accès Actions, puis utiliser **Package settings → Danger Zone → Change package visibility → Public** et confirmer pour chacun. Cette opération requiert un administrateur. Depuis une configuration Docker sans identifiants GHCR, vérifier les deux pulls par SHA avant d’annoncer la disponibilité publique. [Documentation GitHub Container Registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

## Choisir la commande selon l’état de l’installation de démonstration

La procédure de production, la gestion des comptes, la remise individuelle et la qualification de l’isolation sont décrites dans [DEPLOY-PRODUCTION-01](GEMAPI-DEPLOY-PRODUCTION-01.md).

Les parcours A à F appartiennent exclusivement à l’installateur de démonstration, y compris lorsqu’un DBA prépare son serveur PostgreSQL. Pour la production, la DSI définit la politique de sécurité et le DBA gère les bases, les comptes, les mots de passe et les règles HBA.

| Situation | Commande depuis le clone | Effet |
|---|---|---|
| A · Première installation avec `.env` préparé | `bash scripts/install-demo.sh` après la copie et l’édition de l’exemple | Conserve les réglages utilisateur et complète les paramètres techniques. |
| B · Première installation sans `.env` | `bash scripts/install-demo.sh` | Génère le fichier complet à partir de l’exemple, avec les clés API vides, puis installe le jeu de données de démonstration. |
| C · Clés ajoutées ou modifiées | Éditer `.env`, puis `bash scripts/install-demo.sh --start-local` | Applique les réglages à la pile locale avec les images existantes. Les données, identifiants et UUID sont conservés. Pour le parcours DBA préparé, relancer `--prepared`. |
| D · Vérification ou reprise | `bash scripts/install-demo.sh` | Réutilise l’état privé et la destination enregistrée, contrôle SQL, SCRAM, médias et HTTP. Après une interruption, reprend les étapes identifiables. |
| E · Conteneurs ou images manquants | `bash scripts/install-demo.sh` | Sur une installation terminée, Compose prépare les composants manquants, puis le pilote vérifie la base et les médias et remet la pile en fonctionnement. Le volume média et la base doivent toujours être présents. |
| F · Nouvelle installation après suppression de l’ancienne | `bash scripts/install-demo.sh --recover-env CHEMIN` | Récupère les réglages reconnus dans un nouveau fichier et génère de nouveaux identifiants à l’installation. Pour préparer le fichier puis installer plus tard, ajouter `--prepare-env-only`. |

### Mettre à jour l’application ou réinitialiser une démonstration existante

Pour le parcours de développement depuis les sources, après leur mise à jour, choisir l’opération souhaitée. Les commandes suivantes utilisent le fichier `.env` et le projet Compose de cette installation locale.

| Opération | Commande |
|---|---|
| Mettre à jour l’application en conservant SQL et médias | `docker compose build app basemap && bash scripts/install-demo.sh --start-local` |
| Recharger le jeu de données et les médias avec les images installées | `bash scripts/install-demo.sh --reset-demo` |
| Mettre à jour l’application puis recharger le jeu de données et les médias | `docker compose build app basemap && bash scripts/install-demo.sh --reset-demo` |

La réinitialisation **efface les modifications du jeu de données et tous les médias ajoutés**. Sauvegarder au préalable ce qui doit être conservé, fermer les clients QGIS de cette base et terminer les synchronisations terrain souhaitées. Entrer le nom complet de la base affichée pour confirmer. Une remise à zéro exige une installation terminée, son état privé, les droits DBA d’origine, les images disponibles et le volume média exclusif de cette installation. Pour une ancienne installation ayant enregistré `.env.demo`, ajouter `--env-file .env.demo` aux commandes `docker compose`. Sur un serveur de démonstration préparé, réutiliser l’accès DBA de l’installation et la commande nominale de vérification à la place de `--start-local`.

Le pilote contrôle la configuration de démonstration, l’identifiant du cluster PostgreSQL, le nom et le marqueur de la base ainsi que la provenance du volume. Il suspend la webapp, ferme l’admission de nouvelles connexions ordinaires et attend que l’opérateur ait déconnecté les autres clients. Dans une transaction, il recharge les référentiels du modèle installé et les données de démonstration. Les tables, concessions, comptes, mots de passe et règles HBA sont conservés. Il remplace ensuite les médias à partir des JPEG versionnés, sauvegarde le fichier opérateur avant sa première modification et renouvelle uniquement `FIELD_DATA_EPOCH`. Le serveur refuse dès lors le replay des intentions terrain de l’ancienne génération. Le cache cartographique et `FIELD_INSTANCE_ID` sont conservés.

En cas d’interruption, relancer **la même commande `--reset-demo`**. Le journal privé bloque les redémarrages par l’installateur pendant la remise en cohérence SQL/médias. Garder les clients fermés et utiliser ce parcours jusqu’au contrôle final du login, de Carte et d’un JPEG servi par HTTP. La suppression d’une installation suivie d’une installation neuve relève du cas F et génère une nouvelle identité d’instance.

Chaque installation utilise un seul fichier opérateur. Les sauvegardes privées, le verrou et les marqueurs de reprise servent à la protection et à la vérification de l’installation. La suppression d’une installation relève d’une opération distincte.

## Installation locale sous Ubuntu ou WSL2

Depuis un clone neuf, avec Docker Compose opérationnel pour votre compte et PostgreSQL 16+ et PostGIS 3.3+ installés via les paquets Ubuntu, lancer :

```bash
cp .env.example .env   # facultatif, sur un clone neuf
nano .env              # clés et réglages facultatifs
bash scripts/install-demo.sh
```

Le script inventorie les clusters avec `pg_lsclusters`, identifie Docker Desktop et WSL2 et teste le transport depuis l’image avec l’utilisateur de la webapp. Si plusieurs clusters actifs conviennent, préciser par exemple `--cluster 16/main`. Il présente l’opération à autoriser. Pour une exécution administrée sans question, `--approve-local` vaut accord explicite. L’accès système au propriétaire d’un cluster Ubuntu utilise sudo si nécessaire. Le compte de démonstration reçoit le profil métier Gestion du patrimoine.

- **Socket Unix.** Si le répertoire de sockets peut être monté en lecture seule et que le conteneur atteint le serveur, l’installation utilise le cluster sélectionné. L’installateur sauvegarde le HBA, ajoute en tête trois règles propres au nouveau login (SCRAM local pour la seule démo, refus des autres connexions), puis demande une relecture à PostgreSQL. Le fichier original est sauvegardé avant remplacement atomique. Les clients en cours gardent leurs connexions. Le certificat du cluster peut garder le nom du poste. L’administration passe par le compte système propriétaire et son accès local au rôle DBA.
- **TCP.** L’option `--private-cluster` sélectionne directement une instance dédiée, y compris sur un poste dont les binaires PostgreSQL et PostGIS sont installés sans cluster actif. Si le montage est indisponible, une sonde mesure le trajet réel via `host.docker.internal`. L’installation utilise alors les binaires PostgreSQL du poste pour créer un cluster natif dédié dans `.gemapi-demo/native/`, sous le compte qui lance l’installation. Son serveur écoute sur l’adresse observée et son HBA limite le login à la source Docker qualifiée. Le certificat serveur porte le SAN `host.docker.internal`. La CA publique est montée dans le conteneur et la clé de signature temporaire est supprimée après émission. Le certificat serveur est valable 825 jours. Son renouvellement et la rotation de la CA relèvent de la maintenance du cluster privé. La clé serveur reste dans le répertoire PostgreSQL privé. Le serveur dédié utilise les mêmes images applicatives que le parcours socket. Le compte système propriétaire peut administrer sa propre instance par peer.
- Si le port 8080 est pris, le parcours local choisit un port libre et affiche l’origine à ouvrir. Utiliser `--web-port` pour imposer un port dès la première installation.

### Configurer les services

Aucune valeur à saisir n’est obligatoire. Sur un poste partagé, exécuter `umask 077` avant la copie ou `chmod 600 .env` avant la saisie des clés. Sans fichier préparé, le script prend `.env.example` comme modèle. Avant de compléter un fichier existant, il en conserve une copie privée dans `.gemapi-demo/before-install.env.backup`. Le fichier opérationnel est publié en mode 0600. Les redémarrages et vérifications conservent son contenu et ses commentaires. Seul le compte public dédié à la démonstration est prérempli dans l’écran de connexion.

| Paramètres | Destination et usage |
|---|---|
| `MISTRAL_API_KEY`, `ARPEGE_API_KEY`, `AROME_API_KEY`, `RADAR_API_KEY` | Backend uniquement, pour le chat Mistral, les prévisions Météo-France et le radar. |
| `LEGIFRANCE_ENV`, `LEGIFRANCE_CLIENT_ID`, `LEGIFRANCE_CLIENT_SECRET` | Backend uniquement, pour le connecteur PISTE/Légifrance. L’environnement par défaut est `sandbox`. |
| `INFOCLIMAT_API_KEY` | Backend uniquement. Le cache partagé, les licences et la fréquence de lecture sont décrits dans le [guide de distribution](GEMAPI-DISTRIBUTION.md#pluviométrie-infoclimat). |
| `BASEMAP_CACHE_GENERATION`, `BASEMAP_ADMIN_URL`, `BASEMAP_ADMIN_TOKEN`, `LIDAR_INTERNAL_TOKEN` | Génération du cache pour le renderer, URL de diagnostic pour le backend, jetons internes partagés entre les deux services. |
| `GEMAPI_DIAGNOSTIC_READERS`, `GEMAPI_LIDAR_OPERATORS`, `GEMAPI_LIDAR_CONTROLLERS`, `GEMAPI_PUBLIC_ORIGIN` | Habilitations privées individuelles (tableaux JSON vides par défaut) et origine HTTPS facultative pour le diagnostic. Le compte public Montagny consulte les mesures techniques et le bilan LiDAR de sa démonstration et peut actualiser le diagnostic externe. Les opérations LiDAR requièrent un compte privé habilité. Voir [le contrat des services](GEMAPI-SERVICES.md#habilitations-et-mesures). |
| `LIDAR_PROTOTYPE_ENABLED`, `GEMAPI_ENVIRONMENT` | Diagnostic facultatif côté backend. |
| Limites `AUTH_*` de sessions, de tentatives et de durée | Réglages d’exploitation du backend. Respecter le budget total de connexions indiqué dans le [contrat d’authentification](GEMAPI-AUTH.md). |
| Destination et schéma PostgreSQL, groupe de lecture, paramètres Compose, port et origine HTTP, mode et compte de démonstration, UUID terrain | Générés et protégés. Conserver les valeurs initiales de l’exemple avant la première installation et les valeurs attribuées ensuite. Laisser les deux DSN techniques de lecture vides. |
| Exemples commentés pour maintenance, QGIS ou processus de rendu | À configurer dans le processus concerné. Le plugin QGIS gère séparément sa clé Mistral. |

Saisir une affectation littérale par ligne. Pour une clé contenant un dollar ou des espaces, utiliser des apostrophes, par exemple `MISTRAL_API_KEY='valeur à remplacer'`. Les doublons, les expressions à développer et les paramètres inconnus sont refusés. Une destination PostgreSQL déjà renseignée, un mode de production explicite ou des identifiants attribués à une autre instance demandent un clone distinct. Le projet Compose et ses volumes sont propres à l’installation.

### Réinstaller en récupérant les clés

Sur un clone sans installation, donner à l’installateur le fichier à lire. Pour remplacer un ancien `.env` de démonstration sur place, utiliser la première commande. Pour utiliser un fichier situé ailleurs, choisir la seconde.

```bash
bash scripts/install-demo.sh --recover-env .env
# Ou depuis une sauvegarde privée
bash scripts/install-demo.sh --recover-env /chemin/prive/ancienne.env
```

Pour séparer la préparation et l’installation :

```bash
bash scripts/install-demo.sh --recover-env .env --prepare-env-only
# Plus tard
bash scripts/install-demo.sh
```

Pour un fichier déjà au format actuel récupéré sur place, les commentaires et la disposition de l’utilisateur sont conservés. Une source historique ou extérieure reprend la présentation du nouvel exemple.

La préparation vérifie en lecture seule si des conteneurs Compose dépendent déjà du clone. Elle sauvegarde la source octet pour octet dans `.gemapi-demo/source.env.backup` (0600), puis écrit atomiquement le `.env` (0600) avec les valeurs initiales des paramètres techniques. Une source extérieure reste en place. Si un fichier de destination initial existait aussi, sa sauvegarde est `.gemapi-demo/destination.env.backup`.

Les valeurs reconnues de Mistral, AROME, ARPEGE, Légifrance et Infoclimat sont reprises, ainsi que les limites de sessions et de tentatives, la génération du cache et l’option de diagnostic LiDAR. Infoclimat reste réservé. Les anciennes destinations SQL, les réglages Compose, les comptes, les UUID terrain, les anciennes adresses d’administration et les jetons internes sont écartés. À l’installation, le pilote attribue les nouvelles identités et génère aussi les jetons internes LiDAR et diagnostic de cache si leurs champs sont vides. Les habilitations de diagnostic et de préchargement restent à configurer explicitement pour chaque nouvelle installation. En préparation seule, ces champs conservent les valeurs initiales de l’exemple.

La récupération refuse un clone déjà installé, une sauvegarde homonyme différente, des affectations ambiguës ou le remplacement sur place d’une production. Pour une source extérieure, la destination doit être absente ou conserver les réglages initiaux de l’exemple. Une ancienne configuration de provenance incertaine peut servir de source en lecture seule dans un clone neuf. Après une préparation réussie, lancer simplement `bash scripts/install-demo.sh`.

Après un redémarrage du poste, `bash scripts/install-demo.sh --start-local` démarre le cluster privé TCP si nécessaire et la pile Compose existante. Sur socket, le cluster Ubuntu sélectionné doit être actif. La commande ordinaire Compose convient lorsque PostgreSQL est déjà démarré. Si le shell exporte déjà un hôte DBA distant dans `PGHOST`, passer `--local` pour sélectionner le poste.

### Retour arrière de la préparation locale

```bash
bash scripts/install-demo.sh --rollback-local
```

Le retour arrière vérifie la provenance du cluster et du login, désactive le compte public, ferme ses sessions sur la démo et restaure le HBA à partir de `.gemapi-demo/pg_hba.conf.before`. Il refuse d’écraser une modification intervenue depuis l’installation. Dans ce cas le DBA rapproche le HBA courant et la sauvegarde. Sur le parcours TCP, le cluster privé est ensuite arrêté. La base, les rôles dédiés, les médias et la configuration restent disponibles pour récupération. Pour arrêter aussi les conteneurs, utiliser `docker compose down` avec le fichier d’environnement de l’installation. Le répertoire privé fait partie de la sauvegarde du déploiement.

## Serveur distant ou institutionnel préparé par le DBA

Depuis un clone de la branche `development`, utiliser Docker avec Compose v2, Python 3.11+ et le client `psql` 16+. Préparer un PostgreSQL 16+ accessible en TCP depuis Docker, avec les fichiers d’extension PostGIS 3.3+ installés sur le serveur. Le serveur peut fonctionner sur l’hôte, dans un autre conteneur, ou sur une machine distante. Il reste indépendant des services `app`, `basemap` et `caddy`.

## Préparation autorisée par le DBA

1. Activer TLS sur PostgreSQL. Le certificat doit couvrir le nom DNS ou l’adresse IP utilisés depuis Docker. Avec Docker Desktop sous WSL2, le nom par défaut est `host.docker.internal`. Si ce nom ne figure pas dans le certificat, fournir un endpoint accessible qui figure dans ses SAN ou faire émettre un certificat adapté. Pour une CA privée, transmettre uniquement sa chaîne publique PEM avec `--ca`. L’installateur monte cette chaîne en lecture seule dans l’image standard. Sans `--ca`, le conteneur utilise son magasin de CA système.
2. Autoriser l’adresse source effectivement vue par PostgreSQL depuis Docker. Régler `listen_addresses` et le pare-feu selon le réseau du poste, puis placer les entrées suivantes avant toute règle susceptible de correspondre au login public. Remplacer `192.0.2.25/32` par la source autorisée. Répéter la première ligne si plusieurs sous-réseaux autorisés sont nécessaires. Recharger PostgreSQL via le mécanisme DBA et vérifier que le rechargement réussit.

   ```text
   hostssl gemapi_demo_montagny gemapi_demo_montagny_web 192.0.2.25/32 scram-sha-256
   host    all                  gemapi_demo_montagny_web all           reject
   local   all                  gemapi_demo_montagny_web               reject
   ```

   Le préremplissage rend ce mot de passe accessible aux visiteurs. Les deux refus limitent l’utilisation du login à la base de démonstration en TLS, même si d’autres bases accordent `CONNECT` à `PUBLIC`. Une base nommée avec `--database gemapi_demo_autre` utilise le login `gemapi_demo_autre_web` dans ces règles.
3. Fournir à la commande une session DBA autorisée à créer la base, les rôles dédiés et PostGIS, et à vérifier le HBA. L’installateur vérifie l’accès superutilisateur PostgreSQL. Utiliser un socket Unix d’administration accessible au compte qui lance Docker, ou une connexion TCP DBA en TLS vérifié et SCRAM. La connexion DBA utilise `PGHOST` (défaut `/var/run/postgresql`), `PGPORT`, `PGUSER` (défaut `postgres`), `PGSSLROOTCERT` si nécessaire et `PGPASSFILE` ou le fichier libpq `~/.pgpass` en mode 0600. `--maintenance-db` désigne la base de maintenance (défaut `postgres`). L’accès DBA et l’endpoint vus depuis Docker se configurent indépendamment.

## Installer et ouvrir l’application

Dans un clone neuf, avec un socket DBA autorisé et une CA privée :

```bash
git switch development
PGUSER=postgres bash scripts/install-demo.sh --prepared --ca /chemin/ca-postgresql.pem
```

Passer `--db-host` et `--db-port` si Docker doit joindre un autre endpoint. Si une pile occupe déjà le port 8080, choisir `--web-port 8081`. Les installations historiques configurées avec `--env-file .env.demo` conservent le chemin enregistré. Le choix de ce nom pour une installation séparée reste explicite. Chaque installation utilise un projet Compose dédié au nom de la base et à l’identité de l’instance, avec ses propres volumes.

L’installateur réserve une base issue de `template0` et lui retire les accès par défaut de `PUBLIC`. Il crée PostGIS, installe le modèle 911 en Lambert-93 et importe le jeu complet avec le chargeur versionné. Les groupes `<base>_consultation`, `<base>_prestations` et `<base>_patrimoine` reçoivent les permissions du modèle commun. Le compte prérempli hérite des écritures métier du groupe `<base>_patrimoine`. PostgreSQL contrôle les opérations de chaque session. L’URL PostgreSQL du conteneur contient la destination et les paramètres TLS. La connexion web utilise les identifiants individuels, dont le mot de passe public généré pour ce compte.

Le script vérifie la connexion individuelle depuis l’image applicative, compare les références SQL aux JPEG livrés et installe les photos dans le volume média. Il démarre les trois services et vérifie la vivacité HTTP, le préremplissage, l’ouverture d’une session, une lecture métier et un JPEG protégé. Après réussite, il enregistre la fin de l’installation dans `.gemapi-demo/`. Les UUID d’instance et de génération PWA figurent dans la configuration privée. Ouvrir l’origine locale affichée pour voir le formulaire prérempli.

## Redémarrer, mettre à jour ou reprendre

Pour ajouter ou renouveler une clé, éditer le fichier privé utilisé lors de l’installation puis appliquer le changement. Pour une installation locale :

```bash
nano .env
bash scripts/install-demo.sh --start-local
```

Compose recrée les services dont la configuration a changé et réutilise les images et les volumes. Relancer `bash scripts/install-demo.sh` pour rejouer aussi les contrôles d’accès et de médias. Sur un serveur préparé, relancer le parcours `--prepared` de l’installation. Une simple commande `docker compose restart` redémarre avec l’ancien environnement.

Conserver ensemble la sauvegarde SQL, le volume média, le fichier d’environnement et `.gemapi-demo/`. Utiliser [la procédure du kit](GEMAPI-DISTRIBUTION.md#mise-à-jour) ou [celle d’une installation depuis un clone](#mise-à-jour-reprise-et-retour-à-une-paire-compatible), selon l’installation.

- Si la connexion Docker échoue, vérifier depuis ce réseau la résolution du nom, le port, le SAN du certificat, la CA et l’adresse source enregistrée par PostgreSQL. Relancer la même commande après correction. La reprise reconnaît le marqueur SQL, garde les UUID et complète les copies JPEG manquantes pendant l’installation.
- Après une installation réussie, le même appel vérifie la base, les JPEG existants et les services actifs. Il remet en marche les services arrêtés. Un JPEG homonyme différent, une cible SQL inconnue ou une modification des paramètres techniques protégés engendrent un refus explicite. Les opérations ordinaires via Compose utilisent le fichier privé tel que configuré par l’opérateur.
- `CREATE DATABASE` s’exécute hors transaction. Une interruption entre la demande de création et l’enregistrement du marqueur demande une vérification DBA. Le script conserve la cible et l’état de reprise. Si une base ou des rôles homonymes appartiennent à un autre déploiement, choisir une nouvelle destination dans un clone distinct.
- Le mécanisme est prévu pour une démonstration locale. L’origine HTTP est liée à la boucle locale. L’exposition publique et les mises à niveau SQL relèvent de leurs procédures d’exploitation.

Les recettes acceptent un second argument facultatif (`absent`, `template`, `providers`, `recover`, `repair` ou `reset`) pour contrôler le fichier initial. Les commandes `bash tests/model/qualify_local_deploy.sh socket` et `bash tests/model/qualify_local_deploy.sh tcp` installent la démonstration GEMAPI avec un client déjà connecté à une base tierce. Elles contrôlent ses droits, sa session et ses données jusqu’au retour arrière.

Le test `python3 tests/model/test_install_demo.py` construit son propre cluster avec TLS, qualifie SCRAM, les effectifs du jeu de données de démonstration, la réexécution et l’isolation d’une base tierce témoin. Il vérifie que le compte prérempli peut créer, modifier et supprimer un système d’endiguement et contrôle l’absence de privilèges d’administration. La recette Docker et les résultats propres au poste sont consignés dans `audits/`. La [reconstruction de référence](../demo/README.md) reste disponible pour les installations SQL locales et QGIS.

## DEPLOY-PUBLIC-01 — exposition de la démonstration

Le parcours public exige un cluster Ubuntu dédié à la démonstration et accessible par socket. Le pilote vérifie son inventaire et son écoute locale. Le kit utilise un seul Caddy. La sélection explicite de l’origine à la première installation est conservée dans l’état privé. CONFIG-01 continue de vérifier les valeurs techniques de chaque reprise. [Installation sur le VPS et retour à une révision compatible](GEMAPI-DISTRIBUTION.md#vps-dédié-à-gemapidev)

| Surface | Protections existantes | Risque résiduel pour la démo publique |
| --- | --- | --- |
| Écritures et médias | Authentification SCRAM, privilèges du profil Patrimoine, transactions avec contrôles de version et de contexte, validation et plafonds par téléversement. | Les visiteurs partagent le login prérempli. Tous peuvent modifier les données fictives dans ses droits. L’auteur SQL identifie le compte partagé. Le volume cumulé des écritures et des photos peut croître. La récupération repose sur une sauvegarde conjointe ou une remise à zéro explicite. |
| Sessions navigateur | Cookie d’hôte Secure, HttpOnly et SameSite=Strict, origine exacte et en-tête CSRF, expiration et plafonds de sessions, de tentatives et de connexions SQL. Un seul port d’entrée HTTPS applicatif. | Un client volontaire peut obtenir les identifiants de démonstration et émettre des opérations autorisées. Le budget partagé peut être saturé. Un redémarrage du backend invalide les sessions en mémoire. |
| Services externes | Clés côté backend, projections SQL en lecture seule pour l’assistant, bornes de contexte et d’appels d’outils par question, caches météo et fonds, accès interne au relief sous jeton. Les chemins internes sont fermés au proxy. | Les requêtes répétées peuvent consommer le budget Mistral, les quotas météo et le trafic IGN. Le préremplissage rend les services authentifiés accessibles au public. Les bornes par requête et les caches ne garantissent pas un plafond financier global ni une attribution par visiteur. Infoclimat reste réservé. |
| Exploitation | Seul Caddy publie les ports HTTP/S. Le backend rejoint PostgreSQL via socket et le login de démonstration est limité par HBA. L’état TLS et les médias persistent lors du remplacement des conteneurs. | La capacité disque, les crédits fournisseur, les sauvegardes et leur restauration restent à surveiller par l’exploitant. Les restrictions métier ou quotas supplémentaires relèvent d’une décision distincte. |

Pour héberger plusieurs instances monobases indépendantes, suivre le [contrat du frontal HTTPS externe](GEMAPI-DISTRIBUTION.md#frontal-https-externe).
