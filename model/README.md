# Modèle PostgreSQL/PostGIS GEMAPI 901

Le constructeur installe la version 0.9.1 dans un schéma neuf. PostgreSQL 16+, PostGIS 3.3+, Python 3 et le client psql sont requis. Une installation 800 conserve sa version. Le constructeur refuse un schéma occupé et la commande de permissions vérifie la présence du catalogue 901.

```sh
python3 model/install.py install --database territoire --schema "Patrimoine SIG" --srid 3946
python3 model/install.py permissions --database territoire --schema "Patrimoine SIG" \
    --groups sig_lecture sig_prestations sig_patrimoine
```

Le DBA installe PostGIS dans un schéma distinct, choisit les trois groupes et prépare leurs appartenances. Le constructeur réserve CREATE des schémas traversés par les fonctions à leurs propriétaires. Une destination déjà créée peut être attribuée au propriétaire d’installation. Une destination absente demande CREATE sur la base. Les paramètres libpq et le SCR de stockage sont indépendants. EPSG:2154 est le défaut et les codes 3942 à 3950 sont également admis. Le jeton `__STORAGE_SRID__` du DDL prend la valeur validée par le catalogue de SCR du produit.

Le catalogue métier comprend 46 tables, 433 colonnes et 109 clés étrangères. Quatre vues exposent les fiches de prestations avec leurs libellés, les relations des prestations avec les AH et les sites terrestres, et la géométrie dérivée des tronçons virtuels. Chaque famille spatiale suit son contrat de type, validité et dimension. Les géométries enregistrées sont indexées par GiST. Les géométries des digues et sections AH sont des lignes propres. Les références facultatives au cours d’eau décrivent la digue ou l’AH. Le découpage métrique des tronçons virtuels porte sur la digue orientée. Les associations physiques et les cibles de suivi sont exprimées par FK et contraintes d’exclusivité. [DDL canonique](schema_v0.9.1.sql) · [Diagramme Mermaid](schema_v0.9.1.mmd) · [Dictionnaire PDF](schema_v0.9.1.pdf) · [Référentiels](references.sql)

Les prestations enregistrent toujours une emprise, son origine et sa date de capture. Le trigger `tr_capture` vérifie la copie du patrimoine à la création et lors d’un changement de cible, de dessin, d’origine ou de date de capture. La vérification prend un verrou partagé sur la cible. Une simple édition attributaire préserve le cliché. Chaque mesure est une colonne PostgreSQL générée à partir de la seule géométrie enregistrée. La quantité saisie et son unité restent indépendantes de ces mesures.

Pour corriger le tracé d’une digue découpée, retirer ses tronçons virtuels, corriger la ligne puis réinsérer les bornes retenues dans une transaction. Une contrainte différée vérifie les bornes et les chevauchements sur l’état final. La vue `troncons_virtuels_carte` calcule le dessin. La fonction `troncon_virtuel_a` attribue une borne commune au tronçon qui commence à cette abscisse et conserve les fins isolées.

La table technique `_verrous_traces` sérialise les mutations par digue, y compris en isolation REPEATABLE READ. Un conflit de sérialisation requiert le rejeu de la transaction avec une relecture. Cette table de clés est privée au propriétaire et disparaît par cascade à la suppression de la digue. Elle est incluse dans la sauvegarde du schéma et dans le TRUNCATE du reset de démonstration. La restauration autonome de Montagny utilise un chemin distinct réservé au propriétaire. Elle vérifie les fixtures puis suspend uniquement les triggers d’attribution et de comparaison des copies historiques pour les tables concernées.

La définition métier provient de `jln-codes/gemapi-qgis`, livraison `e613acd1110fc520023fd22af1e779c7a15da9bf`, notamment `model/schema.sql`, son dictionnaire et les témoins 901. L’adaptation reprend en PostgreSQL les types natifs, le contrôle d’intégrité et les références. La colonne virtuelle SQLite `prestations.controle_rattachement` est remplacée par une contrainte différée. Les dates de modification sont strictement croissantes pour un objet. Les six champs de mesures sont calculés par PostgreSQL. [Droits des profils](roles.md)

## Reproduction du catalogue

Depuis un clone disposant de psycopg2, ReportLab, PostgreSQL et PostGIS, la première commande initialise des clusters éphémères, teste les deux implantations de l’extension et construit les dix SCR. La seconde lit le catalogue d’un schéma de référence pour reproduire le dictionnaire et le diagramme.

```sh
.venv/bin/python tests/model/test_sirs_postgis.py
.venv/bin/python model/documentation.py --database modele_jetable --schema gemapi \
    --output model/schema_v0.9.1.pdf --diagram model/schema_v0.9.1.mmd
```

Les tables `contour_administratif` et `bassin_hydrographique` ajoutent chacune une colonne `nom text` facultative, nullable et sans défaut à la référence SQLite 901 figée. Les deux valeurs restent NULL dans Montagny. Les comparaisons de catalogue attendent explicitement ces deux colonnes supplémentaires et les comparaisons de données contrôlent leur absence de valeur. Les contraintes géométriques, les cardinalités et les permissions sont conservées. Les légendes utilisent encore leurs libellés génériques. Le constructeur lit directement le DDL canonique pour chaque installation neuve.

L’empreinte de catalogue attendue pour cette définition est `76d5b0acdc06db1bfed0e68192c48d8d`. Les installations neuves et les clients reconstruits utilisent cette définition.
