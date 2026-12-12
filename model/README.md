# Modèle PostgreSQL/PostGIS GEMAPI 905

Le constructeur installe la version 0.9.5 dans un schéma neuf. PostgreSQL 16+, PostGIS 3.3+, Python 3 et le client psql sont requis. Les installations antérieures restent associées à leur version applicative. Le constructeur refuse un schéma occupé et la commande de permissions vérifie la présence du catalogue 905.

```sh
python3 model/install.py install --database territoire --schema "Patrimoine SIG" --srid 3946
python3 model/install.py permissions --database territoire --schema "Patrimoine SIG" \
    --groups sig_lecture sig_prestations sig_patrimoine
```

Le DBA installe PostGIS dans un schéma distinct, choisit les trois groupes et prépare leurs appartenances. Le constructeur réserve CREATE des schémas traversés par les fonctions à leurs propriétaires. Une destination déjà créée peut être attribuée au propriétaire d’installation. Une destination absente demande CREATE sur la base. Les paramètres libpq et le SCR de stockage sont indépendants. EPSG:2154 est le défaut et les codes 3942 à 3950 sont également admis. Le jeton `__STORAGE_SRID__` du DDL prend la valeur validée par le catalogue de SCR du produit.

Le catalogue métier comprend 45 tables, 475 colonnes et 118 clés étrangères. Quatre vues exposent les fiches de prestations avec leurs libellés, les relations des prestations avec les AH et les sites terrestres, et la géométrie dérivée des tronçons virtuels. Chaque famille spatiale suit son contrat de type, validité et dimension. Les géométries enregistrées sont indexées par GiST. Les géométries des digues et sections AH sont des lignes propres. Les références facultatives au cours d’eau décrivent la digue ou l’AH. Le découpage métrique des tronçons virtuels porte sur la digue orientée. Les associations physiques et les cibles de suivi sont exprimées par FK et contraintes d’exclusivité. [DDL canonique](schema_v0.9.5.sql) · [Diagramme Mermaid](schema_v0.9.5.mmd) · [Dictionnaire PDF](schema_v0.9.5.pdf) · [Référentiels](references.sql)

Les prestations enregistrent toujours une emprise, son origine et sa date de capture. Le trigger `tr_capture` vérifie la copie du patrimoine à la création et lors d’un changement de cible, de dessin, d’origine ou de date de capture. La vérification prend un verrou partagé sur la cible. Une simple édition attributaire préserve le cliché. Chaque mesure est une colonne PostgreSQL générée à partir de la seule géométrie enregistrée. La quantité saisie et son unité restent indépendantes de ces mesures.

Pour corriger le tracé d’une digue découpée, retirer ses tronçons virtuels, corriger la ligne puis réinsérer les bornes retenues dans une transaction. Une contrainte différée vérifie les bornes et les chevauchements sur l’état final. La vue `troncons_virtuels_carte` calcule le dessin. La fonction `troncon_virtuel_a` attribue une borne commune au tronçon qui commence à cette abscisse et conserve les fins isolées.

La table technique `_verrous_traces` sérialise les mutations par digue, y compris en isolation REPEATABLE READ. Un conflit de sérialisation requiert le rejeu de la transaction avec une relecture. Cette table de clés est privée au propriétaire et disparaît par cascade à la suppression de la digue. Elle est incluse dans la sauvegarde du schéma et dans le TRUNCATE du reset de démonstration. La restauration autonome de Montagny utilise un chemin distinct réservé au propriétaire. Elle vérifie les fixtures puis suspend uniquement les triggers d’attribution et de comparaison des copies historiques pour les tables concernées.

Le socle historique de la démonstration utilise `jln-codes/gemapi-qgis`, livraison `e613acd1110fc520023fd22af1e779c7a15da9bf`, notamment `model/schema.sql`, son dictionnaire et les témoins 901. L’adaptation reprend en PostgreSQL les types natifs, le contrôle d’intégrité et les références. La colonne virtuelle SQLite `prestations.controle_rattachement` est remplacée par une contrainte différée. Les dates de modification sont strictement croissantes pour un objet. Les six champs de mesures sont calculés par PostgreSQL. [Droits des profils](roles.md)


Les métadonnées de création et de modification suivent le [contrat d’attribution](../docs/GEMAPI-TRACABILITE.md). Le catalogue comprend aussi quatre tables techniques, dont le journal des imports, ainsi que les quatre vues métier. La signature installée est `6e86aa2429ca6910afc3560420bf1857`.
## Reproduction du catalogue

Depuis un clone disposant de psycopg2, ReportLab, PostgreSQL et PostGIS, la première commande initialise des clusters éphémères, teste les deux implantations de l’extension et construit les dix SCR. La seconde lit le catalogue d’un schéma de référence pour reproduire le dictionnaire et le diagramme.

```sh
.venv/bin/python tests/model/test_sirs_postgis.py
.venv/bin/python model/documentation.py --database modele_jetable --schema gemapi \
    --output model/schema_v0.9.5.pdf --diagram model/schema_v0.9.5.mmd
```

## Filiation, désignation et localisation

Les vingt familles de l’inventaire portent chacune une `designation`. Les quatre racines sont les systèmes d’endiguement, les aménagements hydrauliques, les sites terrestres et les cours d’eau. La filiation de chaque autre objet désigne exactement un parent. Les cours d’eau descriptifs des digues et des AH restent facultatifs. Les sept familles secondaires ont leur propre géométrie et se rattachent aux familles structurantes admises dans le diagramme. Les transferts remplacent les FK du parent dans une transaction. Une prestation peut passer par un état transitoire sans parent. La contrainte différée vérifie son état final.

Une section AH conserve une désignation facultative. L’interface emploie la désignation renseignée ou « Section » suivie d’une espace et des huit premiers caractères de son UUID. Le champ `longueur_m` est une colonne générée stockée qui mesure le tracé propre `geom_reference` en mètres. Le nom facultatif du tronçon virtuel complète son identification métrique par les bornes.

| Famille | Localisation relative |
|---|---|
| Parties physiques | Côté |
| Structures constitutives, ouvrages hydrauliques et particuliers, équipements de mesure, cheminements, végétation, désordres | Côté et position |
| Prestations | Côté, position et rive |
| Autres objets | Aucune de ces FK |

Les clés des référentiels sont textuelles. Chaque FK applicable est obligatoire et prend par défaut la clé 99 de son propre catalogue. Le côté et la position d’un objet sont indépendants de ceux de son parent. Une rive définie sur une prestation exige un parent direct dans les cours d’eau. Un transfert vers un autre support rétablit explicitement `RefRive:99` dans la même transaction. La nature d’une partie physique reste distincte de sa localisation. Les référentiels `cotes`, `positions` et `rives` exposent les libellés dans `libelle`.

La référence sémantique de ces règles et du scénario fictif est la révision `c1615aeb0cb0c2c97509c2f0ff88a133432b3647` de gemapi-qgis, documents `GEMAPI-MODELE-905-POSTGRESQL` et `GEMAPI-MODELE-906-POSTGRESQL`. La webapp utilise des FK et index PostgreSQL, une contrainte différée pour les prestations et une longueur générée par PostGIS. Le schéma neuf possède l’empreinte `c92acc1319768b83c2c4aa58045dceb6`, commune aux dix SCR métriques.

## Photographies des prestations et des observations

Une prestation ou une observation peut recevoir plusieurs photographies. Chaque fiche `photos` possède son UUID et exactement un parent, désigné par `prestation_id` ou `observation_id`. La suppression d’un parent qui possède encore des photos est refusée. Le désordre donne accès aux photographies de ses observations.

Le champ `ordre` contient un entier positif, initialement 1. Deux fiches peuvent avoir le même ordre. Pour un parent, les lectures et les rapports trient par `ordre, id`. Deux index sur la clé du parent, l’ordre et l’UUID servent cette lecture. Les deux premières fiches alimentent le rapport de prestation. La désignation, le commentaire, la date de prise de vue éventuelle, le photographe, la validation, la version et la traçabilité sont portés par la photo.

Chaque chemin renseigné dans `storage_key` est unique et non vide. La valeur NULL permet de conserver une fiche historique sans fichier. Deux prises peuvent avoir des octets identiques sous deux chemins distincts. PostgreSQL conserve uniquement les métadonnées et la référence au fichier du serveur. La suppression d’une fiche conserve le fichier. Les révisions de la fiche et les compteurs d’invalidation sont transactionnels.

Ces règles de relation, d’ordre et d’unicité servent la saisie terrain, la consultation et les rapports de la webapp. Les documents métier `GEMAPI-MODELE-907-POSTGRESQL` et `GEMAPI-MODELE-908-POSTGRESQL` décrivent le scénario de référence. Les droits d’écriture sont appliqués par PostgreSQL selon le parent. [Profils et politiques de ligne](roles.md)

## Mesures du patrimoine et suivi

- La catégorie facultative et sans défaut est portée par l’AH. Celui-ci conserve trois relations enfants 1:N et reste dépourvu de géométrie propre ou de lien direct vers prestations, désordres et observations.
- Les stockages calculent les surfaces en m², ha et km² à partir de leur polygone. Les contours administratif et hydrographique calculent leur surface en km² et conservent leurs noms facultatifs. Les colonnes générées ont le type `double precision`. Les valeurs sont conservées à pleine précision dans l’API et arrondies à l’affichage.
- Les restitutions web calculent la surface d’un AH en additionnant les m² de ses stockages et en convertissant le total. Chaque stockage superposé contribue à la somme et un AH sans stockage affiche zéro. Le calcul à la lecture reflète les transactions sur les zones et leurs rattachements.
- Toute observation porte une urgence du référentiel. Une insertion sans urgence prend `RefUrgence:99` (« Indéfini »). Le SQL refuse un NULL explicite. L’absence d’observation est un état distinct.
- Le projet et l’extension QGIS PostgreSQL conservés au dépôt ont été préparés pour 901. Leur qualification et leur distribution restent suspendues.

[Notes de provenance de Montagny](../demo/data/SOURCES.md)
