# Jeu de données de démonstration GEMAPI

Le scénario se situe autour de Montagny, près de Lyon. Le jeu utilise le modèle GEMAPI v0.8.0, son complément territorial et le Lambert-93 (EPSG:2154). Les communes et les deux contours proviennent du lot territorial validé. Les 105 cours d’eau proviennent du référentiel BD TOPAGE®. Les systèmes, les digues, les sites, les interventions et les constats sont fictifs. Les contours administratif et hydrographique sont deux configurations indépendantes du scénario.

## Reconstruction du jeu de données de démonstration sur une base neuve

Pour configurer aussi Docker, le compte public et le volume des photos, suivre
[le guide d’installation de la démonstration GEMAPI](../docs/GEMAPI-DEPLOY.md).

Depuis la racine du clone, indiquer avec `PGHOST` le répertoire d’un socket Unix local et avec `PGPORT` et `PGUSER` l’instance et son compte d’installation. Exemple pour une base **dédiée et vide** appelée `demo_montagny`.

```sh
createdb --template=template0 demo_montagny
psql -X -v ON_ERROR_STOP=1 -d demo_montagny -c 'CREATE EXTENSION postgis WITH SCHEMA public'
bash demo/data/importer_base_neuve.sh demo_montagny --schema gemapi
```

Le chargeur installe dans la même transaction le modèle, les référentiels, les 64 communes, les deux contours, 105 axes dont dix qualifiés pour les repères, le patrimoine et son suivi. Il refuse une base occupée, une cible TCP et une destination inattendue. Les exports SQL versionnés et les JPEG du clone suffisent, y compris hors connexion. Appliquer ensuite les permissions communes avec les groupes du déploiement. Copier le contenu de `demo/photos/` sous `photos/` dans la racine média dédiée à cette base. [Installation et permissions](../model/README.md)

Le générateur de chaque lot géographique utilise les GeoPackages de `demo/gpkg/`. Pour contrôler les exports distribués avec Python et les bindings GDAL installés, exécuter les commandes ci-dessous. L’option omise, chaque outil réécrit uniquement les exports qu’il produit.

```sh
/usr/bin/python3 demo/data/generer_territoires.py --verifier
/usr/bin/python3 demo/data/generer_cours_eau.py --verifier
/usr/bin/python3 demo/data/generer_patrimoine.py --verifier
/usr/bin/python3 demo/data/generer_constats.py --verifier
```

Les trois exports territoriaux sont distincts. La commune conserve son code INSEE et son nom. Son UUID stable dérive de l’INSEE. Les deux contours ont chacun une ligne dans leur table propre. Les exports patrimoniaux de `demo/sql/` portent les formes relocalisées, les attributs et les clés étrangères. PostgreSQL calcule les mesures et les repères à l’installation.

**© les contributeurs d'OpenStreetMap sous licence ODbL**. Les GeoPackages territoriaux et leurs exports sont distribués sous ODbL 1.0. [Sources, traitements et licences](data/SOURCES.md)

## Parcours

Les quatre systèmes regroupent cinq digues et dix tronçons sur la Sévenne, le ruisseau de Maras, l’Yzeron et le Merdanson occidental. Chacun des cinq aménagements hydrauliques comporte un stockage et une section. Ils comptent six ouvrages au total. Les cinq sites terrestres comprennent un parc à Lyon et une prairie à Chasse-sur-Rhône. Sur les 100 prestations, 38 sont directement rattachées à un cours d’eau et 62 au patrimoine. Les 100 désordres, les 161 observations, leurs 215 lignes photographiques et les 85 références photo des prestations proviennent du jeu QGIS validé.

Dans la v0.8.0, les 100 désordres ont chacun un parent. « Affaissement de crête réparé » (`81ad283b-11cd-5436-9668-bfcda8a84de5`) conserve le tronçon de crête Tron-02 (`1024598f-8f4c-5e57-8a28-22c942f6cc5a`). Sa désignation décrit la crête et il n’a pas de géométrie propre. L’escalier de visite se situe sur ce tronçon et l’échelle de suivi sur un autre. Ces deux anciens liens du jeu fictif ont été retirés. Les UUID, géométries, observations et photos sont conservés.

Le projet `prestations_demo.qgz` ouvre le patrimoine fictif du jeu de démonstration. Définir le service libpq local `gemapi_demo` dans le fichier de services du poste QGIS et y indiquer la base préparée. L’utilisateur s’authentifie avec son compte PostgreSQL individuel. Le projet de démonstration emploie le schéma `gemapi`. Pour un PostGIS installé dans un schéma séparé, adapter le `search_path` du service. Les couches, formulaires et relations utilisent le fournisseur PostgreSQL natif de QGIS. Le ZIP fourni par gemapi-app contient sa propre extension PostgreSQL GEMAPI-App 0.8.8. Elle utilise le service et les droits du compte du projet pour la saisie, le repérage, la gestion et les rapports. [Distribution et accès individuel](../docs/GEMAPI-DISTRIBUTION.md)

La vérification locale du modèle compare les géométries aux sources GDAL, les effectifs et les empreintes des reconstructions indépendantes. Elle crée et arrête son propre cluster sans TCP.

```sh
/usr/bin/python3 tests/model/test_demo_local.py
```
