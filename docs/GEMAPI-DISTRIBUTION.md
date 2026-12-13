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

## Installer Montagny 904

Utiliser un nouveau kit 904 et une base jetable vide pour la recette. Le constructeur installe directement le catalogue 904. L’installation charge les lots WKB et matérialise 90 originaux indépendants à partir des cinq JPEG livrés. Les 20 autres références sont volontairement absentes. Vérifier les 105 cours d’eau, 5 digues, 100 prestations et 100 désordres. La génération du nouveau dossier terrain est propre à l’instance. Les dossiers déjà préparés restent accessibles à leur propriétaire pour consulter les intentions et les originaux à rapprocher. [Sources de Montagny](../demo/data/SOURCES.md) · [Dossier terrain](GEMAPI-TERRAIN.md)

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

## Accès QGIS pour le modèle 901

Le téléchargement du kit via Base est temporairement suspendu. Le kit QGIS PostgreSQL historique vise le modèle 901 et sa compatibilité avec 904 n’a pas été qualifiée. La démonstration fonctionne avec le dossier `.gemapi-demo/qgis/` vide. La livraison web est indépendante de la préparation du kit.

Pour un accès direct autorisé avec un kit compatible déjà disponible, le poste QGIS utilise le service libpq indiqué par le manifeste. Depuis la démonstration administrée, `python3 scripts/prepare_qgis_demo.py NOM --profil consultation --port-tunnel PORT_LOCAL` émet un service individuel. Le DBA réserve l’accès PostgreSQL de cette personne à la base de démo sur le transport approuvé, par exemple un tunnel SSH privé. Remettre le fichier de service par un canal privé et le conserver en mode 0600 sur le poste. Les profils disponibles sont `consultation`, `prestations` et `patrimoine`.

Le constructeur du ZIP et le montage Web en lecture seule sont conservés séparément. Le ZIP contient le projet, l’extension, la notice, les licences et le manifeste. Les services personnels restent hors du sous-dossier monté. [Catalogue des scripts](../scripts/README.md)

### Pluviométrie Infoclimat

Renseigner `INFOCLIMAT_API_KEY` dans le fichier privé et déclarer auprès du fournisseur la sortie IPv4 du serveur. L’application interroge le catalogue national au plus une fois par semaine. Carte sélectionne les stations à distance du bassin, ou du territoire administratif en l’absence de bassin. `INFOCLIMAT_MARGIN_KM` vaut 10 km et `INFOCLIMAT_BATCH_SIZE` vaut 26 par défaut (plages 0–1 000 km et 1–250 stations). `INFOCLIMAT_LICENSES` accepte une liste de codes séparés par des virgules. 0 désigne la Licence Ouverte, 1 CC BY, 2 CC BY NC. Le défaut autorise 0 et 1. Le mode de démonstration non commerciale ajoute 2. Déclarer explicitement les licences compatibles avec l’usage de l’instance.

À 02:00 UTC, le serveur relit le territoire puis actualise les journées closes. La démonstration utilise son login public individuel. En production, la tâche autonome requiert une identité de lecture explicite dans DATABASE_URL, admise dans le groupe de consultation et non propriétaire. Avec une destination sans identité technique, ou après une échéance manquée, la première consultation autorisée assure le rattrapage. Les appels suivants et les redémarrages réutilisent l’état persistant. L’amorçage groupe 16 dates en 7 + 7 + 2. L’actualisation relit la veille, une journée de recouvrement et le minuit terminal. Les jours sautés sont rattrapés dans la limite de la fenêtre utile. Les cumuls de 1, 3, 7 et 15 jours additionnent les heures terminales distinctes, de 01:00 au minuit suivant. Le minimum de 80 % autorise l’affichage d’un cumul partiel identifié, sans extrapolation.

Le volume Compose `environment-cache` contient le SQLite régénérable de l’instance. Les mesures sont conservées 30 jours glissants lors des accès. Les acquisitions sont sérialisées et espacées d’au moins cinq secondes. Un échec conserve le dernier lot validé. La temporisation et le blocage sur refus d’authentification survivent au redémarrage. Vérifier la clé et la sortie IP, puis faire tourner la clé en cas de refus durable. Le cache est indépendant des médias et de PostgreSQL. Pour le reconstruire lors d’une maintenance autorisée, arrêter le service app, remplacer exclusivement son volume de cache puis redémarrer. Cela provoquera un nouvel amorçage au prochain usage. Préserver ce volume lors d’une reconstruction ordinaire de l’image.

Dans la légende de Carte, **Pluviomètres Infoclimat** affiche les stations et leur représentation spatiale. Thiessen est sélectionné à la première ouverture. Les deux méthodes partagent les mêmes durées de 1, 3, 7 et 15 journées UTC closes. Une goutte pleine indique au moins 80 % des heures attendues. Une goutte barrée indique une couverture inférieure, y compris une absence totale de mesures. Toucher une station pour consulter le cumul observé, son caractère incomplet, les heures disponibles, l’acquisition et la provenance. Les licences du jeu affiché sont liées dans la légende. Hub’Eau peut rester visible avec les pluviomètres. La prévision spatiale et les pluviomètres se désactivent mutuellement. Hors connexion, la vue ouverte signale l’état réseau.

**Thiessen.** Le découpage utilise toutes les positions autorisées du périmètre, y compris les stations périphériques. Les médiatrices et les intersections avec le territoire sont calculées en Lambert-93. Une position isolée reçoit le territoire entier. Chaque cellule garde les identifiants et les résultats individuels. À coordonnées identiques, la position porte la moyenne arithmétique des cumuls si toutes ses stations sont admissibles. Si une station est sous le seuil, la cellule commune reste grise. La consultation des stations conserve le détail de chaque observation. Le changement de période peut ainsi modifier la couleur sans déplacer les limites.

**Interpolation IDW.** Chaque position ayant des mesures admissibles contribue une fois. À une position partagée, seules les stations admissibles participent à la moyenne. Il faut trois positions distinctes non alignées. Les poids sont les inverses des carrés des distances Lambert-93 et une distance nulle donne la valeur de la position. La grille régulière en Web Mercator (EPSG:3857) s’aligne sur Leaflet. Chaque centre de pixel couvert est reprojeté en Lambert-93 pour calculer sa valeur. GDAL rasterise le territoire et l’enveloppe convexe, en préservant les trous et les parties disjointes. Hors du territoire, le PNG est transparent et la valeur numérique est NaN. En cas de couverture insuffisante pour calculer la surface, le territoire apparaît en gris avec le motif dans la légende.

Le grand côté de la grille vise 32 pixels par distance médiane au plus proche voisin, borné entre 128 et 320 pixels sur l’emprise. Ce pas fixe pour un jeu de stations règle la finesse d’affichage. La précision de l’estimation dépend de la densité et de la qualité des observations. Leaflet affiche le PNG RGBA géoréférencé et adapte ses dimensions au zoom avec le rééchantillonnage de l’image par le navigateur. Un clic lit la valeur Float32 du pixel contenant le point et son indicateur d’extrapolation. Une note signale les cumuls partiels admissibles. Les contributeurs et leurs licences accompagnent le produit.

Les deux méthodes classent les mêmes cumuls admissibles par quantiles arrondis, avec au plus six bleus. Une étendue inférieure ou égale à 0,2 mm ou à 2 % du maximum donne une classe unique. La première classe inclut le zéro mesuré. Les résultats dérivés compressés sont indexés dans SQLite par version de calcul, contour, période et observations sources. Le passage à la version 3 rend les anciens produits inaccessibles dès le premier affichage. Leur expiration suit la rétention habituelle de 30 jours. Les observations horaires du volume existant sont réutilisées. Le navigateur réutilise le produit consulté pour la même méthode et la même période.

## Installations 800 existantes

Utiliser le kit correspondant à l’installation pour sa maintenance. Le constructeur 904 attend une destination neuve. Conserver ensemble la sauvegarde PostgreSQL, les médias et la configuration de l’installation 800.

## Frontal HTTPS externe

Choisir un mode par installation. Le mode local publie uniquement la boucle locale.
Le mode HTTPS autonome du kit laisse Caddy gérer les certificats sur 80 et 443.
Pour partager un serveur ou intégrer un frontal institutionnel, utiliser la surcharge
`docker/compose.proxy.yaml` en dernier, via les installateurs ci-dessous. Elle
retire tous les ports publiés. Le Caddy de chaque instance garde le routage
de l’application et des fonds, et refuse les chemins internes.

### Contrat du frontal

Réserver un nom DNS par instance, en minuscules, HTTPS sur le port standard,
sans chemin. Terminer TLS et rediriger HTTP sur le frontal. Refuser les hôtes
inconnus et les divergences SNI/Host. Acheminer uniquement les requêtes HTTPS
de ce site vers son Caddy interne en HTTP sur 8080, avec Host d'origine.
Remplacer les en-têtes client transmis par l'appelant. Fournir l'adresse
réelle dans X-Forwarded-For, avec un seul saut de confiance. Préserver
cookies, Origin, en-têtes applicatifs, téléversements, téléchargements et
flux SSE sans mise en tampon. Ne pas mettre en cache les réponses privées.

Prévoir des plages RFC 1918 libres, sans chevauchement avec les réseaux locaux,
VPN et Docker. Exemple pour une instance, avec Docker Compose acceptant
`!override` et `!reset` (2.24.4 ou ultérieur).

```sh
docker network create --subnet=10.60.1.0/29 --ip-range=10.60.1.4/30 site-a
```

Connecter uniquement le frontal (IP fixe 10.60.1.2) et le Caddy du site à ce
réseau. Le frontal peut être de toute technologie capable de joindre ce réseau
privé depuis l'adresse configurée. Exemple de fiche `proxy.toml` privée.

```toml
network = "site-a"
front = "10.60.1.2"
backend = "10.60.11.0/29"
```

Le réseau backend interne est créé par Compose. Caddy utilise l'adresse .2 du
/29 et le pool dynamique commence à .4 pour laisser fonctionner les contrôles
temporaires. Seul Caddy peut transmettre l'adresse du client à Uvicorn.
Exemple de configuration pour un frontal Caddy indépendant ayant ses propres
volumes de certificats et les seuls ports publics 80 et 443 du serveur.

```caddyfile
{
    servers {
        strict_sni_host on
    }
}
sig.exemple.fr {
    reverse_proxy site-a-http:8080 {
        header_up -Forwarded
        header_up -X-Real-IP
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Proto https
    }
}
```

### Démarrage et maintenance

- **Production** — Utiliser les sources du SHA publié, la fiche DBA et les
  deux images vérifiées de la même distribution. Fixer `AUTH_ORIGIN=https://sig.exemple.fr`,
  `AUTH_DEPLOYMENT=production`, `AUTH_DEMO_PREFILL=0`, les deux UUID neufs,
  la destination et le groupe SQL dans le fichier privé. Exemple sur socket
  avec un fichier de montage local et les références d'images par digest.
  Conserver cette commande à chaque démarrage.

```sh
python3 scripts/install_production.py --target /srv/site-a/cible.toml start \
  --env-file /srv/site-a/production.env --override docker/compose.ghcr.yaml \
  --override /srv/site-a/socket.yaml --proxy /srv/site-a/proxy.toml
```

- **Démonstration** — Placer la fiche dans `.gemapi-demo/proxy.toml` (répertoire
  privé 700, fichier 600) avant de lancer le kit HTTPS. Le premier démarrage
  utilise `--public-origin https://sig.exemple.fr` et le cluster dédié.
  Pour une instance existante, conserver son chemin et son origine. Mettre
  le kit à jour selon la procédure normale, puis relancer `bash scripts/install-demo.sh`.
  Un simple `--start-local` permet d'abord de libérer les ports pour le frontal,
  avant la vérification HTTPS complète. Ne pas lancer Compose directement
  avec le seul .env de démonstration, qui décrit le mode autonome.
- **Ajouter une instance** — Répéter avec un autre réseau, une autre origine,
  des répertoires, projet, rôles, base, socket, médias et caches propres.
  Vérifier séparément les licences et quotas avant de configurer les fournisseurs.
  Recharger le frontal après validation, sans redémarrer les autres installations.
- **Mettre à jour** — Sauvegarder ensemble SQL, médias, état privé,
  certificats et références d'images. Vérifier la compatibilité puis ne changer
  que la distribution concernée. Contrôler HTTPS, santé, cookie, droits,
  authentification, SSE, dossiers terrain et médias sur les deux origines.
  Pour revenir en arrière, reprendre les fichiers et digests sauvegardés du
  même projet, sans réinitialisation. Pour rétablir l'ancien frontal autonome,
  libérer les ports et rendre ses volumes TLS à leur seul propriétaire avant
  de relancer le kit précédent. Prévoir l'indisponibilité des autres domaines
  si le frontal commun doit être arrêté.
