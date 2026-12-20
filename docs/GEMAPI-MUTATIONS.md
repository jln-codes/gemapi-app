# Contrat des écritures en ligne 909

La session web utilise la connexion PostgreSQL du login individuel. Carte propose les créations accessibles dans le menu Créer et l’édition depuis la fiche. Base propose l’édition des attributs et rattachements en deux colonnes depuis l’en-tête de la fiche. Carte prend en charge le dessin et le GPS. Les deux interfaces gèrent les photographies. Les sections et contrôleurs partagent le transport et les champs autorisés. [Authentification](GEMAPI-AUTH.md)

## Transport et concurrence

Une requête d’écriture porte le cookie HttpOnly de session, l’origine autorisée, le contexte courant dans `X-Gemapi-Context` et le marqueur `X-Gemapi-CSRF: 1`. La réponse est privée avec `Cache-Control: private, no-store`. Les erreurs de validation ne doivent pas entraîner de réémission automatique.

| Opération | Contrat |
|---|---|
| GET `/api/edition/capacites` | Droits effectifs dans cette session. Les droits de chaque famille proviennent de ses privilèges SQL. |
| GET `/api/edition/{famille}/formulaire[?id=UUID]` | Descripteur fermé. Avec un ID, renvoie les valeurs, la révision et l’auteur. |
| GET `/api/edition/{famille}/options/{champ}` | Choix pour un sélecteur autorisé, recherche `q`, sélection `id`, pages de 50 et curseur `suite`. |
| GET `/api/edition/digues/{id}/axe` | Longueur métrique, signature du tracé orienté et points interpolés aux distances demandées. |
| GET `/api/edition/brouillons/proprietaire` | Empreinte opaque pour la reprise dans le même onglet après identification. Elle dépend du rôle PostgreSQL, de la base, du schéma et des processus en cours. |
| POST collection | JSON `champs`, `creation_id` UUID facultatif et compléments propres à la famille. La Carte attribue l’UUID avant l’envoi. Réponse 201. |
| PUT fiche | Changements partiels, objet et révision d’origine par `If-Match: "empreinte"`. Réponse 200 avec la nouvelle révision. |
| DELETE `/api/edition/{famille}/{id}` | Vérifie la permission DELETE et la révision. La présence de fiches photo interdit la suppression de leur parent. Retirer une fiche photo conserve son original sur le serveur. |
| PUT ou DELETE `/api/edition/photos/{id}/medias/original` | Ajoute, remplace ou détache le fichier d’une fiche photo avec sa propre révision. |

Les noms de famille dans les descripteurs sont les clés françaises du registre `editing.FIELDS`. Les capacités indiquent le chemin de collection à utiliser pour chaque famille. Chaque opération relit l’admission et les concessions effectives. Le corps JSON est limité à 4 Mio. Les champs calculés, l’auteur, la révision et les chemins du stockage sont exclus de la saisie. L’objet est verrouillé en écriture avant comparaison de l’empreinte SHA-256 de la ligne SQL et de son identifiant de transaction PostgreSQL. Le changement de parent d’un désordre actualise sa ligne et sa version dans la même écriture.

L’absence de révision donne 428. Un conflit, une référence périmée ou une identité déjà occupée donnent 409. PostgreSQL refuse les écritures interdites (403) et les contraintes invalides (422). Une erreur annule toute la transaction. Après une interruption de transport, conserver la saisie et vérifier l’UUID de l’objet. Une intention munie d’un `Operation-Id` peut retrouver sa réponse confirmée sous la même identité et les droits courants. Les reçus photographiques couvrent la modification SQL et identifient les octets transmis par empreinte. Un fichier publié avant un échec SQL reste à rapprocher.

L’import SIG utilise la même session individuelle, avec une préparation bornée, une confirmation transactionnelle et un reçu propre au lot. [Contrat d’import SIG](GEMAPI-IMPORT-SIG.md) · [Traçabilité](GEMAPI-TRACABILITE.md)

## Commandes et prévisualisations

Le [contrat GEMAPI complet 921](https://github.com/jln-codes/gemapi-qgis/blob/439070ad790dd90457e1430de7867b04b1459513/docs/CONTRAT-METIER-CANONIQUE.md) s’applique aux commandes sur le modèle 909. `contexte` désigne le parcours de saisie selon les [règles de validation](GEMAPI-TRACABILITE.md). Il est indépendant du contexte de sécurité de la session. Dans Base et Carte, le choix **Saisie** s’applique au formulaire et aux acquisitions de son album. Le même propriétaire retrouve son choix dans les formulaires suivants de la page. L’intention garde sa valeur lors de la reprise du brouillon ou de la transmission différée. Un changement de connectivité ne change pas cette valeur.

Envoyer `Operation-Id` (UUID stable) pour toute composition, tout transfert, tout reclassement, toute écriture de tronçon ou revalidation d’un tracé. À la création avec reçu, fournir aussi `creation_id`. La transaction relit les droits, réserve l’opération pour son propriétaire, force les contraintes différées et conserve le résultat définitif avec l’empreinte de l’intention. Une répétition exacte retrouve le reçu, y compris si la source a changé de famille. Toute modification du contenu, de la révision ou du plan sous le même identifiant provoque un conflit. Ne jamais régénérer les identifiants après une perte de réponse. Les identités d’installation et de génération doivent être configurées.

Pour une prestation, une digue, un tronçon ou un composant, `POST /api/edition/{famille}/previsualisation` accepte le même corps que l’écriture. À la modification, ajouter `?id=UUID` et le même `If-Match`. Le serveur exécute la commande et ses contrôles dans un point de sauvegarde annulé. Seuls les résultats de la confirmation font foi pour les nouvelles identités de liens, instants et révisions. Renvoyer le jeton `plan` dans `If-Plan` avec la commande inchangée. Le jeton est obligatoire pour la composition connectée et le reclassement. Une composition différée issue du dossier terrain transmet les preuves de sa préparation dans `composition.preuves` et la révision de la collection. Les contrôles sont exécutés dans la même transaction métier sérialisable que les écritures. Il est lié à la session et aux preuves lues. Après un conflit, relire et soumettre le nouveau plan à l’opérateur. Après une coupure, tenter d’abord la reprise exacte du reçu. Dans la page connectée, une première perte de réponse entraîne une seconde émission identique. Si le doute persiste, conserver l’onglet et vérifier l’opération sous le même compte. Une commande différente sur la même fiche ne remplace pas l’intention en attente. Cette mémoire de page est distincte du stockage durable des opérations terrain.

Les désignations marquées `automatique` peuvent être omises à la création. PostgreSQL réserve la série et attribue le numéro. Pour les deux sélecteurs de types, `categorie` filtre les options. Les catégories de prestation sont disponibles sur `GET /api/edition/prestations/categories`. La catégorie de prestation éventuellement choisie est transmise dans `categorie_prestation` pour contrôler le type. Seul le type est stocké. Le type Indéfini de désordre est proposé dans toutes les catégories. Une référence inactive de prestation reste lisible par son identifiant et conservable sur sa fiche.

## Composition des prestations

Le formulaire restitue `objet.associations` avec `revision` et `liens`, y compris pour une collection vide. Le tableau `objets` décrit les mêmes liens avec les désignations et rattachements actuels. Sur une cible, `associations` donne les prestations liées en sens inverse. Ces relations restent distinctes des enfants patrimoniaux et des candidats paginés par 50. `GET /api/edition/prestations/candidats/{famille}` accepte `q`, `offset`, `debut`, `fin` et `sans_date`. Pour un composant, transmettre la clé du principal dans `principal` et son UUID dans `id`. Pour les désordres, la recherche traverse les branches. Les bornes inclusives portent sur la date de début. Les omettre désactive le filtre. Proposer la période de prestation élargie de sept jours de chaque côté pour les désordres et aucune période initiale pour les composants.

Dans le POST ou PUT de prestation, joindre à `champs` une `composition` pour gérer simultanément le principal, l’origine et les liens. Les champs non modifiés et liens non mentionnés sont conservés. Une création omet la révision de collection. La modification reprend celle du formulaire.

| Clé de composition | Sens |
|---|---|
| `origine` | `PROPRE` (dessin dans `champs.geom`), `PARENT` ou `ASSOCIATIONS`. Seul le dessin accepte la géométrie cliente. |
| `revision` | Empreinte de la collection initiale, distincte de la révision de fiche. |
| `ajouts` | Liste de liens contenant `famille`, `objet` (UUID), `contribue_emprise` (booléen) et, en collecte terrain, un `id` UUID stable attribué à la création de l’intention. |
| `retraits` | UUID de liens à retirer. |
| `roles` | Correspondance entre UUID de liens conservés et nouveaux booléens. |
| `preuves` | Pour le rejeu terrain, versions des sources sous les clés `famille/UUID`, y compris les dépendances des désordres hérités. |

Une promotion vérifie l’admission comme un ajout. Retirer explicitement les liens de composants avant changement de principal, dans la même commande. Pour retirer le dernier contributeur en mode ASSOCIATIONS, choisir un autre mode ou le remplacer. Le mode PARENT admet exclusivement des liens informatifs. Lors d’un passage vers ce mode, désactiver explicitement les contributions des liens conservés dans la même commande. Le changement de mode préserve les associations. Le mode PROPRE permet de conserver les rôles contributifs sans effet sur le dessin. La réponse contient les liens définitifs, la géométrie, son origine et son instant ainsi que les `mesures` par dimension. Le déplacement d’une source actualise uniquement les emprises héritées.

## Transfert patrimonial

Pour les huit familles secondaires, la capacité `transfert` reprend le droit SQL de modification. Carte et Base proposent l’action depuis la fiche existante. Les formulaires ordinaires réservent les sélecteurs de ces parents à la création. Le dialogue de transfert relit la fiche et sa révision, résout la désignation du parent courant par sa FK et demande confirmation du nouveau parent. Le PUT existant transmet uniquement les FK de gestion, dont une seule renseignée. Un verrou et `If-Match` protègent l’unique UPDATE. Les données de suivi et les captures des prestations restent intactes.

Dans le dossier terrain compatible, le même dialogue utilise les références préparées et crée une intention avec révision de la cible. La nouvelle filiation devient effective sur le serveur à la confirmation du replay. Une émission incertaine exige un rapprochement.

Le formulaire d’un composant expose ses associations et le principal de chaque prestation. La prévisualisation et la réponse du transfert signalent les liens conservés `hors_branche`. Leur conservation ne permet pas une nouvelle promotion incompatible.

## Reclassement individuel

Sous les droits Patrimoine, au bureau connecté, lire `GET /api/edition/{famille}/{id}/reclassement`. Le bilan fournit source, support, attributs spécifiques, qualifications attendues, compatibilités de forme et de support par destination, collisions, urgences, dépendances, liens et captures. Les admissibilités définitives sont vérifiées par PostgreSQL.

Sur ce même chemin, envoyer en POST `?action=previsualiser`, puis `?action=confirmer` après accord explicite avec `If-Plan` et `Operation-Id`. Le corps contient `destination`, `qualification` (exactement les champs attendus) et `conserver_details` (faux par défaut). Le serveur refuse toute perte de données spécifiques sans consentement à leur inscription dans le commentaire. Une urgence significative interdit la conversion du désordre. La cible reçoit le même UUID et sa propre révision. La commande refuse le transport différé terrain. Les notifications des familles modifiées sont émises à la validation de la transaction.

Dans un reclassement de désordre en composant, `qualification.date_debut` est le début du suivi patrimonial explicitement choisi. Les dates du désordre font partie des valeurs spécifiques soumises à `conserver_details`. La date de fin du suivi cible est NULL. Les deux dates de suivi des composants restent inchangées lors d'un reclassement entre composants.

## Découpage

À la création ou modification d’un tronçon, fournir `revision_trace` et `revision_troncons` issues respectivement de la révision de la digue et de `decoupage.revision`. Une fiche de tronçon les restitue dans `division`. Le DELETE les transmet dans `If-Trace` et `If-Troncons`. Relire le découpage retourné dans `digue` avant l’acte suivant. Seule la borne de début est saisissable. Le dernier retrait laisse la digue sans découpage. Pour retirer explicitement tout le découpage en ligne, utiliser `DELETE /api/edition/troncons_virtuels/{id}?portee=decoupage` avec les mêmes révisions de fiche, de tracé et de collection et un identifiant d’opération. Le serveur retire les séparations dans l’ordre décroissant sous verrou de la digue, dans une seule transaction. La prévisualisation d’un changement du tracé restitue les intervalles résultants, sans recalage proportionnel.

## Formulaires de terrain

Les descripteurs des composants, désordres, observations et prestations identifient les supports admis avec `parent_unique`. Le sélecteur propose la famille puis l’objet. La mutation porte ensemble la nouvelle référence et la mise à null de l’ancienne. La création depuis une fiche conserve son rattachement contextuel. Hors ligne, la liste des objets provient du dossier préparé. Les quatre racines sont les systèmes, les AH, les milieux naturels et les cours d’eau. Les autres fiches ont un parent unique, y compris les équipements et ouvrages particuliers. Le lien hydrographique descriptif des digues et AH reste indépendant de cette filiation. Les tronçons servent au découpage analytique.

Le champ `designation` identifie les vingt-deux familles métier. Un cours d’eau AH exige une désignation. Un tronçon sans désignation affiche ses bornes en mètres. PostgreSQL calcule la longueur des cours d’eau AH depuis leur géométrie. Côté et Position sont indépendants, avec la valeur initiale Indéfini. La rive des prestations se renseigne sur cours d’eau direct et revient à Indéfini lors d’un transfert vers une autre famille.

La digue possède un tracé orienté, le cours d’eau AH une géométrie propre dans `geom_reference`. Chaque digue et chaque AH peuvent référencer un cours d’eau à titre descriptif. Le déplacement d’un cours d’eau conserve le tracé de la digue et des cours d’eau AH. Un tronçon possède un UUID et un intervalle métrique sur sa digue. La correction d’un tracé déjà découpé demande la revalidation explicite de ses bornes. Le formulaire de digue fournit les intervalles courants et leur empreinte dans `objet.decoupage`. La requête de correction fournit `revalider_decoupage` avec cette empreinte. Les UUID et les bornes sont conservés et contrôlés dans la transaction de correction. Un intervalle devenu invalide annule l’ensemble.

Le mode courant de la prestation est `mode_geometrique`. Le choix de composition `origine` prend les valeurs `PROPRE`, `PARENT` ou `ASSOCIATIONS`. Le champ `champs.geom` transporte seulement le dessin propre. `geometry_effective` présente la localisation résolue en lecture. Les intentions terrain simples peuvent demander le mode PARENT par `heriter_parent: true` avec le rattachement sélectionné. Les héritages ne produisent aucune capture et suivent les sources courantes. Les champs `origine_mesures` et `capture_le` décrivent le dessin propre enregistré. Un désordre ou une observation directe peut retirer son dessin en transmettant `geometry: null`. Un désordre hérité doit acquérir explicitement un dessin propre avant reclassement.

Dans les réponses JSON, la quantité déclarée est un nombre lorsque le navigateur peut la restituer exactement. Une valeur de haute précision ou une valeur historique `NaN`, `Infinity` ou `-Infinity` est une chaîne. L’édition d’un autre champ conserve la quantité. Une correction peut fournir une valeur finie ou effacer la quantité. Un client peut transmettre une chaîne décimale pour conserver tous les chiffres.

Le transport géométrique utilise les coordonnées WGS84 longitude/latitude. PostGIS transforme dans le SCR installé. Le champ `types` de chaque descripteur géométrique énumère les types simples et multiples permis par la famille. Un attribut modifié seul conserve les octets de la géométrie. La dernière date de suivi et l’urgence proviennent de l’observation. Une date de fin archive le désordre.

## Fiches photographiques et originaux

Une prestation ou une observation porte zéro à plusieurs fiches dans `photos`. Chaque fiche possède sa révision, une date de prise de vue facultative et une seule clé parent. Les galeries classent les fiches par date de prise de vue décroissante, à défaut par date d’observation ou de fin de prestation, puis par UUID croissant. Le repli ne renseigne jamais `date_photo`. Le commentaire peut exister sans original. Un chemin renseigné est unique. Les désordres consultent les photographies de leurs observations.

Les capacités `photos.parents_par_operation` proviennent des mêmes permissions SQL que les politiques de ligne. Consultation peut lire. Prestations peut intervenir sur les photos de prestations. Patrimoine peut aussi intervenir sur celles des observations. La révision du parent reste indépendante des révisions de ses photos. Une nouvelle photo terrain peut rester liée à l’observation portant le même UUID après reclassement de son rattachement. Pour une publication au résultat ambigu, `GET /api/edition/photos/{id}/medias/original/recu?format=...&taille=...` vérifie le reçu sous la même identité terrain, les mêmes en-têtes `Operation-Id`, `If-Match`, `X-Content-Sha256` et le même contexte de saisie.

Dans les formulaires Carte et Base, enregistrer valide d’abord le parent si nécessaire, puis chaque fiche modifiée et son original. Chaque requête confirmée est durable. En cas d’interruption, les étapes déjà confirmées restent acquises. Vérifier la dernière fiche concernée avant d’abandonner la saisie. Les écritures photo en ligne utilisent un UUID d’opération et une seconde tentative identique en cas de perte de réponse dans la session. Le [dossier terrain](GEMAPI-TERRAIN.md) garde ses intentions durablement.

La consultation de l’original, de l’aperçu ou de la miniature utilise `GET /api/photos/{id}/content` et les variantes `preview` et `thumbnail`. Les fichiers restent privés sur le volume médias.

Le navigateur transmet le contenu binaire, son type MIME et son empreinte SHA-256. Le stockage accepte un original JPEG, PNG ou WebP de 16 Mio au plus et vérifie son contenu décodé. La publication du fichier complet précède l’écriture SQL. L’attachement vérifie à nouveau la session, les permissions et la révision. Le serveur remonte les clés de filiation du principal de la prestation ou de l’objet observé, via le désordre s’il existe. Sous `medias/`, il crée les couples de répertoires famille/UUID depuis la digue, l’aménagement hydraulique, le cours d’eau ou le milieu naturel, puis ses composants éventuels. Exemple pour un réseau sur une digue, `medias/digues/<uuid>/reseaux_equipements/<uuid>/<uuid-fichier>.png`. L’UUID de fichier dérive de la fiche photo, de sa révision et de l’empreinte de l’original. Seul un contenu identique peut être retrouvé lors d’une reprise. La publication sans écrasement et la lecture privée excluent les liens symboliques. Les références enregistrées, y compris sous `photos/`, restent en place lors d’un transfert ou reclassement. Une interruption ou un détachement peut laisser un original complet à rapprocher. Les données de la fiche sans média restent lisibles.

Pour l’exploitation, rapprocher le répertoire privé de la **même instance** et le schéma avec un compte en lecture. Utiliser une configuration libpq privée et un instantané cohérent base/médias pour une décision de rétention. Le diagnostic liste seulement les fichiers au format publié par la webapp. Il classe les fichiers référencés, absents et à rapprocher. Une publication concurrente peut modifier le classement après la lecture.

```sh
python -m gemapi_webapp.inspect_photo_storage --schema NOM_SCHEMA --medias /var/lib/gemapi/media
```

Le détachement conserve les octets. Les sauvegardes englobent SQL et médias. Les brouillons en mémoire restent liés à l’onglet du détenteur. La conservation locale des intentions et des originaux suit le [contrat terrain](GEMAPI-TERRAIN.md).

## Localisation numérique et bornage sur la digue

Dans Carte web, les champs compatibles acceptent la saisie X/Y du schéma ou longitude/latitude WGS84. Pour une ligne, la saisie porte sur ses extrémités et conserve les sommets intermédiaires.

Le mode **Bornage** s’applique aux Points et LineString simples directement rattachés à une digue. Le premier et le dernier sommet de son tracé constituent les deux origines. Une distance positive ou nulle est comptée vers l’intérieur de la ligne depuis l’origine choisie. Le serveur lit l’axe dans le CRS métrique de l’instance. Les distances doivent appartenir à l’intervalle fermé de zéro à la longueur totale. L’axe doit être une ligne valide de longueur finie et strictement positive. La lecture inverse exige une projection univoque et signale les cas ambigus, notamment les axes fermés ou auto-intersectés. L’ordre des sommets suffit au calcul.

La prévisualisation et la confirmation interrogent `GET /api/edition/digues/{id}/axe` dans la session individuelle. Une signature de la géométrie protège le calcul contre une modification de la longueur, de l’orientation ou du tracé entre ces étapes. La confirmation alimente le brouillon. L’enregistrement général conserve la géométrie obtenue et transporte `source_geometrique` avec la famille, l’UUID et la signature de l’axe ou sa géométrie préparée. Une copie explicite de forme héritée transporte la forme effective ayant servi de source et conserve la forme native lorsque le dessin proposé est identique. Une modification de cette source depuis la décision entraîne un refus et une nouvelle vérification par l’opérateur. La distance et la fraction sont des valeurs de calcul. Une modification ultérieure de l’axe conserve la position réelle et actualise son repérage lors de la prochaine consultation en ligne.

Carte et Base indiquent, pour une position ou les extrémités d’une ligne, les distances projetées depuis les deux bornes et l’écart entre l’objet et l’axe. Le dossier terrain peut relire les mesures de la fiche préparée. La saisie par bornage demande le calcul serveur. Les commandes de coordonnées et d’acquisition terrain restent disponibles selon le formulaire.

## Observations localisées et périodes

Le champ `champs.geometry` d’une observation correspond à sa géométrie propre, éventuellement NULL. Une clé omise préserve la valeur enregistrée. Une clé renseignée remplace la géométrie et une valeur NULL la retire explicitement. Le rattachement à un désordre impose une géométrie propre absente. La lecture de Carte expose `geometry` comme localisation effective et `geometry_propre` comme valeur saisie. Les observations héritées restent consultables sur leur support. La couche Observations localisées contient uniquement les observations qui ont une géométrie propre.

Les dates de début des quinze familles patrimoniales concernées et des désordres sont obligatoires. La date de fin éventuelle doit être au moins égale au début. La date de l’observation d’un désordre doit être au moins égale au début du désordre, y compris lors de la modification du début ou du rattachement. Les transactions conflictuelles sont refusées sans écriture partielle. Toutes les dates civiles renseignées sont valides et finies, comprises entre le 1er janvier 0001 et le 31 décembre 9999 inclus. Le modèle PostgreSQL les contrôle directement, en conservant NULL pour les dates facultatives.

À la création d'une fiche des quinze familles patrimoniales datées ou d'un désordre, le formulaire propose la date civile locale du terminal pour `date_debut`. Pour une observation, il la propose pour `date_observation`. Les dates de fin restent facultatives. La proposition appartient au brouillon, peut être modifiée et reste identique lors d'une réouverture ou d'un rejeu. Aucun défaut SQL ou serveur ne la reconstitue. Les prestations, photographies, cours d'eau et tronçons gardent leurs valeurs initiales.
