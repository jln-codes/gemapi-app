# Authentification web PostgreSQL

Une instance dessert une base et un schéma. Chaque session web possède une connexion physique exclusive au nom du login PostgreSQL individuel utilisé dans QGIS. PostgreSQL vérifie le mot de passe et applique ses propres permissions. Les écritures conservent l’auteur SQL natif `session_user`, y compris dans un déclencheur à privilèges élevés. Le registre est en mémoire dans un processus FastAPI. Le modèle PostgreSQL 901 et les trois profils restent ceux du [modèle commun](../model/roles.md).

## Configurer une instance

Définir l’origine publique exacte, sans chemin ni barre oblique finale. Terminer HTTPS sur un proxy de confiance. L’exception HTTP concerne uniquement le développement sur une origine de boucle locale. Le Compose fourni n’expose que le proxy sur cette boucle. L’image lance Uvicorn avec un worker et le cycle de vie ASGI obligatoire. Conserver une seule réplique. Un redémarrage met fin à toutes ses sessions.

| Paramètre | Défaut | Usage |
|---|---|---|
| `AUTH_ORIGIN` | `http://127.0.0.1:8080` | Origine contrôlée pour les POST. Compose adapte le port à `GEMAPI_PORT`. |
| `DATABASE_URL`, `DATABASE_SCHEMA` | destination à fournir, schéma `gemapi` | Hôte ou répertoire du socket, port (5432 par défaut), base explicite, options TLS et schéma privé de l’instance. |
| `AUTH_READER_GROUP` | `milieux_consultation` | Groupe NOLOGIN de consultation du modèle effectivement installé. |
| `AUTH_MAX_SESSIONS`, `AUTH_PER_ACCOUNT` | 20, 3 | Plafonds du registre de cette instance. Une place représente une connexion physique. |
| `AUTH_CONNECTION_BUDGET`, `AUTH_TECHNICAL_RESERVE` | 21, 1 pour les valeurs initiales | Capacité applicative disponible et places réservées aux usages techniques. Le minimum entre le plafond des sessions et le budget diminué de la réserve borne les connexions en ouverture et établies. |
| `AUTH_MAX_HANDSHAKES` | 3 | Nombre maximal d’ouvertures SQL simultanées, incluses dans le budget. |
| `AUTH_IDLE_SECONDS`, `AUTH_ABSOLUTE_SECONDS` | 7200, 43200 | Inactivité et durée absolue, en secondes entières positives. |
| `AUTH_ATTEMPTS_PER_MINUTE`, `AUTH_GLOBAL_ATTEMPTS_PER_MINUTE` | 10, 60 | Tentatives sur une fenêtre de 60 secondes pour la source ou le login, puis pour toute l’instance. |
| `AUTH_DEPLOYMENT`, `AUTH_DEMO_PREFILL` | `production`, `0` | Seule la combinaison `demo` et `1` autorise la distribution du compte public dédié. |
| `AUTH_DEMO_LOGIN`, `AUTH_DEMO_PASSWORD`, `AUTH_DEMO_PER_ACCOUNT` | vides, plafond initial 3 | Identifiants publics fournis à l’exécution et plafond propre à ce compte sur l’instance de démonstration. |

Exemple de destination TCP privée sans identifiants techniques : `host=postgres.exemple.invalid port=5432 dbname=territoire sslmode=verify-full sslrootcert=/run/certs/ca.pem`. Monter le certificat de confiance en lecture seule, lisible par l’UID 10001 de l’image. Sur socket Unix, monter le répertoire privé et configurer par exemple `host=/run/postgresql port=5432 dbname=territoire`. Le navigateur fournit uniquement le login et le mot de passe. Les DSN techniques facultatifs de diagnostic et de lecture restreinte restent exclusivement côté serveur.

Configurer PostgreSQL pour SCRAM-SHA-256 avec vérificateurs SCRAM et HBA adapté au transport. La libpq doit prendre en charge `require_auth` (16 ou ultérieure). En TCP le certificat doit couvrir le nom configuré et remonter à une autorité approuvée. Le client impose `verify-full`, la vérification SCRAM et une seule destination. Utiliser les paramètres explicites. Les redirections par service, options libres ou adresse distincte du nom TLS sont refusées. Un socket Unix demande la protection du répertoire et un HBA SCRAM. Les installations managées doivent offrir les mêmes garanties. Qualifier séparément tout intermédiaire qui termine l’authentification ou réaffecte les connexions. Les modes de pooling par transaction ou instruction et les comptes serveur forcés ne conviennent pas au contrat.

La DSI provisionne les logins et les appartenances. Le contrôle d’admission exige les identités `session_user` et `current_user` attendues, LOGIN et une échéance valide, CONNECT, USAGE sur les deux schémas, les droits de consultation du modèle et l’héritage effectif du groupe de lecture. Il écarte les comptes techniques configurés, les rôles administratifs, les appartenances à des rôles prédéfinis, les options d’administration des appartenances et les propriétaires des objets contrôlés. La connexion initiale vérifie l’empreinte de structure 901 et le SCR de stockage. L’installation, les extensions et les modifications de droits restent des opérations de maintenance explicites.

En production, chaque admission vérifie aussi la correspondance entre `FIELD_INSTANCE_ID`, les marques du rôle propriétaire, du schéma et du login individuel. Une configuration de production portant les paramètres d’un compte de démo est refusée. Le mode démo refuse les marques de production. Les contrôles de restauration, du HBA et des ACL relèvent de la maintenance avant réouverture des clients. [Contrat DEPLOY-PRODUCTION-01](GEMAPI-DEPLOY-PRODUCTION-01.md)

## Cycle de session et contrat HTTP

1. `POST /api/auth/login` reçoit un JSON limité à 8 Kio. Après vérification SQL, le serveur ferme l’éventuelle session présentée et émet un jeton aléatoire de 256 bits. Il stocke son empreinte SHA-256. Sous HTTPS le cookie `__Host-gemapi_session` a les attributs HttpOnly, Secure, SameSite=Strict, Path=/ et une durée limitée par l’échéance absolue. La boucle locale HTTP utilise un nom de cookie distinct.
2. Le navigateur reçoit le login et un identifiant de contexte neuf. Cet identifiant sert à détecter le changement de session. Le jeton porteur reste dans le cookie. `GET /api/auth/me` revalide la connexion et l’admission. Les réponses du service d’authentification portent `Cache-Control: no-store`.
3. Chaque POST exige une origine égale à `AUTH_ORIGIN` et l’en-tête non simple `X-Gemapi-CSRF: 1`. L’activité et la déconnexion exigent aussi le contexte courant. `POST /api/auth/activity` prolonge le délai d’inactivité après validation. Le shell l’envoie sur une interaction de l’utilisateur au plus une fois par 30 secondes avec les valeurs initiales. Pour une échéance courte, l’intervalle est ramené au tiers du délai d’inactivité. Le polling d’identité ne prolonge aucune échéance.
4. Pour une future opération protégée, utiliser `Sessions.transaction` avec le jeton du cookie et le contexte attendu, un contrôle applicatif spécifique et les droits SQL requis. Le verrou de session limite l’attente à 2 secondes. La transaction revalide l’admission, applique un chemin de recherche local protégé et borne les attentes SQL (instruction 15 secondes, verrou 5 secondes). Commit ou rollback précède la libération du verrou. Un état final incertain entraîne fermeture et invalidation.
5. `POST /api/auth/logout` invalide le jeton, ferme la connexion et expire le cookie. Le nettoyage autonome s’exécute au plus toutes les 5 secondes. Les connexions sont fermées à l’arrêt. En cas de partition, le serveur SQL dispose aussi d’un `idle_session_timeout` égal au minimum des échéances configurées, dans la plage du paramètre PostgreSQL. Une transaction inactive est bornée à 15 secondes. La libération observée à distance dépend de la détection réseau et de l’échéance serveur.
6. Une session expirée, une connexion perdue ou un redémarrage exigent un nouveau login. Une saturation refuse la tentative et préserve les autres sessions. HTTP 401 signale des identifiants incorrects ou une session absente, 403 une admission ou une origine refusée, 409 un contexte périmé, 429 la limitation des tentatives et 503 la saturation ou une indisponibilité SQL. Le message distingue ces deux derniers cas sans détail du DSN.

Conserver un budget pour les utilisateurs QGIS, la maintenance DBA, les autres applications et la marge d’exploitation du cluster. La réserve applicative couvre les connexions techniques autorisées à côté du registre. Fixer le budget de production avec la DSI. Configurer les adresses de proxy autorisées par Uvicorn (FORWARDED_ALLOW_IPS) au niveau du déploiement. Le limiteur utilise l’adresse fournie par le serveur HTTP. Si le proxy ne transmet pas une adresse cliente issue d’une chaîne de confiance, plusieurs visiteurs partagent le même quota réseau.

## Permissions, attribution et révocation

Les permissions SQL s’appliquent à chaque requête sous le login individuel. Définir, opération par opération, les objets, colonnes, vues, fonctions et ressources nécessaires ainsi que les contrôles applicatifs. Vérifier les capacités utiles dans la même transaction que l’action. Masquer une commande guide l’utilisateur ; PostgreSQL et le serveur continuent de contrôler l’exécution. Les règles d’intégrité, d’auteur et de version relèvent du modèle commun. Le manifeste 901 laisse 74 des 144 couples HTTP historiques fermés. Une session authentifiée y reçoit HTTP 403. Les mutations contrôlent l’origine, le contexte, les droits effectifs et la concurrence. [Contrat des écritures](GEMAPI-MUTATIONS.md) Les POST de consultation vérifient également l’origine et le marqueur CSRF. Les exports et rapports libèrent la transaction pendant le rendu puis vérifient de nouveau l’admission avant la restitution. Les lectures privées exigent le contexte courant dans une transaction READ ONLY terminée avant l’envoi de la réponse. [Contrats de lecture](GEMAPI-READ-CONTRACTS-PROPOSAL.md)

Un changement de mot de passe affecte les prochains handshakes. Une connexion établie peut continuer jusqu’à déconnexion, expiration ou interruption. NOLOGIN et VALID UNTIL ne terminent pas les backends existants. La webapp relit ces états, les appartenances et les concessions avant l’opération suivante. La perte de l’admission ferme la session. Une opération déjà validée en SQL reste acquise.

Pour une révocation urgente, le DBA habilité retire d’abord le droit d’ouvrir de nouvelles connexions ou l’accès en cause. Depuis la base concernée, il identifie les connexions par leur base, leur login et leur PID. Exemple dans psql, après avoir renseigné la variable `login_cible` avec le compte à révoquer :

```sql
SELECT pid, usename, datname, application_name, state
FROM pg_catalog.pg_stat_activity
WHERE datname = current_database() AND usename = :'login_cible';

SELECT pg_catalog.pg_terminate_backend(pid)
FROM pg_catalog.pg_stat_activity
WHERE datname = current_database() AND usename = :'login_cible'
  AND application_name = 'gemapi-web' AND pid <> pg_catalog.pg_backend_pid();
```

Vérifier la disparition des PID concernés. Pour une révocation de toutes les interfaces, le DBA examine également les connexions QGIS et les autres bases concernées. Le champ application_name sert au diagnostic ; le DBA vérifie la portée du filtre. Le backend web ne reçoit aucun droit de terminaison.

## Secrets, démonstration et PWA

Le mot de passe individuel vit dans le formulaire et dans le traitement de l’ouverture SQL. Le code vide le champ à l’envoi, ne copie pas le mot de passe dans le registre et ne reconnecte jamais automatiquement une session. Python ne garantit pas l’effacement des chaînes. Libpq peut garder les paramètres en mémoire jusqu’à la fermeture physique. Restreindre l’accès à la mémoire, aux dumps et aux diagnostics. Exclure les corps et secrets des journaux du proxy, de l’APM et des captures navigateur. Les réponses d’authentification et les identifiants sont exclus du cache PWA et des stockages applicatifs de l’appareil.

L’instance de démo vérifie son compte public au démarrage quand le préremplissage est activé. Elle contrôle l’admission et la séparation avec les identifiants des DSN techniques. Si la vérification échoue, les champs restent vides. Après correction de la configuration ou de l’accès SQL, redémarrer l’instance de démonstration. La DSI isole ce compte et son réseau de toute production et vérifie les droits transitifs, PUBLIC et les accès aux autres schémas et bases. Chaque visiteur connaît intentionnellement ces identifiants. Les mutations futures sur ce compte auront toutes le même auteur SQL. L’ouverture publique modifiable attend la remise à zéro coordonnée, les quotas médias, la prévention des abus et la politique de conservation.

Carte, Base et la PWA attendent la vérification de la session par `/api/auth/me` avant d’afficher les commandes métier. Une absence de session confirmée ou son expiration affiche le formulaire de connexion et le cartouche. La connexion réussie restitue la vue demandée et ses capacités. Depuis l’accueil, `retour=base` ouvre Base et toute autre destination ouvre Carte.

La commande « Se déconnecter » vérifie les protections des éditeurs avant de fermer la session PostgreSQL. Un seul clic ramène au formulaire après confirmation du serveur. Les onglets relisent l’identité à chaque changement de compte et écartent les réponses obsolètes. Les appels d’authentification restent exclus du cache du service worker.

Lors d’une coupure en session terrain, Carte reste accessible avec les capacités locales et l’icône barrée « Se connecter ». Le retour du réseau déclenche une vérification SQL. Un nouvel onglet hors ligne peut rouvrir un dossier préparé. Le dossier terrain chiffré permet la réouverture locale par code personnel, même après fermeture complète. Toute synchronisation requiert une session PostgreSQL individuelle valide, le même propriétaire, la même génération de données et les droits actuels. Les émissions dont le résultat est incertain restent conservées pour rapprochement. [Contrat terrain](GEMAPI-TERRAIN.md)

La [recette INIT-06B](../audits/GEMAPI-INIT-06B-IMPLEMENTATION.md) couvre le socket Unix et TCP/TLS local entre conteneurs. La recette sur machine physiquement distante est inscrite à DEPLOY-01. L’[étude initiale](GEMAPI-AUTH-PROPOSAL.md) conserve la comparaison des stratégies.


Les requêtes simultanées d’une même session attendent sa connexion individuelle pendant `AUTH_SESSION_WAIT_SECONDS` secondes (8 par défaut). Le serveur renvoie HTTP 503 à l’expiration de cette attente. Le serveur fixe un plafond SQL de 15 secondes par instruction. La session web désactive la compilation JIT des requêtes interactives. Les onglets de consultation reçoivent les révisions des familles par SSE. Une session individuelle déjà ouverte fournit le canal PostgreSQL LISTEN commun au processus.

En [mode frontal externe](GEMAPI-DISTRIBUTION.md#frontal-https-externe), Caddy vérifie l’adresse du pair et le nom du site. Uvicorn accepte les en-têtes de transfert du seul Caddy de l’instance. Les contrôles applicatifs d’origine exacte et CSRF restent obligatoires.
