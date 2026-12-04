# DEPLOY-PRODUCTION-01 — Installer une production et remettre les accès

PostgreSQL authentifie la personne avec le même login et le même mot de passe dans la webapp et QGIS. Chaque session web dispose de sa connexion SCRAM. Les groupes **Consultation**, **Prestations** et **Patrimoine** sont les trois profils `NOLOGIN` du modèle. Chaque login reçoit directement un seul profil et hérite des droits des profils inférieurs. La colonne `modifie_par` conserve le `session_user`. [Rôles métier](../model/roles.md) · [Sessions web et terrain](GEMAPI-AUTH.md)

## Choisir le mode et les responsabilités

| | Démonstration | Production |
|---|---|---|
| Installation | Lancer explicitement `scripts/install-demo.sh`. Le pilote réserve la base, charge le jeu fictif et crée le login public prérempli de profil Patrimoine. | Préparer la cible DBA puis lancer `scripts/install_production.py`. Le modèle reçoit ses référentiels. Les comptes individuels sont créés à la demande. |
| Cluster | **Cluster dédié obligatoire pour la démo publique.** Le pilote contrôle les bases, les rôles, la base de maintenance et l'écoute locale avant mise en service. | Cluster dédié ou institutionnel partagé. Dans une base partagée, réserver un schéma et des groupes propres à l'instance et qualifier les accès des utilisateurs tiers. |
| Distribution QGIS | Le téléchargement actuel contient le projet à service `gemapi_demo` et le plugin. Le service libpq individuel de démonstration reste un fichier privé remis séparément. | Le projet et le ZIP du plugin sont réunis dans un ZIP unique dans **Base → Outils**. Le projet utilise un alias de service propre à l'instance. Les identifiants sont fournis sur le poste. |

Le DBA prépare l'extension et les accès de cluster. Le rôle propriétaire du schéma est `NOLOGIN`. L'installateur prend temporairement ce rôle pour créer les objets. L'administration des comptes s'exécute avec une identité technique habilitée, de préférence par le DBA sur un cluster institutionnel. **Une même personne peut exercer plusieurs responsabilités.** La webapp et les postes métier utilisent exclusivement les identités individuelles. Les commandes ne distribuent pas `CREATEROLE`. Une délégation existante doit tenir compte des options `ADMIN`, `INHERIT` et `SET` de PostgreSQL 16 et du droit de terminaison des sessions. [Attributs de rôle](https://www.postgresql.org/docs/16/role-attributes.html)

## Préparer la cible

Utiliser le clone de la révision à déployer, PostgreSQL et libpq 16+, PostGIS 3.3+, Python 3.11+ avec psycopg 3. La préparation du ZIP sur le poste SIG utilise également PyQGIS. Le compte du processus de maintenance se règle par `PGUSER`. Pour sa propre authentification, utiliser un socket privé administré ou TCP avec certificat vérifié, SCRAM et `PGPASSFILE` privé. Fournir la CA par `PGSSLROOTCERT` le cas échéant.

Créer une fiche TOML privée hors dépôt. Les valeurs suivantes illustrent un schéma `gemapi` en Lambert-93. Attribuer à chaque installation un UUID neuf, conservé dans la fiche et dans la configuration web.

```toml
mode = "production"
instance = "916ffab8-a423-4a80-9517-4f08437ca8ed"
host = "pg.collectivite.example"
port = 5432
database = "territoire"
schema = "gemapi"
owner = "sig_proprietaire"
groups = ["sig_lecture", "sig_prestations", "sig_patrimoine"]
srid = 2154
# Si le trajet depuis le conteneur diffère du trajet de maintenance :
# web_host = "/run/postgresql"
# web_port = 5432
```

Le DBA vérifie que les noms choisis sont libres et réservés à l'instance. Sur la base désignée, il installe PostGIS dans le schéma de son choix et prépare le schéma métier vide. Exemple à adapter pour une **nouvelle** cible avec PostGIS dans `extensions` :

```sql
CREATE ROLE sig_proprietaire NOLOGIN;
COMMENT ON ROLE sig_proprietaire IS 'gemapi:production:916ffab8-a423-4a80-9517-4f08437ca8ed';
CREATE SCHEMA gemapi AUTHORIZATION sig_proprietaire;
CREATE ROLE sig_lecture NOLOGIN;
CREATE ROLE sig_prestations NOLOGIN;
CREATE ROLE sig_patrimoine NOLOGIN;
GRANT sig_lecture TO sig_prestations;
GRANT sig_prestations TO sig_patrimoine;
GRANT USAGE ON SCHEMA extensions TO sig_proprietaire, sig_lecture;
GRANT CONNECT ON DATABASE territoire TO sig_lecture;
```

Réserver `CREATE` sur les schémas métier et PostGIS à leurs propriétaires de confiance. Permettre à l'installateur de prendre le rôle propriétaire par `SET ROLE`. Le compte qui exerce `check`, `start` ou `qgis` a besoin de `USAGE` sur le schéma PostGIS pour lire le SCR. Tenir le propriétaire distinct de la propriété de la base et des trois profils. Pour une base dédiée, retirer le `CONNECT` de `PUBLIC`. Pour une base institutionnelle, inventorier d'abord les accès existants et réaccorder explicitement les accès nécessaires à ses autres utilisateurs. Examiner les rôles tiers, les concessions directes et transitives, les ACL par défaut, les routines et tables des autres schémas. Le HBA protège l'entrée dans la base entière. Le cloisonnement entre schémas relève de leurs ACL.

Placer le bloc HBA propre à la cible avant les règles générales. L'exemple autorise deux origines fictives, l'application et le réseau des postes SIG. Adapter les sources, y compris IPv6 si nécessaire. Pour un trajet local autorisé, ajouter avant les refus une règle `local territoire +sig_lecture scram-sha-256`. Une règle nominative de maintenance peut précéder le bloc. Recharger et tester les nouvelles connexions. Les opérations `install`, `check`, `start`, `create`, `profile` et `rotate` demandent au compte de contrôle la lecture de la vue `pg_hba_file_rules`, l’exécution de `pg_hba_file_rules()` et de `pg_stat_file(text)` pour vérifier les dates des fichiers. Ces droits techniques sont à réserver au poste de maintenance. Un service managé qui masque ces informations demande une qualification spécifique avec son DBA.

```text
hostssl territoire +sig_lecture 192.0.2.10/32 scram-sha-256
hostssl territoire +sig_lecture 198.51.100.0/28 scram-sha-256
host    all        +sig_lecture all reject
local   all        +sig_lecture reject
```

## Installer et démarrer

Depuis la racine du clone, avec la fiche approuvée :

```sh
python3 scripts/install_production.py --target /srv/gemapi/cible.toml install
python3 scripts/install_production.py --target /srv/gemapi/cible.toml check
python3 scripts/install_production.py --target /srv/gemapi/cible.toml qgis /srv/gemapi/distribution
```

L'installation applique le DDL et les permissions du modèle v0.8.0 dans la même transaction sous le propriétaire prévu. Elle refuse un schéma occupé. Pour reprendre après une interruption, utiliser `check` pour savoir si l'installation a été validée. La commande `qgis` génère à partir des sources génériques le projet du SCR vérifié et le ZIP versionné du plugin. Elle affiche l'alias de service et l'empreinte du ZIP final. Publier le répertoire en lecture seule, accessible à l'UID 10001 de l'image. Le schéma `gemapi` est la cible QGIS qualifiée. Les autres noms de schéma requièrent une recette SIG distincte.

Préparer un fichier Compose privé, hors dépôt, spécifique à cette installation. Y régler `AUTH_DEPLOYMENT=production`, `AUTH_DEMO_PREFILL=0`, `AUTH_DEMO_LOGIN=`, `AUTH_DEMO_PASSWORD=`, l'origine HTTPS publique, `DATABASE_SCHEMA`, `AUTH_READER_GROUP`, `FIELD_INSTANCE_ID` et un `FIELD_DATA_EPOCH` neuf. `DATABASE_URL` contient uniquement la destination du backend et les paramètres TLS (par exemple `host=pg.collectivite.example port=5432 dbname=territoire sslmode=verify-full sslrootcert=/run/certs/ca.pem`). Renseigner `GEMAPI_QGIS_DIRECTORY` avec le répertoire publié et `GEMAPI_QGIS_SHA256` avec l'empreinte affichée. Dans les surcharges privées, monter la CA ou le socket autorisé en lecture seule et configurer le proxy HTTPS de la DSI. Pour le développement local HTTP, employer une origine de boucle locale.

Fixer `GEMAPI_APP_IMAGE` et `GEMAPI_BASEMAP_IMAGE` aux digests qualifiés déjà présents sur l'hôte. Démarrer avec le même fichier et les mêmes surcharges lors d'une reprise. Le pilote contrôle le modèle Compose résolu, la cible SQL et le ZIP avant de lancer les services sous un nom de projet propre à l'instance.

```sh
python3 scripts/install_production.py --target /srv/gemapi/cible.toml start \
  --env-file /srv/gemapi/production.env --override docker/compose.ghcr.yaml \
  --override /srv/gemapi/reseau.yaml
```

Une session web occupe une connexion. Le plafond web est le minimum de `AUTH_MAX_SESSIONS` et de `AUTH_CONNECTION_BUDGET − AUTH_TECHNICAL_RESERVE`. Régler aussi `AUTH_PER_ACCOUNT`, `AUTH_MAX_HANDSHAKES`, le `CONNECTION LIMIT` individuel partagé entre web et QGIS, le plafond de la base et `max_connections`. Mesurer le pic de connexions parallèles du projet QGIS sur les postes et conserver une réserve pour les autres usages et le DBA.

## Administrer et remettre un compte

```sh
python3 scripts/production_accounts.py --target /srv/gemapi/cible.toml list
python3 scripts/production_accounts.py --target /srv/gemapi/cible.toml create agent_sig --profile consultation --limit 8
python3 scripts/production_accounts.py --target /srv/gemapi/cible.toml profile agent_sig --previous consultation --profile prestations
python3 scripts/production_accounts.py --target /srv/gemapi/cible.toml rotate agent_sig
python3 scripts/production_accounts.py --target /srv/gemapi/cible.toml revoke agent_sig
```

Le profil et le budget de l'exemple sont à adapter. `create` refuse tout homonyme et crée le login, sa marque d'instance et son appartenance dans une transaction. `profile` compare le profil attendu et effectue le remplacement atomiquement. Une rétrogradation ferme les sessions pour appliquer le nouveau profil dans les deux clients. `rotate` conserve le login et le profil. Le nouveau mot de passe vaut pour les prochaines connexions. Lors de la création ou du renouvellement, `--valid-until` accepte une échéance ISO 8601 avec fuseau. Un renouvellement sans cette option conserve l’échéance existante. `revoke` valide d'abord `NOLOGIN`, le retrait du profil et l'effacement du vérificateur. Il termine ensuite les sessions du login par OID dans le cluster. Une nouvelle exécution termine une coupure interrompue. Le login désactivé reste réservé pour la traçabilité.

Vérifier l'identité de la personne et la demande de profil. Communiquer l'URL, le login, l'alias QGIS, l'hôte et les paramètres TLS par le canal ordinaire. Remettre le secret à cette seule personne via un canal approuvé par l'organisme : saisie privée sur le poste de maintenance, remise en personne ou transfert individuel chiffré et authentifié. Un coffre avec retrait unique et expiration convient si l'organisme en dispose. Le CLI accepte une saisie masquée avec confirmation ou une ligne sur un tube privé avec `--password-stdin`. Éviter arguments shell, `echo`, variables Compose, captures et pièces jointes génériques. Sur le poste QGIS, configurer le service libpq sous l'alias affiché, avec TLS vérifié en TCP. Saisir le mot de passe à la connexion ou utiliser le stockage privé approuvé du poste.

Consigner demande, opérateur, profil, date et confirmation de remise. Séparer durée du lien de remise et validité SQL. Après erreur de destinataire, compromission ou remise incertaine, révoquer ou couper les sessions et organiser une nouvelle remise vérifiée. Le DBA peut procéder au renouvellement personnel via la saisie masquée de psql. Les connexions déjà ouvertes survivent à une simple rotation. Un dossier terrain chiffré déjà préparé peut rester consultable localement ; le replay exige une identité et des droits SQL courants.

Le CLI transmet à PostgreSQL uniquement un vérificateur SCRAM et contrôle les réglages de journalisation de sa session. Le DBA vérifie les extensions d'audit, proxys SQL, collecteurs, journaux d'erreur et traces APM réellement déployés. L'émission peut nécessiter `SET` sur `log_min_error_statement` pour la session d'administration. Préserver les traces opératoires expurgées. Les logs HTTP doivent exclure les corps d'authentification.

## Restauration et recette avant ouverture

Maintenir **web et accès SQL direct fermés** pendant la restauration. Restaurer conjointement base et médias et attribuer une nouvelle génération terrain. Conserver hors sauvegarde de la base la fiche d'instance et les habilitations nominatives approuvées. Examiner les rôles et commentaires de cluster restaurés séparément. Ne jamais importer les rôles globaux de la démonstration en production. `check` vérifie le marqueur du propriétaire et du schéma, les trois profils, la provenance des logins et l'empreinte des propriétaires et concessions des objets du modèle. Rapprocher `list` des habilitations actuelles, y compris les révocations postérieures à la sauvegarde. Réparer les écarts avant de rétablir les accès. Un changement de nom ou la suppression du préremplissage ne constitue pas un contrôle de provenance.

Rejouer les trois profils depuis le backend et QGIS, une lecture et une écriture dans un schéma voisin, les refus HBA vers une base tierce, la saturation d'un login et la révocation avec les deux clients ouverts. Vérifier le refus d'un login de démo en saisie manuelle et en SQL direct. Contrôler le refus de replay après révocation ou changement de génération, et conserver les résultats ambigus. Vérifier les fichiers admissibles au build, les archives imbriquées, les couches de l'image et les journaux avec des secrets synthétiques. La recette locale reproductible figure dans [test_production_deploy.py](../tests/model/test_production_deploy.py).

Pour reproduire la qualification locale depuis le dépôt, exécuter `python3 tests/model/test_production_deploy.py` dans l’environnement Python de l’application avec PyQGIS, PostgreSQL, PostGIS et OpenSSL présents. Pour inclure le démarrage Compose et le téléchargement Chromium, fournir les deux références **locales** `PRODUCTION_TEST_APP_IMAGE` et `PRODUCTION_TEST_BASEMAP_IMAGE` et installer les dépendances Playwright du dépôt. Le scénario crée son cluster, ses identités synthétiques et son projet Compose jetables.

Pour contrôler l’image, placer une sentinelle synthétique dans des fichiers personnels exclus d’un contexte de build jetable avant la construction, puis exécuter `python3 tests/model/qualify_production_image.py IMAGE FICHIER_SENTINELLE`. Conserver les ID des images, les résultats et les limites dans le rapport local. Une version antérieure dépourvue des marques de production demande une qualification DBA avant bascule : l’installateur refuse d’adopter un schéma occupé ou un login inconnu.

## Future démonstration QGIS publique préconfigurée

Le futur projet QGIS public devra ouvrir directement la base fictive du cluster dédié avec des paramètres de connexion préconfigurés. Seuls les paramètres de ce service et, après validation explicite, les identifiants destinés à être publics pourront être distribués. La décision sur le profil et les plafonds de ce compte appartient à la recette de sécurité : une connexion QGIS directe contourne les plafonds HTTP. Qualifier TLS/SCRAM, HBA, isolation, concurrence, saturation, révocation, accès aux médias fictifs et remise à zéro. L'alias personnel de production et les services libpq individuels restent hors du ZIP public. L'ouverture de PostgreSQL sur le VPS exige une validation distincte de cette recette. Le parcours actuel conserve son socket ou le tunnel privé documenté. [Distribution de démonstration](GEMAPI-DISTRIBUTION.md)
