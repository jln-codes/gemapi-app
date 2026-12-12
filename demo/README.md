# Démonstration de Montagny PostgreSQL 903

Le jeu fictif en Lambert-93 réunit 105 cours d’eau, 64 communes, quatre systèmes d’endiguement, cinq digues, cinq aménagements hydrauliques, cinq sections AH et cinq sites terrestres. Les dix parties physiques, trois structures constitutives et cinq tronçons virtuels illustrent les parcours patrimoniaux. Les données de suivi comprennent 100 prestations, 100 désordres et 161 observations.

## Reconstruire une base dédiée

Le chargeur existant installe le modèle 903 et les sept lots de données dans une transaction. Il utilise les sources PostgreSQL du clone. Il exige un socket Unix local, une base vide dédiée, l’extension PostGIS installée et un compte de maintenance autorisé à créer et posséder le schéma. Les fonctions de capture, d’attribution et d’incrémentation de version sont suspendues par ce propriétaire pendant l’insertion des seules fixtures vérifiées par empreinte. Les clés étrangères, les contraintes géométriques, les mesures générées et les contrôles des tronçons virtuels restent actifs. En cas d’échec, PostgreSQL annule données et modifications des déclencheurs ensemble.

```sh
# PGHOST désigne le répertoire du socket du cluster de démonstration.
createdb --template=template0 demo_montagny
psql -X -v ON_ERROR_STOP=1 -d demo_montagny -c 'CREATE EXTENSION postgis'
bash demo/data/importer_base_neuve.sh demo_montagny --schema gemapi
```

Le nom du schéma métier et celui du schéma de PostGIS peuvent être distincts du défaut. Appliquer ensuite les droits des groupes SQL du déploiement. La configuration de la webapp utilise aussi le volume média. Les cinq originaux de `demo/photos/` vont dans son sous-répertoire `photos/`. [Installation du modèle](../model/README.md) · [Guide de la démonstration](../docs/GEMAPI-DEPLOY.md)

## Captures historiques et médias

La livraison SQLite `e613acd` reste la source des UUID, des associations, des dates et des versions. Pour la révision PostgreSQL 902, les catégories des cinq stockages ont été reportées sur leurs AH et les surfaces sont calculées sur les WKB existants. Onze urgences NULL prennent `RefUrgence:99` (« Indéfini »). Les 150 autres valeurs sont conservées. Les dessins voyagent en WKB. Les 88 dessins propres et douze copies de parents conservent leur date de capture et leur provenance. Le contrôle transactionnel confronte les six champs de mesure et de type des 100 prestations à leurs valeurs figées. La prestation `454f4772-bd6b-51f0-81b9-2cd5a01351f2` conserve sa capture surfacique historique sur un cheminement aujourd’hui linéaire.

Les désignations, localisations, références et filiation du scénario suivent les identités de la livraison `c1615ae`. Les cinq sections AH portent leur désignation propre. Trois commentaires provisoires ont été supprimés et les deux descriptions de traversée ont été conservées. La longueur des sections est calculée depuis leur tracé.

Les cinq lignes de photographie de visite résolvent chacune un JPEG original. Dans les deux emplacements photo des prestations, 85 références résolvent ces fichiers et vingt désignent des absences intentionnelles du scénario PDF. Chaque nom absent indique l’UUID de la prestation et l’emplacement concerné.

## Vérification indépendante

Le test crée deux bases sur un cluster PostgreSQL privé, une avec `gemapi` et PostGIS dans `public`, l’autre avec des schémas distincts. Il compare les lignes ordonnées par identifiant sur les 45 tables et 441 colonnes avec le témoin métier figé. Il comprend les dates d’écriture, les géométries, les mesures et les nomenclatures. Il exerce aussi le corps SQL du reset sur des données modifiées et contrôle les cinq JPEG.

```sh
/usr/bin/python3 tests/model/test_demo_local.py --rapport audits/montagny-903.json
```

Pour confronter aussi chaque valeur directement à une copie de la livraison source, ajouter `--sqlite CHEMIN/montagny-906.sqlite`. Pour vérifier la transcription des sept lots à partir de cette livraison, exécuter la commande ci-dessous avec Python et mod_spatialite.

```sh
python3 scripts/export_montagny.py CHEMIN/montagny-908.sqlite --medias-906 CHEMIN/montagny-906.sqlite --output demo/sql --verifier
```

Les 11 décisions de reconstruction fictive sont consignées dans [reconstruction-901.json](data/reconstruction-901.json). Les limites et contours portent l’attribution **© les contributeurs d’OpenStreetMap sous licence ODbL**. Les cours d’eau proviennent de BD TOPAGE®, IGN et OFB. [Sources, traitements et licences](data/SOURCES.md)
