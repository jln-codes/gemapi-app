# Consulter le patrimoine dans Base

Statistiques présente les effectifs et les mesures de l’instance. Depuis la fiche d’un système d’endiguement, d’une digue, d’un aménagement hydraulique ou d’un milieu naturel, utilisez **Statistiques de ce patrimoine**. Le nom de l’objet indique le périmètre actif. **Revenir à l’ensemble du territoire** rétablit la synthèse globale.

Cliquez sur un effectif pour ouvrir les lignes correspondantes dans Vues. Le périmètre de la statistique et le filtre Actifs ou Archivés du compteur restent appliqués. La vue peut ensuite être triée, filtrée et exportée. Chaque ligne correspond à un objet de la **Famille principale** tant qu’aucun regroupement n’est choisi.

## Construire une Vue

Choisissez la **Famille principale**. Une liste détaillée est proposée avec des colonnes métier adaptées, y compris pour les observations et photographies. **+ Colonne** ouvre le sélecteur commun. Recherchez un libellé et cochez plusieurs champs parmi la famille principale, ses parents, ses descendants ou ses associations. Les champs techniques sont accessibles dans une rubrique repliée. Vous pouvez retirer les colonnes, les glisser ou utiliser leurs flèches pour changer l’ordre du tableau.

**+ Filtre** permet de choisir un champ, puis une valeur exacte. Les sélecteurs de référentiels, dates, nombres et booléens sont adaptés au champ choisi. **Objet précis** permet de choisir une identité dans sa famille à partir de sa désignation et de son rattachement, même lorsque plusieurs objets portent le même nom. La commune et l’état des désordres figurent dans « Territoire et état ». Cliquez sur un filtre actif pour le modifier, sur sa croix pour le retirer ou sur **Tout retirer** pour réinitialiser les critères. La recherche dans le résultat est indépendante des filtres relationnels.

Les critères sur un objet principal ou un parent limitent les lignes retenues. Pour les descendants et associations, choisissez la portée. **Filtrer les données associées** réduit la synthèse de la branche et conserve les objets principaux sans correspondance. Par exemple, une digue sans prestation en 2026 garde une ligne avec un effectif de zéro. **Restreindre les objets principaux** conserve uniquement les digues possédant au moins une prestation correspondant aux critères. Plusieurs critères portant sur les prestations visent la même prestation.

Passez en **Synthèse** pour choisir jusqu’à trois regroupements, par exemple année de début, prestataire et type de prestation. Chaque ligne donne l’effectif de cette combinaison. Les colonnes « hors synthèse » réapparaissent dans la liste détaillée. Les quantités déclarées restent séparées par unité. Les groupes sont exportables au format CSV. Les longueurs et surfaces sont arrondies uniquement à l’affichage.

## Naviguer entre fiches

Cliquez sur une désignation pour ouvrir la fiche. Retour retrouve la ligne du tableau. La commande Carte ouvre la localisation de l’objet ou de ses descendants. Pour un objet sans géométrie, les liens de rattachement donnent accès à ses parents.

Le fil d’Ariane de la fiche donne accès aux parents de gestion. Dans Base, ouvrez un enfant puis utilisez **Retour** pour retrouver la fiche précédente. Une référence hydrographique sur une digue ou un AH reste descriptive. Les tronçons indiquent un découpage analytique de la digue.

**Ouvrir dans Vues** affiche l’objet patrimonial et son périmètre. Changez de famille pour explorer ses descendants. Les actions **Voir sur Carte** et **Voir dans Base** réutilisent les onglets ouverts. Elles ouvrent la fiche demandée et, sur Carte, localisent son dessin même lorsqu’il est exclu du périmètre. La mise en évidence temporaire conserve les choix de périmètre et de légende. Une fiche en cours de modification est conservée. L’adresse de Carte conserve les coordonnées et le zoom après ouverture d’un lien direct ; l’adresse de Base reste minimale.

Les fiches de Base réunissent les caractéristiques, la carte et les relations patrimoniales à gauche, le suivi et les photographies à droite. Les galeries de patrimoine distinguent **Désordres**, **Observations directes** et **Prestations**. Elles présentent uniquement les rattachements directs et les associations explicites des prestations. Ouvrez la fiche d'un enfant pour consulter ses photographies. Un désordre présente les photos de toutes ses observations. Une observation ou une prestation présente son propre album.

Cliquez sur une miniature pour sélectionner une photo, puis sur l'aperçu pour l'agrandir. Les flèches permettent de parcourir l'album. Les liens sous la photo et dans le dialogue ouvrent sa fiche, son observation ou sa prestation propriétaire et, le cas échéant, son désordre. La galerie fait apparaître les originaux indisponibles. **Observations** conserve l'accès au suivi, y compris sans photo, et **Carrousel** permet de parcourir l'album.

Les dates de consultation apparaissent au format jour/mois/année. Les heures affichées suivent le fuseau horaire du navigateur. Les longueurs et surfaces géométriques sont affichées à l'unité, les quantités conservent leur précision. Les valeurs d'origine restent disponibles pour les calculs et exports. Les coordonnées détaillées du dessin se consultent dans les outils d'édition géométrique.


Les panneaux Patrimoine de Base, Carte et PWA utilisent la même arborescence de gestion. Cliquez sur les désignations pour consulter les fiches et sur les flèches pour développer les enfants. Les cases définissent le périmètre cartographique. Au départ, tous les objets sont inclus. Décochez une branche pour en retirer l’objet et ses descendants. Une case mixte indique une branche partiellement incluse. Carte et PWA proposent aussi le cadrage d’un objet.

La fiche consultée et le périmètre sont synchronisés dans les deux sens entre les onglets Web Base et Carte. La PWA conserve son périmètre terrain indépendant et ses réglages de collecte. Sur smartphone, utiliser le menu ⋯ pour ouvrir les paramètres et le compte PostgreSQL, et Outils → Dossier terrain pour préparer la collecte et suivre les synchronisations. Les rapports et impressions restent accessibles dans les interfaces Web. Les cases se combinent avec les couches de Légende. La sélection des statistiques et les filtres de Vues demeurent indépendants. Les paramètres Web proposent le choix du thème.

L’hydrographie générique constitue une couche de contexte cartographique visible par défaut, indépendante des cases patrimoniales. Seuls les cours d’eau référencés par une digue, un aménagement hydraulique ou une prestation entrent dans la branche **Cours d’eau suivis**. Les suivis de ces patrimoines sont accessibles par leurs filiations et leurs fiches, y compris les observations de désordres. Les cours d’eau suivis n’ont pas de case de sélection. Le bouton de focus de Carte et de la PWA cadre le tracé du cours d’eau lui-même. Les prestations restent affichables via leur couche et ses filtres. La carte et la recherche donnent accès à l’ensemble des cours d’eau du périmètre disponible. Les références descriptives ne créent pas une seconde filiation. Les bornes et longueurs des tronçons sont affichées au mètre près.

Dans Base, Patrimoine disparaît pendant la consultation des tableaux de Vues. Depuis la fiche d’un système, d’une digue, d’un aménagement hydraulique ou d’un milieu naturel, utilisez les compteurs de la synthèse pour ouvrir une Vue. **Retirer le périmètre patrimonial** conserve les autres filtres. Les rapports de prestations ont leurs propres critères de sélection. Les statistiques distinguent les mesures des captures historiques, les quantités déclarées par unité et les répartitions disponibles pour les prestations et le suivi.

## Saisir et réorganiser

Base et Carte utilisent le contexte bureau. La PWA utilise le contexte terrain, connectée ou hors connexion. Au bureau, les nouvelles fiches qui comportent une validation sont proposées validées. Sur le terrain, elles restent à vérifier, même en ligne. Laissez vide une désignation marquée **Automatique si vide** pour que le serveur la réserve.

Lors de la création d’un patrimoine admissible ou d’un désordre, cochez **Ajouter une première observation** pour renseigner le constat et ses photographies dans la même fiche. **Enregistrer** confirme les fiches ensemble. Les prestations peuvent recevoir leurs photographies directement. Avant confirmation, **Annuler** abandonne l’ensemble de la saisie. Si un original ne peut pas être transmis après confirmation des fiches, utilisez la commande de reprise ; le fichier choisi demeure dans la saisie. Un original explicitement refusé peut être remplacé avant de reprendre son transfert. Hors connexion, la confirmation conserve l’intention composite et ses fichiers dans le dossier préparé.

Pour changer le parent d’un composant, y compris d’un réseau ou équipement, choisissez **Transférer**. Vérifiez le parent actuel, choisissez la nouvelle famille de rattachement et l’objet, puis prévisualisez les conséquences. Un lien de prestation peut subsister hors de la nouvelle branche.

Pour corriger la famille, choisissez **Reclasser** au bureau avec les droits Patrimoine. Sélectionnez une destination et renseignez ses caractéristiques. Vérifiez le rattachement imposé, les informations à conserver dans le commentaire et les dépendances avant de confirmer. La fiche cible sera à revalider. En cas de conflit, relisez la fiche avant de recommencer.

Depuis une digue, **Découpage de la digue** permet d’ajouter ou de déplacer une séparation et de retirer un tronçon ou tout le découpage. La première borne reste à zéro. La fin de chaque tronçon suit le début du suivant ou l’extrémité de la digue.

Dans une prestation, choisissez **Prestation** pour dessiner dans Carte, **Patrimoine de rattachement** pour capturer le principal ou **Objets associés** pour composer l’emprise. Ajoutez séparément composants et désordres. Les liens informatifs sont exclus du calcul. Les sélections persistent hors filtre. Pour changer le principal, retirez explicitement les liens de composants concernés. Avant de retirer le dernier contributeur, choisissez une autre origine. Vérifiez les mesures proposées avant confirmation.

Dans Carte, la case reste disponible pour un objet sans géométrie. Cliquez sur la désignation pour consulter la fiche, ou sur le bouton de cadrage pour localiser un objet disposant d’une emprise.

Dans Vues, les exports reprennent les filtres, le tri et les colonnes. Cochez des lignes pour limiter l’export à ces objets. Les relations « association explicite » permettent de distinguer les prestations rattachées au patrimoine et celles liées par le pivot, ou les composants et désordres associés à une prestation. Le format proposé est GeoPackage lorsque chaque ligne de la vue détaillée dispose d’une géométrie exploitable. Les synthèses et les résultats contenant une ligne sans géométrie proposent CSV. Cette décision porte sur le résultat complet, avant pagination. Pour les observations, le dessin propre constitue la géométrie d’export.

Dans **Outils → Éditer un rapport**, choisissez **Prestations** ou **Désordres** et le type de document. Les fiches patrimoniales présélectionnent leur périmètre de surveillance. La fiche de désordre ouvre le dialogue sur son propre objet. L’urgence actuelle suit la dernière observation. « Jamais observé » désigne un désordre sans observation.

Dans la légende de Carte, ouvrez **Statuts des prestations** pour choisir les interventions à dessiner. Les quatre statuts du référentiel et les valeurs absentes ou inconnues sont visibles par défaut lorsque la couche Prestations est activée. Le choix s’applique aux points, aux lignes et aux surfaces du périmètre patrimonial.

Dans **Suivi**, la case **Désordres** commande toute la couche. La symbologie métier ordinaire est initiale. Dépliez les niveaux d’urgence pour filtrer la dernière observation et activez explicitement **Couleurs par niveau d’urgence** pour la représentation vert, jaune, rouge (faible, intermédiaire, élevée). Indéfini, urgence non renseignée et sans observation restent distincts. Les couches métier sont initialement visibles, hormis les prestations ; les couches environnementales restent facultatives.

Dans la loupe de Carte, ouvrez **Filtre communal** pour rechercher et sélectionner les communes. La sélection sert aux recherches. **Appliquer le filtre à la carte** l’applique aussi aux couches. **Afficher et localiser les communes** dessine et cadre la sélection. **Effacer le filtre** rétablit l’ensemble des communes. Dans Carte et la PWA, les onglets Patrimoine et Légende suivent le bord du panneau ouvert. Le groupe **Contexte** de la légende permet de choisir le fond, afficher ou masquer le masque extérieur, le bassin versant et le contour administratif, et régler leur opacité sur une ligne commune. Le LiDAR dispose du même contrôle. Les couches météo et hydrométriques restent accessibles dans Carte Web. [Importation SIG](../../docs/GEMAPI-IMPORT-SIG.md)


## Éditer une carte patrimoniale

Dans **Outils → Éditer une carte** depuis Base ou Carte, choisissez un système d'endiguement ou un aménagement hydraulique actif, le fond et le format A4/A3. Le cadrage et l'orientation sont automatiques. Le document inclut les objets patrimoniaux et désordres actifs de ce patrimoine et le contexte hydrographique. Le contenu imprimé est indépendant du zoom et des cases de visibilité de la carte interactive. Exportez le PDF sur une page, ou l'image PNG. En cas de fond indisponible, choisissez explicitement « Sans fond » ou relancez l'export. La commande rejoint Carte Web avec une session connectée, en réutilisant son onglet et en conservant le patrimoine sélectionné.
