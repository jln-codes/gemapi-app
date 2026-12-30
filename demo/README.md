# Démonstration de Montagny PostgreSQL 911

Le jeu fictif en Lambert-93 réunit 105 cours d’eau, 64 communes, quatre systèmes d’endiguement, cinq digues, cinq aménagements hydrauliques, cinq sections AH et cinq milieux naturels. Les dix parties physiques, trois structures constitutives et cinq tronçons virtuels illustrent les parcours patrimoniaux. Les données de suivi comprennent 100 prestations, 101 désordres et 166 observations.

## Reconstruire une base dédiée

Le chargeur existant installe le modèle 911 et les sept lots de données dans une transaction. Il utilise les sources PostgreSQL du clone. Il exige un socket Unix local, une base vide dédiée, l’extension PostGIS installée et un compte de maintenance autorisé à créer et posséder le schéma. Les fonctions de capture, d’attribution et d’incrémentation de version sont suspendues par ce propriétaire pendant l’insertion des seules fixtures vérifiées par empreinte. Les clés étrangères, les contraintes géométriques, les mesures générées et les contrôles des tronçons virtuels restent actifs. En cas d’échec, PostgreSQL annule données et modifications des déclencheurs ensemble.

```sh
# PGHOST désigne le répertoire du socket du cluster de démonstration.
createdb --template=template0 demo_montagny
psql -X -v ON_ERROR_STOP=1 -d demo_montagny -c 'CREATE EXTENSION postgis'
bash demo/data/importer_base_neuve.sh demo_montagny --schema gemapi
```

Le nom du schéma métier et celui du schéma de PostGIS peuvent être distincts du défaut. Appliquer ensuite les droits des groupes SQL du déploiement. La configuration de la webapp utilise aussi le volume média. L’installateur matérialise les clés du scénario dans son sous-répertoire `photos/` depuis les 36 originaux de `demo/photos/` et le manifeste versionné. [Installation du modèle](../model/README.md) · [Guide de la démonstration](../docs/GEMAPI-DEPLOY.md)

## Recette humaine de l’installateur sur un poste distinct

Sur Ubuntu amd64 avec Python 3.11+, PostgreSQL 16+, PostGIS 3.3+, OpenSSL, Docker et Compose 2.24.4+ disponibles, utiliser une copie neuve de la révision 911 à examiner, dans un répertoire privé vide. Choisir un port Web libre. La commande suivante demande un nouveau cluster natif privé et une base réservée au scénario. Depuis un clone de développement, le pilote peut construire les images locales. Depuis un kit publié, il contrôle le manifeste et les digests associés au kit.

```sh
# Dans le dépôt principal après vérification de la révision 911
set -eu
umask 022
revision=$(git rev-parse development)
recette=$(mktemp -d "$HOME/recette-gemapi908.XXXXXXXX")
set -o pipefail
git archive --format=tar "$revision" | tar -xf - -C "$recette"
cd "$recette"
printf 'Révision %s dans %s\n' "$revision" "$recette"
unset PGHOST PGPORT PGDATABASE PGUSER PGSERVICE PGSERVICEFILE PGPASSWORD PGPASSFILE
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
bash scripts/install-demo.sh --private-cluster --database gemapi_demo_recette908 --web-port 18443 --approve-local
```

Le pilote crée son cluster TLS sous `.gemapi-demo/native`, choisit un port PostgreSQL libre et tire un nom de projet Compose unique. Utiliser uniquement le pilote de ce répertoire, sans copier de configuration privée, ni cibler un cluster Ubuntu existant. Si le port HTTP est occupé, choisir un autre port libre lors d’une installation neuve. Pour une nouvelle réinstallation indépendante, répéter la procédure dans un autre dossier avec un port Web libre.

Conserver le chemin de cette installation pour la seconde exécution. Ouvrir l’URL locale indiquée par le pilote, se connecter avec le compte de démonstration et consulter une fiche photo de prestation et une fiche de visite. Vérifier la galerie, une absence attendue et le PDF. Relancer `bash scripts/install-demo.sh` dans ce répertoire pour exercer la reprise et noter les versions PostgreSQL, PostGIS et les identifiants des images réellement utilisés. Le reset volontaire de cette seule instance se lance avec `bash scripts/install-demo.sh --reset-demo` et demande le nom de sa base. La qualification native ci-dessous exerce indépendamment la restauration SQL et les fichiers sur des ressources temporaires.

### Parcours de recette 911

1. Relever le commit, les empreintes des images et le résultat de `/api/config` sur l’instance isolée. Qualifier Carte, Base, Vues, Statistiques et un import GeoPackage fictif, puis les quatre rapports avec et sans fond disponible.
2. Reporter uniquement les paramètres privés nécessaires à Infoclimat et à Météo-France dans cette instance. Vérifier l’IP autorisée pour Infoclimat. Sur la légende, exercer Thiessen, l’IDW, les cumuls nuls, la complétude, les stations et mesures Hub’Eau, puis les prévisions. Noter les heures, les modèles et les états effectivement reçus.
3. Dans un profil Firefox ou Chromium conservé, préparer un dossier terrain, un brouillon, une intention et un original fictif, puis préparer un paquet de fond. Redémarrer ou remplacer la webapp de cette seule instance sur la même origine. Relever la nouvelle génération, activer la mise à jour et vérifier la reconnexion, l’original, l’intention et la disponibilité du fond local. Garder les données du profil pour le contrôle.
4. Rejouer sur téléphone réel la préparation, le GPS, la saisie hors connexion, la reprise et les conflits. Exercer plusieurs comptes et une instance PostgreSQL distante de recette selon le contrat d’exploitation. Identifier chaque résultat comme essai simulé, essai réel ou réserve. [Contrats terrain](../docs/GEMAPI-TERRAIN.md)

## Captures historiques et médias

Les lots autonomes sont issus de l’édition GEMAPI complète 920. Le contrôle transactionnel confronte les six champs de mesure et de type des 100 prestations à leurs valeurs figées. Il y a 83 dessins propres, douze copies de parents et cinq captures associatives pour onze liens contributifs. La prestation `454f4772-bd6b-51f0-81b9-2cd5a01351f2` conserve sa capture surfacique historique sur un cheminement aujourd’hui linéaire.

Les trois réseaux et équipements, les équipements de mesure et les cinq cours d’eau AH conservent leurs identités et leurs géométries natives. Les bornes de fin des tronçons sont calculées.

Les 143 fiches photo possèdent toutes leur UUID et leur clé relative. Trente dépendent d’observations et 113 de prestations. L’installation et le reset matérialisent 123 fichiers indépendants à partir des 36 JPEG originaux (6 067 448 octets), puis vérifient les vingt clés volontairement indisponibles. La bibliothèque commune illustre onze observations patrimoniales supplémentaires et quatre séries chronologiques de désordres. Le plafond de 8 000 000 octets d’originaux est contrôlé à la construction du kit et à la reconstruction. Les dates et les commentaires proviennent du scénario. Une modification du contenu d’une copie préserve les autres fiches issues du même original.

## Témoins communs de consultation

[Montagny 02](data/montagny-02.json) complète la berge de la digue des Prés avec
un ravinement à visiter et cinq observations supplémentaires sur l’érosion
existante. Les deux observations historiques et leurs trois photos restent en
place. Le même jeu sert à GEMAPI-App et à GEMAPI-QGIS. La [matrice versionnée](data/temoins_montagny.json)
fixe les UUID, familles, situations et effectifs attendus. Elle distingue les
enfants directs, les descendants de gestion et les liens explicites d’une
prestation. Une fiche photo référencée peut rester volontairement indisponible
dans le scénario PDF.

Les libellés historiques sont corrigés d’après le type et le parent connus.
Le type `INDETERMINE` de `Tron-04` ne permet pas de déduire une désignation
précise, donc ce libellé reste en place. La [table de correspondance](data/montagny-02.json)
conserve les noms précédents et les UUID. Les véritables tronçons virtuels
gardent leur désignation.

Trois fiches ont une désignation SQL nulle. Il s’agit de l’étude de la rive
gauche du bassin du Pré des Saules et de deux observations de l’érosion,
celle du 10 janvier avec une photographie et celle du 12 mars sans
photographie. Chacune côtoie des fiches nommées dans le même suivi. Les
[témoins](data/temoins_montagny.json) fixent leurs dates de référence.
Le ravinement du 4 mai reste nommé dans les deux démonstrations. PostgreSQL
911 attribue un nom au nouveau désordre lorsque la désignation est vide et
refuse ensuite son effacement.

## Vérification indépendante

Le test crée deux bases sur un cluster PostgreSQL privé, une avec `gemapi` et PostGIS dans `public`, l’autre avec des schémas distincts. Il compare les lignes ordonnées par identifiant sur les 49 tables et 497 colonnes avec le témoin métier figé. Il comprend les dates d’écriture, les géométries, les mesures et les nomenclatures. Il exerce aussi le corps SQL du reset sur des données modifiées et reconstruit deux photothèques dans des répertoires isolés. Une sauvegarde coordonnée de la base au repos (`pg_dump -Fc`) et de la photothèque est restaurée dans une troisième base et un répertoire neufs avant comparaison des lignes et empreintes des fichiers.

```sh
/usr/bin/python3 tests/model/test_demo_local.py --rapport audits/montagny-911.json
```

Pour vérifier en plus la parité avec une construction GEMAPI-QGIS courante
faite avec `plugin/tools/build_plugin.py --demo`, exécuter depuis GEMAPI-App :

```sh
.venv/bin/python tests/model/compare_montagny.py CHEMIN/montagny.sqlite
```

Le contrôle ouvre SQLite en lecture seule et reconstruit uniquement une base
PostgreSQL éphémère. Il compare les lignes par identité, les valeurs et WKB
communs, ainsi que les témoins. Le login PostgreSQL des techniciens est un
champ propre au serveur et est vide dans les données fictives. Les modèles et
les schémas physiques restent distincts.

Pour confronter aussi les valeurs du lot initial (hors dates de suivi supprimées des tronçons) et les 110 fiches photographiques historiques à une copie de la livraison source 920, ajouter `--sqlite CHEMIN/montagny-920.sqlite`. Pour vérifier la transcription des sept lots à partir de cette livraison et des seuls tronçons et fiches photo de la livraison 923, exécuter la commande ci-dessous avec Python et mod_spatialite.

```sh
python3 scripts/export_montagny.py CHEMIN/montagny-920.sqlite --sqlite-923 CHEMIN/montagny-923.sqlite --emprises-924 CHEMIN/emprises-gemapi.csv --output demo/sql --verifier
```

Les 11 décisions de reconstruction fictive sont consignées dans [reconstruction-901.json](data/reconstruction-901.json). Les limites et contours portent l’attribution **© les contributeurs d’OpenStreetMap sous licence ODbL**. Les cours d’eau proviennent de BD TOPAGE®, IGN et OFB. [Sources, traitements et licences](data/SOURCES.md)

Les quatre SE et cinq AH de Montagny conservent leurs identités. Trois SE (dont une emprise multipartie disjointe) et quatre AH disposent d’une emprise déclarée, deux racines restent sans emprise. Les AH renseignés reprennent l’union initiale des zones de stockage correspondantes, normalisée en MultiPolygon. Cette convention de peuplement fictif commun ne crée aucune dépendance entre les géométries.
