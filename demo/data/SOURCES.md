# Sources du jeu de données de démonstration

Les sept lots de `demo/sql/` sont une transcription PostgreSQL du scénario fictif de [GEMAPI complète 920](https://github.com/jln-codes/gemapi-qgis/tree/5db49bdafd7d401141d0c44527464cf2bfcdfa6c/model). Le fichier SQLite de référence utilisé par `scripts/export_montagny.py` a pour SHA-256 `3a7955acfa380ea666542b0715a0eb5c4a01d9a1c33ff63e592ff90b8c6108d9`. Il reste externe au clone. Les lots conservent les UUID, dates, validations, chemins et captures enregistrés. Les index et projections du fournisseur SQLite sont exclus. Les nomenclatures, dont le prestataire Indéfini, proviennent de la base vierge de cette même édition. Le témoin `tests/fixtures/montagny-907.json` compare les valeurs par famille, y compris les WKB et les mesures générées.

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

La reprise fictive vers PostgreSQL 908 ajoute `mode_geometrique=PROPRE` aux 100 prestations du lot 15. Le témoin de référence 907 vérifie toutes les valeurs et géométries conservées, y compris les onze liens. PostgreSQL 909 utilise les mêmes lots, dont les dates civiles et références photographiques satisfont les contraintes de domaine renforcées.
