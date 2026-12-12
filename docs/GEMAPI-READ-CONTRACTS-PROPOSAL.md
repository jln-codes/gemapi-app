# Contrats de lecture de Carte et Base

## Contrat de Base livré par INIT-07C

Les opérations suivantes exigent le cookie HTTP de la session, son contexte `X-Gemapi-Context` et l’admission PostgreSQL individuelle. Pour les trois POST de lecture, le serveur vérifie également l’origine et `X-Gemapi-CSRF`. Le schéma et les références PostGIS proviennent du déploiement. Familles, champs, jointures et clés de tri sont résolus dans un registre serveur fermé. PostgreSQL applique ses concessions dans une transaction en lecture seule. Toutes les réponses métier portent `Cache-Control: private, no-store`.

| Opération | Entrée et résultat |
| --- | --- |
| GET `/api/base-summary` | `effectifs` contient les 20 familles, plus `desordres_actifs` et `desordres_archives`. Chaque compteur part de la table racine. `crs.srid` et `crs.label` identifient le CRS métier installé. Montagny est stocké en EPSG:2154. |
| GET `/api/data/view-catalog` | Familles groupées, projection initiale Désordres et descripteurs des champs et familles compatibles. |
| POST `/api/data/view-query` | `root`, liste ordonnée `fields[{table, field}]` (jusqu’à 100), `axes`, `filters`, `offset`, `page_size` (1–2 000). Base charge 100 lignes à la fois. Réponse avec colonnes, identités, valeurs, total filtré, offset et indicateur de suite. Une ligne par objet ou par combinaison d’axes. |
| POST `/api/data/export-csv` | Définition du tableau et éventuels `selected_ids`. UTF-8 avec BOM, séparateur point-virgule, première colonne UUID uniquement pour les objets, puis les colonnes affichées. Protection des champs texte interprétables comme formules. |
| POST `/api/data/export-gpkg` | Même définition. Table `vue_resultats` avec identité, ordre, valeurs et origine de localisation. Les couches spatiales reprennent les coordonnées, le SRID et les types natifs du schéma installé. Un objet sans localisation produit une ligne attributaire. |
| GET `/api/desordres/{desordre_id}/pdf` | Fiche d’un désordre, observations, photo disponible, localisation renseignée et tracé disponible du tronçon direct. |
| GET catalogue et PDF des systèmes, digues, tronçons et aménagements | `/api/{ressource}/{uuid}/desordres/catalogue` puis suffixe `/pdf`. Métadonnées de périmètre, nombre de désordres distincts, identités et motifs de rattachement. Les chemins exacts figurent dans l’inventaire du bilan. |
| GET `/api/help/documents` et `/api/help/documents/{document_id}` | Index et contenu du guide embarqué. Le serveur choisit le fichier. |

### Vues relationnelles

Le catalogue délivre les vingt familles de consultation. Le sélecteur retient les dix-huit familles marquées `selectable`. Les compteurs peuvent aussi ouvrir les observations et les photographies individuellement. Les collections `compatible_roots` et `descendant_roots` distinguent les deux sens de parcours. Le serveur valide chaque champ, axe et filtre au regard de la famille demandée. Tous les chemins suivent les clés de gestion de `heritage.MANAGEMENT_PARENTS`. Les relations entre branches sœurs, les intersections et les références descriptives au cours d’eau en sont exclues. Une prestation peut en revanche dépendre directement d’un cours d’eau. Les tronçons virtuels sont rattachés à la digue sans descendance.

Sans axe, au moins un champ est requis. La clé de ligne est l’UUID principal. Un parent univoque fournit une valeur scalaire lorsqu’il existe. Chaque branche descendante est calculée séparément, dédupliquée par UUID avant agrégation, puis jointe au résultat. L’origine du suivi distingue les observations directes et celles d’un désordre ainsi que les photos de prestation et d’observation.

Le tableau `axes` contient zéro à trois clés distinctes du catalogue de la famille principale. Les axes sont ses attributs de répartition, les familles ascendantes compatibles deux à deux et, pour les rattachements polymorphes, le parent direct (`patrimoine`). L’année vient du début de la prestation ou du désordre, de la date d’observation ou de la prise de vue. Les clés des groupes utilisent les identités des référentiels, les UUID des ascendants, la famille et l’UUID du parent direct ou la valeur propre. Les homonymes peuvent donc apparaître sur plusieurs lignes. Les valeurs manquantes ont leur groupe « Non renseigné ». Les colonnes des axes précèdent l’effectif principal automatique puis les champs choisis. Une synthèse porte `granularity=group`, `id=null` et `entities=[]`.

| Champ en synthèse ou en descendance | Résultat par branche |
| --- | --- |
| Effectif | Nombre d’UUID distincts, zéro sans objet |
| Désignation ou identifiant | Liste par UUID, liens de consultation pour les désignations hors regroupement |
| Référence, catégorie, statut, prestataire, technicien et autres champs marqués `distribution` | Valeurs avec effectifs, y compris « Non renseigné » |
| Longueur, surface, nombre de points | Somme des mesures applicables, vide sans mesure applicable. Les mesures historiques de prestations restent distinctes des mesures propres du patrimoine. Aucun calcul d’intersection. |
| Quantité déclarée | Somme décimale des valeurs finies par unité déclarée, unité absente séparée, valeurs inconnues signalées |
| Autres attributs, notamment dates complètes et dimensions techniques | Disponibles en lecture univoque et comme critères exacts, sans synthèse implicite |

Les conditions `filters[{table,field,value}]` (huit au maximum, 128 caractères par valeur) expriment une égalité textuelle paramétrée sur la valeur brute ou le libellé exposé. Les conditions d’une même famille sont conjointes sur un même UUID. Celles de la famille principale ou d’un ascendant restreignent les objets de départ. Celles d’un descendant restreignent cette branche et sa descendance, y compris avant regroupement. Le filtre historique par indice de champ choisi `filter_column` et `filter_value` suit la même règle. La recherche littérale `search` porte sur le résultat, UUID principal compris quand il existe. Le tri `sort` indexe les colonnes résultantes à partir de zéro, avec `descending` facultatif, valeurs nulles en dernier et départage par clé de ligne.

Le périmètre `patrimoine` suit la filiation de gestion. Base laisse `heritage_exclusions` vide. Le critère `commune` utilise le code INSEE et l’intersection de Carte. Le filtre `archive` des désordres vaut `tous`, `actifs` ou `archives`. Une page vide conserve le total. Chaque demande possède son instantané PostgreSQL, qui peut évoluer entre deux pages.

Les exports reprennent la même requête et le même ordre. Seules les lignes individuelles autorisent une sélection `selected_ids` de 2 000 UUID au plus. Les groupes produisent uniquement la table attributaire `vue_resultats` en GeoPackage. Le serveur refuse une page ou un export dont les lignes SQL dépassent ensemble 32 Mio, les exports de plus de 10 000 lignes et les catalogues de plus de 500 désordres (413).

Les fiches de Base réutilisent le catalogue, les fiches, les emprises, les photographies et les relations de Carte. Chaque relation porte `liens` (parent ou enfant direct, association explicite ou rattachement indirect). Le rapport distingue les chemins directs, par descendant et par association. La seule intersection spatiale n’intègre aucun désordre au rapport. Une cible absente donne 404, un catalogue vide donne un compte nul et son téléchargement PDF donne 404. Un contrôle de session échoué donne 401, 403 ou 409 selon le contrat d’authentification. Une projection incompatible donne 422.

Voir l’[inventaire des 144 couples historiques et des neuf chemins complémentaires](../audits/GEMAPI-INIT-07C.md#inventaire-http). Les propositions INIT-07A reproduites plus bas conservent leur statut historique.

## Contrat livré par INIT-07B

Les 21 familles sont des identités métier publiques. Le serveur fixe leur projection, leurs relations et leur source dans le schéma de déploiement. Le client découvre les chemins au moyen du catalogue. Les identifiants d’un repère, de sa digue et du système de cette digue sont distincts. L’arbre conserve la relation obligatoire système → digue et les différents chemins vers un repère ou une section.

Toute lecture ci-dessous exige le cookie de session et son en-tête `X-Gemapi-Context`. La transaction PostgreSQL individuelle passe en lecture seule. L’admission, les concessions et les vues `security_invoker` restent effectives jusqu’à la fin de la lecture. La réponse porte `Cache-Control: private, no-store`. Le navigateur garde les résultats en mémoire pour le contexte courant. Voir la liste exhaustive des chemins historiques et leurs états dans le [rapport INIT-07B](../audits/GEMAPI-INIT-07B.md).

| GET | Entrée | Réponse et source |
| --- | --- | --- |
| `/api/consultation/catalogue-carte` | session | 21 descripteurs avec famille, titre, chemin de fiche, chemin éventuel de couche, visibilité initiale. |
| `/api/consultation/emprise-initiale` | session | `bbox` WGS84 de l’union des emprises des cinq couches initiales, ou null. |
| Collections historiques du catalogue et `/api/consultation/couches/{famille}` | bbox ouest,sud,est,nord en 4326, paramètres commune=INSEE répétés, archives, curseur UUID, limite 1–2 000 (500 par défaut) | FeatureCollection, `feature.id`, `properties.famille/libelle/fiche/origine`, positions longitude puis latitude. Source par couche dans le catalogue cartographique. `suite` est le dernier UUID rendu si une autre page existe. |
| `/api/systemes-endiguement` | session | Quatre branches en un aller-retour SQL. Les objets portent leur UUID. Au-delà de 5 000 entrées dans une famille de l’arbre, réponse 413 et recours à la recherche. |
| `/api/territoire-administratif` | q (nom ou INSEE), offset | 100 triplets id/insee/nom au plus, triés par nom puis INSEE. La boîte Territoire demande la page suivante à la demande. |
| `/api/consultation/recherche`, `/api/desordres/search` | q littéral ≤128 caractères, famille optionnelle dans la recherche globale, commune répétable, archives, offset, limite (limit pour le chemin historique) | `items[{famille,id,libelle}],suite`. Jusqu’à 100 résultats par page. Tri libellé, famille, UUID. La recherche sans filtre communal inclut les objets non localisés. |
| `/api/desordres/selection` | ids UUID répétés, maximum 100 | items dans l’ordre des ID distincts demandés, missing_ids, date de fin d’archivage. |
| Fiches historiques et `/api/consultation/{famille}/{id}` | famille du catalogue et UUID | famille, id, libelle, champs projetés, geometry et origine. Origines `propre`, `rattachement`, `référence`, `aucune`. Pour végétation, mobilier et cheminements, la fiche ajoute `parent` avec `famille`, `id` et `libelle`. Les observations et leurs photos utilisent la géométrie de l’objet observé, y compris lorsque cet objet est un désordre dépourvu de géométrie. |
| `/api/consultation/{famille}/{id}/relations` | offset, limite 1–200 | Objets distincts par famille et UUID, tri famille/UUID, avec suite. FK entrantes/sortantes, associations et vues prestations–AH/sites. Le même enfant reste accessible par chaque parent concerné. |
| `/api/consultation/{famille}/{id}/descendants` | système, digue ou AH et UUID | Géométries réelles des descendants en FeatureCollection pour la surbrillance. Limite 2 000, puis 413 avec possibilité de cadrer ou affiner. |
| `/api/consultation/{famille}/{id}/emprise` | famille et UUID | bbox WGS84 ou null. Pour les regroupements, agrégation en base sur les descendants. |
| `/api/photos/{photo_id}/content`, `/api/consultation/prestations/{id}/photos/{numero}` | UUID, numéro 1 ou 2 pour une prestation | Fichier image privé après lecture de sa clé dans photos ou prestations, dans le magasin `MEDIA_ROOT/photos`. Une fiche peut exister même si le fichier est absent. |

Pour filtrer par commune, la requête ajoute SELECT sur communes, USAGE sur les schémas et les fonctions PostGIS d’intersection et de transformation. Les recherches territoriales des regroupements parcourent leurs descendants. Les vues ajoutent les droits de lecture de leurs sources. La coloration des désordres ajoute observations et urgences. Les libellés classés en fiche ajoutent les référentiels du type concerné. Les médias réutilisent le compte de la session avant toute ouverture de fichier. Les liens issus de plusieurs tables sont lus en lot sous les mêmes droits.

Les contrats produisent 401 pour une session absente, 403 pour un accès refusé, 409 pour un ancien contexte, 422 pour des paramètres invalides, 404 pour une ressource inconnue, absente ou indisponible, et 503 pour une capacité ou connexion SQL indisponible. Les fiches absentes renvoient 404. Les listes de relations et d’emprises sans correspondance renvoient une collection vide ou null. Les autres chemins historiques conservent le refus 403.

## Propositions INIT-07A conservées pour les étapes ultérieures

Le tableau suivant conserve les opérations envisagées pour Base, les exports et les contrats complémentaires. Pour Carte, les chemins, les paramètres et les réponses du contrat ci-dessus font référence.

### Catalogue de conception initial

| Opération | Transport proposé | Décision | Paramètres | Sources à lire | Réponse | Comportement |
| --- | --- | --- | --- | --- | --- | --- |
| Couches de Carte | GET collections héritées ou /api/consultation/couches/{couche} | ADAPTER | couche, bbox, commune?, curseur?, limite? | source de la couche et ses dépendances du catalogue Carte | FeatureCollection WGS84, feature.id, fiche, origine, propriétés bornées, suite | Emprise et commune sur géométrie effective. Page par identité de représentation. |
| Synthèse | GET /api/base-summary | ADAPTER | aucun | agrégats autorisés sur les racines de Base | crs.label existant, effectifs par famille, archives explicites | Conserver les métadonnées CRS utilisées par le shell et les brouillons. |
| Catalogue | GET /api/data/view-catalog | ADAPTER | aucun | descripteurs serveur et contrôles de droits pour chaque projection | racines, champs publics typés, filtres, tris et liens disponibles | Catalogue filtré sur la session. |
| Tableau et recherche transversale | POST /api/data/view-query | ADAPTER | root, fields, filtres, recherche, tri, offset, page_size | table ou vue principale de la famille, libellés et chemins autorisés | root, granularity, columns, rows[{entities,values}], row_count, total, offset, page_size, has_previous, has_next, truncated | Recherche dans les libellés exposés de la racine, UUID exact. Jointures bornées. |
| Recherche désordres | GET /api/desordres/search | ADAPTER | q, troncon_id?, limit, cursor?, catégorie?, type?, archive?, commune? | desordres, types_desordre, categories_desordre; communes si filtrée | items, next_cursor, has_more ; libellés, catégorie et état | Aucun passage obligatoire par une digue. |
| Sélection | GET /api/desordres/selection | ADAPTER | ids UUID répétés, maximum 100 | desordres et cibles autorisées si explicitement demandées | items en ordre demandé, missing_ids | Conserver la sélection croisée par ID. |
| Fiche existante | GET par chemin de fiche hérité (voir CSV) | ADAPTER | id UUID | source racine de la fiche et références affichées | id, famille, champs, audit disponible, liens autorisés | Réutiliser chaque chemin concret listé dans le CSV. |
| Fiche complémentaire | GET /api/consultation/{famille}/{id} | CRÉER | famille publique fermée, id UUID | cours_eau, sites_terrestres, ah_ouvrage, ah_sections ou ouvrages_hydrauliques selon variante | même enveloppe que les fiches existantes | Cinq familles sans GET de détail, même contrôleur de fiche. |
| Relations de fiche | GET /api/consultation/{famille}/{id}/relations/{lien} | COMPLÉTER | famille, id, lien public, curseur?, limite? | FK, quatre associations ou deux vues de couples selon lien | items {famille,id,libellé,chemins}, suite | Conserver les GET observations et objets-associes compatibles. Ajouter les liens sans contrat, sans double comptage. |
| Référentiels | GET /api/referentiels/{catalog} | ADAPTER | catalogue public, recherche?, curseur?, limite? | référentiel explicitement enregistré; intervenants via projection limitée | id, code si défini, libellé, actif si défini | Préserver les valeurs historiques inactives dans les fiches. |
| Territoire | GET /api/territoire-administratif | ADAPTER | q ou insee?, curseur?, limite? | communes | id, insee, nom, emprise WGS84 optionnelle | Nom puis INSEE, contour via couche Communes. |
| Média | GET /api/photos/{photo_id}/content | ADAPTER | photo_id UUID | photos, observation parente si utilisée pour vérifier le contexte; magasin de médias serveur | flux image autorisé ou indisponibilité | Une requête à l’ouverture de la visionneuse. Aucune URL source ni clé de stockage. |
| Arbre patrimoine | GET /api/systemes-endiguement | CONSERVER | Contrat hérité conservé | `systemes.id → digues.systeme_endiguement_id`, puis `troncons.digue_id` | Conserver le parcours du panneau Patrimoine | Conserver la collection et la sélection des descendants. Le contrat des branches complémentaires sera réexaminé. |

**Compatibilité des chemins.** Dans le tableau, « collections héritées » désigne les GET existants de tronçons, désordres, zones de stockage, mobilier, cheminements, végétation, ouvrages particuliers, équipements de mesure et prestations. Réutiliser leurs appels Leaflet. Pour les représentations sans collection appropriée, ajouter une entrée de couche à clé publique fermée. Un GET de détail existant, par exemple `/api/digues/{digue_id}`, reste le chemin canonique de cette fiche. Les cinq familles complémentaires de détail sont énumérées ci-dessus. Conserver la distinction entre ID de feature et ID de fiche. Pour la nouvelle entrée de couche, enregistrer le chemin statique couches avant la variante de fiche et réserver cette clé. Lister explicitement les familles du registre et tester leur résolution séparément. Une route technique préexistante, `/api/patrimoine/geometries/v1?crs=EPSG:2154`, fournit les emprises projetées de LiDAR. Son consommateur et sa recette restent distincts des collections Leaflet.

**Exemple.** Un clic sur la représentation d’une digue fournit `feature.id = repère.id`, `fiche.famille = digues` et `fiche.id = digue_id`. L’ouverture lit la digue et présente ses repères par ID, avec rive, fractions, cours d’eau et état. Une prestation localisée sur sa végétation garde son propre ID. Sa fiche signale l’origine de la géométrie et conserve le lien vers la végétation. Une relation N:N renvoie une seule entrée par identité cible et la liste des chemins par lesquels elle est accessible.

## Paramètres et réponses communs

- **Paramétrage proposé pour la recette.** Nouvelles listes et liens, 50 lignes par défaut et 200 au maximum. Couche, 500 features par page et 2 000 au maximum. Sélection multiple, 100 identités au maximum. Le constructeur conserve offset/page_size, les indicateurs de navigation et sa limite historique de 2 000. La recherche désordres conserve 50 par défaut, maximum 100, q de 200 caractères, et son erreur 400 pour curseur illisible ; la sélection résout les ID en lot dans leur ordre. Ces valeurs sont à mesurer avec des volumes institutionnels synthétiques. Curseur après la dernière clé de tri, avec ID en départage ; fixer sens, position des NULL et filtres pendant la pagination. Une réponse annonce explicitement la suite. Un ordre stable n’assure pas un instantané pendant les modifications entre pages.
- **Recherche et filtres.** Pour les nouvelles recherches, normaliser les espaces, limiter le texte à 128 caractères et échapper les jokers pour une recherche littérale par fragment. Champs, opérateurs, tris et relations forment des listes publiques explicites par racine. Exemples : plage de dates, statut exact, rattachement par ID, INSEE et désordre archivé. Les filtres sur une relation multiple utilisent EXISTS. Filtrer par une commune exige une localisation et ses droits. Distinguer une collection vide, une permission refusée et un filtre inconnu.
- **Géométrie.** Bbox ordonnée ouest, sud, est, nord en longitude/latitude 4326, valeurs finies dans le domaine couvert. Renvoyer FeatureCollection, géométries GeoJSON en ordre longitude/latitude, formes multiples conservées. Dans la fiche, `localisation.origine` prend « propre », « rattachement », « référence » ou « absente », avec identité de la source si elle est autorisée. Pagination avant les relations 1:N ; calculer les agrégats en lots. Quand la carte filtre les entités géométriques, l’absence de géométrie laisse l’objet disponible au tableau. Aucune coordonnée fictive ni interprétation client des règles de la vue.
- **Projection.** Un objet de détail a une identité stable, des attributs nommés et des liens typés. Le libellé calculé est distinct de la clé. Métadonnées photos et contenu média sont deux opérations. Exclure des réponses les chemins réseau, `storage_key`, les secrets et les colonnes non requises. Distinguer « fichier indisponible » d’une galerie vide. Les fiches peuvent annoncer les liens disponibles et charger leurs pages sur demande.
- **Erreurs proposées.** 401 sans session ou après expiration ; 403 pour admission/droit applicatif ou SQL insuffisant et pour les routes encore fermées ; 404 pour un objet ou média absent dans un périmètre admis ; 422 pour paramètre, clé publique, tri ou emprise invalide ; 503 pour indisponibilité technique. Ne révéler aucun détail SQL. Les limitations de concurrence suivent le contrat INIT-06B. Toutes les réponses privées et erreurs d’accès sont non cacheables.
- **Sécurité.** Passer par `Sessions.transaction` avec cookie et contexte attendu. Revalider l’admission, appliquer le contrôle d’opération puis exécuter la projection dans la même transaction sous le login individuel. Utiliser une transaction de lecture pour les GET et POST de consultation. Vérifier origine et `X-Gemapi-CSRF: 1` pour le POST du constructeur. Paramétrer les valeurs ; schéma, identifiants de relations et colonnes proviennent exclusivement de la configuration serveur et du registre fermé. Aucune route de lecture SQL arbitraire. À la déconnexion ou au changement d’identité, l’interface ignore les réponses en vol.

## Droits par opération et dépendances SQL

CONNECT à la base et USAGE sur le schéma applicatif et celui de PostGIS relèvent de l’admission. Pour chaque tableau ou couche du catalogue, exiger SELECT sur les colonnes effectivement lues pour la sortie, les tris, les jointures et les filtres. Pour un type ou un libellé venant d’une autre table, inclure la clé des deux côtés ainsi que le champ affiché. Une future couche filtrée sur un statut utilise la FK statut_id ; un affichage du libellé requiert aussi statuts_prestations.id et libelle. Pour une fonction appelée, y compris les fonctions PostGIS nécessaires au filtre ou à la transformation, exiger EXECUTE et la visibilité du schéma d’extension. Les vues installées sont toutes `security_invoker`. Une concession sur la vue seule est insuffisante.

| Vue invocatrice | Relations directement utilisées | Unité de lecture |
| --- | --- | --- |
| digues_carte | cours_eau, digues, digues_reperes | Un repère par entité cartographique, fiche par digue_id |
| ah_sections_carte | ah_sections, cours_eau | Section, référence, qualification du cours d’eau et état |
| prestations_carte | ah_ouvrage, ah_stockage, cheminements, mobilier, prestations, vegetation | Géométrie effective et origine des mesures |
| prestations_fiches | prestataires, prestations, statuts_prestations, techniciens, types_prestations | Libellés et mesures pour la fiche de prestation |
| prestations__ah | ah_ouvrage, ah_sections, ah_stockage, prestations | Couples prestation / AH par élément enfant |
| prestations__sites_terrestres | cheminements, mobilier, prestations, vegetation | Couples prestation / site direct ou via enfant |

Pour les deux vues de référencement, l’état dépend notamment de `cours_eau_reference_admissible(geometry,boolean,boolean)` et de la signature du cours d’eau. La fiche de prestation lit les mesures persistées. La lecture de géométries de prestations utilise la vue existante. Les déclencheurs d’écriture et les routines de maintenance ne font pas partie de l’API. Pour la fiche désordre, la cible directe exige la FK correspondante parmi les douze familles et la lecture du parent affiché. Pour les photos, le serveur doit pouvoir résoudre la clé média après autorisation. Pour le tableau du technicien, n’exposer que les champs publics prévus par la projection.

Le CSV énumère les FK entrantes et sortantes de chaque objet. Le produit peut n’afficher une relation facultative que si sa projection est autorisée. Un appel explicite refusé doit rester distinguable d’un résultat vide. Les trois profils ont pu lire les 54 objets de la démo, y compris les vues. Une révocation individuelle, un droit de colonne ou une configuration de rôles différente doivent encore être éprouvés lors du raccordement HTTP. L’admission actuelle exige déjà des droits de consultation au niveau du modèle ; une révocation qui les fait perdre peut fermer la session avant le contrôle fin. Aucune extension des concessions n’est proposée.

## Entrée directe dans Carte, Base et la PWA

Dans la qualification HTTP, GET /carte et GET /base rendent le shell avec un 200 sans ouvrir de connexion PostgreSQL. En ligne, shell-session.js interroge /api/auth/me. Sans identité valide, il arrête le contexte métier et propose le lien de connexion. Hors ligne, le shell et les fonds préparés peuvent rester disponibles. Une réponse tardive d’une ancienne session est écartée. Conserver cet accès technique et protéger chaque opération de données côté serveur. Aucun cache de page ne vaut autorisation de lecture métier. Le déverrouillage des futures données locales et le replay des brouillons relèvent d’INIT-09.

## Restitutions à qualifier séparément

| Opération héritée | Paramètres et source | Réponse et droit spécifique |
| --- | --- | --- |
| POST /api/data/export-csv | Racine, colonnes publiques ordonnées, filtres et tri du tableau. Mêmes jointures sous la même identité | CSV avec en-têtes, autorisation applicative d’export et SELECT sur chaque colonne. La limite héritée de 50 000 lignes doit être éprouvée. |
| POST /api/data/export-gpkg | Même sélection, géométrie effective de la couche, emprise optionnelle | GeoPackage avec ID stable, CRS métier explicite et origine de localisation. Qualifier la gestion des géométries absentes et les plafonds de taille. |
| GET catalogue de désordres, GET catalogue/pdf ou désordre individuel/pdf | ID de système d’endiguement, digue, tronçon, AH ou désordre suivant le chemin. Charger désordres, associations retenues, observations et photos par lots | JSON ou PDF. Réutiliser l’affichage des métadonnées autorisées et traiter les images manquantes. Définir inclusions indirectes et archives avant génération. |

Les contrôles de session, erreurs et en-têtes privés des lectures s’appliquent à ces trois restitutions. Un export ne doit jamais élargir le filtre ni les champs admis. Proposer un refus explicite si le volume dépasse le plafond.

## Routes à retirer du futur contrat et opérations différées

Les routes de tronçons de lit, de morphologie du lit, de réseaux techniques et de bornage ne trouvent aucune source métier correspondante. Les liaisons directes « observations d’une prestation » ou « observations d’un AH » ne sont pas des FK de ce modèle. Les observations d’enfants, si demandées, ont un autre sens. L’ancienne localisation modifiable de photo n’a pas de champ cible. Garder les témoins historiques et retirer ces options de la future interface après validation. Pour les routes de mutation des familles encore présentes, conserver le code comme référence d’INIT-08. Les rapports, exports, événements, SQL, IA et synchronisation auront leur propre qualification. Chaque ligne reste fermée aujourd’hui.

**Recette proposée avant ouverture.** Rejouer les assertions de refus de tous les chemins encore fermés, SQL sous les trois profils, négatifs par retrait de capacité en base jetable, isolation des sessions, absence de transaction résiduelle et de cache privé. Vérifier vue invocatrice, révocation en cours de navigation, doublons, curseur à égalité, filtres incompatibles, page vide, média absent et conservation de l’identité au retour Base. Comparer les plans à froid et à chaud sur volume synthétique et mesurer les allers-retours sur liaison distante. Exercices navigateur et débit de production restent à qualifier.


## Filiation dans Carte et Base

La première page de `GET /api/consultation/{famille}/{id}/relations` fournit `chemin` pour les familles patrimoniales et de suivi. Chaque entrée contient `famille`, `id` et `libelle`. La liste va de la racine au parent direct, sans inclure la fiche courante. Une lecture groupée des clés de gestion permet de restituer tous les niveaux même si le parent manque dans la page de relations. Le navigateur ajoute le libellé de la fiche courante.

Les liens « Référence hydrographique » des digues et AH restent consultables hors du chemin. « Découpage analytique » relie la digue à ses tronçons virtuels. Le tracé de la digue donne accès au système depuis un tronçon. Aucun suivi ne devient enfant d’un tronçon. La navigation conserve le couple famille et UUID, y compris si plusieurs tables utilisent le même UUID.

## Statistiques patrimoniales de Base

`POST /api/base/statistiques` lit les indicateurs dans la session PostgreSQL individuelle. Base ignore les exclusions cartographiques et transmet facultativement `patrimoine: {famille, id}` pour un système, une digue, un AH ou un site terrestre. Les mesures territoriales ne sont disponibles qu’au niveau global. Un contour absent vaut `null`. Un contour présent peut avoir un nom vide. Le linéaire compte seulement les géométries enregistrées. Les surfaces sont la somme des aires mesurées dans le SCR métrique de stockage, avec conversions à partir des m².

La filiation suit les FK de gestion. Les références aux cours d’eau sur les digues et AH sont descriptives. Les tronçons virtuels constituent des feuilles. Les prestations sur les composantes secondaires rejoignent leurs véritables ancêtres. Le rapport historique `prestations__ah` garde son périmètre propre en attendant arbitrage. Les statistiques distinguent les fiches photo des références SQL présentes sur ces fiches. La disponibilité des fichiers relève de la consultation des médias.

Pour le passage vers les Vues, conserver le périmètre patrimonial explicite et transmettre l’état Actifs ou Archivés du compteur des désordres. Les mêmes critères s’appliquent à la pagination et aux exports. Les autres critères de Carte et les filtres de la précédente Vue ne sont pas repris en Statistiques.
