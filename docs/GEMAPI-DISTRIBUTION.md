# Installer la démonstration GEMAPI

Les kits publiés avant REBASELINE-01 restent disponibles dans les [releases du dépôt legacy](https://github.com/jln-codes/gemapi-app-legacy/releases). Pour télécharger un ancien `dist-SHA`, utiliser `https://github.com/jln-codes/gemapi-app-legacy/releases/download/dist-SHA/`. Les noms des deux images GHCR et les digests de ces kits restent inchangés. Conserver le kit et la paire d’images correspondant à la même révision ; le nouveau clone possède un historique indépendant.

Préparer Docker Compose, Python 3.11+, PostgreSQL 16+ et PostGIS 3.3+ sur Ubuntu ou WSL2 amd64. Vérifier l’empreinte de l’archive avec `sha256sum -c`, puis la décompresser dans un répertoire permanent. Le fichier `.env.example` indique les réglages de services facultatifs.

```bash
bash scripts/install-demo.sh
```

Ouvrir l’adresse indiquée à la fin de l’installation. Depuis le répertoire installé, utiliser `docker compose stop` pour arrêter les services et `bash scripts/install-demo.sh --start-local` pour les redémarrer. Pour une installation utilisant `.env.demo`, ajouter `--env-file .env.demo` à la commande Compose.

## Mise à jour

1. Vérifier l’empreinte du nouveau kit et le décompresser dans un autre répertoire.
2. Depuis le nouveau kit, exécuter `bash scripts/install-demo.sh --update-kit /chemin/de/linstallation`.
3. Revenir dans le répertoire de l’installation et exécuter `bash scripts/install-demo.sh`.

Le remplacement préserve le fichier opérateur, les données, les volumes, les comptes et les identifiants. Il vérifie la compatibilité des fichiers SQL et du jeu de référence. En cas d’interruption du remplacement, relancer la même commande depuis le même kit. Pour revenir à une révision compatible, utiliser son archive avec la même procédure.

`bash scripts/install-demo.sh --reset-demo` restaure le jeu de référence après confirmation et efface les données et médias ajoutés. [Guide complet](https://github.com/jln-codes/gemapi-app/blob/main/docs/GEMAPI-DEPLOY.md)

## Reconstruire explicitement une démonstration v0.7.0 en v0.8.0

Extraire le nouveau kit vérifié dans un répertoire neuf. Conserver l’ancien kit, la base, les médias, les fichiers privés et, en HTTPS, les volumes TLS. La mise à jour ordinaire refuse le changement de modèle. Le reset d’un kit recharge sa propre version du modèle.

Depuis le répertoire du nouveau kit, reprendre les réglages de services de la démonstration. La récupération enregistre une copie privée du fichier source. Comparer les réglages opérateur à partir de cette sauvegarde, y compris les personnalisations du déploiement. Garder la même origine, le même port et le même nom de base sur un **nouveau cluster dédié** pour conserver le login de démonstration et ses préférences navigateur. La nouvelle installation attribue sa propre identité et sa propre génération terrain.

```sh
ancien=/chemin/absolu/kit-v070
bash scripts/install-demo.sh --recover-env "$ancien/.env" --prepare-env-only
(cd "$ancien" && docker compose stop)
# Poste local, nouveau cluster privé et même port que l’ancienne démo
bash scripts/install-demo.sh --private-cluster --database gemapi_demo_montagny --web-port 8080
```

Pour une démonstration publique, préparer au préalable un second cluster Ubuntu/PostGIS avec accès sur socket. Relever le nom du projet TLS dans la configuration privée de l’ancien kit. Depuis le nouveau répertoire, remplacer la dernière commande par les commandes suivantes. Utiliser les noms effectifs de l’installation validée. Les deux volumes existants sont déclarés externes. Le nom de domaine et le certificat restent associés au même état Caddy.

```sh
projet_tls=$(cd "$ancien" && docker compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["caddy-data"]["name"].removesuffix("_caddy-data"))')
docker volume inspect "${projet_tls}_caddy-data" "${projet_tls}_caddy-config" >/dev/null
bash scripts/install-demo.sh --cluster 16/demo080 --database gemapi_demo_montagny \
  --public-origin https://gemapi.dev --tls-project "$projet_tls"
```

Vérifier la connexion, les 100 désordres, les photos et l’accès Carte/Base. Préparer un nouveau dossier terrain. Un dossier de l’ancienne génération peut conserver des intentions locales qui demandent un rapprochement. Pour revenir à la démonstration précédente pendant la recette, arrêter le nouveau projet puis relancer l’ancien depuis son répertoire. Conserver les volumes TLS partagés pendant toute la durée de cette procédure.

## VPS dédié à gemapi.dev

Après publication de la révision qualifiée pour HTTPS, utiliser son SHA complet dans la commande suivante. Sur le VPS Ubuntu amd64 préparé, travailler comme propriétaire de `/opt/gemapi-app/.env`, avec accès à Docker et sudo. Le kit s’extrait aux côtés du fichier privé déjà préparé en mode 0600. Les deux images applicatives sont téléchargées par digest.

```bash
(
  set -eu
  read -rp "SHA complet de la publication HTTPS validée : " revision
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]]
  cd "$(mktemp -d)"
  archive="gemapi-demo-$revision.tar.gz"
  url="https://github.com/jln-codes/gemapi-app/releases/download/dist-$revision"
  curl -fSLO "$url/$archive"
  curl -fSLO "$url/$archive.sha256"
  sha256sum -c "$archive.sha256"
  test -f /opt/gemapi-app/.env
  test ! -e /opt/gemapi-app/gemapi-distribution.json
  tar --keep-old-files -xzf "$archive" --strip-components=1 -C /opt/gemapi-app
)
```

Vérifier que le domaine nu pointe vers le VPS, que tout enregistrement AAAA publié le rejoint aussi et que TCP 80/443 sont disponibles pour Caddy. Le cluster natif doit écouter sur socket Unix ou boucle locale. Identifier son nom avec `pg_lsclusters`. Pour le cluster Ubuntu standard `16/main`, ordonner le démarrage de Docker après PostgreSQL afin que la vérification SCRAM du compte public réussisse dès le lancement de la webapp.

```bash
sudo install -d /etc/systemd/system/docker.service.d
printf '[Unit]\nWants=postgresql@16-main.service\nAfter=postgresql@16-main.service\n' |
  sudo tee /etc/systemd/system/docker.service.d/gemapi-postgres.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now docker postgresql
cd /opt/gemapi-app
bash scripts/install-demo.sh --cluster 16/main --public-origin https://gemapi.dev
```

Confirmer la préparation du cluster affiché. L’installateur crée la démo, vérifie le certificat, la connexion, la lecture Carte et un JPEG protégé. Ouvrir https://gemapi.dev et se connecter avec le compte prérempli. Caddy est le seul service publié. Il gère le certificat du seul domaine configuré et redirige son HTTP vers HTTPS. Son état réside dans les volumes nommés du projet `caddy-data` et `caddy-config`. [HTTPS automatique de Caddy](https://caddyserver.com/docs/automatic-https/)

Après un redémarrage du VPS, vérifier `systemctl is-active postgresql@16-main docker`, `docker compose ps` depuis le répertoire permanent et `curl -fsS https://gemapi.dev/api/health`. Les trois services ont la politique `unless-stopped`. Un arrêt volontaire de la pile demande une relance explicite.

Pour mettre à jour ou revenir à un kit **compatible avec le mode public**, suivre la procédure de mise à jour ci-dessus sur le même chemin. Le kit antérieur à DEPLOY-PUBLIC-01 prend en charge les installations locales uniquement. Conserver ensemble la sauvegarde PostgreSQL, les médias, le fichier privé, le répertoire `.gemapi-demo` et les volumes TLS du projet. Les options de remise à zéro de la démo et de retrait des droits PostgreSQL ont des effets distincts du retour à une version applicative.

## Ouvrir la démonstration dans QGIS Desktop

Dans la webapp, ouvrir **Base → Outils → Télécharger le projet et l’extension QGIS (.zip)**. Décompresser le ZIP puis ouvrir le QGZ dans QGIS Desktop après avoir configuré le service libpq privé `gemapi_demo`. La consultation PostgreSQL, les relations et les formulaires natifs fonctionnent sans extension. Le ZIP intérieur est l’extension PostgreSQL de gemapi-app. Pour utiliser ses outils de saisie, de digues par repères et de rapports, installer ce ZIP depuis le gestionnaire d’extensions de QGIS. Pour alterner avec l’édition SQLite de gemapi-qgis, utiliser deux profils QGIS. Les deux extensions se chargent sous le même identifiant Python `gemapi_app`. [Remise de l’accès individuel](GEMAPI-DEPLOY-PRODUCTION-01.md)

Les kits de format 2 contiennent `qgis/gemapi-app.zip` et `qgis/prestations_demo.qgz`. L’image web de la même révision les sert aussi depuis `/static/qgis/gemapi-app.zip` et `/static/qgis/prestations_demo.qgz`. Dans un clone, `python3 plugin/tools/build_plugin.py --distribution build/qgis` produit le même couple. Le kit publié à `432be54` précède cette distribution intégrée.

1. Depuis le répertoire de la démo installée, l’administrateur exécute `python3 scripts/prepare_qgis_demo.py alice --port-tunnel 55432`, en remplaçant `alice` par un identifiant personnel. La commande affiche le chemin du fichier libpq privé et le port PostgreSQL de cette installation. Le profil par défaut est Patrimoine. Les options `--profil consultation` et `--profil prestations` permettent de choisir un autre profil lors de la création. Une exécution identique reprend le service existant.
2. Transférer à cette personne le seul fichier `.conf` indiqué par un canal privé, par exemple SCP via son accès SSH autorisé. Le fichier contient son mot de passe. Le placer dans un dossier Windows personnel à accès restreint. Le compte public utilisé par le navigateur conserve sa règle HBA dédiée.
3. Dans un premier PowerShell, ouvrir le tunnel ci-dessous. Remplacer `5433` par le port affiché et conserver cette fenêtre ouverte pendant la session. Pour une base installée sur le poste, omettre `--port-tunnel` à l’émission du service et se connecter au port local indiqué. Le service utilise SCRAM via libpq 16 ou ultérieur.
4. Installer le ZIP dans **Extensions → Installer/Gérer les extensions → Installer depuis un ZIP**. Déposer le QGZ sur le poste. Pour les photos fictives du kit, copier le dossier `demo/photos` à côté du QGZ. Chaque clé `photos/…` désigne un fichier au même emplacement relatif. Un tunnel PostgreSQL transporte les lignes SQL. L’accès aux octets des médias externes dépend des fichiers accessibles au poste.
5. Fermer les instances QGIS du profil puis lancer QGIS depuis un second PowerShell avec le service personnel. Adapter le chemin de QGIS au poste. Le projet utilise le service `gemapi_demo`, le schéma `gemapi` et le SCR de la démo.

```powershell
ssh -N -T -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -L 127.0.0.1:55432:127.0.0.1:5433 gemapi-vps
```

```powershell
$env:PGSERVICEFILE = "$env:LOCALAPPDATA\GEMAPI\alice.conf"
& "C:\Program Files\QGIS 3.44.13\bin\qgis-ltr-bin.exe" --project "$env:USERPROFILE\Documents\GEMAPI\prestations_demo.qgz"
```

Pour suspendre un accès individuel, le DBA peut appliquer `ALTER ROLE nom_du_login NOLOGIN` et fermer ses sessions si nécessaire. Pour reprendre après une perte réseau, rétablir le tunnel et rouvrir le projet. Les opérations d’édition dont le résultat est incertain demandent une relecture avant répétition.

### Pluviométrie Infoclimat

Renseigner `INFOCLIMAT_API_KEY` dans le fichier privé et déclarer auprès du fournisseur la sortie IPv4 du serveur. L’application interroge le catalogue national au plus une fois par semaine. Carte sélectionne les stations à distance du bassin, ou du territoire administratif en l’absence de bassin. `INFOCLIMAT_MARGIN_KM` vaut 10 km et `INFOCLIMAT_BATCH_SIZE` vaut 26 par défaut (plages 0–1 000 km et 1–250 stations). `INFOCLIMAT_LICENSES` accepte une liste de codes séparés par des virgules. 0 désigne la Licence Ouverte, 1 CC BY, 2 CC BY NC. Le défaut autorise 0 et 1. Le mode de démonstration non commerciale ajoute 2. Déclarer explicitement les licences compatibles avec l’usage de l’instance.

À 02:00 UTC, le serveur relit le territoire puis actualise les journées closes. La démonstration utilise son login public individuel. En production, la tâche autonome requiert une identité de lecture explicite dans DATABASE_URL, admise dans le groupe de consultation et non propriétaire. Avec une destination sans identité technique, ou après une échéance manquée, la première consultation autorisée assure le rattrapage. Les appels suivants et les redémarrages réutilisent l’état persistant. L’amorçage groupe 16 dates en 7 + 7 + 2. L’actualisation relit la veille, une journée de recouvrement et le minuit terminal. Les jours sautés sont rattrapés dans la limite de la fenêtre utile. Les cumuls de 1, 3, 7 et 15 jours additionnent les heures terminales distinctes, de 01:00 au minuit suivant. Le minimum de 80 % autorise l’affichage d’un cumul partiel identifié, sans extrapolation.

Le volume Compose `environment-cache` contient le SQLite régénérable de l’instance. Les mesures sont conservées 30 jours glissants lors des accès. Les acquisitions sont sérialisées et espacées d’au moins cinq secondes. Un échec conserve le dernier lot validé. La temporisation et le blocage sur refus d’authentification survivent au redémarrage. Vérifier la clé et la sortie IP, puis faire tourner la clé en cas de refus durable. Le cache est indépendant des médias et de PostgreSQL. Pour le reconstruire lors d’une maintenance autorisée, arrêter le service app, remplacer exclusivement son volume de cache puis redémarrer. Cela provoquera un nouvel amorçage au prochain usage. Préserver ce volume lors d’une reconstruction ordinaire de l’image.

Dans la légende de Carte, **Pluviomètres Infoclimat** affiche les stations et leur représentation spatiale. Thiessen est sélectionné à la première ouverture. Les deux méthodes partagent les mêmes durées de 1, 3, 7 et 15 journées UTC closes. Une goutte pleine indique au moins 80 % des heures attendues. Une goutte barrée indique une couverture inférieure, y compris une absence totale de mesures. Toucher une station pour consulter le cumul observé, son caractère incomplet, les heures disponibles, l’acquisition et la provenance. Les licences du jeu affiché sont liées dans la légende. Hub’Eau peut rester visible avec les pluviomètres. La prévision spatiale et les pluviomètres se désactivent mutuellement. Hors connexion, la vue ouverte signale l’état réseau.

**Thiessen.** Le découpage utilise toutes les positions autorisées du périmètre, y compris les stations périphériques. Les médiatrices et les intersections avec le territoire sont calculées en Lambert-93. Une position isolée reçoit le territoire entier. Chaque cellule garde les identifiants et les résultats individuels. À coordonnées identiques, la position porte la moyenne arithmétique des cumuls si toutes ses stations sont admissibles. Si une station est sous le seuil, la cellule commune reste grise. La consultation des stations conserve le détail de chaque observation. Le changement de période peut ainsi modifier la couleur sans déplacer les limites.

**Interpolation IDW.** Chaque position ayant des mesures admissibles contribue une fois. À une position partagée, seules les stations admissibles participent à la moyenne. Il faut trois positions distinctes non alignées. Les poids sont les inverses des carrés des distances Lambert-93 et une distance nulle donne la valeur de la position. La grille régulière en Web Mercator (EPSG:3857) s’aligne sur Leaflet. Chaque centre de pixel couvert est reprojeté en Lambert-93 pour calculer sa valeur. GDAL rasterise le territoire et l’enveloppe convexe, en préservant les trous et les parties disjointes. Hors du territoire, le PNG est transparent et la valeur numérique est NaN. En cas de couverture insuffisante pour calculer la surface, le territoire apparaît en gris avec le motif dans la légende.

Le grand côté de la grille vise 32 pixels par distance médiane au plus proche voisin, borné entre 128 et 320 pixels sur l’emprise. Ce pas fixe pour un jeu de stations règle la finesse d’affichage. La précision de l’estimation dépend de la densité et de la qualité des observations. Leaflet affiche le PNG RGBA géoréférencé et adapte ses dimensions au zoom avec le rééchantillonnage de l’image par le navigateur. Un clic lit la valeur Float32 du pixel contenant le point et son indicateur d’extrapolation. Une note signale les cumuls partiels admissibles. Les contributeurs et leurs licences accompagnent le produit.

Les deux méthodes classent les mêmes cumuls admissibles par quantiles arrondis, avec au plus six bleus. Une étendue inférieure ou égale à 0,2 mm ou à 2 % du maximum donne une classe unique. La première classe inclut le zéro mesuré. Les résultats dérivés compressés sont indexés dans SQLite par version de calcul, contour, période et observations sources. Le passage à la version 3 rend les anciens produits inaccessibles dès le premier affichage. Leur expiration suit la rétention habituelle de 30 jours. Les observations horaires du volume existant sont réutilisées. Le navigateur réutilise le produit consulté pour la même méthode et la même période.

## RELEASE-02 sur le cluster public existant

Le kit inclut un parcours spécifique à l’archive publique b2c9146. Depuis le kit vérifié, `python3 scripts/release_02.py preparer ANCIEN NOUVEAU` vérifie les fichiers distribués et l’identité SQL, récupère les deux images et prépare une copie de l’installation dans un répertoire neuf et privé. Les fichiers opérateur, le nom du projet Compose et la configuration PostgreSQL sont repris. Seule la génération terrain change dans le fichier .env.

Arrêter les services, sauvegarder la base et conserver l’ancien répertoire. Placer la copie préparée au chemin d’exploitation habituel. Depuis cette copie, `python3 scripts/release_02.py reconstruire --confirmer-base gemapi_demo_montagny` réserve l’accès à la base pendant la transaction, archive le schéma v0.7.0 sous le nom release02_demo_v070, ferme son accès aux comptes de démonstration et installe le modèle v0.8.0 et son jeu de référence. Fermer au préalable les connexions QGIS. Les rôles, le cluster et les volumes sont conservés. Lancer ensuite `bash scripts/install-demo.sh` pour contrôler les médias et démarrer les images. Pour revenir en arrière, arrêter la pile, appeler `python3 scripts/release_02.py retablir --confirmer-base gemapi_demo_montagny` depuis la copie v0.8.0, remettre l’ancien répertoire au chemin habituel puis relancer son installateur. Le schéma v0.8.0 mis de côté reste accessible au DBA. Conserver les sauvegardes privées pendant la validation.
