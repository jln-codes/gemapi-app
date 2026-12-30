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

La bibliothèque photographique est celle de [GEMAPI-QGIS 0.9.61, commit 4dcd4c363d879ef02c1d9c47c30425ce57d41790](https://github.com/jln-codes/gemapi-qgis/tree/4dcd4c363d879ef02c1d9c47c30425ce57d41790/demo/photos). Le fichier SQLite qualifié de transmission utilisé pour les fiches photo a pour SHA-256 `a198acab05c1a3c29dfcc09dc970a730ea93fe36c87fb6a13aa990ae555969b1`. Les 36 JPEG fictifs (cinq historiques optimisés et 31 synthétiques) sont identiques octet pour octet aux ressources qualifiées. Leurs empreintes figurent dans `scripts/ressources-publiables.sha256`. Le lot 16 ajoute exclusivement les 33 fiches photographiques de cette révision. Les 110 fiches initiales, les observations et les autres données métier sont conservées. Le stockage utilise les clés relatives `photos/…` ; le manifeste `photos_montagny.json` reprend les 123 correspondances disponibles et rend explicites les 20 absences intentionnelles par des valeurs NULL JSON. Le budget des originaux est de 6 067 448 octets.

La reprise fictive vers PostgreSQL 908 ajoute `mode_geometrique=PROPRE` aux 100 prestations du lot 15. Le témoin de référence 907 vérifie toutes les valeurs et géométries conservées, y compris les onze liens. PostgreSQL 910 transpose les seules lignes de tronçons depuis la source 923 qualifiée. Les cinq tronçons de Montagny avaient deux dates NULL ; leurs neuf attributs restants sont identiques, comme leurs bornes, géométries dérivées et rattachements. Les autres lots sont conservés, avec leurs dates civiles et références photographiques conformes aux contraintes de domaine.

PostgreSQL 911 reprend exclusivement les emprises des racines `systemes` et `ah` depuis la transmission commune [GEMAPI-QGIS 924, extensions 0.9.64](https://github.com/jln-codes/gemapi-qgis/tree/e4ce6cd685514289c985adb7bd5cf4449c2f4c88) (CSV `emprises-gemapi.csv`, SHA-256 `b9fd93824aa12a9f64ab9da947cc6a1570ac8596e74edae9f1bd61f2a54fc6f0`). Les neuf identités concordent, les sept MultiPolygon WKB EPSG:2154 sont identiques et les deux NULL sont conservés. Les autres attributs et lots, associations, géométries et références photographiques de Montagny sont conservés. Les emprises AH renseignées correspondent au peuplement initial par union des zones de stockage de référence, sans lien automatique.


## GEMAPI-DEMO-MONTAGNY-02

Le [complément commun](montagny-02.json) ajoute un désordre actif sans
observation et cinq visites à une érosion existante. Les identifiants ajoutés
sont des UUIDv5, calculés dans le namespace URL avec le préfixe
`https://github.com/jln-codes/gemapi-qgis/demo/montagny-02/` et une clé de
scénario stable. Le fichier fixe les identifiants résultants, les parents et
les dates. Il recense huit corrections de désignation. Les lots SQL de
transcription historique restent inchangés. Le chargeur applique ce complément
dans la même transaction sur une base neuve.

Les 36 originaux, 123 copies et 20 absences intentionnelles du scénario PDF
sont conservés. Le jeu SQLite complet expose les mêmes données métier,
identités et historiques. Son manifeste de copies omet les 20 chemins
intentionnellement absents que PostgreSQL déclare avec une valeur JSON nulle.


Pour la recette des fiches sans titre, les désignations suivantes sont
remplacées par `NULL` dans les données fictives. Les dates, identités,
géométries, liens et clés de médias restent identiques.

| Famille | UUID | Ancienne désignation |
|---|---|---|
| Prestation | `a8d7b24f-3507-59f6-ab46-cd18c23647b2` | Étude des habitats de la zone humide — rive gauche |
| Observation avec photo | `da1449a0-5d93-541e-bed9-65321f37ebfd` | Érosion constatée |
| Observation sans photo | `9b43b2ec-2129-5980-8dd3-5935cbeb5acd` | Retrait des eaux |
