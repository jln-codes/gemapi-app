# Travaux à instruire

## Compatibilité de l’extension QGIS avec PostgreSQL/PostGIS

L’extension gemapi-qgis utilise désormais une architecture SQLite/SpatiaLite. Le projet QGIS fourni avec gemapi-app utilise PostgreSQL/PostGIS et ne bénéficie donc plus de l’ensemble des fonctionnalités de cette extension.

Un chantier distinct devra déterminer :

- quelles fonctionnalités sont devenues incompatibles ;
- si une architecture commune avec plusieurs fournisseurs de données est pertinente ;
- si une extension spécifique à gemapi-app doit être maintenue ;
- comment préserver les fonctionnalités de saisie, de repérage et de gestion des objets ;
- comment assurer la compatibilité avec les mécanismes d’authentification PostgreSQL de gemapi-app ;
- comment organiser les distributions et les versions.

Le choix d’architecture reste ouvert.
