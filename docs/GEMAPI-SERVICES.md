# Services avancés de Carte et Base

## Utilisation et configuration

Dans la légende de Carte Web, activer les précipitations pour choisir une échéance, les pluviomètres Infoclimat ou l’hydrométrie pour consulter un site. Ces trois couches sont réservées au Web, y compris lorsque la PWA dispose du réseau. Le relief LiDAR, commun à Carte et à la PWA, se trouve dans le groupe **Contexte** avec son réglage d’opacité et sa plage altimétrique. L’hydrographie générique reste disponible dans les deux contextes. Dans Carte et Base, ouvrir Intégrations puis Mistral AI pour accéder à l’assistant existant. Dans la PWA installée, utiliser directement le bouton IA (Mistral AI sur écran plus large). Une indisponibilité réseau ou une configuration manquante explicitement signalée désactive la commande. Les entrées QGIS et Kraaft du menu Web ouvrent une fenêtre « Chantier en cours ». Chaque service se charge sur demande. Le changement de session efface les résultats de la session précédente.

| Service | Accès HTTP privé | Source et portée |
|---|---|---|
| Météo | `GET /api/meteo/precipitations/echances` et `GET /api/meteo/precipitations`, échéance facultative `valid_time` | Client WCS Météo-France, AROME puis ARPEGE selon la disponibilité. La réponse conserve modèle, échéance et valeurs de précipitation. |
| Hydro | `GET /api/hydrometrie/sites`, `/api/hydrometrie/mesures?offset=0`, `/api/hydrometrie/series?station=…&kind=observation` ou `forecast` | Hub’Eau fournit les sites et stations puis les dernières mesures par pages de 20. L’utilisateur demande les séries et les prévisions Vigicrues par site. |
| Pluie observée | `GET /api/environnement/pluviometrie` et `/api/environnement/pluviometrie/surface` | Infoclimat fournit les observations. Méthode Thiessen à l’activation ou interpolation IDW sur sélection, périodes de 1, 3, 7 ou 15 jours. |
| LiDAR | `GET /api/lidar/policy`, `GET /api/lidar/emprises`, `POST /api/lidar/masks/v1`, `/api/lidar/blocks/v1/plan` et `/api/lidar/blocks/v1/read` | Le serveur transforme exclusivement les emprises déclarées des SE et AH. La politique de couverture utilise un tampon métrique paramétrable entre 0 et 100 m, initialement 25 m. Les ensembles sans emprise sont non admissibles ; la granularité des blocs peut déborder de l’emprise. Le renderer acquiert les blocs IGN et les garde dans son cache serveur. |
| Assistant | `POST /api/ai/chat` | Une question et une sélection facultative (famille et UUID) désignent une consultation. Le serveur résout les relations admises et retourne la réponse accompagnée des sources et des requêtes exécutées. |

Les fournisseurs météo et hydro utilisent le bassin hydrographique enregistré dans le schéma de la session, avec repli sur le contour administratif. La météo couvre l’enveloppe de ce territoire. Le catalogue hydrométrique filtre les sites avec le polygone, y compris ses îlots et ses trous. Déplacer ou zoomer la carte conserve ce périmètre. Une instance dépourvue des deux contours signale le territoire manquant. Une station sans valeur récente conserve son marqueur. Une interruption d’un fournisseur laisse accessibles les autres services.

Les clés privées `AROME_API_KEY`, `ARPEGE_API_KEY` et `MISTRAL_API_KEY` sont destinées au service Compose `app`. Pour le relief, fournir `LIDAR_INTERNAL_TOKEN`, un secret aléatoire d’au moins 32 caractères identique dans `app` et `basemap`. Conserver ces valeurs dans la configuration privée de l’installation. Les réponses métier HTTP sont privées et portent `no-store`. Le cache de blocs du renderer sert les acquisitions répétées. Les masques et plans issus de la session restent en mémoire dans le navigateur. La préparation hors connexion est décrite dans [le contrat terrain](GEMAPI-TERRAIN.md#préparation-du-relief-lidar). Sa recette sur smartphone physique reste ouverte.

La lecture Hub’Eau utilise l’API publique sans clé et reste indépendante du graphe TOPAGE. Les mesures Infoclimat exigent `INFOCLIMAT_API_KEY`, une sélection de stations autorisée et une IP de sortie admise par le fournisseur. Le cache réessaie un refus persistant avec la même clé au plus tôt après 48 heures ou après le délai fournisseur si celui-ci est supérieur. Pour Météo-France, ARPEGE établit les échéances et AROME les complète lorsqu’un créneau identique est disponible. Après cinq minutes, demander à nouveau une grille dont le transport a échoué permet une nouvelle tentative, à concurrence d’un chargement par échéance et emprise. Les refus permanents et les quotas continuent à être distingués du transport.

Dans la légende, les messages partagent les mêmes codes visuels. Une mesure ou une grille déjà reçue peut rester visible avec « Données non actualisées. ». Une réponse valide sans donnée est un état informatif. L’absence de station produit une surface vide. Seules les cellules Thiessen réelles deviennent grises lorsque la complétude est inférieure à 80 %. À partir de 80 %, le cumul garde sa couleur, y compris à 0 mm. L’IDW requiert trois sites admissibles non alignés. Une impossibilité de calcul laisse visibles les marqueurs et signale son motif.

## Diagnostic applicatif et gestion du LiDAR

Dans Base et Carte, **Paramètres → Diagnostic** présente une synthèse de disponibilité et de stockage, suivie de blocs repliables pour l’application, la base, le stockage, les services externes, la couverture LiDAR et l’infrastructure. **Paramètres → Gestion du LiDAR** conserve la modale commune d’estimation, de confirmation, de suivi, d’interruption et de reprise du préchargement. Le tampon commun exige les habilitations de préchargement et de contrôle cumulées. Le paramètre persiste dans le stockage technique environnemental et sa révision invalide les estimations et plans concernés. Les commandes sont absentes de la PWA.

### Habilitations et mesures

Configurer dans l’environnement privé du backend des tableaux JSON de logins PostgreSQL individuels exacts. Exemple avec un login fictif.

```dotenv
GEMAPI_DIAGNOSTIC_READERS='["gestionnaire"]'
GEMAPI_LIDAR_OPERATORS='["gestionnaire"]'
GEMAPI_LIDAR_CONTROLLERS='["gestionnaire"]'
```

Les listes sont vides par défaut. Une habilitation de lecture permet de consulter le diagnostic et de lancer ses sondes. Un opérateur peut estimer et lancer un préchargement, un contrôleur peut l’interrompre, et la reprise requiert les deux habilitations. Chaque accès est contrôlé côté serveur dans la session individuelle. Sur l’instance de démonstration, le compte public accède aux mesures du modèle et du jeu fictif, aux références photographiques et aux derniers résultats de services publics disponibles. Les sondes, le bilan LiDAR à la demande, les opérations et la configuration LiDAR sont interdits à ce compte, même s’il figure dans les listes privées.

Les mesures SQL sont bornées et exécutées en lecture seule sous le login de la session. Le catalogue et le SCR sont contrôlés, les versions PostgreSQL et PostGIS et une latence `SELECT 1` sont mesurées pour la consultation privée. Cette latence concerne la connexion individuelle en cours. Les effectifs exacts par famille incluent un détail des désordres actifs et archivés selon les mêmes critères que Base. Les suppressions physiques n’ont pas d’effectif métier consultable. La révision Git, la version applicative, le modèle et la construction frontend restent distincts.

Les tables et leurs index sont mesurés dans le seul schéma configuré. Le stockage média inclut les fichiers gérés et autres fichiers de ce volume. Les références distinctes présentes, manquantes et les originaux à rapprocher sont comptés séparément. Le service propriétaire mesure les caches cartographiques et LiDAR, le backend mesure le stockage environnemental local. Les scans locaux sont bornés à 10 000 entrées et deux secondes par catégorie. Ils ignorent les liens symboliques, évitent le recouvrement des racines et dédupliquent les liens physiques. La synthèse additionne les catégories mesurées entièrement. Les catégories partielles ou indisponibles restent visibles dans les détails. Les budgets du cache et sa capacité disponible sont distincts du volume utilisé.

Le diagnostic privé vérifie le processus applicatif, la réponse du service de fonds et la validité du certificat HTTPS de l’origine configurée. La date de sauvegarde et l’espace libre de l’hôte sont indiqués comme indisponibles en l’absence de source applicative fiable. `BASEMAP_ADMIN_TOKEN` et `LIDAR_INTERNAL_TOKEN` restent privés et partagés avec le moteur de fonds. Les mesures ne nécessitent ni socket Docker ni montage étranger à l’instance.

### Sonde de connectivité à la demande

L’ouverture du diagnostic ne sonde aucun fournisseur. L’actualisation externe explicite réutilise un lot commun, limité à trois sondes concurrentes et 15 secondes, avec un cache de cinq minutes. La date, le délai mesuré, le dernier succès et le dernier échec sont conservés en mémoire pendant la vie du processus. Les refus d’authentification, les refus d’accès, les limites de quota, les délais et les échecs de transport sont distingués. Le diagnostic restitue uniquement des résultats normalisés. Les réponses et erreurs brutes servent à la validation en mémoire.

- IGN, Hub’Eau, Vigicrues et BD TOPAGE sont vérifiés par des métadonnées ou des requêtes publiques bornées. [Vigicrues](https://www.vigicrues.gouv.fr/services/v1.1) · [BD TOPAGE](https://www.sandre.eaufrance.fr/v2/news/publication-de-trois-nouveaux-documents-pour-mieux-comprendre-et-utiliser-la-bd-topage)
- AROME et ARPEGE demandent les métadonnées WCS du produit avec la clé configurée et en vérifient l’identification. La sonde indique que l’accès aux rasters reste non vérifié. [API ciblées Météo-France](https://confluence-meteofrance.atlassian.net/wiki/spaces/OpenDataMeteoFrance/pages/854032416)
- Infoclimat vérifie l’accès Open Data avec une journée close d’une station publique et un plafond de 128 Kio, sans alimenter le cache métier. Vérifier la déclaration de l’IPv4 de sortie si l’accès est refusé. [Open Data Infoclimat](https://www.infoclimat.fr/opendata/)
- Mistral vérifie le modèle configuré dans le catalogue authentifié. La vérification ne lance aucune inférence. [API Models de Mistral](https://docs.mistral.ai/api/endpoint/models)

Provenance Digues-App `ebd35689262168a5f353ec7916176797e694b27f`. Le lot reprend les principes de contrôle borné des services, de mesure du processus et de détail des derniers résultats de `admin_diagnostics.py`, `diagnostic_external.py` et `admin_assets/diagnostics.js`, ainsi que la présentation du stockage de `admin_assets/base-storage.js`. Les adaptateurs GEMAPI-App utilisent la session et le schéma courants et les propriétaires de stockage de l’instance.

### Couverture et préchargement serveur

Le périmètre est l’union des emprises déclarées valides des SE et AH accessibles, en Lambert-93 pour la grille LiDAR. Les ensembles sans emprise sont comptés séparément. La surface utile est celle de cette union après application du tampon commun de haute précision, sans modification des données métier. Chaque carré technique natif de 256 m (512 × 512 pixels Float32 à 50 cm) intersectant cette union possède une identité stable. Les limites de planification provoquent le partitionnement des demandes à résolution constante. Le bilan refuse explicitement les périmètres qui dépassent les bornes (1 024 patrimoines, 200 000 sommets, 8 192 blocs, 512 tentatives de planification, 90 secondes de bilan) et n’acquiert aucun GeoTIFF.

Le bilan vérifie les GeoTIFF réellement présents et compatibles avec la génération actuelle. Il distingue les blocs avec au moins une altitude exploitable, ceux entièrement NoData, les absences de couverture connues, les manquants et les invalides. Le pourcentage de couverture en blocs rapporte les blocs avec altitude à tous les blocs utiles. Le pourcentage surfacique rapporte la surface utile intersectant ces blocs à la surface utile totale. Ce dernier indicateur mesure la surface couverte par les blocs, pas la proportion exacte de pixels valides à l’intérieur de l’emprise. Le nombre de blocs comportant des NoData permet de repérer une couverture partielle. Les absences de couverture connues sont mémorisées pendant 24 heures puis réexaminables. Le volume Float32 correspond aux blocs techniques complets, le volume GeoTIFF présent est mesuré et le transfert estimé utilise le volume Float32 des blocs manquants ou invalides majoré de 10 % et de 4 096 octets par bloc. Il reste indicatif.

Le préchargement exige une estimation confirmée datant de moins de cinq minutes. Il traite un seul bloc à la fois, à 50 cm, avec un intervalle entre acquisitions et partage des requêtes concurrentes ordinaires. Les blocs compatibles sont réutilisés. Les fenêtres interactives entièrement couvertes par des blocs natifs stables (au plus 64 blocs) peuvent être assemblées et rééchantillonnées sur la grille demandée en préservant les NoData et les données natives. Une fenêtre partiellement couverte ou dépassant cette limite suit la planification et l’acquisition ordinaires bornées. Les restitutions dérivées ne créent pas de pyramide persistante. La préparation sur terminal réutilise le même cache serveur indépendamment de la sélection du dossier terrain.

Une seule tâche globale peut être active. Fermer la modale ou changer de page conserve la tâche et la session. Une perte de session, une révocation, une modification du périmètre, un échec fournisseur ou un manque de capacité provoque une pause. L’identité et les autorisations sont revérifiées en cours de tâche ; aucune transaction SQL ne reste ouverte pendant les acquisitions. Un état agrégé atomique dans le volume du cache environnemental permet de retrouver le dernier état après redémarrage, sans identifiant de connexion ni secret. Une nouvelle estimation et une confirmation explicite sont exigées pour reprendre. Les blocs acquis restent réutilisables après interruption ou redémarrage de l’un des services.

La capacité provient du registre de caches (22 Gio de budget global et 3 Gio de réserve dans le catalogue livré). Le préchargement ne provoque aucune éviction pour libérer de l’espace, afin d’éviter des cycles d’acquisition et d’éviction. La politique LRU ordinaire demeure applicable. Actualiser le bilan après acquisition, modification d’emprise ou éviction. Aucun préchargement n’est lancé automatiquement au démarrage.

## Pluviométrie Infoclimat

Déclarer la sortie IPv4 du serveur auprès du fournisseur. `INFOCLIMAT_MARGIN_KM` définit la marge de sélection des stations autour du territoire (10 km par défaut). `INFOCLIMAT_BATCH_SIZE` fixe le nombre de stations par lot (26 par défaut). `INFOCLIMAT_LICENSES` accepte les codes 0 (Licence Ouverte), 1 (CC BY) et 2 (CC BY NC), séparés par des virgules. Le réglage par défaut autorise 0 et 1, plus 2 en mode démonstration. Examiner les licences avant d’élargir cette sélection.

L’actualisation quotidienne des journées closes s’exécute à 02:00 UTC. En production elle requiert une identité de lecture autorisée dans `DATABASE_URL`. Une première consultation autorisée peut rattraper une échéance manquée. Le volume Compose `environment-cache` conserve les dernières acquisitions validées, les états d’échec et les produits calculés. Il est distinct des médias et de PostgreSQL. Préserver ce volume lors d’une mise à jour.

Le cache SQLite utilise WAL. Le verrou `environment-init.lock` sérialise par cache l'ouverture et, si nécessaire, l'activation de WAL et la création transactionnelle des tables. Les connexions ordinaires vérifient le mode et les tables en lecture seule. Le verrou est libéré avant les consultations et acquisitions. Le verrou fournisseur `infoclimat.lock` continue à protéger la collecte. Les transactions SQLite utilisent leur délai d'attente de 60 secondes pour les conflits de verrouillage auxquels il s'applique. Une erreur persistante est propagée après fermeture de la connexion.

## Portée de l’assistant

La connexion individuelle exécute des lectures PostgreSQL dans le schéma configuré, en transaction `READ ONLY`. Chaque requête SQL est construite à partir des projections et des chemins relationnels déclarés côté serveur. Un retrait de droit ou un changement de sélection ou de résultats pendant un appel invalide la restitution correspondante. L’éditeur SQL interactif reste fermé.

Le fournisseur Mistral reçoit des effectifs, des bornes numériques et temporelles, des répartitions à vocabulaire contrôlé, des quantités déclarées par unité reconnue et, sur demande de détail, au plus vingt exemples par famille. Ces exemples présentent les champs numériques et dates autorisés et les types de rattachements. Les UUID, logins, identités, textes libres de la base, questions brutes, chemins de médias et photos restent locaux. Le serveur conserve en mémoire les thèmes métier des quatre derniers tours pour chaque session. Une question hors du vocabulaire reconnu peut demander une précision. L’identification libre d’un objet par son nom, le SQL fourni par l’utilisateur et l’envoi d’un historique narratif sortent du périmètre qualifié. Les outils météo et hydro peuvent fournir des synthèses datées ou des états d’indisponibilité.

## Mise à jour locale d’une installation existante

Achever et sauvegarder séparément tout travail en cours sur la copie de développement. Quand sa branche peut avancer en avance rapide, mettre à jour les sources en conservant le nom du projet Compose, son environnement privé et ses surcharges habituelles. Vérifier que les services du projet sont bien ceux de l’instance attendue.

```sh
git merge --ff-only origin/development
docker compose config --services
docker compose build app basemap
docker compose up -d --no-deps app basemap
docker compose ps
```

Cette opération redémarre le backend. Les utilisateurs se reconnectent. Elle conserve les volumes PostgreSQL, les médias et les caches. Aucun script d’installation SQL ou d’import de démonstration n’est requis. Après connexion, ouvrir Carte, exercer séparément les trois couches de la légende, puis interroger l’assistant sur les digues de la sélection active.

Les plans locaux et missions fondés sur une autre version de la politique de tampon ne sont plus utilisables pour autoriser une acquisition ou consultation LiDAR. Une évolution d’emprise invalide la couverture concernée et les plans sont recalculés, avec conservation des blocs valides du cache serveur et réutilisation des blocs locaux compatibles dans le contexte autorisé. Les calculs de localisation et de cadrage des autres parcours restent indépendants.


### Fonds cartographiques pour le terrain

La préparation volontaire de PLAN.IGN Épuré, PLANIGNV2 et BD ORTHO repose sur la Licence Ouverte 2.0 des produits [PLAN.IGN](https://www.data.gouv.fr/datasets/plan-ign) et [BD ORTHO](https://ecologie.data.gouv.fr/datasets/bd-ortho-r), dans le respect des [conditions de la Géoplateforme](https://cartes.gouv.fr/cgu/) et des [limites d’usage](https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/limites-d-usage/). Les crédits IGN restent affichés. OpenStreetMap demeure un fond de secours en ligne. Aucun paquet n’est constitué depuis son serveur public. Le téléchargement local utilise les gabarits versionnés du service de fonds, avec trois requêtes simultanées au maximum, cadence espacée, délais bornés et reprise sur erreur temporaire. Le service de cache conserve ses propres limites. Voir la [politique progressive terrain](GEMAPI-TERRAIN.md#couverture-des-fonds-préparés).
