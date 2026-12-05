# Contrat des écritures en ligne v0.8.0

La session web utilise la connexion PostgreSQL du login individuel. Carte propose les créations accessibles dans le menu Créer et l’édition depuis la fiche. Base propose l’édition des attributs et rattachements en deux colonnes depuis l’en-tête de la fiche. Le dessin, le GPS, les médias et les associations multiples se traitent dans Carte. Les sections et contrôleurs partagent le transport et les champs autorisés. [Authentification](GEMAPI-AUTH.md)

## Transport et concurrence

Une requête d’écriture porte le cookie HttpOnly de session, l’origine autorisée, le contexte courant dans `X-Gemapi-Context` et le marqueur `X-Gemapi-CSRF: 1`. La réponse est privée avec `Cache-Control: private, no-store`. Les erreurs de validation ne doivent pas entraîner de réémission automatique.

| Opération | Contrat |
|---|---|
| GET `/api/edition/capacites` | Droits effectifs dans cette session. La création du couple digue/repère requiert les deux INSERT. |
| GET `/api/edition/{famille}/formulaire[?id=UUID]` | Descripteur fermé. Avec un ID, renvoie les valeurs, la révision et l’auteur. |
| GET `/api/edition/{famille}/options/{champ}` | Choix pour un sélecteur autorisé, recherche `q`, sélection `id`, pages de 50 et curseur `suite`. |
| GET `/api/edition/reference/{riviere}/apercu` | Tracé du cours d’eau admissible et signature du tracé à renvoyer pour la validation. |
| GET `/api/edition/brouillons/proprietaire` | Empreinte opaque pour la reprise dans le même onglet après identification. Elle dépend du rôle PostgreSQL, de la base, du schéma et des processus en cours. |
| POST collection | JSON `champs`, `creation_id` UUID facultatif et compléments propres à la famille. La Carte attribue l’UUID avant l’envoi. Réponse 201. |
| PUT fiche | Changements partiels, objet et révision d’origine par `If-Match: "empreinte"`. Réponse 200 avec la nouvelle révision. |
| DELETE fiche | Prestations, photos et digues uniquement. Révision impérative. Les deux premiers refusent une fiche portant encore un média. La digue exige aussi l’identité et la révision de son repère. |
| PUT ou DELETE `/api/edition/{famille}/{id}/medias/{slot}` | Ajoute, remplace ou détache un original dans une colonne autorisée. La fiche photo accepte `original`. La prestation accepte `photo_1` et `photo_2`. |

Les noms de famille dans les descripteurs sont les clés françaises du registre `editing.FIELDS`. Les chemins collection/fiche figurent dans l’inventaire d’INIT-08. Chaque opération relit l’admission et les concessions effectives. Le corps JSON est limité à 4 Mio. Les champs calculés, l’auteur, la révision et les chemins du stockage sont exclus de la saisie. L’objet est verrouillé en écriture avant comparaison de l’empreinte SHA-256 de la ligne SQL. Les lignes d’association d’un ouvrage hydraulique se modifient par ajout ou retrait identifié avec contrôle de leur propre empreinte. Le changement de parent d’un désordre actualise sa ligne et sa version dans la même écriture.

L’absence de révision donne 428. Un conflit, une référence périmée ou une identité déjà occupée donnent 409. PostgreSQL refuse les écritures interdites (403) et les contraintes invalides (422). Une erreur annule toute la transaction. Après une interruption de transport, conserver la saisie et vérifier l’UUID de l’objet. Une réponse perdue laisse le résultat à confirmer.

## Formulaires de terrain

Pour les désordres et les observations (12 familles parentes), les prestations (10), ainsi que la végétation, le mobilier et les cheminements (5 chacun), le descripteur marque chaque clé étrangère de rattachement avec `parent_unique`. Carte, Base et dossier terrain proposent « Famille patrimoniale » puis « Objet patrimonial ». Un changement de famille efface le choix précédent. La mutation porte ensemble la nouvelle référence et la mise à null de l’ancienne. La création depuis une fiche conserve son rattachement contextuel. Hors ligne, la liste des objets provient du dossier préparé.

La création d’une digue inclut `repere` avec la rivière prévisualisée, sa signature, la rive et les deux fractions. Le serveur pose les deux identités dans une seule transaction. L’édition du repère se fait par son identité propre. Les sections hydrauliques suivent la même vérification de la référence source. Systèmes, observations et photographies conservent leur localisation par relation. L’axe facultatif du tronçon et sa géométrie physique restent deux champs distincts.

Le transport géométrique utilise les coordonnées WGS84 longitude/latitude. PostGIS transforme dans le CRS installé du schéma. Les champs de géométrie omis à la modification conservent leurs octets d’origine. Les fractions, les types de tronçon, les références exclusives, les mesures et la localisation par repli sont validés ou calculés par le DDL. La dernière date de suivi et l’urgence sont portées par l’observation. Une date de fin archive le désordre.

## Originaux photographiques

Le navigateur transmet le contenu binaire, son type MIME et son empreinte SHA-256. Le stockage accepte un original JPEG, PNG ou WebP de 16 Mio au plus et vérifie son contenu décodé. La publication du fichier complet précède l’écriture SQL. L’attachement vérifie à nouveau la session, les permissions et la révision. La clé relative est compatible avec le modèle commun et le projet QGIS. Une interruption ou un détachement peut laisser un original complet à rapprocher. Les données de la fiche sans média restent lisibles.

Pour l’exploitation, rapprocher le répertoire privé de la **même instance** et le schéma avec un compte en lecture. Utiliser une configuration libpq privée et un instantané cohérent base/médias pour une décision de rétention. Le diagnostic liste seulement les fichiers au format publié par la webapp. Il classe les fichiers référencés, absents et à rapprocher. Une publication concurrente peut modifier le classement après la lecture.

```sh
python -m gemapi_webapp.inspect_photo_storage --schema NOM_SCHEMA --medias /var/lib/gemapi/media
```

Le détachement conserve les octets. Les sauvegardes englobent SQL et médias. Les brouillons en mémoire restent liés à l’onglet du détenteur durant le fonctionnement du backend et de PostgreSQL. La fermeture complète de l’onglet, le redémarrage et la restauration relèvent des garanties distinctes d’INIT-09.

## Localisation numérique et bornes implicites du tronçon

Dans Carte web, les champs compatibles acceptent la saisie X/Y du schéma ou longitude/latitude WGS84. Pour une ligne, la saisie porte sur ses extrémités et conserve les sommets intermédiaires. Le formulaire de modification d’un tronçon propose également la liste des sommets de sa géométrie physique simple. La fiche de consultation présente séparément cette géométrie et l’axe de repérage.

Le mode **Bornage** s’applique aux Points et LineString simples directement rattachés à un tronçon dont l’axe est exploitable. Le premier et le dernier sommet de `geometry_reperage` constituent les deux origines. Une distance positive ou nulle est comptée vers l’intérieur de la ligne depuis l’origine choisie. Le serveur lit l’axe dans le CRS métrique de l’instance. Les distances doivent appartenir à l’intervalle fermé de zéro à la longueur totale. L’axe doit être une ligne valide de longueur finie et strictement positive. La lecture inverse exige une projection univoque et signale les cas ambigus, notamment les axes fermés ou auto-intersectés. L’ordre des sommets suffit au calcul.

La prévisualisation et la confirmation interrogent `GET /api/edition/troncons/{id}/axe` dans la session individuelle. Une signature de la géométrie protège le calcul contre une modification de la longueur, de l’orientation ou du tracé entre ces étapes. La confirmation alimente le brouillon. L’enregistrement général conserve la géométrie obtenue. La distance et la fraction sont des valeurs de calcul. Une modification ultérieure de l’axe conserve la position réelle et actualise son repérage lors de la prochaine consultation en ligne.

Carte et Base indiquent, pour une position ou les extrémités d’une ligne, les distances projetées depuis les deux bornes et l’écart entre l’objet et l’axe. Le dossier terrain peut relire les mesures de la fiche préparée. La saisie par bornage demande le calcul serveur. Les commandes de coordonnées et d’acquisition terrain restent disponibles selon le formulaire.
