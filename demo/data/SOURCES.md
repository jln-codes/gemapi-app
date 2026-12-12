# Sources du jeu de données de démonstration

Les lots initiaux de `demo/sql/` transcrivaient les lignes métier du produit `dist/montagny.sqlite` de `jln-codes/gemapi-qgis`, révision de livraison `e613acd1110fc520023fd22af1e779c7a15da9bf`. Le modèle métier correspond à `127470d12f85cdb505ecd5102637eeb28d379ece`. SHA-256 de la base source : `38dfc28030dab2d40b125271ac21fa592b8e34d2e754554764a54c60be8ff0c9`. L’extraction ordonne chaque table par identifiant, conserve les octets WKB sans arrondi et transpose les booléens pour PostgreSQL. L’installation des nomenclatures utilise la définition commune du modèle.

La révision PostgreSQL 902 conserve ces sources. Le lot `14_patrimoine.sql` reporte les catégories sur les cinq UUID d’AH et omet les anciennes surfaces saisies des stockages. Le lot `16_suivi.sql` substitue « Indéfini » aux onze urgences NULL. Les WKB, les dates, les révisions, les associations et les cinq JPEG sont conservés.

Les lots PostgreSQL 903 puis 904 proviennent de `jln-codes/gemapi-qgis` à la révision `c1615aeb0cb0c2c97509c2f0ff88a133432b3647`. La source métier est `montagny.sqlite` dans `gemapi_qgis/resources/montagny.tar.xz` du ZIP 0.9.18 (SHA-256 de la base `ef70da81ab670124fa30d461ba7ff4b2dbc719fdd026d2e99b283013b8fdd686`). Les quatre champs photographiques des 100 prestations et les cinq fiches d’observation restent à leur état antérieur au chantier médias. Ils proviennent du même scénario dans la livraison 0.9.15 `2a3dbd6` (base 906, SHA-256 `8c71945c020ec8779ff89056b12c2a954eef7181ca1ee9c35c616134afa7164f`). Les emplacements des prestations sont associés par UUID. Les géométries transitent en WKB XY, y compris les formes multiples, et les mesures de la prestation sont contrôlées auprès des six valeurs de la source. Les calculs territoriaux, les mesures et la géométrie de stockage suivent les capacités natives de PostgreSQL/PostGIS. Le chargeur d’installation fonctionne avec les seules sources versionnées de gemapi-app.

Le modèle PostgreSQL 904 utilise la même base 908 pour l’ensemble des attributs des 110 photographies, y compris les UUID, rattachements, ordres, commentaires, auteurs, dates, révisions et chemins. Le manifeste `photos_montagny.json` associe chacune des 110 clés à son original ou à `null` pour les vingt absences intentionnelles. Les 90 associations positives sont celles de `demo/data/photos_montagny.json` de la révision `c1615ae`. Seuls les cinq JPEG originaux de cette arborescence sont livrés. L’installation crée une copie indépendante dans le volume par fiche résolue.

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

## Patrimoine et photographies

Le patrimoine, les interventions et les constats sont fictifs. Le produit SQLite livré reprend les identités patrimoniales et les photographies d’illustration de la démonstration QGIS, issue de `gemapi-app-sirs` au commit `90bf36947be15f834905f20f73148adc9c45d197`. Les six prestataires fictifs conservent les UUID des données source. Les associations aux cours d’eau, les captures de prestations, les auteurs et les dates figurent explicitement dans les lots PostgreSQL. Les onze décisions de reconstruction des cheminements et des désordres sont conservées dans `reconstruction-901.json`, copie de `demo/data/reconstruction-901.json` à la révision de livraison.

Les JPEG suivants correspondent octet pour octet à `dist/photos/` dans la livraison. Le stockage de démonstration sert les fichiers sous les clés relatives `photos/…`.

| Original | SHA-256 |
| --- | --- |
| photo_16x9.jpg | `eed126c8a7052c8a0360732753bd1898d819435fe03101406aae07a39724245e` |
| photo_1x1.jpg | `5aa47d7a987a573150091288ae4888cee8bfdbdda6c51151b0332aa6d80912bf` |
| photo_3x4.jpg | `6eac21f17c62b9e42a0a172ce25c3ac1b7ed1e9dbd43dc24bc7de7c0235a50ae` |
| photo_4x3.jpg | `999b2b893621219db51c5192fd43a13404d28a13cd5282a7c67b6bd17826032a` |
| photo_9x16.jpg | `1e6269eee44a96b5bf7dbc5ee2fb2585c0863bdefa883d0634ad0c5f3e421938` |

La livraison 905 conserve les UUID, géométries, mesures, rattachements, révisions et médias de la démonstration 904. Les colonnes observateur et photographe sont omises. Leurs rares valeurs fictives renseignées figurent dans le relevé de recette local. Aucun auteur de création n’est ajouté aux fixtures. Les attributions textuelles techniques déjà publiées restent conservées à titre de provenance du scénario.
