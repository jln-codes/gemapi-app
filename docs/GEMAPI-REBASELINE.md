# REBASELINE-01 — continuité de la distribution

Le commit racine `235c47bbc6454f492025e1a72453797929d67d9d` reprend exactement l’arbre `ba7d2271aad46323b50cdf378dd26b3430f8b695` de `jln-codes/gemapi-app-legacy`, révision `6a714d268c389b9443109fdb4d4d84e82ac0d33d` (`development`, PLUVIO-03). Les 1 105 chemins, modes et contenus sont identiques. Aucun parent ni ancien tag n’est importé.

`main` reste sur ce commit racine. Les adaptations de CI et de documentation sont réservées à `development`. Toute promotion vers `main`, publication des alias de production ou intervention sur une installation existante exige une validation explicite.

## Versions et images

Les images demeurent `ghcr.io/jln-codes/gemapi-app` et `ghcr.io/jln-codes/gemapi-basemap`. Le modèle reste en version 0.8.0, les paquets Python en 0.1.0 et le plugin QGIS en 0.8.8. La révision OCI correspond au nouveau SHA Git de chaque construction ; elle est distincte de ces versions logicielles.

Les installations existantes conservent leurs kits et leurs digests. `scripts/demo_images.py` vérifie la révision Git, les labels OCI et la paire d’images : ne pas substituer le nouveau clone à un ancien kit ou associer son SHA aux anciennes images. Les anciennes archives et références Git se consultent dans le dépôt legacy, conservé en lecture seule. La commande historique de diagnostic `gemapi.master_model` qui parcourt `git log` ne peut plus retrouver les anciennes révisions depuis le nouveau dépôt.

## Actions et GHCR pendant REBASELINE-01

Cette section décrit la recette historique. La chaîne actuelle utilise `images.yml` sur `main`. Le workflow `rebaseline.yml` reste désactivé. [Procédure actuelle](GEMAPI-DEPLOY.md)

Le workflow historique `images.yml` publie `latest` sur `main` : il doit rester désactivé dans les réglages GitHub du nouveau dépôt pendant REBASELINE-01, y compris après activation de la recette. Le workflow séparé `rebaseline.yml` ne publie que des tags temporaires propres à chaque exécution sur `development`, après qualification de la paire. Aucune release GitHub ni aucun déploiement n’est déclenché par cette recette.

Les deux packages existants doivent accorder **Write** au nouveau dépôt dans **Manage Actions access**. Conserver leurs accès existants et leur visibilité. Le workflow utilise `GITHUB_TOKEN` avec `packages: write` ; aucun secret privé de l’application n’est requis. Les secrets d’exploitation restent dans les configurations privées des installations.

Le rapport local `audits/REBASELINE-01/RAPPORT.md` contient les preuves et les résultats effectivement obtenus. Il n’est pas versionné. La présence de ce document technique ne constitue pas une attestation de réussite de la recette.

## Retour arrière

La rupture d’historique ne modifie aucune base, aucun média et aucun conteneur de production. En cas d’échec de la recette, désactiver son workflow et conserver les installations sur leurs anciennes paires de digests. Les tags de recette peuvent rester publiés ; aucune suppression n’est nécessaire. Utiliser les archives et références du dépôt legacy pour les opérations historiques. Une remise en service ou un changement de dépôt d’exploitation se prépare séparément et requiert validation ; ne pas forcer l’ancien historique dans le nouveau dépôt.
