# Continuité de Carte sur le terrain

## Avant de partir

1. Sur le terminal de visite, ouvrir Carte avec le navigateur ou la PWA de terrain en HTTPS. Utiliser le compte PostgreSQL individuel habituel.
2. Choisir **Outils → Préparer le hors ligne**. Cocher plusieurs systèmes, aménagements, cours d’eau, sites, digues ou composantes AH. Les parents nécessaires à la consultation et les descendants de gestion sont inclus. Un cours d’eau descriptif ne donne aucun droit de descente vers les digues.
3. Choisir le nombre maximal de photos récentes par album. **Estimer** indique les nombres de fiches et d’originaux, les volumes, la part déjà téléchargée et, si disponible, l’espace libre estimé. **Télécharger** active le nouveau périmètre une fois complet. Une sélection nouvelle remplace la précédente. Attendre la confirmation et vérifier la dernière actualisation.
4. Préparer séparément les fonds nécessaires dans Outils. Essayer de rouvrir Carte sans réseau avant la visite. Le service worker fournit le shell. Les données métier et les tuiles ont chacun leur stockage et leur cycle propres.

## Pendant la visite

Pour une collecte, sélectionnez **Collecte terrain** dans **Saisie**, même si la connexion est bonne. La transmission différée reprend le contexte de la saisie. Elle ne vaut pas validation. Les associations de prestations, la revalidation d’un tracé subdivisé et le retrait complet d’un découpage nécessitent une connexion. Le reclassement se fait uniquement au bureau connecté. Ne changez pas de famille pour forcer le rejeu d’une opération en conflit.

Carte bascule sur les données locales en cas de perte du réseau ou d’indisponibilité du serveur. L’indicateur de connexion et le panneau montrent l’état des intentions. Les formulaires, la recherche de désignations et les liens de gestion restent dans Carte. Les listes locales se limitent au périmètre chargé. Les filtres communaux, les outils serveur, les rapports et la consultation dans Base nécessitent une connexion. La localisation métrique utilise le tracé préparé dans le SCR de l’instance. Les coordonnées échangées par Carte sont en longitude et latitude.

Attendre **Brouillon conservé** avant de fermer une fiche en cours de saisie. Seule l’action **Enregistrer** demande la transmission. Un enregistrement local peut rester en attente, même si le réseau était disponible au moment du clic. Vérifier le nombre de modifications en attente et les éventuels refus avant de quitter la visite. Les brouillons et les originaux des nouvelles prises de vue sont indépendants du téléchargement des fichiers historiques. L’arrière-plan ne déclenche aucun verrouillage ni déconnexion. Une fermeture forcée peut interrompre une transaction encore en cours. En cas de quota insuffisant, garder la fenêtre et les originaux, libérer de l’espace en dehors des données privées de l’application et réessayer.

## Protection de l’appareil et anciens dossiers

Les données de visite, photos et brouillons sont dans IndexedDB, accessibles à toute personne disposant du profil navigateur. Utiliser un profil personnel sur un appareil protégé par le verrouillage du système, conformément aux règles de l’organisation. Le navigateur peut supprimer ses données locales sous pression de stockage. Ne jamais effacer les données du site avant rapprochement. Aucun mot de passe PostgreSQL n’est enregistré dans la projection. Une révocation à distance ne peut effacer une copie déconnectée. La déconnexion volontaire retire la reprise automatique locale sans effacer les intentions.

Carte utilise les espaces de stockage GEMAPI de l’origine et du contexte courant. Les anciennes clés et bases Digues-App restent sur l’appareil, sans lecture ni transfert automatique. Un cache cartographique de schéma incompatible reste fermé. Un relevé GPS incompatible ou un brouillon photo sans champ de date reste à rapprocher dans son profil d’origine. Conserver ce profil et ses fichiers. Une date de prise de vue explicitement vide reste inconnue à la réouverture.

Si un ancien dossier GEMAPI chiffré est détecté, ouvrir **Récupérer un ancien dossier chiffré** dans le panneau. Le code historique permet de récupérer un fichier JSON et les originaux. Les téléchargements déchiffrés sont privés. Pour les intentions compatibles, préparer le périmètre sous le compte d’origine et sélectionner **Récupérer les saisies compatibles**. Les UUID d’opération et les dépendances sont conservés. Une identité, génération, version ou projection différente impose un rapprochement manuel. Le dossier source reste en place.

## Configuration de l’instance

Après remplacement de l’application sur la même origine, ouvrir Carte ou Base avec le profil de navigateur habituel. Le navigateur découvre la génération courante à l’ouverture, au retour du réseau et au premier plan. La notification **Mettre à jour** propose l’activation après préparation du shell complet. Enregistrer les saisies en cours avant de l’accepter, puis se reconnecter si le redémarrage a invalidé la session. Le serveur revalide les ressources sans version et refuse de fournir des octets d’une génération nouvelle sous l’identifiant d’une ancienne. L’activation remplace les anciens caches du shell et garde les paquets de fonds, les dossiers chiffrés, les intentions et les originaux. Les contrôles d’identité et de génération continuent à s’appliquer lors de la reconnexion et du replay.

| Paramètre privé de déploiement | Règle d’exploitation |
|---|---|
| `FIELD_INSTANCE_ID` | UUID distinct par déploiement, stable pour l’instance de travail. Créer hors du code, par exemple avec `uuidgen`. |
| `FIELD_DATA_EPOCH` | Second UUID. Le renouveler **avant de rouvrir le service** après restauration, duplication, changement de destination SQL, ou risque de réattribution d’OID de rôle. Conserver sa valeur pendant les redémarrages ordinaires. |

L’absence de ces paramètres bloque la préparation, le replay et les écritures photo en ligne qui utilisent les mêmes reçus. Les installateurs de démonstration et de production configurent ces deux UUID. Le serveur relit le modèle effectif et les OID de base, de schéma et du rôle correspondant à `session_user`. Une suppression et recréation du même login produit une autre identité. Un renommage du rôle conserve son identité. Une restauration peut rétablir les mêmes OID et les mêmes lignes. Seule la rotation opérationnelle de génération permet alors de distinguer la nouvelle base. Une rotation verrouille le rapprochement en ligne des anciens dossiers et conserve les originaux sur l’appareil. Identifier les intentions en attente avec leur propriétaire avant tout arbitrage. Le changement d’URL de l’application change aussi l’origine du stockage navigateur.

## Retour du réseau

Avec Carte ouverte, le retour du réseau entraîne une vérification de session. Se reconnecter si demandé. Les intentions reprennent automatiquement sous le même propriétaire après vérification de l’instance, de la génération, du modèle, du SCR et des droits PostgreSQL. **Synchroniser maintenant** permet une nouvelle tentative manuelle. Aucune exécution en arrière-plan n’est garantie. Un brouillon attend toujours **Enregistrer**.

Chaque intention métier 908 reçoit un UUID d’opération. Le parcours de collecte inscrit son contexte à la constitution de l’intention, avant tout envoi. Conserver cette valeur au rejeu avec les preuves initiales. Le réseau, le GPS et la synchronisation ne déterminent aucune validation. Une ancienne famille devenue absente ne permet aucune redirection vers une fiche de même UUID. Conserver l’intention et ses originaux pour rapprochement. Le reçu PostgreSQL associe le dossier du propriétaire, cet UUID, la ressource, l’identité métier, la révision attendue et le contenu de la requête. Le serveur inscrit le résultat dans la même transaction que l’écriture. Une reprise avec la même intention peut retrouver cette réponse après une coupure. Une réutilisation de l’UUID d’opération avec une intention différente entraîne un refus.

La transaction sérialisable relit les révisions transmises pour les parents et référentiels. L’empreinte d’une ligne inclut ses valeurs et la version de ligne PostgreSQL (`xmin`). Une modification concurrente du rattachement, du référentiel ou de la fiche peut ainsi produire un conflit, même pour une fiche dont les attributs ont repris leur valeur initiale. En cas d’annulation PostgreSQL pour défaut de sérialisation (`40001`), le serveur peut reprendre la transaction métier deux fois. Chaque tentative répète les vérifications d’identité, de droits et de révision.

| État du panneau | Interprétation et suite |
|---|---|
| En attente | Aucune émission revendiquée. Les dépendances attendent les confirmations des opérations précédentes. |
| Émission à vérifier / Résultat à vérifier | La réponse manque. **Synchroniser** peut représenter une mutation métier du modèle courant avec son identifiant et son contenu d’origine. Cela inclut les publications et retraits de photographies. Conserver l’original et l’intention jusqu’à confirmation ou rapprochement. |
| Refusée | Le serveur ou le contrôle de capacité a refusé la requête. Le contenu est préservé. Pour un refus d’accès, **Synchroniser maintenant** après réauthentification ou rétablissement des concessions. Pour une modification concurrente, comparer la fiche serveur et la saisie locale. |
| Confirmée | Une réponse de la même session identifie l’objet et sa nouvelle révision. Les intentions dépendantes peuvent utiliser cette confirmation. Les originaux locaux restent conservés. |

Le verrou Web Locks et l’écriture IndexedDB de la revendication précèdent l’émission. Les mutations métier disposent de reçus persistants. La publication d’un original photographique et son association SQL se déroulent en deux étapes. Si leur résultat reste incertain, conserver l’intention et l’original pour rapprochement. Les autres opérations indépendantes peuvent progresser. Le formulaire local enregistre ensemble les intentions du parent, des fiches de son album et les originaux dans IndexedDB. Le replay respecte les dépendances entre création, modification et publication de chaque photographie. Un retrait de fiche utilise sa révision et son propre reçu. Détacher seulement le fichier d’une fiche reste une opération en ligne. Aucun retrait ne supprime le fichier serveur.

## Actualisation entre agents

Chaque instruction d’écriture qui touche des lignes incrémente le compteur de sa famille dans `web_revisions`. Le commit rend cette valeur visible et émet un NOTIFY sans contenu métier. Une transaction annulée laisse l’ancien compteur. FastAPI emprunte brièvement une connexion individuelle déjà ouverte pour écouter le canal du schéma. Ce signal réveille les flux SSE des navigateurs. Chaque flux relit le vecteur dans une transaction authentifiée avec les droits de son utilisateur. Les compteurs sont aussi relus à la reprise du réseau et au premier plan. Une veille de vingt secondes assure le rattrapage si le signal est perdu.

À l’ouverture, le navigateur attend le premier vecteur avant ses lectures et conserve les deltas reçus pendant leur chargement. Si le proxy retarde l’ouverture du flux de plus de trois secondes, la vue démarre et réconcilie ses familles au premier vecteur reçu. Le canal BroadcastChannel existant continue de transporter les interactions entre onglets du même contexte. Une fiche ouverte en édition conserve ses valeurs. Le lien de relecture ouvre l’état enregistré dans un autre onglet et la validation contrôle toujours la révision.

`web_revisions`, `web_recus` et la table de sérialisation des tracés sont créées par le constructeur et sauvegardées avec le schéma. Les compteurs occupent une ligne par famille. Les reçus appartiennent au rôle individuel et à l’identité de dossier. Leur conservation est permanente dans cette version afin de permettre les reprises différées. Une restauration opérationnelle exige une nouvelle génération de données. Le retrait des photographies et des fichiers stockés nécessite un rapprochement entre PostgreSQL et le volume médias.


## Préparation groupée REC-12

La projection utilise le magasin gemapi-field-projection-905 sur l’origine courante, partitionné par empreinte de propriétaire. Un pointeur actif désigne une génération complète de fiches, références et photos historiques. Les intentions, leurs captures et les brouillons restent séparés de cette génération. Le journal local superpose les changements non confirmés à la lecture serveur. Le mode géométrique de la prestation et le dessin propre sont distincts de la forme effective préparée. Les dessins hérités mis en cache servent à consulter et ne sont pas envoyés comme dessins propres. Un Web Lock sérialise les reprises entre onglets.

Le flux SSE déclenche une comparaison des marques de chaque famille dans le périmètre. Une marque agrège les couples UUID et xmin triés. Les variations extérieures à la sélection n’invalident pas les pages métier. Une nouvelle marque déclenche la lecture de l’inventaire et des seules fiches dont la révision diffère. Les sorties de périmètre disparaissent à l’activation. Les droits, les changements de référentiels et la filiation restent contrôlés. La dernière génération complète demeure consultable si une mise à jour est interrompue.

Le POST authentifié `/api/terrain/perimetre` reçoit le tableau `choix` de couples `famille` et `id`. Le serveur déduit le périmètre de la filiation de gestion, ajoute ses ancêtres utiles et retourne les effectifs par famille et l’empreinte de préparation. Les pages suivantes désignent une `famille`, la même sélection et l’`empreinte`. Le champ `suite` de la page devient `apres` dans la requête suivante. Une différence de droits, de contexte terrain ou de révisions déclenche un HTTP 409. Le consommateur doit alors conserver la projection complète précédente. Il valide les effectifs attendus et attend la dernière page avant d’activer une nouvelle projection.

Le mode `revisions_seules` fournit les identités et révisions par famille. Le paramètre `objets` limite une page aux UUID demandés et présents dans le périmètre. Un sélecteur de formulaire peut être lu avec `famille`, `champ` et `offset` sous la même empreinte. Les références et les métadonnées des photographies transitent séparément des fichiers. Les sources hydrographiques descriptives ne deviennent pas des parents de gestion.


### Prévision des volumes et plafond par album

Le premier appel avec `photos_par_album` prépare un bilan. La valeur zéro conserve toutes les métadonnées et écarte les téléchargements d’originaux historiques. Pour chaque album, l’ordre de sélection est la date métier de prise de vue décroissante, avec repli sur la date d’observation ou de fin de prestation et l’UUID croissant en cas d’égalité. Un fichier indisponible ne consomme pas une place. La taille des données est estimée depuis les colonnes réellement sérialisables, géométries comprises. Les tailles des fichiers proviennent du stockage, avant toute lecture de leurs octets.

Le magasin de projection évalue l’espace disponible selon l’estimation du navigateur. Les chiffres mesurent les données et les fichiers. Le coût interne d’IndexedDB et du transfert HTTP peut différer. Le magasin retrouve les fichiers historiques déjà présents à partir de leur version et de leur taille. Les originaux terrain en attente restent dans leur magasin propre et ne sont pas concernés par le plafond.


La projection 908 conserve la géométrie propre nullable des observations. La localisation héritée est déterminée à partir des parents consultables dans la projection. Une intention de retrait transmet explicitement NULL. Le rejeu vérifie la chronologie et les rattachements auprès du serveur et conserve le brouillon en cas de refus. Les dossiers d’un autre modèle restent récupérables selon les protections de compatibilité des intentions.

Le formulaire initialise les dates métier requises avec la date civile locale du terminal lors de sa création. Le brouillon préserve la proposition ou sa correction explicite, y compris si le terminal franchit minuit. Les intentions contiennent ces valeurs avant transmission. Le rejeu ne recalcule aucune date métier.
