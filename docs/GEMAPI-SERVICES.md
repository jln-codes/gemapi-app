# Services avancés de Carte et Base

## Utilisation et configuration

Dans la légende de Carte, activer les précipitations pour choisir une échéance, l’hydrométrie pour consulter un site ou le relief LiDAR pour régler sa palette, sa plage et son opacité. Dans Carte et Base, ouvrir Intégrations puis Mistral AI pour accéder à l’assistant existant. Dans la PWA installée, utiliser directement Mistral AI. Les entrées QGIS et Kraaft du menu Web ouvrent une fenêtre « Chantier en cours ». Chaque service se charge sur demande. Le changement de session efface les résultats de la session précédente.

| Service | Accès HTTP privé | Source et portée |
|---|---|---|
| Météo | `GET /api/meteo/precipitations/echances` et `GET /api/meteo/precipitations`, échéance facultative `valid_time` | Client WCS Météo-France, AROME puis ARPEGE selon la disponibilité. La réponse conserve modèle, échéance et valeurs de précipitation. |
| Hydro | `GET /api/hydrometrie/sites`, `/api/hydrometrie/mesures?offset=0`, `/api/hydrometrie/series?station=…&kind=observation` ou `forecast` | Hub’Eau fournit les sites et stations puis les dernières mesures par pages de 20. L’utilisateur demande les séries et les prévisions Vigicrues par site. |
| Pluie observée | `GET /api/environnement/pluviometrie` et `/api/environnement/pluviometrie/surface` | Infoclimat fournit les observations. Méthode Thiessen à l’activation ou interpolation IDW sur sélection, périodes de 1, 3, 7 ou 15 jours. |
| LiDAR | `GET /api/lidar/policy`, `GET /api/lidar/emprises`, `POST /api/lidar/masks/v1`, `/api/lidar/blocks/v1/plan` et `/api/lidar/blocks/v1/read` | Le serveur transforme exclusivement les emprises déclarées des SE et AH. La politique de couverture 2 utilise un tampon nul. Les ensembles sans emprise sont non admissibles ; la granularité des blocs peut déborder de l’emprise. Le renderer acquiert les blocs IGN et les garde dans son cache serveur. |
| Assistant | `POST /api/ai/chat` | Une question et une sélection facultative (famille et UUID) désignent une consultation. Le serveur résout les relations admises et retourne la réponse accompagnée des sources et des requêtes exécutées. |

Les fournisseurs météo et hydro utilisent le bassin hydrographique enregistré dans le schéma de la session, avec repli sur le contour administratif. La météo couvre l’enveloppe de ce territoire. Le catalogue hydrométrique filtre les sites avec le polygone, y compris ses îlots et ses trous. Déplacer ou zoomer la carte conserve ce périmètre. Une instance dépourvue des deux contours signale le territoire manquant. Une station sans valeur récente conserve son marqueur. Une interruption d’un fournisseur laisse accessibles les autres services.

Les clés privées `AROME_API_KEY`, `ARPEGE_API_KEY` et `MISTRAL_API_KEY` sont destinées au service Compose `app`. Pour le relief, fournir `LIDAR_INTERNAL_TOKEN`, un secret aléatoire d’au moins 32 caractères identique dans `app` et `basemap`. Conserver ces valeurs dans la configuration privée de l’installation. Les réponses métier HTTP sont privées et portent `no-store`. Le cache de blocs du renderer sert les acquisitions répétées. Les masques et plans issus de la session restent en mémoire dans le navigateur. La disponibilité hors connexion du relief reste à qualifier.

La lecture Hub’Eau utilise l’API publique sans clé et reste indépendante du graphe TOPAGE. Les mesures Infoclimat exigent `INFOCLIMAT_API_KEY`, une sélection de stations autorisée et une IP de sortie admise par le fournisseur. Le cache réessaie un refus persistant avec la même clé au plus tôt après 48 heures ou après le délai fournisseur si celui-ci est supérieur. Pour Météo-France, ARPEGE établit les échéances et AROME les complète lorsqu’un créneau identique est disponible. Après cinq minutes, demander à nouveau une grille dont le transport a échoué permet une nouvelle tentative, à concurrence d’un chargement par échéance et emprise. Les refus permanents et les quotas continuent à être distingués du transport.

Dans la légende, les messages partagent les mêmes codes visuels. Une mesure ou une grille déjà reçue peut rester visible avec « Données non actualisées. ». Une réponse valide sans donnée est un état informatif. L’absence de station produit une surface vide. Seules les cellules Thiessen réelles deviennent grises lorsque la complétude est inférieure à 80 %. À partir de 80 %, le cumul garde sa couleur, y compris à 0 mm. L’IDW requiert trois sites admissibles non alignés. Une impossibilité de calcul laisse visibles les marqueurs et signale son motif.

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

Les plans locaux et missions fondés sur l’ancienne politique tamponnée ne sont plus utilisables pour autoriser une acquisition ou consultation LiDAR. Une évolution d’emprise invalide la couverture concernée et les plans sont recalculés, avec conservation des blocs valides du cache serveur et réutilisation des blocs locaux compatibles dans le contexte autorisé. Les calculs de localisation et de cadrage des autres parcours restent indépendants.
