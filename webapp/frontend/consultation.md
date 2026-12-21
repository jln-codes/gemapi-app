# Consulter le patrimoine dans Base

Statistiques présente les effectifs et les mesures de l’instance. Depuis la fiche d’un système d’endiguement, d’une digue, d’un aménagement hydraulique ou d’un milieu naturel, utilisez **Statistiques de ce patrimoine**. Le nom de l’objet indique le périmètre actif. **Revenir à l’ensemble du territoire** rétablit la synthèse globale.

Cliquez sur un effectif pour ouvrir les lignes correspondantes dans Vues. Le périmètre de la statistique et le filtre Actifs ou Archivés du compteur restent appliqués. La vue peut ensuite être triée, filtrée et exportée. Chaque ligne correspond à un objet de la **Famille principale** tant qu’aucun regroupement n’est choisi.

## Construire une Vue

Choisissez la famille principale, puis une **Table associée** et un **Champ**. Par exemple, partez de Digues et ajoutez l’effectif des prestations, leur type et l’effectif des désordres. Une digue conserve une seule ligne. Chaque type est suivi du nombre de prestations. En partant de Prestations, vous pouvez afficher la digue et le système d’endiguement quand ils existent. Les observations et photographies sont proposées comme tables associées. Pour accéder à leurs lignes individuelles, cliquez sur leur compteur dans Statistiques.

Dans **Filtrer sur**, sélectionnez une famille, un champ et une valeur exacte. Cliquez sur **Filtrer** pour ajouter le critère. Les critères sur un objet principal ou un parent limitent les lignes retenues. Sur un descendant, ils limitent le calcul de sa branche. Ainsi, le filtre sur l’année de début 2026 des prestations conserve aussi les digues sans prestation cette année-là, avec un effectif de zéro. Plusieurs critères sur les prestations visent la même prestation. Chaque filtre actif peut être retiré séparément. La recherche porte sur le résultat du tableau. Pour une date exacte, saisissez AAAA-MM-JJ.

Avec **Regrouper par**, choisissez jusqu’à trois niveaux, par exemple année de début, prestataire et type de prestation. Chaque ligne donne l’effectif de cette combinaison. Les champs marqués « hors synthèse » réapparaissent quand vous retirez les regroupements. Les quantités déclarées sont séparées par unité. Les mesures historiques proviennent de la géométrie enregistrée dans chaque prestation. Les groupes sont exportables sans fiche ni géométrie de groupe.

## Naviguer entre fiches

Cliquez sur une désignation pour ouvrir la fiche. Retour retrouve la ligne du tableau. La commande Carte ouvre la localisation de l’objet ou de ses descendants. Pour un objet sans géométrie, les liens de rattachement donnent accès à ses parents.

Le fil d’Ariane de la fiche donne accès aux parents de gestion. Dans Base, ouvrez un enfant puis utilisez **Retour** pour retrouver la fiche précédente. Une référence hydrographique sur une digue ou un AH reste descriptive. Les tronçons indiquent un découpage analytique de la digue.

**Ouvrir dans Vues** affiche l’objet patrimonial et son périmètre. Changez de famille pour explorer ses descendants. Les actions **Voir sur Carte** et **Voir dans Base** réutilisent les onglets ouverts. Elles ouvrent la fiche demandée et, sur Carte, localisent son dessin même lorsqu’il est exclu du périmètre. La mise en évidence temporaire conserve les choix de périmètre et de légende. Une fiche en cours de modification est conservée. L’adresse reste minimale après ouverture d’un lien direct.

Les fiches de Base réunissent les caractéristiques, la carte et les relations patrimoniales à gauche, le suivi et les photographies à droite. Les galeries de patrimoine distinguent **Désordres**, **Observations directes** et **Prestations**. Elles présentent uniquement les rattachements directs et les associations explicites des prestations. Ouvrez la fiche d'un enfant pour consulter ses photographies. Un désordre présente les photos de toutes ses observations. Une observation ou une prestation présente son propre album.

Cliquez sur une miniature pour sélectionner une photo, puis sur l'aperçu pour l'agrandir. Les flèches permettent de parcourir l'album. Les liens sous la photo et dans le dialogue ouvrent sa fiche, son observation ou sa prestation propriétaire et, le cas échéant, son désordre. La galerie fait apparaître les originaux indisponibles. **Observations** conserve l'accès au suivi, y compris sans photo, et **Carrousel** permet de parcourir l'album.

Les dates de consultation apparaissent au format jour/mois/année. Les heures affichées suivent le fuseau horaire du navigateur. Les longueurs et surfaces géométriques sont affichées à l'unité, les quantités conservent leur précision. Les valeurs d'origine restent disponibles pour les calculs et exports. Les coordonnées détaillées du dessin se consultent dans les outils d'édition géométrique.


Les panneaux Patrimoine de Base, Carte et PWA utilisent la même arborescence de gestion. Cliquez sur les désignations pour consulter les fiches et sur les flèches pour développer les enfants. Les cases définissent le périmètre cartographique. Au départ, tous les objets sont inclus. Décochez une branche pour en retirer l’objet et ses descendants. Une case mixte indique une branche partiellement incluse. Carte et PWA proposent aussi le cadrage d’un objet.

La fiche consultée et le périmètre sont synchronisés dans les deux sens entre les onglets Web Base et Carte. La PWA conserve son périmètre terrain indépendant et ses réglages de collecte. Les cases se combinent avec les couches de Légende. La sélection des statistiques et les filtres de Vues demeurent indépendants. Les paramètres Web proposent le choix du thème.

L’hydrographie générique constitue une couche de contexte cartographique visible par défaut, indépendante des cases patrimoniales. Seuls les cours d’eau référencés par une digue, un aménagement hydraulique ou une prestation entrent dans la branche **Cours d’eau suivis**. Les suivis de ces patrimoines sont accessibles par leurs filiations et leurs fiches, y compris les observations de désordres. La case d’un cours d’eau agit sur ses prestations directement rattachées et reste indisponible en leur absence. La carte et la recherche donnent accès à l’ensemble des cours d’eau du périmètre disponible. Les références descriptives ne créent pas une seconde filiation. Les bornes et longueurs des tronçons sont affichées au mètre près.

Dans Base, Patrimoine disparaît pendant la consultation des tableaux de Vues. Depuis la fiche d’un système, d’une digue, d’un aménagement hydraulique ou d’un milieu naturel, utilisez les compteurs de la synthèse pour ouvrir une Vue. **Retirer le périmètre patrimonial** conserve les autres filtres. Les rapports de prestations ont leurs propres critères de sélection. Les statistiques distinguent les mesures des captures historiques, les quantités déclarées par unité et les répartitions disponibles pour les prestations et le suivi.

## Saisir et réorganiser

Base et Carte utilisent le contexte bureau. La PWA utilise le contexte terrain, connectée ou hors connexion. Au bureau, les nouvelles fiches qui comportent une validation sont proposées validées. Sur le terrain, elles restent à vérifier, même en ligne. Laissez vide une désignation marquée **Automatique si vide** pour que le serveur la réserve.

Lors de la création d’un patrimoine admissible ou d’un désordre, cochez **Ajouter une première observation** pour renseigner le constat et ses photographies dans la même fiche. **Enregistrer** confirme les fiches ensemble. Les prestations peuvent recevoir leurs photographies directement. Avant confirmation, **Annuler** abandonne l’ensemble de la saisie. Si un original ne peut pas être transmis après confirmation des fiches, utilisez la commande de reprise ; le fichier choisi demeure dans la saisie. Un original explicitement refusé peut être remplacé avant de reprendre son transfert. Hors connexion, la confirmation conserve l’intention composite et ses fichiers dans le dossier préparé.

Pour changer le parent d’un composant, y compris d’un réseau ou équipement, choisissez **Transférer**. Vérifiez le parent actuel, choisissez la nouvelle famille de rattachement et l’objet, puis prévisualisez les conséquences. Un lien de prestation peut subsister hors de la nouvelle branche.

Pour corriger la famille, choisissez **Reclasser** au bureau avec les droits Patrimoine. Sélectionnez une destination et renseignez ses caractéristiques. Vérifiez le rattachement imposé, les informations à conserver dans le commentaire et les dépendances avant de confirmer. La fiche cible sera à revalider. En cas de conflit, relisez la fiche avant de recommencer.

Depuis une digue, **Découpage de la digue** permet d’ajouter ou de déplacer une séparation et de retirer un tronçon ou tout le découpage. La première borne reste à zéro. La fin de chaque tronçon suit le début du suivant ou l’extrémité de la digue.

Dans une prestation, choisissez **Prestation** pour dessiner dans Carte, **Patrimoine de rattachement** pour capturer le principal ou **Objets associés** pour composer l’emprise. Ajoutez séparément composants et désordres. Les liens informatifs sont exclus du calcul. Les sélections persistent hors filtre. Pour changer le principal, retirez explicitement les liens de composants concernés. Avant de retirer le dernier contributeur, choisissez une autre origine. Vérifiez les mesures proposées avant confirmation.

Dans Carte, la case reste disponible pour un objet sans géométrie. Cliquez sur la désignation pour consulter la fiche, ou sur le bouton de cadrage pour localiser un objet disposant d’une emprise.

Dans Vues, les exports reprennent les filtres, le tri et les colonnes. Cochez des lignes pour limiter l’export à ces objets. Les relations « association explicite » permettent de distinguer les prestations rattachées au patrimoine et celles liées par le pivot, ou les composants et désordres associés à une prestation. Le GeoPackage conserve les lignes sans géométrie dans la table vue_resultats. Pour les observations, seules celles possédant un dessin propre sont spatialisées dans cet export. La colonne Origine de localisation indique le rattachement lorsque le dessin est absent.

Dans **Outils → Éditer un rapport**, choisissez **Prestations** ou **Désordres** et le type de document. Les fiches patrimoniales présélectionnent leur périmètre de surveillance. La fiche de désordre ouvre le dialogue sur son propre objet. L’urgence actuelle suit la dernière observation. « Jamais observé » désigne un désordre sans observation.

Dans la légende de Carte, ouvrez **Statuts des prestations** pour choisir les interventions à dessiner. Les quatre statuts du référentiel et les valeurs absentes ou inconnues sont visibles par défaut lorsque la couche Prestations est activée. Le choix s’applique aux points, aux lignes et aux surfaces du périmètre patrimonial.

Dans **Suivi**, la case **Désordres** commande toute la couche. Dépliez les niveaux d’urgence pour filtrer la dernière observation du désordre. **Indéfini** est l’urgence initiale de chaque nouvelle observation. **Sans observation** indique un désordre encore sans suivi.

Dans la loupe de Carte, ouvrez **Filtre communal** pour rechercher et sélectionner les communes. La sélection sert aux recherches. **Appliquer le filtre à la carte** l’applique aussi aux couches. **Afficher et localiser les communes** dessine et cadre la sélection. **Effacer le filtre** rétablit l’ensemble des communes. Dans la légende, les boutons **Localiser le contour** et **Localiser le bassin** affichent et cadrent leur périmètre. [Importation SIG](../../docs/GEMAPI-IMPORT-SIG.md)
