# Suivi des extensions QGIS

## Identification des deux éditions dans le gestionnaire d’extensions

Le ZIP de gemapi-app contient l’extension PostgreSQL/PostGIS 0.8.8. Celui de gemapi-qgis contient l’extension SQLite/SpatiaLite 0.8.11. Les deux portent le nom affiché GEMAPI-App et s’installent sous le même identifiant Python `gemapi_app`. Un profil QGIS possède un seul emplacement pour cet identifiant. Examiner comment rendre l’édition et le fournisseur plus faciles à identifier avant installation. Deux profils distincts permettent dès à présent de tester les deux distributions sur le même poste.

L’édition PostgreSQL utilise le service libpq du projet et les droits du compte connecté. L’entrée automatique dans l’explorateur SpatiaLite appartient à l’édition SQLite. [Ouverture du projet et distribution de l’extension PostgreSQL](docs/GEMAPI-DISTRIBUTION.md)
