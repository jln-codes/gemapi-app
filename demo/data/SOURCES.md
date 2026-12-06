# Sources du jeu de données de démonstration

Les digues, aménagements, sites, interventions et inspections appartiennent à un scénario fictif. La référence canonique est gemapi-qgis au commit `261755434ac5a21db9fadc9ecd37ae2df398aa26`. Les sept exports de `demo/sql/` alimentent la reconstruction en Lambert-93.

## Limites communales et contours

**© les contributeurs d'OpenStreetMap sous licence ODbL**. Les fichiers `communes.gpkg`, `territoire_administratif.gpkg` et `bassin_versant.gpkg` du répertoire `demo/gpkg/` contiennent la sélection de 64 communes de l’export français de 2022 et les deux contours dérivés du lot de Montagny. Ces données géographiques modifiées sont redistribuées sous ODbL 1.0. Le périmètre administratif et le bassin de surveillance sont des assemblages de scénario. Le lot a été lu via le lecteur GeoPackage de TERRITOIRE-01, validé, projeté et exporté sans simplification. [Source](https://www.data.gouv.fr/datasets/decoupage-administratif-communal-francais-issu-d-openstreetmap) · [Attribution](https://www.openstreetmap.org/copyright) · [Licence](https://opendatacommons.org/licenses/odbl/1-0/)

Les trois fichiers sont des copies binaires du lot validé. Les attributs communaux hérités de la première entité d’une dissolution ne décrivent pas le contour. L’import retient uniquement sa géométrie. Les sommes SHA-256 ci-dessous identifient exactement les entrées de la sélection locale de 2022.

| Source | SHA-256 |
| --- | --- |
| communes.gpkg | `0b85b417c89460132bcd5e3cce434f3f4e06f7a5c630c20da49fc4b1258c571e` |
| territoire_administratif.gpkg | `ac8e89915296e6a5180c6f3b3a1e4af1315e598f67c80b77e019bc0cabecb506` |
| bassin_versant.gpkg | `9490b12b788aa15167be6390400a3973fb9afc58f56f94801013f69caf5e1462` |

## Réseau hydrographique réel

Le GeoPackage de démonstration conserve les 105 objets et les attributs métier de la sélection locale de la couche nationale `CoursEau_FXX` (famille BD TOPAGE®, IGN et OFB). L’export brut fourni, `cours_eau_brut.gpkg`, a pour SHA-256 `f75d365c74786151354bad7ac1c888a734a975d3141f1b77249e9f50d149ba19`. Les tracés correspondent à cet extrait local. La fiche nationale attribue la gestion du référentiel à l’IGN et à l’OFB et indique la Licence Ouverte 2.0. Les traitements et le millésime exact de l’extrait local restent partiellement documentés. Les champs du nom et de sa provenance sont conservés, y compris les quatre toponymes absents. [Catalogue national BD TOPAGE®](https://www.data.gouv.fr/datasets/cours-deau-metropole-2026-bd-topage-r)

L’identité UUIDv5 utilise le namespace URL et la chaîne `https://id.eaufrance.fr/CoursEau/` suivie du CdOH sans transformation. Le fichier `cours_eau_identites.csv` recense les 105 correspondances et `supports_montagny.csv` relie les six anciens axes aux nouveaux. Les quatre supports supplémentaires de DEMO-HYDRO-04 sont l’Yzeron, le Merdanson occidental, la Chalandraise et le ruisseau de Vernières. Leurs profils décroissants et fenêtres qualifiées figurent dans le scénario dispersé de DEMO-HYDRO-03. Les profils altimétriques et confluences de DEMO-HYDRO-01 donnent le sens du premier au dernier sommet. Les 95 autres, dont les quatre multiparties anastomosées, restent visibles. Le libellé de secours associe « Sans toponyme » et le code national.

## Patrimoine fictif et photographies

Le scénario reprend les identités patrimoniales et les photographies de la démonstration QGIS à `f6ffbf4`. Les trois lots JSON de ce dossier sont les sources éditables, dans l’ordre des dépendances. Les dessins sont des WKT en EPSG:2154. Chaque référence utilise des fractions du cours entier. Pour les sections AH, le générateur intersecte le cours avec le stockage identifié par leur AH commun et projette les deux extrémités de la partie linéaire. Plusieurs portions disjointes ou un simple contact ponctuel déclenchent un examen. Pour les Prés, les repères et les tronçons physiques libèrent les débouchés du Torrent Béal de Mons et du Béal du Rival. L’export SQL calcule le cliché et sa signature à partir du support installé. Chaque tronçon possède une forme métier et un axe de repérage orienté de l’amont vers l’aval. Les tronçons suivent leur rive à environ neuf mètres de l’axe hydrographique. Le stockage du RC conserve sa surface historique dans cette version pour examen.

Pour régénérer les exports, lancer `python3 demo/data/generer_cours_eau.py` puis `python3 demo/data/generer_patrimoine.py` avec GDAL et mod_spatialite pour le calcul des fractions. La commande `bash demo/data/importer_base_neuve.sh NOM_BASE` installe les exports PostgreSQL dans une base de démonstration neuve. Les sources nécessaires à ces trois commandes sont dans le dépôt. Le fichier extension_montagny.csv associe les codes du scénario aux 25 nouveaux UUID patrimoniaux. Les 26 prestations réaffectées disposent de nouveaux dessins. Huit quantités d’interventions ponctuelles sont ramenées à un ou deux passages localisés. Les associations aux observations et les chemins des JPEG sont conservés. Les images illustratives proviennent du scénario de gemapi-app-sirs à `90bf36947be1`, repris dans gemapi-dev.

Les six prestataires fictifs possèdent des UUID propres au scénario, déterministes à partir de leur nom et de l’espace de nommage de la démonstration. Leurs rattachements sont inclus dans les lots SQL natifs.

PostGIS calcule les clichés et signatures des digues et sections, les mesures des prestations et les révisions selon les déclencheurs du modèle. La conversion traduit les booléens et transmet les WKB EPSG:2154. Le CSV prestataires_montagny associe les anciens UUID de la démo PostgreSQL aux six UUID QGIS, repris avec toutes leurs clés étrangères.
