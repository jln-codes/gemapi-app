# Modèle PostgreSQL/PostGIS GEMAPI 911

Le constructeur installe la version 0.9.11 dans un schéma neuf. PostgreSQL 16+, PostGIS 3.3+, Python 3 et le client psql sont requis. Les installations antérieures restent associées à leur version applicative. Le constructeur refuse un schéma occupé et la commande de permissions vérifie la présence du catalogue 911.

```sh
python3 model/install.py install --database territoire --schema "Patrimoine SIG" --srid 3946
python3 model/install.py permissions --database territoire --schema "Patrimoine SIG" \
    --groups sig_lecture sig_prestations sig_patrimoine
```

Le DBA installe PostGIS dans un schéma distinct, choisit les trois groupes et prépare leurs appartenances. Le constructeur réserve CREATE des schémas traversés par les fonctions à leurs propriétaires. Une destination déjà créée peut être attribuée au propriétaire d’installation. Une destination absente demande CREATE sur la base. Les paramètres libpq et le SCR de stockage sont indépendants. EPSG:2154 est le défaut et les codes 3942 à 3950 sont également admis. Le jeton `__STORAGE_SRID__` du DDL prend la valeur validée par le catalogue de SCR du produit.

Le catalogue métier comprend 49 tables, 502 colonnes et 137 clés étrangères. Sept vues exposent, notamment, les fiches de prestations avec leurs libellés, les relations des prestations avec les AH et les milieux naturels, et la géométrie dérivée des tronçons virtuels. Chaque famille spatiale suit son contrat de type, validité et dimension. Les géométries enregistrées sont indexées par GiST. Les géométries des digues et sections AH sont des lignes propres. Les références facultatives au cours d’eau décrivent la digue ou l’AH. Le découpage métrique des tronçons virtuels porte sur la digue orientée. Le modèle 910 retire les deux dates de suivi des tronçons, conformément au contrat SQLite 923. Les bornes, UUID, relations, géométries dérivées et traces sont conservés. Les associations physiques et les cibles de suivi sont exprimées par FK et contraintes d’exclusivité. [DDL PostgreSQL](schema_v0.9.11.sql) · [Diagramme Mermaid](schema_v0.9.11.mmd) · [Dictionnaire PDF](schema_v0.9.11.pdf) · [Référentiels](references.sql)

## Contrat métier commun et différences techniques

La référence est le [contrat canonique GEMAPI 924, édition complète](https://github.com/jln-codes/gemapi-qgis/blob/e4ce6cd685514289c985adb7bd5cf4449c2f4c88/docs/CONTRAT-METIER-CANONIQUE.md), avec son [SQL, dictionnaire et ressources officielles signées](https://github.com/jln-codes/gemapi-qgis/tree/e4ce6cd685514289c985adb7bd5cf4449c2f4c88/model). Le catalogue SQLite de référence en EPSG:2154 porte l’empreinte `a4947e75de064cd0ad6c455de7ae26864e5a43f287ee8f4d06a0d4ddea0db5c3`. PostgreSQL 911 et SQLite 924 partagent les deux emprises facultatives qualifiées. Les modèles implémentent les mêmes 49 tables métier et référentiels, les mêmes 137 clés étrangères métier, les 22 nomenclatures et leurs 324 valeurs initiales. Le prestataire Indéfini est également commun. La numérotation des versions reste propre à chaque implémentation.

Les différences physiques suivantes répondent aux nécessités des moteurs et applications. Elles préservent les invariants indiqués.

| Domaine | Traduction physique et invariant commun |
|---|---|
| Identités et valeurs | Les UUID textuels contrôlés de SQLite sont des `uuid` natifs PostgreSQL ; les codes stables de référentiel restent textuels. Les booléens 0/1, dates civiles, instants avec décalage, entiers et réels utilisent les types natifs. Les quantités utilisent `numeric` pour conserver les valeurs décimales et les valeurs non finies historiques autorisées ; la saisie ordinaire exige une quantité finie. Les deux moteurs préservent NULL, valeur explicite, identité, signification des dates, unités et précision du calcul. |
| Dessins et lectures | Les colonnes `geom_points`, `geom_lignes`, `geom_polygones` et l'indicateur `multi_explicite` servent aux fournisseurs QGIS ; `geometry` expose la forme métier. PostgreSQL stocke une seule forme native avec dimension, SCR et type admissible. Les géométries effectives héritées et les tronçons sont résolus à la lecture. Les mesures dérivées utilisent les colonnes générées et les vues adaptées à chaque moteur. Les index R-tree, GiST, B-tree et les présélections relationnelles accélèrent les lectures en conservant le prédicat spatial exact. |
| Couches et identifiants locaux | ROWID, `qgis_fid`, `_qgis_types`, vues cartographiques typées, métadonnées spatiales et mécanismes QField répondent aux contraintes du fournisseur SQLite/QGIS. La sélection web et les restitutions PostgreSQL exploitent la famille et son UUID. Une représentation cartographique ou un FID local ne crée ni objet, ni filiation, ni contribution métier. |
| Contraintes et transactions | Les FK alternatives, les exclusivités, les unicités partielles, les protections de suppression et les invariants de fin de transaction restent communs. SQLite combine la réservation d’écriture, `_ecriture` et la FK virtuelle de contrôle du rattachement. PostgreSQL emploie les contraintes, triggers différés, fonctions protégées et verrous ciblés, notamment `_compositions`, `_reclassement`, `_verrous_traces` et `_verrous_chronologie`. Un état invalide est refusé atomiquement ; aucune réécriture implicite des objets hérités. |
| Attribution et droits | Les auteurs SQLite désignent des techniciens actifs. PostgreSQL attribue l’écriture au `session_user` authentifié ; le texte du login et la correspondance facultative unique `techniciens.login` répondent à ce besoin. Les 57 FK d’attribution SQLite et la FK virtuelle de contrôle de rattachement ne sont pas transposées. Les références aux responsables métier, la création et les traces historiques conservent leur sens. Les profils Consultation, Prestations, Patrimoine et les ACL/RLS sur les écritures et médias sont appliqués par PostgreSQL. |
| Réconciliation et exploitation | La mission QField et son bordereau de départ, d’une part, la projection IndexedDB et les commandes Web/PWA, d’autre part, permettent de rapprocher les modifications et leurs dépendances. Les révisions, reçus `web_recus`, compteurs `web_revisions`, notifications SSE et journal `web_imports` sont des protections techniques PostgreSQL. Les mêmes identités, rôles, originaux, preuves de géométrie et filiations sont préservés ; l’opération confirmée reste idempotente et les conflits sont explicites. Le stockage de fichiers local ou serveur conserve l’UUID photo et les chemins déjà renseignés. |

Les [domaines métier communs validés](https://github.com/jln-codes/gemapi-qgis/blob/e4ce6cd685514289c985adb7bd5cf4449c2f4c88/docs/CONTRAT-METIER-CANONIQUE.md#domaines-de-valeurs) complètent la référence qualifiée et imposent des dates civiles valides et finies, du 1er janvier 0001 au 31 décembre 9999 inclus, ainsi que des références photographiques renseignées non vides et contenant au moins un caractère non blanc. Préserver les valeurs NULL lorsque le contrat métier les autorise. PostgreSQL 911 garantit ces domaines dans le DDL sur les 36 colonnes civiles : contraintes `ck_date_civile_*` bornées par `make_date(1,1,1)` et `make_date(9999,12,31)`, types `date` natifs, nullabilité et chronologie conservées. Les références photographiques renseignées doivent contenir un caractère hors de l’ensemble Unicode White_Space (25 points de code : U+0009 à U+000D, U+0020, U+0085, U+00A0, U+1680, U+2000 à U+200A, U+2028, U+2029, U+202F, U+205F et U+3000). Le contrôle SQL `btrim` est indépendant de la locale et conserve intégralement le chemin enregistré.

L’arbitrage métier commun sur `prestations.capture_le` fixe le domaine des instants d’acquisition du `0001-01-01T00:00:00Z` au `9999-12-31T23:59:59.999999Z`, bornes incluses. Le type natif `timestamptz` conserve la précision à la microseconde. La contrainte `ck_capture_le` compare les instants à des bornes construites en UTC, indépendamment du fuseau de session, et exclut les infinis. Un instant hors domaine est également refusé avant le renouvellement de capture lors d'une correction du dessin propre. La présence reste obligatoire en PROPRE et NULL en PARENT ou ASSOCIATIONS. Les valeurs d’acquisition historiques conformes sont conservées. Les autres horodatages gardent leur contrat. Les trois domaines concordent avec SQLite 924. Les 36 colonnes civiles correspondent, nullabilité comprise. Le format SQLite de capture est du texte ISO 8601 UTC à six décimales au plus, tandis que PostgreSQL stocke l’instant en type natif. Convertir les décalages en UTC sans perdre la microseconde. Le jeu Unicode White_Space est identique ; U+0000 est exclu du texte SQLite pour rester représentable en PostgreSQL.

Avant une évolution du modèle, appliquer les [règles de convergence](../AGENTS.md#règles-prioritaires--un-seul-modèle-métier-deux-implémentations-techniques) et vérifier la référence commune qualifiée. Coordonner la décision métier avec gemapi-qgis et les constructeurs externes. Après évolution, comparer les catalogues réellement installés, leurs attributs, clés, contraintes, valeurs référentielles et invariants, justifier les différences techniques et qualifier les seules règles modifiées. Toute divergence métier nouvelle exige un arbitrage. Suivre les corrections arbitrées jusqu’à leur qualification et actualiser les références officielles avec les ressources qualifiées.

## Emprises et associations

Le contrat géométrique 921 distingue le dessin propre et la géométrie effective. Un désordre ou une observation patrimoniale sans dessin suit son parent. Une observation de désordre suit exclusivement sa géométrie effective. La prestation possède un seul principal et un mode `PROPRE`, `PARENT` ou `ASSOCIATIONS`. En mode propre, sa géométrie et les deux attributs de provenance `origine_mesures` et `capture_le` sont obligatoires. Les deux modes hérités laissent ces trois champs nuls. Les vues `desordres_effectifs` et `prestations_effectives` résolvent les formes à la lecture. La longueur de digue est calculée depuis le tracé propre.

Le pivot conserve ses neuf FK et ses règles d'admission. Les contributions agissent en mode ASSOCIATIONS. Le contrôle différé exige une source au moins dans ce mode et interdit tout lien contributif en mode PARENT. Le passage en mode PARENT requiert la rétrogradation explicite des liens contributeurs conservés dans la même transaction. Les associations sont préservées lors du changement de mode. En mode PROPRE, les rôles contributifs peuvent être conservés. Les changements de rôle sont explicites, y compris pour les anciennes captures. L'union se calcule séparément par dimension puis assemble les résultats. Les collections mixtes sont également admises en mode propre. Les mesures de la forme effective sont distinctes des quantités déclarées.

La reprise fictive 907 ajoute le mode PROPRE à chaque prestation, en conservant toutes ses valeurs d'origine et les liens. Le témoin d'empreintes 907 vérifie l'identité des données reprises. Une correction volontaire du dessin actualise la provenance et l'instant de capture.

## Découpage et réorganisation

Une digue peut rester entière. Stocker uniquement des débuts distincts en mètres, depuis zéro et strictement avant la fin. La vue `troncons_virtuels_carte` calcule chaque fin et le sous-tracé orienté. Une insertion scinde l’intervalle. Un déplacement ne franchit pas un voisin. Supprimer le premier ramène le suivant à zéro, supprimer un élément intermédiaire partage sa longueur entre voisins, supprimer le dernier prolonge le précédent. La fonction `troncon_virtuel_a` attribue une borne commune au tronçon qui y commence.

Avant de corriger un tracé découpé, appeler `confirmer_trace(digue_id, tracé_proposé, révision_du_découpage)` dans la même transaction. Le contrôle est consommé par la correction et invalidé par tout changement de découpage. Les bornes survivantes gardent leur abscisse et leur identité. Un tracé trop court est refusé.

Le profil Patrimoine peut préparer une révision avec `revision_reclassement(famille, uuid)`, puis appeler `reclasser(source, destination, uuid, révision, qualification_jsonb, conserver_details)`. Seuls les huit composants sont des destinations. Les champs propres à qualifier dépendent de la cible. Une valeur spécifique non transposable impose l’accord de conservation dans le commentaire. Pour un désordre reclassé, la qualification contient en plus `date_debut` du suivi patrimonial, séparée des dates initiales du désordre, qui rejoignent les informations spécifiques à conserver sur confirmation. La fin du suivi cible reste vide. Les dates de suivi restent identiques lors d’un reclassement entre composants. La source et ses dépendances sont verrouillées et relues. La cible conserve la création et la géométrie. Elle reste à valider. Une urgence significative ou un désordre sans dessin propre bloque la substitution. Le mandat limité à cet objet protège la réaffectation des liens sans nouvelle capture associative.

La table technique `_verrous_traces` sérialise les mutations par digue, y compris en isolation REPEATABLE READ. Un conflit de sérialisation requiert le rejeu de la transaction avec une relecture. Cette table de clés est privée au propriétaire et disparaît par cascade à la suppression de la digue. Elle est incluse dans la sauvegarde du schéma et dans le TRUNCATE du reset de démonstration. La restauration autonome de Montagny utilise un chemin distinct réservé au propriétaire. Elle vérifie les fixtures puis suspend uniquement les triggers d’attribution et de provenance pour les tables concernées.

Les sept tables techniques sont `_verrous_traces`, `_verrous_chronologie`, les états transactionnels privés `_compositions` et `_reclassement`, `web_revisions`, `web_recus` et `web_imports`. La clé technique par prestation dans `_compositions` protège les écritures concurrentes. Le mandat de reclassement reste transactionnel. L’empreinte du catalogue est `78417fb6d342d616acd9513bd9f630dd` ; elle intègre la définition et l’état validé des contraintes calendaires, d’instant d’acquisition de référence photographique et des deux emprises facultatives, ainsi que l’inventaire structurel des colonnes et vues. [Droits des profils](roles.md) · [Attribution](../docs/GEMAPI-TRACABILITE.md)

Les quinze familles patrimoniales datées et les désordres exigent une date de début. La fin est facultative et ne précède pas le début. Les tronçons et les cours d’eau génériques ne portent aucune date de suivi. L’observation d’un désordre peut être postérieure à sa fin, jamais antérieure à son début. Le verrou transactionnel matérialisé par désordre protège cette règle dans les deux sens, y compris sous isolation à instantané répété. Il ne modifie aucun auteur ni aucune révision du désordre.

Une observation patrimoniale directe peut porter sa propre géométrie XY (points, lignes et surfaces simples ou multiples). Une observation de désordre utilise exclusivement la géométrie de ce désordre. En l’absence de géométrie propre, la localisation effective est calculée lors de la lecture à partir de la filiation.

## Reproduction du catalogue

Depuis un clone disposant de psycopg2, ReportLab, PostgreSQL et PostGIS, la première commande initialise des clusters éphémères, teste les deux implantations de l’extension et construit les dix SCR. La seconde lit le catalogue d’un schéma de référence pour reproduire le dictionnaire et le diagramme.

```sh
.venv/bin/python tests/model/test_sirs_postgis.py
.venv/bin/python model/documentation.py --database modele_jetable --schema gemapi \
    --output model/schema_v0.9.11.pdf --diagram model/schema_v0.9.11.mmd
```

## Filiation, désignation et localisation

Les vingt-deux familles de l’inventaire portent chacune une `designation`. Les quatre racines sont les systèmes d’endiguement, les aménagements hydrauliques, les milieux naturels et les cours d’eau. La filiation de chaque autre objet désigne exactement un parent. Les cours d’eau descriptifs des digues et des AH restent facultatifs. Les huit familles secondaires ont leur propre géométrie et se rattachent aux familles structurantes admises dans le diagramme. Les transferts remplacent les FK du parent dans une transaction. Une prestation peut passer par un état transitoire sans parent. La contrainte différée vérifie son état final.

Une section AH exige une désignation. Les composants et désordres sans désignation reçoivent un numéro à la création sous verrou transactionnel par famille, préfixe et périmètre (digue, site ou AH). Les cours d’eau gardent la qualification hydrographique calculée et une origine de la donnée facultative, sans dates de suivi. Pour les sections AH, la colonne générée stockée `longueur_m` mesure le tracé propre `geom_reference` en mètres. Le nom facultatif du tronçon virtuel complète son identification métrique par les bornes.

| Famille | Localisation relative |
|---|---|
| Parties physiques | Côté |
| Structures constitutives, ouvrages hydrauliques et particuliers, équipements de mesure, réseaux et équipements, cheminements, végétation, désordres | Côté et position |
| Prestations | Côté, position et rive |
| Autres objets | Aucune de ces FK |

Les clés des trois référentiels de localisation sont textuelles. Chaque FK de localisation applicable est obligatoire et prend par défaut la clé 99 de son propre catalogue. Le côté et la position d’un objet sont indépendants de ceux de son parent. Une rive définie sur une prestation exige un parent direct dans les cours d’eau. Un transfert vers un autre support rétablit explicitement `RefRive:99` dans la même transaction. La nature d’une partie physique reste distincte de sa localisation. Les référentiels `cotes`, `positions` et `rives` exposent les libellés dans `libelle`.

## Photographies des prestations et des observations

Une prestation ou une observation peut recevoir plusieurs photographies. Chaque fiche `photos` possède son UUID et exactement un parent, désigné par `prestation_id` ou `observation_id`. La suppression d’un parent qui possède encore des photos est refusée. Le désordre donne accès aux photographies de ses observations.

Les photos suivent la date de prise de vue décroissante ou, à défaut, la date d’observation ou de fin de prestation. Le départage utilise l’UUID croissant. Le repli ne renseigne jamais la date conservée. Les rapports de prestation utilisent les deux premières fiches.

Chaque chemin renseigné dans `storage_key` est unique, non vide et contient au moins un caractère hors du domaine des blancs Unicode défini ci-dessus. La valeur NULL permet de conserver une fiche historique sans fichier. Deux prises peuvent avoir des octets identiques sous deux chemins distincts. PostgreSQL conserve uniquement les métadonnées et la référence au fichier du serveur. La suppression d’une fiche conserve le fichier. Les révisions de la fiche et les compteurs d’invalidation sont transactionnels.

## Mesures du patrimoine et suivi

- La catégorie facultative et sans défaut est portée par l’AH. Celui-ci conserve trois relations enfants 1:N et reste dépourvu de géométrie propre ou de lien direct vers prestations, désordres et observations.
- Les stockages calculent les surfaces en m², ha et km² à partir de leur polygone. Les contours administratif et hydrographique calculent leur surface en km² et conservent leurs noms facultatifs. Les colonnes générées ont le type `double precision`. Les valeurs sont conservées à pleine précision dans l’API et arrondies à l’affichage.
- Les restitutions web calculent la surface d’un AH en additionnant les m² de ses stockages et en convertissant le total. Chaque stockage superposé contribue à la somme et un AH sans stockage affiche zéro. Le calcul à la lecture reflète les transactions sur les zones et leurs rattachements.
- Toute observation porte une urgence du référentiel. Une insertion sans urgence prend `RefUrgence:99` (« Indéfini »). Le SQL refuse un NULL explicite et toute autre urgence hors désordre. L’absence d’observation est un état distinct.
- Le projet et l’extension QGIS PostgreSQL conservés au dépôt ont été préparés pour 901. Leur qualification et leur distribution restent suspendues.

[Notes de provenance de Montagny](../demo/data/SOURCES.md)

## Emprises patrimoniales SE et AH

Les tables `systemes` et `ah` disposent d'une colonne `geom` native `geometry(MultiPolygon, SRID métier)` nullable, contrôlée pour la validité et la non-vacuité. Les index GiST partiels couvrent les emprises renseignées. Les emprises peuvent être disjointes et les descendants peuvent se situer en dehors. Les emprises sont autonomes, distinctes des zones de stockage AH, des surfaces protégées et des étendues de consultation. Le modèle ne déduit aucune relation de cette spatialisation. L'exploitation LiDAR utilise exclusivement les emprises déclarées, sans tampon.

La maintenance explicite `python3 model/install.py upgrade-910 --database NOM_BASE --schema NOM_SCHEMA` est réservée au propriétaire du schéma et à un catalogue 910 exact. Elle ajoute les deux colonnes facultatives, contraintes et index dans une transaction et vérifie l'empreinte finale. Les données existantes et leurs traces restent inchangées. Procédure qualifiée uniquement sur bases fictives, aucune exécution sur instance déployée autorisée. Les nouvelles installations utilisent directement le DDL 911.
