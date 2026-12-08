# GEMAPI-App pour QGIS PostgreSQL 901

Le projet QGIS ouvre le même schéma métier que la webapp avec les identifiants PostgreSQL individuels de l’utilisateur. Le projet fourni dans le dépôt sert à la qualification locale de Montagny. Dans Base → Outils, le téléchargement réunit le projet de l’instance, l’extension et les notices. Son admission nécessite le modèle 901 et un kit dont les empreintes sont vérifiées par la webapp.

## Projet et connexion

Le projet de référence contient 66 couches PostgreSQL, dont des représentations par dimension, et 168 relations. Les styles, formulaires, widgets, identifiants de couche et relations reprennent les acquis du projet SQLite de la livraison `e613acd1110fc520023fd22af1e779c7a15da9bf`. Les couches territoriales et les géométries dérivées des tronçons virtuels utilisent le fournisseur PostgreSQL. Une couche vide conserve sa dimension, son identifiant et son SCR.

Le service libpq est configuré sur le poste SIG. Le QGZ contient son nom. Les paramètres privés d’authentification restent dans libpq ou dans le gestionnaire d’authentification du poste. La commande suivante lit un schéma installé et crée un fichier neuf. Le compte doit avoir accès à PostGIS et au schéma demandé.

```sh
/usr/bin/python3 plugin/tools/projet_qgis.py --generer --service sig_local --schema "Patrimoine SIG" projet.qgz
```

Pour éditer les couches par UUID, configurer le service SIG avec des transactions en lecture seule par défaut. Par exemple, si PostGIS est installé dans le schéma `extensions`, ajouter cette ligne à la section du service dans le fichier privé `pg_service.conf` du poste.

```ini
options=-c search_path=pg_catalog,extensions -c default_transaction_read_only=on
```

Dans QGIS, désactiver les transactions groupées du projet. Les couches sont ouvertes en consultation. L’extension active l’édition des tables autorisées après la vérification du service et des droits individuels. Elle relève les révisions à l’entrée en édition, puis verrouille les seuls UUID concernés pendant l’enregistrement. En cas de conflit, reprendre les valeurs du tampon après relecture de la fiche. Une sauvegarde du projet conserve la consultation par défaut à sa prochaine ouverture.

Quand le projet est ouvert, l’extension vérifie toutes les quatre secondes les compteurs de modification du schéma avec le compte individuel. Elle recharge les couches et les vues concernées. En cours d’édition, elle conserve le tampon et signale le changement extérieur. Un enregistrement avec une révision périmée demande une relecture.

La génération hors connexion utilise un SCR et un schéma PostGIS explicitement renseignés. Les emprises de Montagny sont réservées au projet de la démonstration.

```sh
/usr/bin/python3 plugin/tools/projet_qgis.py --generer --service sig_local --schema "Patrimoine SIG" \
  --schema-postgis postgis --srid 3946 projet-neuf.qgz
```

## Photographies de l’instance

Configurer `GEMAPI_WEB_ORIGIN=https://hote[:port]` dans l’environnement de QGIS. Pour une autorité de certification interne, le magasin de confiance utilisé par Python peut être indiqué avec `SSL_CERT_FILE`. L’origine provient de la configuration du poste. La session HTTPS est ouverte avec le compte PostgreSQL individuel. Le client et la webapp vérifient que leurs connexions concernent la même instance, le même schéma et le même compte. L’action **Voir la photographie** de la couche Photos des observations charge un aperçu à la demande. Les rapports peuvent intégrer les photographies accessibles sous ces droits.

## Extension et contrôles locaux

L’identifiant Python est `gemapi_app`. L’icône reprend `branding/logo-seul.png`. La construction vérifie les imports, les licences et la correspondance des entrées du ZIP avec les sources. Le module de contrôle de conformité commun est inclus à la construction. Le paquet local sert aux essais avec un profil vierge. L’activation de la distribution exige la recette croisée du projet et de l’extension, notamment les écritures concurrentes et l’accès authentifié aux médias.

```sh
python3 plugin/tools/build_plugin.py
QT_QPA_PLATFORM=offscreen .venv/bin/python -m pytest -q plugin/tests/test_project_provider_901.py
```

Le moteur PDF utilise Qt et les ressources du poste. Le logo fictif des rapports figure dans `gemapi_app/assets/logo_institutionnel.webp`. L’assistant et la voix utilisent leurs paramètres privés de poste. La recette complète de ces fonctions est suivie dans le rapport local de convergence. Les vérifications de coexistence requièrent un paquet SQLite doté de son identifiant distinct.

## Licences

Le ZIP contient la notice GPL-2.0-or-later et le texte de la GPL version 2. Les bibliothèques QGIS et les composants web conservent leurs licences respectives. [Notice du plugin](gemapi_app/LICENSE) · [Texte de la GPL](gemapi_app/COPYING)
