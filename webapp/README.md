# Backend FastAPI et consultation

Depuis la racine du dépôt, installer les distributions `gemapi-app` (import
`gemapi`) et `gemapi-webapp` (import `gemapi_webapp`) de la même révision avec
`python -m pip install . ./webapp`. Utiliser un environnement Python dédié,
car le [paquet homonyme sur PyPI](https://pypi.org/project/gemapi/) emploie
aussi le nom `gemapi`. Les ressources web sont incluses dans la wheel du
backend. Le point d’entrée ASGI est `uvicorn gemapi_webapp.app:app`.

## Analyse hydrométéorologique

Depuis la légende de Carte, ouvrir **Hydrométéorologie** pour consulter
l’archive locale en Web ou PWA connectée. Le [guide des services](../docs/GEMAPI-SERVICES.md#espace-danalyse-et-radar-dans-carte)
décrit les scénarios, les cumuls, les méthodes au point et au bassin ainsi que
les conditions d’export. Le fonctionnement sans collecte est prévu.

Pour une recette hors réseau depuis la racine, utiliser l’environnement de
développement avec PostGIS jetable, GDAL et Playwright Chromium. Garder les
collecteurs désactivés et les clés absentes. Exécuter
`python -m pytest webapp/tests/test_hydro_analysis.py`,
`node webapp/tests/test_hydro_charts.js` et
`python tests/model/qualify_base_browser.py gemapi-hydrometeo.spec.js`.
Les données du navigateur sont des simulations locales au test. Définir
`GEMAPI_HYDRO_PROOFS=1` pour enregistrer captures et exemples simulés dans
le dossier ignoré `audits/GEMAPI-HYDROMETEO-05/`.

## Consultation de Carte et Base

Les lectures métier utilisent la session PostgreSQL individuelle, une transaction
`READ ONLY` et des réponses privées à cache désactivé. Les POST de consultation
vérifient l’origine configurée et l’en-tête `X-Gemapi-CSRF: 1`.
[Contrat de session](../docs/GEMAPI-AUTH.md)

- Carte découvre les familles et les routes dans `GET /api/consultation/catalogue-carte`.
  Les couches spatiales utilisent le GeoJSON en longitude et latitude. La recherche
  `GET /api/consultation/recherche` permet aussi d’ouvrir une fiche sans emprise.
  La recherche et les sélecteurs de rattachement acceptent ensemble `longitude`, `latitude` et
  `rayon_m` (500 à 50 000 m) pour trier les résultats à proximité. `distance_m` est mesurée sur la
  géométrie effective dans le SCR métier. Pour un SE ou AH sans emprise, la distance minimale
  est mesurée sur ses descendants patrimoniaux. Les filtres et droits de rattachement s’appliquent
  avant de proposer un choix. Le dossier hors connexion applique le calcul sur ses seules données.
- Les fiches de Carte et Base lisent les relations par
  `GET /api/consultation/{famille}/{id}/relations`. Le parcours suit les clés
  de filiation du modèle. La visibilité des couches relève de Carte. Base et Carte synchronisent la fiche consultée et le périmètre patrimonial ; la PWA conserve son dossier terrain distinct.
- `POST /api/base/statistiques` calcule le bilan territorial ou celui d’un
  système, d’une digue, d’un aménagement hydraulique ou d’un milieu naturel.
  Les compteurs ouvrent Vues avec le périmètre et les critères du bilan.
- `GET /api/base/suivi/{famille}/{id}` pagine les observations directement
  rattachées, de la plus récente à la plus ancienne. Pour une observation ou
  une prestation, il livre les métadonnées de son album. Le paramètre
  `photographies=true` donne l’album agrégé des observations du parent.
  Pour un patrimoine, `galerie=desordres|observations|prestations` sélectionne
  les photos du suivi direct, les photos d’observations directes ou celles des
  prestations portées par le sujet ou ses descendants et de celles explicitement associées
  au sujet. Chaque page contient au plus 20 photos distinctes,
  classées par date de prise de vue (à défaut date d’observation ou fin de
  prestation), puis UUID croissant. Les métadonnées identifient le propriétaire
  et le désordre éventuel. Les aperçus et originaux sont lus sous les droits de
  la session par `GET /api/photos/{photo_id}/content`.

[Guide de consultation](frontend/consultation.md) · [Contrat des mutations](../docs/GEMAPI-MUTATIONS.md)

### Contrat de factorisation des fiches métier

`EntityFormView` possède le formulaire, ses sections, ses messages, les
composants élémentaires et les zones de commandes. `BaseDetailView` reprend
ces composants pour la consultation étendue. `PwaFollowup` alimente la
présentation terrain du compositeur avec les chronologies, aperçus et
galeries. Les trois présentations autorisées sont le panneau compact de Carte,
la présentation étendue de Base et la présentation tactile de la PWA.

Les contrôleurs fournissent les valeurs, capacités, callbacks et validations.
Ils restent responsables des permissions, brouillons et mutations. Les
descripteurs déclarent les champs et leurs besoins. Les emplacements
`data-action-zone` distinguent actions principales, navigation, créations
contextuelles, opérations métier, suppression et enregistrement. Les ports
de données `data-entity-port` accueillent notamment les relations, médias,
coordonnées en lecture, composition des prestations et reprise d’écriture.
Une extension fonctionnelle utilise son port dédié.
Le menu ⋮ regroupe les rapports et les opérations disponibles.

Un seul formulaire principal porte `data-entity-form`. Lorsqu’il est
applicable, le bloc géométrique porte ses commandes dans un seul
`data-geometry-toolbar`. L’effacement du dessin reste dans ce bloc, la
suppression de l’objet dans la zone destructive. Les coordonnées affichées
utilisent une décimale en X/Y et six en longitude et latitude. La saisie
conserve les valeurs sources des axes laissés à leur valeur d’affichage. `RelationSelector` réunit
recherche, pagination et, en PWA, proximité GPS dans le choix du rattachement.
Le contrôle conserve la valeur sélectionnée jusqu’à un choix explicite.

Les styles communs résident dans `entity-forms.css`. Les variantes peuvent
adapter la disposition, les colonnes, les cibles tactiles et le défilement.
Les chronologies, aperçus, galeries et outils de suivi GPS gardent leur
présentation propre. La hiérarchie des boutons suit `data-command-role`.
Les identifiants techniques restent consultables dans la rubrique dédiée.

Toute nouvelle capacité passe par les composants et emplacements existants
ou leur extension documentée. Le contrat est vérifié par
`test_map_ui_contract.py` et les comparatifs Playwright
`gemapi-ui-consolidation.spec.js`, complétés par les parcours métier et hors
connexion. Les captures de qualification restent sous `audits/`. Une
dérogation majeure exige un arbitrage préalable.

Le contrôle graphique `gemapi-ui-visual.spec.js` vérifie les dimensions,
alignements et chevauchements sur Montagny en Chromium, puis compare
les captures aux références approuvées dans `tests/e2e/visual-references/forms/`.
La suite fixe la langue, le fuseau, le facteur d’échelle, les dimensions
des fenêtres et la police DejaVu Sans. Les fonds sont simulés et les
aperçus cartographiques dynamiques masqués en conservant leurs dimensions.

Pour préparer une revue sur la base jetable, lancer
`GEMAPI_BROWSER_RESULTS=ui-revue python tests/model/qualify_base_browser.py gemapi-ui-visual.spec.js --update-snapshots=none`.
Sans jeu approuvé, la suite exécute les assertions de disposition et produit
les candidates dans le répertoire de résultats. Pour vérifier des candidates
avant revue, indiquer leur dossier avec `GEMAPI_UI_VISUAL_REFERENCE_DIR` lors
d’une exécution locale. Après validation humaine, inscrire chaque PNG approuvé
par chemin et empreinte dans le contrôle de contenu publiable. Un jeu présent
doit être complet. La CI protège le jeu approuvé avec `--update-snapshots=none`
et conserve les images attendues, obtenues et de différence lors d’un échec.

### Contrat de composition graphique

Le compositeur commun garantit aussi la qualité de lecture de l’ensemble de
la fiche. Vérifier la composition avec des fiches simples et chargées à
largeur réelle, dans les deux thèmes. Conserver la hiérarchie typographique
et le vert GEMAPI. Aligner les bords, les libellés, les valeurs et les actions
de même rôle. Utiliser un rythme d’espacement régulier et un seul niveau de
séparation visuelle par groupe. Réserver les teintes aux regroupements utiles.

La variante **B**, avec des fonds légèrement teintés pour les vraies sections,
est la référence approuvée des consultations. Les hôtes de Base et de Carte
fournissent les champs à `EntityFormView.reading`, les commandes à
`consultationActions` et leurs sections à `readLayout`. La largeur utile
du corps défilant détermine la composition dans `entity-forms.css`.
Carte et PWA partagent `PwaFollowup.readEntity`. `EntityGeometryDraft.summarizeCoordinates`
sert exclusivement à la lecture. La validation du rendu de chaque
témoin reste distincte. Séparer données et capacités, règles de présentation,
composition des sections et adaptation responsive. Utiliser les descripteurs
et des qualifications déclaratives partagées. Aucun branchement graphique sur
un UUID, une désignation ou le nombre de valeurs absentes. En B, toute section
métier affichée conserve le même fond teinté lorsque son contenu est vide.
Réduire sa hauteur avec un espacement vertical compact, garder l’indication
d’absence et les créations contextuelles autorisées. Ce principe vaut pour
toutes les familles et interfaces. Ne pas ajouter de section inapplicable.
Une commande isolée reste sobre et sans cadre de section. Réserver les
couleurs fortes aux actions principales et aux états significatifs.

**Lecture et navigation.** Afficher une fois la famille précise, les ascendants
connus puis la désignation. Le fil d’Ariane et le titre occupent toujours
des lignes distinctes, même en PWA paysage. Les statuts métier, l’archivage
et l’urgence peuvent accompagner le titre. Placer la validation métier
(`valid`) exclusivement dans Informations techniques, repliée par défaut.
Afficher Validée, À vérifier ou Non renseignée selon la valeur. Le champ
`valide` appartient aux cours d’eau et signifie que `direction IS TRUE`
et que `ST_NumGeometries(geom)=1`. Le restituer sous « Sens d’écoulement
confirmé et tracé d’un seul tenant », avec Oui ou Non. Omettre les champs
inapplicables.
Préserver les capacités de l’objet et de l’hôte,
y compris en cas d’archivage. Placer navigation, modification et accès aux Vues
près de l’identité. Dans Base, Retour remonte la pile interne ou ferme la fiche
si elle est vide. Fermer vide la pile et rend le focus à l’origine. Conserver les
deux commandes. Dans Carte et la PWA, le retour retrouve la carte sans ajouter
une commande Localiser redondante. Maintenir le réseau à droite du bandeau terrain.
Utiliser le même rythme vertical entre famille, fil d’Ariane, désignation et
états lorsqu’ils sont présents. Garder les liens multilignes et leurs cibles
tactiles. Sur ordinateur, placer la navigation entre interfaces avant Modifier
et le menu ⋮. Les commandes de consultation de Carte et Base partagent une
hauteur commune et des boutons d’icône carrés. Sur Carte, ancrer la fermeture
en haut à droite, au niveau de la famille. Le bandeau de la PWA centre l’icône
de retour sur son titre. La suppression se déclenche depuis la zone
destructive du formulaire d’édition de Carte ou de la PWA selon les droits.
Depuis Base, « Voir sur Carte » donne accès à ce parcours.

**Commandes de section.** Aligner verticalement le titre et les commandes,
dans l’ordre Liste, Photographies, ajout. L’ajout de patrimoine occupe le même
en-tête lorsqu’il est replié. Les commandes qui descendent à la ligne restent
à droite. Le choix des rattachements occupe la largeur de la section à son
ouverture. Sur le terrain, préserver les cibles de 44 px des commandes de
création, de mode et de navigation du carrousel. Composer les renseignements
d’un objet en bloc, avec un espacement croissant entre lignes internes,
objets, familles et sections. Appliquer le même rythme aux désordres,
observations et prestations en portrait et paysage. Dans les rattachements et
les relations, conserver le retrait des objets et un espace plus marqué entre
familles. Les liens textuels de contexte suivent l’interligne du bloc,
notamment le rattachement d’une prestation. Dans une galerie, aligner la
filiation sur la ligne de base typographique et ancrer le trait sur la
première ligne d’observation.

**Deux zones stables.** La zone principale montre les caractéristiques, le
repérage, l’encart cartographique lorsqu’il est pertinent, la synthèse disponible
et les opérations métier.
L’autre rassemble le suivi et le contexte. Dans Base et en paysage, viser
environ 45/55 selon le contenu. Élargir la première zone si la seconde est
pauvre, rapprocher carte et caractéristiques sur une fiche simple. Autoriser la
pleine largeur. L’ouverture d’un volet ne réaffecte aucune section. Empiler en
panneau Carte et portrait. En PWA, préserver les cibles de 44 px, le libellé
Modifier et un défilement unique entre les barres. Terminer par les informations
techniques, séparées et repliées.

**Valeurs et espace.** Reprendre les espacements compacts et les en-têtes
flexibles de B dans les sections communes. Le titre et ses commandes tiennent
sur une ligne à largeur suffisante et se replient ensemble dans les panneaux
étroits. Montrer les caractéristiques structurantes même absentes.
Garder les compléments renseignés et rendre les autres accessibles discrètement.
Omettre l’inapplicable. Distinguer absence, Indéfini du référentiel, zéro et non.
Rapprocher quantité et unité, début et fin. Réserver la ligne aux textes longs.
Employer les conventions françaises. Utiliser les valeurs brutes pour afficher
les longueurs et repères en mètres et les superficies en m² sous 1 ha, en ha
jusqu’à 100 ha exclus puis en km². Préserver les petites valeurs positives et
distinguer les mesures historiques. Valoriser début, fin et écart au tracé.
Mentionner l’origine pertinente (emprise déclarée, héritage, objets associés).
Éviter une rubrique spatiale vide. Replier les coordonnées de repérage :
Position pour un point ; Début et Fin seulement pour une ligne ou multiligne,
dans l’ordre fourni sans supposer un sens hydraulique ; centroïde global
pour les surfaces (aires pondérées, trous déduits) et multipoints ; centre
de l’emprise globale pour une collection mixte. Une fiche ne liste jamais
les sommets ni les positions par composante. Le centroïde peut se situer
hors de la surface ; il ne désigne pas nécessairement un point accessible.
Calculer d’après la géométrie effective de la fiche en SCR métier disponible.
Grouper X/Y au mètre en projection métrique et latitude/longitude à cinq
décimales en WGS 84. En l’absence de SCR métier pris en charge, n’afficher
que la lecture WGS 84. Identifier chaque référentiel une seule fois.
Ces conventions prospectives ne concernent ni la saisie ni les données stockées.
Garder dans Base une carte visible, cadrée sur l’objet entier, avec marge et
attributions, proche de 16:9 à 2:1. La réintroduire en haut des consultations
plein écran PWA, en portrait et paysage, avec le repérage métier au-dessus
de l’encart et les coordonnées repliées au-dessous. Afficher une icône
d’agrandissement sur fond contrasté avec une cible de 44 px. Dans Carte Desktop,
la carte principale reste visible : pas d’encart. Les coordonnées seules
sont alors dans un bloc compact teinté en B ; si une carte ou un repérage
métier existe, les coordonnées y restent intégrées. Les coordonnées sont
repliées par défaut, sans double titre, sans section vide. Le comparateur
utilise l’aperçu IGN de la lecture réelle, y compris celui de Base pour le
même témoin si la capture PWA n’est pas disponible, avec provenance.
L’application respecte le fond choisi par l’utilisateur. Le retrait du
pictogramme du préfixe Leaflet préserve ses crédits.

**Relations et suivi.** Grouper les enfants directs par famille, distinguer
les références et associations. En B, décaler les objets d’environ 12 px
sous le titre de leur famille et espacer davantage les familles que les objets.
Dédupliquer dans chaque périmètre par famille
et UUID en gardant les provenances. Dater les homonymes quand la donnée existe.
Une création patrimoniale possible donne un bouton direct. Plusieurs créations
s’ouvrent avec le bouton compact « + Rattachement », aligné à droite.
Les bascules Liste et Photographies précèdent le bouton d’ajout de la section.
Placer la collecte dans la catégorie concernée ou en action rapide terrain,
sans doublon. Rassembler désordres, observations directes et prestations avec
leurs historiques et médias respectifs. Conserver les objets sans photo dans
les listes. B2 place la date ou période en premier et indique les états en
toutes lettres. La largeur intérieure de l’entrée pilote la grille. Au-delà
de 500 px, la désignation réelle partage la ligne avec la période et les
états. Si elle existe, elle passe dessous à largeur intermédiaire. Jusqu’à
305 px, autoriser une colonne avec retours naturels. Regrouper les indications
de rattachement identiques au niveau du panneau et les rétablir par ligne si
une page supplémentaire introduit une différence. Conserver l’ordre canonique
des observations et la chronologie décroissante.

Un panneau vide conserve son état et ses commandes autorisées. Afficher
l’objet unique directement avec son éventuel album. Ouvrir les historiques
multiples en liste avec accès à chaque observation. Proposer le choix exclusif
Liste / Photographies si plusieurs objets et des médias coexistent. Le titre
compte les objets et le sélecteur les fiches photographiques, y compris
lorsqu’un fichier manque. Ne jamais afficher de carrousel vide.

**Galeries V4.** Afficher la filiation utile au-dessus de la photographie,
puis sa désignation cliquable ou « Photographie du … » si seule la date
est connue, à défaut « Fiche photographique ». Ne pas répéter la date. Afficher
les miniatures et la navigation. Centrer la légende et réserver le commentaire
à la fiche détaillée. Un clic sur l’image principale ouvre l’original.
À partir de 570 px utiles, garder l’image et sa légende à gauche, le contexte,
les miniatures et la navigation à droite. Centrer une image isolée sans
contexte. Une fiche sans fichier conserve son accès et sa position dans la série.

Une observation ou prestation identifiée par la fiche ou l’entrée adjacente
ne se répète pas dans la galerie. Ailleurs, sa désignation ou à défaut sa
date donne accès à la fiche. Pour les photos d’un désordre du patrimoine,
indiquer séparément désordre et observation propriétaire. Ne pas les agréger
aux observations directes. Distinguer une lecture partielle d’un résultat vide.

Pour les listes de suivi et les rattachements, montrer initialement cinq
objets par liste, sauf pour les prestations (trois puis cinq de plus,
avec retour au premier groupe). Le volet « Voir 1 élément supplémentaire » ou « Voir N éléments
supplémentaires » ne compte que les lignes déjà reçues et repliées.
Il ne préjuge pas du total métier. Si le service fournit une autre page, sa commande de pagination
reste accessible. Les effectifs relationnels portent sur les objets chargés,
et ceux des synthèses sur le périmètre de leur propre service.

**Parité des consultations compactes.** Carte Desktop et PWA portrait
partagent les mêmes contenus, champs optionnels, historiques, albums et
actions métier sous les mêmes droits. L’encart cartographique dépend de la
visibilité de la carte principale et ne constitue pas un écart fonctionnel. Le paysage adapte cette composition
sans modifier son périmètre. La dernière observation, sa date et ses
photographies ainsi que l’accès à l’historique sont communs. Les prestations
ont un raccourci Gérer les associations si la modification est autorisée.
Dans ⋮, afficher dans cet ordre la disposition éventuelle, Ouvrir dans Vues,
Éditer un rapport, les opérations autorisées et la suppression séparée. Les rapports et l’accès à Base restent au bureau.
Le reclassement doit également être accessible sur PWA, lorsque la famille,
les droits et l’état de l’objet le permettent. Cette commande est prospective
sur PWA connectée : le serveur interdit actuellement son exécution en
contexte terrain. Qualifier cette ouverture sans changer le contexte de
saisie, les contrôles de révision, de prévisualisation et de reçu. Le
reclassement différé hors connexion reste à cadrer distinctement de Transférer.
La collecte peut être placée en pied sur le terrain. Respecter les restrictions hors connexion et
signaler les données partielles. Les auteurs techniques inconnus peuvent
être omis des deux consultations compactes. Aucun ajout de droit ou de
mutation par le comparateur.

**Périmètres.** La synthèse de Base utilise les identités de la filiation de
gestion, descendants inclus (`heritage.descendant_ctes`, `base_statistics.statistics`).
Les relations reprennent les liens déclarés par le service de consultation.
Les galeries patrimoniales de `base_routes` suivent les observations directes,
les observations des désordres directs ou les prestations directes et explicitement
associées. Elles ne s’étendent pas à tous les descendants. Ne déduire aucun lien
par différence de compteurs. Préserver les accès aux Vues et aux Statistiques.
Sans synthèse fournie à Carte ou au terrain, garder les listes disponibles et
qualifier toute couverture partielle, sans transposer les totaux de Base.

Avant une évolution significative, appliquer les [niveaux de revue](../AGENTS.md#composition-graphique-et-validation-humaine).
Comparer des propositions alimentées par la même consultation réelle de
Montagny, avec les droits de chaque interface. Rendre explicite chaque
déplacement ou retrait de commande. Après arbitrage, confronter les témoins
retenus aux captures réelles du catalogue selon la [procédure de revue](../scripts/README.md#comparateur-de-maquettes-prospectives).
Les tests Playwright protègent ensuite les invariants et le jeu limité de
références expressément approuvées.

Le thème clair est initial. Le thème sombre, accessible dans les paramètres,
agit sur les composants d’interface. Les fonds et les symboles cartographiques
conservent leurs styles et le choix de l’utilisateur. Les aperçus de Base
lisent la préférence de Carte dans le catalogue des fonds disponibles et utilisent PLAN.IGN par défaut.

### Socle graphique partagé

[entity-graphics.js](frontend/js/entity-graphics.js) construit le DOM et
[entity-graphics.css](frontend/css/entity-graphics.css) en définit la présentation
et les seuils de conteneur. Base et Carte chargent ces sources directement
dans `data.html` et `map.html`. Le service worker les conserve pour la PWA.
Le [générateur](../scripts/form-snapshots/comparator.cjs) les embarque telles
quelles dans chaque nouvelle archive. Figer les références approuvées avant
tout changement du socle.

| Responsabilité | Source commune | Consommateurs |
| --- | --- | --- |
| Titre, chemin, états et titres de sections | `heading`, `badges`, `readStates`, `sectionHeader` et grilles teintées | `entity-form-view.js`, `base-detail-view.js`, `pwa-followup.js`, `comparator/review.js` selon les données disponibles |
| Suivi de consultation | `followupEntry`, `observation`, `observationLink`, `followupCount`, `followupScope`, `emptyFollowup`, `followupModes`, `date`, `urgency` | `entity-form-view.js`, `base-followup.js`, `pwa-followup.js`, adaptateur `comparator/followup.js` et rendu `review.js` |
| Photos | `photoGallery`, `photoOwner`, `photoFiliation`, `unavailable` et grille V4 | `base-followup.js`, `pwa-followup.js`, `comparator/review.js` |

Les primitives de titre, section, grille et typographie ne dépendent pas du
mode de formulaire. Réutiliser ce socle en création et édition lors de leur
ouverture au comparateur. Conserver séparément les comportements propres au
mode et les adaptateurs. Les hôtes fournissent leurs commandes et leurs droits.
Base conserve sa pagination serveur et ses miniatures, Carte et PWA leur
visionneuse et la lecture du dossier local. La projection de lecture
`chronologie=true` groupe les valeurs de suivi dans la requête de relations.
Le dossier local les projette depuis les fiches embarquées, sans nouveau stockage.
Le comparateur conserve son cadre de simulation, les actions extraites et les
variantes expérimentales isolées. Ces différences de contexte justifient
des enveloppes distinctes autour du même contenu graphique.

### Consultations 03D

Le comparateur actuel reprend le DOM autorisé de chaque hôte et rattache
les interactions de lecture du socle. Les destinations sont simulées dans
la revue. Conserver en fin de fiche le volet technique conditionnel commun
avec ses valeurs réelles, validation de fiche et contrôle du cours d’eau
distincts. Contrôler libellés, identités et valeurs à chaque extraction.
`readTitle` privilégie la désignation, puis le nom singulier et les dates
connues en toutes lettres. Les lignes B2 conservent leurs dates courtes.

`readMenu` et `bindReadMenu` partagent le menu natif, son positionnement
et la préférence de disposition PWA. Sections (C2) place les observations
à droite puis le reste du suivi sur la largeur. Colonnes (B) les replace
à gauche sans recréer le contenu. La pile Base est interne. Retour restaure
la fiche précédente et la fermeture ramène à Vues ou Statistiques.

`jobProgress` et `jobContext` utilisent le même périmètre que la galerie
des prestations. Retenir une fois par UUID les principaux sur le sujet ou
ses descendants et les associations explicites au sujet uniquement. Trier
par début décroissant puis identité avant pagination. Ne jamais déduire
une filiation d’un recouvrement, d’une association à un descendant ou d’un
compteur statistique. Le dossier local reste limité aux fiches préparées.
Ce regroupement de lecture ne touche ni au propriétaire ni au classement
des photographies, qui demeure déterminé par le patrimoine principal.

### Navigation et commandes Web

Les menus Outils de Base et Carte proposent Importer des données, Éditer une carte et Éditer un rapport. Paramètres donne accès au diagnostic et à la gestion du LiDAR selon des habilitations distinctes dans Carte et Base. Les deux commandes sont masquées dans la PWA. Import et impression s’ouvrent dans Carte. La modale commune de rapport s’ouvre dans l’interface courante et présélectionne le patrimoine consulté. Le canal interpages et les fenêtres nommées réutilisent l’onglet existant pour les commandes nécessitant l’autre interface. Les formulaires en cours bloquent les changements de fiche reçus. La PWA ouvre le dossier depuis Terrain et conserve les commandes de collecte.

Le constructeur d'adresse `EntityNavigation.automaticUrl` utilise le mode `position` dans Carte (latitude, longitude et zoom) et `minimal` dans Base. Le mode alternatif `object` reste disponible techniquement ; les liens explicites contenant un objet, une création, un rapport ou une commande restent interprétés par le même mécanisme. Les valeurs d'URL et la réutilisation des onglets sont des comportements par défaut sans préférence visible dans les paramètres.

### Cartographie patrimoniale et impression

Carte, la PWA et l’impression A4/A3 exploitent la charte cartographique commune provisoire 0.1.2-draft.2, autorisée au commit `db5621a188b04f26471b1ef38cb64bf78e51d400` de `gemapi-cartography`. La copie qualifiée de GEMAPI-QGIS au commit `76ca610e739d3fe41a5baf250158c67cb912fd8b` est identique. Les fichiers contractuels sont conservés sans transformation dans `gemapi/cartography/`. La projection JavaScript est générée et vérifiée avec `python scripts/check_cartographic_charter.py` (option `--write-js` après validation d’une nouvelle version). La CI vérifie les empreintes, le schéma et les 39 combinaisons famille/dimension. Les deux empreintes SHA-256 sont celles du manifeste embarqué. Aucun accès au dépôt privé pendant la construction ou l’utilisation.

Les symboles SVG reprennent les formes et dimensions de référence à 96 dpi. Les tracés réutilisent les épaisseurs, motifs et transparences contractuels. Les panes Leaflet suivent la priorité des familles et des dimensions, y compris les points et les lignes de familles différentes. Les étiquettes, la sélection active, le dessin, les sommets et le GPS disposent de plans dédiés. Les repères des tronçons suivent les extrémités de leurs axes. Leaflet suspend temporairement les étiquettes permanentes des composants du patrimoine dans Carte et PWA. La génération, le placement, les collisions et les seuils d’échelle du moteur restent disponibles pour le futur chantier d’étiquetage. Les infobulles et les étiquettes des digues et tronçons restent actives. L’impression conserve les paramètres des étiquettes qualifiés en 02D. Les seuils projetés et liserés contractuels sont appliqués lorsqu’ils sont prévus. Les couches métier restent sélectionnables à toute échelle, comme dans le prototype App validé.

La légende reconstruit les neuf groupes communs à partir de la charte. Les groupes de légende sont indépendants des plans de rendu. Le groupe Territoire conserve ses plans fonctionnels pour le masque, les opacités et les contours ; météo et hydrométrie conservent leurs plans interactifs sous les objets métier et apparaissent en dernier dans la légende Web. Le LiDAR reste au-dessus du fond et derrière les données métier. BD ORTHO déclenche les contours adaptés au fond sombre, indépendamment du thème de l’interface. Les prestations sont violettes et déclinées par statut ; les désordres rouges par défaut et la représentation thématique restent distincts. La PWA utilise les mêmes ressources dans le shell hors connexion.

Dans Base et Carte Web, **Outils → Éditer une carte** ouvre le choix d'un système d'endiguement ou d'un aménagement hydraulique actif, du fond et du papier A4/A3. La sélection du patrimoine consulté est proposée. Les autres familles ne sont pas des périmètres autonomes.

`GET /api/consultation/cartographie/{famille}` liste les racines actives de ces deux familles. `GET /api/consultation/cartographie/{famille}/{id}` constitue leur instantané en lecture privée, par filiation de gestion (FK et UUID). Il livre les géométries entières des descendants cartographiables actifs, dont les désordres propres et hérités et leur urgence actuelle, avec déduplication par famille et UUID. Un patrimoine est actif si sa date de fin est absente. Tronçons, prestations, observations, photographies et objets archivés sont exclus. L'absence de géométrie ou le dépassement de 10 000 objets ou d'un million de sommets interrompt l'export. Le contexte hydrographique générique est lu dans l'emprise de la composition, indépendamment de la filiation, avec refus explicite au-delà de 2 000 cours d'eau.

Le moteur d'impression Leaflet/html2canvas/jsPDF utilise une carte temporaire et un document blanc. L'orientation provient du rapport largeur/hauteur en EPSG:3857 ; une marge de 6 % de chaque côté (au moins 60 m projetés par demi-dimension) protège les géométries et les symboles. Le cadrage s'adapte à la surface disponible entre le titre et la légende. Les styles, dimensions et urgences réutilisent les fonctions de Carte. L'échelle utilise la distance au centre de la carte. La composition est raster à 150 DPI, sur une seule page aux dimensions physiques choisies. Les limites de chargement, les contrôles du format des tuiles et leurs reprises sont ceux du moteur d'impression existant. Seuls les fonds dont le catalogue autorise l'impression sont proposés, avec un choix explicite sans fond. Une indisponibilité interrompt le document. Le fond, les cases de visibilité, les sélections et l'emprise de Carte restent indépendants de l'export. La commande exige une session en ligne et concerne uniquement la Carte Web.

### Vues relationnelles

`GET /api/data/view-catalog` expose les familles, les relations, les champs et
les axes autorisés. `POST /api/data/view-query` accepte jusqu’à 100 champs,
huit filtres et trois axes, avec des pages de 2 000 lignes au maximum. Le catalogue fournit les colonnes initiales pour chaque famille et les informations de présentation des champs. Les observations et photographies sont des familles principales sélectionnables. `GET /api/data/view-options/{root}/{family}/{field}` retourne les choix métier paginés pour un filtre compatible ; les types de désordres peuvent être limités à une catégorie.
La requête est construite côté serveur à partir de ce catalogue.

Les trois POST de consultation et d’export reçoivent les critères dans le
corps JSON. Chaque élément de `filters` indique une famille `table`, un champ
`field` et une chaîne `value` pour la comparaison exacte. Par exemple,
`{"table":"prestations","field":"annee","value":"2026"}` cible l’année de
début indépendamment de l’ordre des colonnes. Une liste vide retire les
critères de champ. Les paramètres d’URL, propriétés inconnues, valeurs vides
et champs incompatibles avec la famille principale entraînent un refus HTTP 422.

Sans axe, une ligne correspond à un UUID de la famille principale. Les
ascendants univoques sont affichés directement. Les descendants de chaque
branche sont synthétisés indépendamment. Un filtre descendant réduit la
synthèse de sa branche et conserve les lignes principales, y compris sans
descendant correspondant (`filter_scope="associated"`, valeur par défaut). Avec `filter_scope="primary"`, les mêmes filtres exigent une relation correspondante pour chaque famille liée filtrée, évaluée par UUID principal avant les regroupements. Les filtres appliqués à une même famille de
descendants ou d’associés doivent être satisfaits par le même objet. Les regroupements utilisent
l’identité des valeurs liées et les quantités déclarées restent séparées par unité.
Les observations et les photographies sont accessibles par leurs rattachements exclusifs. Les relations « association explicite » du pivot `prestations_objets` sont proposées séparément : depuis une prestation, les neuf familles cibles ; depuis un patrimoine ou un désordre, les prestations associées aux objets de sa filiation. Une prestation associée peut également être rattachée au même patrimoine. Les deux colonnes conservent leur sens respectif. Chaque synthèse réduit les liens à une ligne par UUID et par groupe avant les calculs, même si plusieurs objets mènent à la même prestation. Le rôle indique Informative, Contributive ou les deux lorsqu’un objet est atteint par des liens de rôles différents dans le groupe. Les filtres de relation réduisent cette branche selon le même contrat `filters`. Les mesures historiques par dimension et la quantité par unité proviennent de la prestation enregistrée.

Les POST `/api/data/export-csv` et `/api/data/export-gpkg` appliquent les
mêmes critères et regroupements, dans la limite de 10 000 lignes. La consultation indique `export_format` selon toutes les lignes filtrées avant pagination. L’interface propose GeoPackage pour une liste détaillée dont chaque ligne dispose d’une géométrie valide et non vide ; les synthèses et les résultats contenant une ligne dépourvue de géométrie exploitable proposent CSV. Les deux endpoints conservent leur contrat. Le GeoPackage
conserve le SCR de stockage des objets spatiaux et les captures mixtes. Pour une observation, seule la géométrie propre est exportée comme dessin. Toutes les lignes de la Vue, y compris les observations sans dessin propre, restent dans `vue_resultats`. `origine_localisation` indique le dessin propre ou le rattachement au patrimoine ou au désordre. Les groupes de synthèse sont exportés sous forme de table attributaire.

### Panneau Patrimoine partagé

Carte et Base emploient le même contrôleur `HeritagePanel.createController` dans
`frontend/js/heritage-panel.js` et les mêmes styles de `frontend/css/app.css`.
Les bandeaux de la proposition B regroupent les systèmes d’endiguement, les
aménagements hydrauliques, les cours d’eau suivis et les milieux naturels,
avec la même teinte verte dans un thème donné.
Leur nombre de racines ne varie pas avec les cases. Le décompte global
porte sur les objets sélectionnables, descendants et cours d’eau suivis compris.
Une case de cours d’eau filtre les prestations dont ce cours est le principal
et leurs fiches photographiques. Les références descriptives des digues et des AH
ne déterminent pas leur sélection.

Les systèmes sont ouverts au premier affichage. L’arbre conserve localement
l’ouverture des familles et des objets lors d’une actualisation. Naviguer vers
un descendant révèle sa famille et ses ascendants. Ces dépliages ne modifient
ni les cases ni le périmètre. La ligne reflète les mêmes identités que sa case
native, y compris dans une branche partielle. Le nom souligné repère la fiche
consultée et reste accessible après exclusion.

Carte fournit le cadrage par `canZoom` et `onZoom`. Base passe `showZoom: false`
et libère cette colonne. Seul le contexte Statistiques de Base ajoute sous
l’arbre le tableau repliable décrit ci-dessous. La légende de Carte reste
indépendante. Vérifier les changements du panneau dans les deux hôtes, en
clair et sombre, notamment sur une branche partielle et un nom multiligne.

### Statistiques de Base et effet de la sélection

Le contrôleur Patrimoine partage les cases entre Carte et Base. L’arbre transmet les identités exclues, descendants compris. Le serveur applique la filiation principale, indépendamment des associations secondaires, des couches visibles, des filtres des Vues et des outils PDF. Les repères territoriaux, le référentiel hydrographique général et son linéaire restent indépendants. La consultation par le nom conserve les cases. Une synthèse de fiche lit sa branche complète. Seule la commande « Statistiques de ce patrimoine » ajoute une cible locale aux cases partagées.

« Tout inclure » conserve la cible, « Retirer la cible » conserve les cases et « Réinitialiser » restaure le territoire entier. Une modification distante, une actualisation de la hiérarchie ou un changement de session invalide l’annulation concernée. Les lectures différées et les compteurs sont protégés par la génération du résultat. Un compteur ouvre une Vue portant une copie des critères, y compris les exclusions et l’archivage, conservée pour la pagination et les exports CSV ou GeoPackage. Retirer le périmètre, changer de famille ou de session libère la Vue sans modifier les cases.

Au pied de l’arbre, uniquement dans Statistiques, « Effet de la sélection » compare le résultat retenu au territoire accessible. « Effet sur la cible » remplace cette référence par la cible complète. Le tableau est replié à l’ouverture initiale et garde son état lors des recalculs. Une réponse sans exclusion sert aux deux colonnes. La référence est réutilisable dans la même session pour la même cible jusqu’à invalidation métier. Les sept écarts et le bandeau, visible lorsqu’une exclusion est appliquée, utilisent les différences brutes avant affichage. Un tiret signifie aucun écart, « S. O. » une famille sans objet, « Indisponible » une valeur manquante. Les effectifs retenus restent consultables si la référence échoue.

La variante B adapte l’inventaire et le suivi à leur largeur utile. Les anneaux affichent la dernière urgence, archives comprises, et le statut des prestations. Activer un secteur ou sa légende fixe la part, Échap libère le total. La barre des observations répartit les localisations, indépendamment du rattachement. Les colonnes annuelles suivent les années de début fournies. Les catégories ont une échelle propre et les deux classements par type partagent leur maximum gradué. Les graphiques reprennent les effectifs par identité des répartitions de l’API ; leurs libellés et valeurs restent visibles. Les compteurs non nuls ouvrent les Vues contextualisées lorsque la famille y est admissible. Les longueurs et surfaces en m et m² sont arrondies à l’unité, en km, ha et km² à une décimale au plus ; les très petites grandeurs utilisent une unité adaptée et les quantités déclarées conservent leur précision et leur unité. Clair et sombre utilisent les variables de thème de Base. Les quatre urgences du référentiel 911 et l’absence d’observation utilisent la palette commune de Carte. Une donnée incohérente est signalée à part.

Les emprises déclarées des SE et AH sont des contours MultiPolygon facultatifs. La consultation et les cartes patrimoniales incluent les composantes, y compris celles situées hors de l’emprise déclarée. Les critères territoriaux existants fondés sur les composantes sont préservés ; une racine sans composantes localisables utilise son emprise propre si elle existe. Les surfaces AH demeurent celles des zones de stockage. Le LiDAR emploie exclusivement les emprises déclarées.
