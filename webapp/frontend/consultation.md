# Consulter le patrimoine dans Base

Statistiques présente les effectifs et les mesures de l’instance. Dans le panneau Patrimoine, utilisez le bouton **Stat.** sur un système d’endiguement, une digue, un aménagement hydraulique ou un site terrestre. Le nom de l’objet indique le périmètre actif. **Revenir à l’ensemble du territoire** rétablit la synthèse globale.

Cliquez sur un effectif pour ouvrir les lignes correspondantes dans Vues. Le périmètre, les exclusions du panneau et le filtre Actifs ou Archivés du compteur restent appliqués. La vue peut ensuite être triée, filtrée et exportée. Chaque ligne correspond à un objet de la famille racine. Une colonne liée peut regrouper plusieurs valeurs.

Cliquez sur une désignation pour ouvrir la fiche. Retour retrouve la ligne du tableau. La commande Carte ouvre la localisation de l’objet ou de ses descendants. Pour un objet sans géométrie, les liens de rattachement donnent accès à ses parents.

Dans **Suivi**, **Observations** présente les observations avec leurs photos. **Carrousel** permet de parcourir les photos de l’objet par date. Le bouton **Fiche** ouvre les caractéristiques d’une photo. Les droits d’édition permettent de la modifier depuis sa fiche individuelle. Les statuts **Validé** et **Validée** figurent dans **Informations techniques**.

Les dates de consultation apparaissent au format jour/mois/année. Les heures affichées suivent le fuseau horaire du navigateur. Les exports structurés conservent les valeurs d’origine.

Dans Patrimoine, les cases définissent le périmètre affiché. Au départ, tous les objets sont inclus. Décochez une branche pour en retirer l’objet et ses descendants. Une case mixte indique une branche partiellement incluse. Une digue présente sous son système et son cours d’eau conserve le même état aux deux endroits.

Carte combine ce périmètre avec les couches activées dans Légende. Base l’applique aux effectifs des Statistiques, aux lignes des Vues et aux exports CSV et GeoPackage. Les interventions et le suivi utilisent leurs rattachements métier, y compris les associations explicites. Un désordre lié à un équipement écarté sort du périmètre avec ses observations et leurs photos. Les ouvrages particuliers et équipements de mesure autonomes restent sélectionnables. La préférence **Synchroniser les sélections patrimoine** permet de partager le périmètre entre les deux interfaces.

La case reste disponible pour un objet sans géométrie. Cliquez sur la désignation pour consulter la fiche, ou sur le bouton de cadrage pour localiser un objet disposant d’une emprise.

Dans Vues, les exports reprennent les filtres, le tri et les colonnes. Cochez des lignes pour limiter l’export à ces objets. Le GeoPackage conserve les lignes sans géométrie dans la table vue_resultats.

Dans Patrimoine, ouvrez la fiche d’un système, d’une digue, d’une partie physique ou d’un aménagement hydraulique avant de demander le catalogue depuis Outils. Les désordres y figurent selon leur rattachement au patrimoine. Leur fiche individuelle propose aussi le téléchargement PDF.

Dans la légende de Carte, ouvrez **Statuts des prestations** pour choisir les interventions à dessiner. Les quatre statuts du référentiel et les valeurs absentes ou inconnues sont visibles par défaut lorsque la couche Prestations est activée. Le choix s’applique aux points, aux lignes et aux surfaces du périmètre patrimonial.

Dans **Suivi**, la case **Désordres** commande toute la couche. Dépliez les niveaux d’urgence pour filtrer la dernière observation du désordre. **Indéfini** est l’urgence initiale de chaque nouvelle observation. **Sans observation** indique un désordre encore sans suivi.
