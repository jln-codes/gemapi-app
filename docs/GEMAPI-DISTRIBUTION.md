# Installer la démonstration GEMAPI

Pour restaurer une installation sauvegardée, utiliser son kit et sa paire de digests. Les anciennes archives sont accessibles depuis les [releases du dépôt legacy](https://github.com/jln-codes/gemapi-app-legacy/releases).

Préparer Docker Compose, Python 3.11+, PostgreSQL 16+ et PostGIS 3.3+ sur Ubuntu ou WSL2 amd64. Vérifier l’empreinte de l’archive avec `sha256sum -c`, puis la décompresser dans un répertoire permanent. Le fichier `.env.example` indique les réglages de services facultatifs.

```bash
bash scripts/install-demo.sh
```

Ouvrir l’adresse indiquée à la fin de l’installation. Depuis le répertoire installé, utiliser `docker compose stop` pour arrêter les services et `bash scripts/install-demo.sh --start-local` pour les redémarrer. Pour une installation utilisant `.env.demo`, ajouter `--env-file .env.demo` à la commande Compose.

## Mise à jour

1. Vérifier l’empreinte du nouveau kit et le décompresser dans un autre répertoire.
2. Depuis le nouveau kit, exécuter `bash scripts/install-demo.sh --update-kit /chemin/de/linstallation`.
3. Revenir dans le répertoire de l’installation et exécuter `bash scripts/install-demo.sh`.

Le remplacement préserve le fichier opérateur, les données et UUID PostgreSQL, les volumes, les comptes, les médias et la génération terrain. Les deux kits doivent déclarer le même modèle SQL et présenter les mêmes empreintes des fichiers qui le définissent. Le plan photographique distribué et ses originaux doivent aussi correspondre, car l’installateur vérifie les copies de référence dans le volume existant. Les données SQL de démonstration et leur importeur peuvent évoluer. Le remplacement copie ces sources et ne lance aucun import.

Vérifier le SHA-256 de chaque archive avant extraction. Chaque manifeste est contrôlé avec l’inventaire et les empreintes des fichiers distribués, puis les images sont vérifiées par digest et révision OCI. L’installateur refuse d’écraser un fichier distribué modifié localement. Le journal de remplacement réserve l’installation. En cas d’interruption, relancer la même commande avec le même kit source, depuis une copie intacte du nouvel installateur.

### Retour applicatif

Conserver l’archive précédente compatible et une copie extraite du nouveau kit. Pour revenir à un kit historique dont l’installateur ne connaît pas la mise à jour des références Montagny, utiliser le nouvel installateur avec une source explicite. Depuis une copie extraite du nouvel installateur, distincte de l’installation et du kit historique

```bash
bash scripts/install-demo.sh --update-kit /chemin/de/linstallation --kit-source /chemin/du/kit-precedent
cd /chemin/de/linstallation
bash scripts/install-demo.sh
```

Le kit appliqué, y compris ses scripts, redevient celui de la révision précédente. Vérifier la révision et les digests en cours d’exécution, la connexion, Carte, Base et les médias. Le retour applicatif conserve les modifications utilisateur encore compatibles avec le modèle commun. La restauration d’une sauvegarde SQL ou média relève d’une opération séparée.

`bash scripts/install-demo.sh --reset-demo` recharge, après confirmation, le jeu de référence du **kit alors installé**. Il efface les données et médias ajoutés et renouvelle la génération terrain. Sauvegarder la base et les médias avant cette opération distincte. Un retour applicatif ultérieur ne revient pas sur les effets d’un reset. [Guide complet](https://github.com/jln-codes/gemapi-app/blob/main/docs/GEMAPI-DEPLOY.md)

## Installer Montagny 911

Utiliser un nouveau kit 911 et une base jetable vide pour la recette. Le constructeur installe directement le catalogue 911. L’installation charge les lots WKB et matérialise 123 copies indépendantes à partir des 36 JPEG originaux livrés (6 067 448 octets, plafond vérifié de 8 000 000 octets). Les 20 autres références sont volontairement absentes. Vérifier les 105 cours d’eau, 5 digues, 100 prestations et 100 désordres. Chaque instance neuve reçoit sa propre identité et sa propre génération de données. Les dossiers déjà préparés restent accessibles à leur propriétaire pour consulter les intentions et les originaux à rapprocher. [Sources de Montagny](../demo/data/SOURCES.md) · [Préparation hors connexion](https://github.com/jln-codes/gemapi-app/blob/main/docs/GEMAPI-TERRAIN.md)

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

Pour mettre à jour ou revenir à un kit **compatible avec le mode public**, suivre la procédure de mise à jour ci-dessus sur le même chemin. Conserver ensemble la sauvegarde PostgreSQL, les médias, le fichier privé, le répertoire `.gemapi-demo` et les volumes TLS du projet.

## Accès QGIS PostgreSQL

Le téléchargement du kit via Base est temporairement suspendu. Le kit QGIS PostgreSQL historique vise le modèle 901 et sa compatibilité avec 911 n’a pas été qualifiée. La démonstration fonctionne avec le dossier `.gemapi-demo/qgis/` vide. La livraison web est indépendante de la préparation du kit.

Pour un accès direct autorisé avec un kit compatible déjà disponible, le poste QGIS utilise le service libpq indiqué par le manifeste. Depuis la démonstration administrée, `python3 scripts/prepare_qgis_demo.py NOM --profil consultation --port-tunnel PORT_LOCAL` émet un service individuel. Le DBA réserve l’accès PostgreSQL de cette personne à la base de démo sur le transport approuvé, par exemple un tunnel SSH privé. Remettre le fichier de service par un canal privé et le conserver en mode 0600 sur le poste. Les profils disponibles sont `consultation`, `prestations` et `patrimoine`.

Le constructeur du ZIP et le montage Web en lecture seule sont conservés séparément. Le ZIP contient le projet, l’extension, la notice, les licences et le manifeste. Les services personnels restent hors du sous-dossier monté. [Catalogue des scripts](https://github.com/jln-codes/gemapi-app/blob/main/scripts/README.md)

## Pluviométrie Infoclimat

Configurer la clé et la sortie IP, et choisir les licences compatibles avec l’usage de l’instance. Préserver le volume `environment-cache` lors des mises à jour. [Paramètres et comportement de la pluviométrie](https://github.com/jln-codes/gemapi-app/blob/main/docs/GEMAPI-SERVICES.md#pluviométrie-infoclimat)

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
