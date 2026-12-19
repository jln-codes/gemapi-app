# Profils PostgreSQL GEMAPI 907

Chaque utilisateur possède un compte individuel LOGIN. Les groupes NOLOGIN se transmettent leurs droits dans l’ordre Consultation, Prestations, Patrimoine. Le DBA prépare ces appartenances, le droit CONNECT et l’USAGE du schéma PostGIS. Le propriétaire applique les droits du schéma applicatif en utilisant les noms configurés. PostgreSQL exerce le même contrôle pour une connexion web et une connexion QGIS.

| Objet | Consultation | Prestations | Patrimoine |
|---|---|---|---|
| 49 tables métier, territoriales ou de référence et quatre vues | Lecture | Lecture | Lecture |
| Prestations et prestations_objets | Lecture | Création, modification, suppression | Création, modification, suppression |
| Systèmes, digues, AH et leurs composants, cours d’eau, sites, parties physiques, structures, ouvrages, instruments, réseaux et équipements, cheminements, végétation | Lecture | Lecture | Création, modification, suppression |
| Désordres, observations, tronçons virtuels, communes | Lecture | Lecture | Création, modification, suppression |
| Photos rattachées à une prestation | Lecture | Création, modification, suppression | Création, modification, suppression |
| Photos rattachées à une observation | Lecture | Lecture | Création, modification, suppression |
| Contour administratif et bassin hydrographique | Lecture | Lecture | Création, modification |
| Techniciens, prestataires et référentiels | Lecture | Lecture | Lecture |

Les trois profils peuvent lire l’ensemble des fiches de photographie. Les politiques de ligne de PostgreSQL sur `photos` conditionnent chaque écriture à l’ACL effective de la table `photos` et de la table du parent pour l’opération demandée. La fonction `photo_parent_editable(parent_prestation boolean, operation text)` utilise les privilèges du rôle effectif. Elle accepte les opérations `INSERT`, `UPDATE` et `DELETE`. Elle sert aux politiques et à l’API. Une modification de parent contrôle les droits sur l’ancien et sur le nouveau rattachement. Une révocation s’applique aux opérations suivantes dans une session existante. Les comptes métier doivent rester non propriétaires et dépourvus de BYPASSRLS. La restauration des fixtures utilise le propriétaire sur la seule base de démonstration identifiée.

Seul le groupe Patrimoine reçoit les commandes de revalidation de tracé et de reclassement. Les trois tables techniques privées du modèle sont inaccessibles aux profils métier.

Le propriétaire réserve le DDL, TRUNCATE, l’administration des référentiels et la restauration des fixtures. Les comptes habilités à écrire les prestations peuvent capturer une géométrie sur une cible lisible. Le trigger vérifie l’égalité exacte et verrouille cette cible avec les droits du propriétaire. La fonction de trigger et les fonctions de verrouillage des tronçons évoluent dans le chemin de recherche contrôlé à l’installation. Le droit EXECUTE public en est révoqué.

Le compte authentifié `session_user` détermine l’auteur, y compris si un utilisateur choisit un rôle hérité pendant la session. Le technicien indiqué sur la prestation désigne le responsable métier. L’attribution des auteurs et des dates vaut pour les écritures PostgreSQL directes. Les tables techniques de synchronisation reçoivent leurs propres droits. [Installation](README.md) · [Permissions métier](roles.sql) · [Permissions techniques](web_sync_roles.sql)
