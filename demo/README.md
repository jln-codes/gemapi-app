# Démonstration de Montagny PostgreSQL 905

Le jeu fictif en Lambert-93 réunit 105 cours d’eau, 64 communes, quatre systèmes d’endiguement, cinq digues, cinq aménagements hydrauliques, cinq sections AH et cinq sites terrestres. Les dix parties physiques, trois structures constitutives et cinq tronçons virtuels illustrent les parcours patrimoniaux. Les données de suivi comprennent 100 prestations, 100 désordres et 161 observations.

## Reconstruire une base dédiée

Le chargeur existant installe le modèle 905 et les sept lots de données dans une transaction. Il utilise les sources PostgreSQL du clone. Il exige un socket Unix local, une base vide dédiée, l’extension PostGIS installée et un compte de maintenance autorisé à créer et posséder le schéma. Les fonctions de capture, d’attribution et d’incrémentation de version sont suspendues par ce propriétaire pendant l’insertion des seules fixtures vérifiées par empreinte. Les clés étrangères, les contraintes géométriques, les mesures générées et les contrôles des tronçons virtuels restent actifs. En cas d’échec, PostgreSQL annule données et modifications des déclencheurs ensemble.

```sh
# PGHOST désigne le répertoire du socket du cluster de démonstration.
createdb --template=template0 demo_montagny
psql -X -v ON_ERROR_STOP=1 -d demo_montagny -c 'CREATE EXTENSION postgis'
bash demo/data/importer_base_neuve.sh demo_montagny --schema gemapi
```

Le nom du schéma métier et celui du schéma de PostGIS peuvent être distincts du défaut. Appliquer ensuite les droits des groupes SQL du déploiement. La configuration de la webapp utilise aussi le volume média. L’installateur matérialise les clés du scénario dans son sous-répertoire `photos/` depuis les cinq originaux de `demo/photos/` et le manifeste versionné. [Installation du modèle](../model/README.md) · [Guide de la démonstration](../docs/GEMAPI-DEPLOY.md)

## Recette humaine de l’installateur sur un poste distinct

Sur Ubuntu amd64 avec Python 3.11+, PostgreSQL 16+, PostGIS 3.3+, OpenSSL, Docker et Compose 2.24.4+ disponibles, utiliser une copie neuve de la révision 905 à examiner, dans un répertoire privé vide. Choisir un port Web libre. La commande suivante demande un nouveau cluster natif privé et une base réservée au scénario. Depuis un clone de développement, le pilote peut construire les images locales. Depuis un kit publié, il contrôle le manifeste et les digests associés au kit.

```sh
# Dans le dépôt principal après vérification de la révision 905
set -eu
umask 022
revision=$(git rev-parse development)
recette=$(mktemp -d "$HOME/recette-gemapi905.XXXXXXXX")
set -o pipefail
git archive --format=tar "$revision" | tar -xf - -C "$recette"
cd "$recette"
printf 'Révision %s dans %s\n' "$revision" "$recette"
unset PGHOST PGPORT PGDATABASE PGUSER PGSERVICE PGSERVICEFILE PGPASSWORD PGPASSFILE
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
bash scripts/install-demo.sh --private-cluster --database gemapi_demo_recette905 --web-port 18443 --approve-local
```

Le pilote crée son cluster TLS sous `.gemapi-demo/native`, choisit un port PostgreSQL libre et tire un nom de projet Compose unique. Utiliser uniquement le pilote de ce répertoire, sans copier de configuration privée, ni cibler un cluster Ubuntu existant. Si le port HTTP est occupé, choisir un autre port libre lors d’une installation neuve. Pour une nouvelle réinstallation indépendante, répéter la procédure dans un autre dossier avec un port Web libre.

Conserver le chemin de cette installation pour la seconde exécution. Ouvrir l’URL locale indiquée par le pilote, se connecter avec le compte de démonstration et consulter une fiche photo de prestation et une fiche de visite. Vérifier la galerie, une absence attendue et le PDF. Relancer `bash scripts/install-demo.sh` dans ce répertoire pour exercer la reprise et noter les versions PostgreSQL, PostGIS et les identifiants des images réellement utilisés. Le reset volontaire de cette seule instance se lance avec `bash scripts/install-demo.sh --reset-demo` et demande le nom de sa base. La qualification native ci-dessous exerce indépendamment la restauration SQL et les fichiers sur des ressources temporaires.

### Parcours de recette 905

1. Relever le commit, les empreintes des images et le résultat de `/api/config` sur l’instance isolée. Qualifier Carte, Base, Vues, Statistiques et un import GeoPackage fictif, puis les quatre rapports avec et sans fond disponible.
2. Reporter uniquement les paramètres privés nécessaires à Infoclimat et à Météo-France dans cette instance. Vérifier l’IP autorisée pour Infoclimat. Sur la légende, exercer Thiessen, l’IDW, les cumuls nuls, la complétude, les stations et mesures Hub’Eau, puis les prévisions. Noter les heures, les modèles et les états effectivement reçus.
3. Dans un profil Firefox ou Chromium conservé, préparer un dossier terrain, un brouillon, une intention et un original fictif, puis préparer un paquet de fond. Redémarrer ou remplacer la webapp de cette seule instance sur la même origine. Relever la nouvelle génération, activer la mise à jour et vérifier la reconnexion, le déverrouillage, l’original, l’intention et la disponibilité du fond local. Garder les données du profil pour le contrôle.
4. Rejouer sur téléphone réel la préparation, le GPS, la saisie hors connexion, la reprise et les conflits. Exercer plusieurs comptes et une instance PostgreSQL distante de recette selon le contrat d’exploitation. Identifier chaque résultat comme essai simulé, essai réel ou réserve. [Contrats terrain](../docs/GEMAPI-TERRAIN.md)

## Captures historiques et médias

La livraison SQLite `e613acd` reste la source des UUID, des associations, des dates et des versions. Pour la révision PostgreSQL 902, les catégories des cinq stockages ont été reportées sur leurs AH et les surfaces sont calculées sur les WKB existants. Onze urgences NULL prennent `RefUrgence:99` (« Indéfini »). Les 150 autres valeurs sont conservées. Les dessins voyagent en WKB. Les 88 dessins propres et douze copies de parents conservent leur date de capture et leur provenance. Le contrôle transactionnel confronte les six champs de mesure et de type des 100 prestations à leurs valeurs figées. La prestation `454f4772-bd6b-51f0-81b9-2cd5a01351f2` conserve sa capture surfacique historique sur un cheminement aujourd’hui linéaire.

Les désignations, localisations, références et filiation du scénario suivent les identités de la livraison `c1615ae`. Les cinq sections AH portent leur désignation propre. Trois commentaires provisoires ont été supprimés et les deux descriptions de traversée ont été conservées. La longueur des sections est calculée depuis leur tracé.

Les 110 fiches photo possèdent toutes leur UUID et leur clé relative. Cinq dépendent d’observations et 105 de prestations. L’installation et le reset matérialisent 90 fichiers indépendants à partir des cinq JPEG originaux, puis vérifient les vingt clés volontairement indisponibles. L’ordre et les commentaires proviennent du scénario. Une modification du contenu d’une copie préserve les autres fiches issues du même original.

## Vérification indépendante

Le test crée deux bases sur un cluster PostgreSQL privé, une avec `gemapi` et PostGIS dans `public`, l’autre avec des schémas distincts. Il compare les lignes ordonnées par identifiant sur les 45 tables et 475 colonnes avec le témoin métier figé. Il comprend les dates d’écriture, les géométries, les mesures et les nomenclatures. Il exerce aussi le corps SQL du reset sur des données modifiées et reconstruit deux photothèques dans des répertoires isolés. Une sauvegarde coordonnée de la base au repos (`pg_dump -Fc`) et de la photothèque est restaurée dans une troisième base et un répertoire neufs avant comparaison des lignes et empreintes des fichiers.

```sh
/usr/bin/python3 tests/model/test_demo_local.py --rapport audits/montagny-905.json
```

Pour confronter aussi chaque valeur directement à une copie de la livraison source, ajouter `--sqlite CHEMIN/montagny-908.sqlite`. Pour vérifier la transcription des sept lots à partir de cette livraison, exécuter la commande ci-dessous avec Python et mod_spatialite.

```sh
python3 scripts/export_montagny.py CHEMIN/montagny-908.sqlite --output demo/sql --verifier
```

Les 11 décisions de reconstruction fictive sont consignées dans [reconstruction-901.json](data/reconstruction-901.json). Les limites et contours portent l’attribution **© les contributeurs d’OpenStreetMap sous licence ODbL**. Les cours d’eau proviennent de BD TOPAGE®, IGN et OFB. [Sources, traitements et licences](data/SOURCES.md)
