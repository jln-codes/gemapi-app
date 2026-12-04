# Sources du jeu de données de démonstration

Les digues, aménagements, sites, interventions et inspections appartiennent à un scénario fictif. Les sept exports de `demo/sql/` alimentent la reconstruction en Lambert-93.

## Limites communales et contours

**© les contributeurs d'OpenStreetMap sous licence ODbL**. Les fichiers `communes.gpkg`, `territoire_administratif.gpkg` et `bassin_versant.gpkg` du répertoire `demo/gpkg/` contiennent la sélection de 64 communes de l’export français de 2022 et les deux contours dérivés du lot de Montagny. Ces données géographiques modifiées sont redistribuées sous ODbL 1.0. Le périmètre administratif et le bassin de surveillance sont des assemblages de scénario. Le lot a été lu via le lecteur GeoPackage de TERRITOIRE-01, validé, projeté et exporté sans simplification. [Source](https://www.data.gouv.fr/datasets/decoupage-administratif-communal-francais-issu-d-openstreetmap) · [Attribution](https://www.openstreetmap.org/copyright) · [Licence](https://opendatacommons.org/licenses/odbl/1-0/)

Les trois fichiers sont des copies binaires du lot validé. Les attributs communaux hérités de la première entité d’une dissolution ne décrivent pas le contour. L’import retient uniquement sa géométrie. Les sommes SHA-256 ci-dessous identifient exactement les entrées de la sélection locale de 2022.

| Source | SHA-256 |
| --- | --- |
| communes.gpkg | `0b85b417c89460132bcd5e3cce434f3f4e06f7a5c630c20da49fc4b1258c571e` |
| territoire_administratif.gpkg | `ac8e89915296e6a5180c6f3b3a1e4af1315e598f67c80b77e019bc0cabecb506` |
| bassin_versant.gpkg | `9490b12b788aa15167be6390400a3973fb9afc58f56f94801013f69caf5e1462` |

## Réseau hydrographique fictif

Les six axes proviennent exclusivement du jeu fictif de gemapi-dev à `c33280d`, hérité de gemapi-app-sirs à `90bf36947be1`. Le GeoPackage `cours_eau.gpkg` conserve les UUID, les noms et les types d’écoulement. Il documente pour chaque axe la portion du tracé ancien conservée, le cap cible de la corde amont–aval en radians (axe est, sens trigonométrique) et l’UUID du collecteur. Les formes ont été reprojetées de CC50 en Lambert-93, découpées sur des fractions explicites, puis déplacées par rotation et translation, sans changement d’échelle. La Serpentine reçoit le Courant des Saules, la Petite Rive et le Ruisseau des Joncs. Le Courant des Saules reçoit les ruisseaux du Pré Neuf et des Marais. Les extrémités aval des cinq affluents coïncident avec des sommets de leur collecteur.

Le sens amont–aval est une convention du scénario, inscrite dans l’attribut de provenance de chaque cours d’eau. Les axes sont simples, monobrins, ouverts et orientés vers leur confluence. Les digues et sections utilisent des fractions validées par le DDL. Le futur réseau réel relève d’une fourniture distincte du responsable.

## Patrimoine fictif et photographies

Les sources de formes, les interventions et les cinq illustrations JPEG proviennent du jeu de démonstration de gemapi-app-sirs à `90bf36947be1`, repris dans gemapi-dev. La sélection a été faite sur le jeu de `c33280d`. Les emprises retenues ont subi une transformation CC50 vers Lambert-93 puis une translation vers le nouveau support. Les ouvrages d’un même stockage conservent le même déplacement. Les tronçons sont redécoupés sur les repères des digues. Les positions des constats sont distribuées le long des supports linéaires ou dans les polygones parents. Les petites vues photographiques sont des dérivés illustratifs des cinq images sources avec une légende de scénario. Aucun cliché de terrain ni chemin réseau de la collectivité.
