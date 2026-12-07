# Profils PostgreSQL GEMAPI 901

Chaque utilisateur possède un compte individuel LOGIN. Les groupes NOLOGIN se transmettent leurs droits dans l’ordre Consultation, Prestations, Patrimoine. Le DBA prépare ces appartenances, le droit CONNECT et l’USAGE du schéma PostGIS. Le propriétaire applique les droits du schéma applicatif en utilisant les noms configurés. PostgreSQL exerce le même contrôle pour une connexion web et une connexion QGIS.

| Objet | Consultation | Prestations | Patrimoine |
|---|---|---|---|
| 46 tables métier, territoriales ou de référence et quatre vues | Lecture | Lecture | Lecture |
| Prestations | Lecture | Création, modification, suppression | Création, modification, suppression |
| Systèmes, digues, AH et leurs composants, cours d’eau, sites, parties physiques, structures, ouvrages, instruments, cheminements, végétation | Lecture | Lecture | Création, modification, suppression |
| Désordres, observations, photos de visite, tronçons virtuels, communes | Lecture | Lecture | Création, modification, suppression |
| Contour administratif et bassin hydrographique | Lecture | Lecture | Création, modification |
| Techniciens, prestataires et référentiels | Lecture | Lecture | Lecture |

Le propriétaire réserve le DDL, TRUNCATE, l’administration des référentiels et la restauration des fixtures. Les comptes habilités à écrire les prestations peuvent capturer une géométrie sur une cible lisible. Le trigger vérifie l’égalité exacte et verrouille cette cible avec les droits du propriétaire. La fonction de trigger et les fonctions de verrouillage des tronçons évoluent dans le chemin de recherche contrôlé à l’installation. Le droit EXECUTE public en est révoqué.

Le compte authentifié `session_user` détermine l’auteur, y compris si un utilisateur choisit un rôle hérité pendant la session. Le technicien indiqué sur la prestation désigne le responsable métier. L’attribution des auteurs et des dates vaut pour les écritures PostgreSQL directes. Les tables techniques de synchronisation reçoivent leurs propres droits. [Installation](README.md) · [Permissions métier](roles.sql) · [Permissions techniques](web_sync_roles.sql)
