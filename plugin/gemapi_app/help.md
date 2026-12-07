# Assistant IA

Cliquer sur l’icône GEMAPI-App pour afficher le panneau, puis ouvrir **Assistant IA**
et décrire la prestation en français. Un second clic masque l’interface en conservant
la conversation et les brouillons ; le suivant restaure l’interface précédente.
Les correspondances exactes ou normalisées uniques sont prioritaires. Mistral
compare ensuite phonétiquement les noms complets, avec leur famille et leur parent.
Une correspondance phonétique complète et unique peut préremplir le brouillon ;
les autres cas demandent une clarification. Toutes les références et dates encore
manquantes sont présentées ensemble. Choisir les candidats, saisir les dates, puis
cliquer sur **Valider les corrections ensemble**. La date de fin manque ? Le champ
reste vide jusqu'à votre saisie. Rien n'est sauvegardé par cette validation.
Le récapitulatif local indique les champs reconnus et les informations encore nécessaires.
Des espaces différents ou une citation reformulée avec le parent ne demandent pas
de confirmation supplémentaire lorsque l'identité complète est vérifiée localement.
Un article extérieur au nom est accepté si la référence est unique. Deux références
identiques après normalisation restent à départager.
Un prénom seul, un nom incomplet ou des homonymes non départagés restent à préciser.
Une période explicite (par exemple « du 19 au 21 novembre 2026 ») renseigne les deux
dates après contrôle dans votre message. Une fin explicitement annoncée est
acceptée même si sa citation a été légèrement reformulée. Une fin prévue est acceptée pour une prestation
planifiée ou en cours et apparaît comme prévue. Le seul statut Terminé ne fournit
jamais une date de fin. Une date absente, incertaine ou contradictoire reste à vérifier.
Si un nom source est invérifiable, les autres champs restent dans le brouillon ;
seule la référence concernée demande un choix dans les listes, sans sélection automatique.
Décrire un bassin ou des dépôts ne constitue pas une demande de géométrie propre.
**Ouvrir le formulaire de création prérempli** ne sauvegarde rien : vérifier puis utiliser
**Enregistrer la prestation** dans le formulaire habituel. Le bouton de retour restitue
la conversation, conservée en mémoire pendant toute la session du plugin.

**Nouvelle prestation** (commande discrète en bas, raccourci **Alt+N** également
dans le formulaire) interrompt la dictée et les requêtes, puis prépare un brouillon
vide. Une seule confirmation protège une saisie non enregistrée. Refuser conserve
le brouillon et le formulaire. Les échanges restent visibles, séparés par
« Prestation abandonnée — nouvelle prestation », et ne sont pas réutilisés comme
contexte de la prochaine demande. Une sauvegarde réussie du formulaire issu de
l’assistant prépare automatiquement le brouillon suivant, sans confirmation ni
modification de la prestation déjà enregistrée.

**🎙 Dicter** active le microphone par défaut. **■ Arrêter et transcrire** envoie
le WAV à Voxtral ; **Annuler dictée** arrête sans envoyer. Après 60 secondes, la
capture s'arrête et l'audio est transcrit automatiquement. L'indicateur rouge
signale la capture ; pendant l'envoi, **Interrompre Voxtral** arrête la requête.
Le texte reconnu apparaît dans la saisie modifiable et dans l'historique.
Corriger puis cliquer sur **Envoyer** pour Mistral Small : il n'y a pas de soumission
automatique. Le clavier conserve le même brouillon. L'audio reste uniquement en
mémoire. En cas de microphone inaccessible, vérifier les autorisations de QGIS
et l'entrée par défaut du système, ou continuer au clavier.

**Réponses vocales**, désactivé par défaut, lit une phrase courte après la
vérification locale d'une proposition. Ce choix est conservé dans le profil QGIS.
Le récapitulatif texte reste affiché. **Arrêter la lecture** interrompt l'audio et
la requête TTS en cours. **Relire** réutilise la dernière réponse audio en mémoire,
ou la redemande à Voxtral si nécessaire, sans nouvel appel à Mistral Small.
Seule la courte phrase est transmise au TTS, sans noms, référentiels, UUID ou géométries.
Une nouvelle demande, une correction, la dictée, un nouveau brouillon ou le masquage
de l'assistant arrêtent l'ancienne réponse. Aucun audio n'est écrit sur disque.
Sans clé, réseau ou sortie audio utilisable, continuer au clavier : le brouillon
et le formulaire restent disponibles. Une réponse vocale ne sauvegarde jamais la prestation.

L’assistant propose un rattachement parmi les treize familles admises pour une prestation. Le formulaire précise la cible, les attributs et le mode de capture de l’emprise avant enregistrement. Les messages et les libellés nécessaires à l’interprétation sont transmis à Mistral. Les UUID, les secrets et les géométries restent locaux. Sélectionner le fichier privé avec **Fichier de clé Mistral…**
après installation ; la clé reste hors du plugin et de son ZIP. En cas d'échec ou de délai
dépassé, réessayer le message. Les appels Mistral ne bloquent pas la fenêtre.

# Aide — GEMAPI-App

Le plugin permet de créer, consulter, modifier et supprimer les prestations réalisées sur les cours d'eau, digues, aménagements hydrauliques et sites terrestres, ainsi que de produire des rapports PDF selon les droits PostgreSQL du compte connecté.

La description est proposée dans la même analyse : elle conserve les précisions
métier complémentaires, sans répéter les champs structurés. Elle reste modifiable
dans le formulaire standard avant sauvegarde humaine.

## Navigation et retour à la carte

L’accueil compact est intégré en haut à droite du canevas, sans barre de titre
ni déplacement manuel. Il suit le redimensionnement et laisse la carte interactive
en dehors du panneau.
L’icône principale est cochable : un clic affiche le panneau, un second masque
les interfaces en conservant la saisie. Un nouveau clic restaure l’interface
précédente ; l’état enfoncé suit les fenêtres réellement visibles.
Il propose Créer une prestation, Gérer les prestations, Éditer un rapport,
Assistant IA et Aide.
Une seule fenêtre fonctionnelle est visible à la fois. Fermer une fiche non
sauvegardée revient à son écran d’origine après confirmation si nécessaire.
Après une sauvegarde réussie, le formulaire est masqué : la carte se centre sur
la géométrie enregistrée dans la prestation et l’accueil
réapparaît. Sans géométrie exploitable, l’emprise est conservée et un message
non bloquant l’indique. Le plugin, la connexion et les caches restent chargés.
Créer une prestation démarre une nouvelle saisie ; une fiche d’édition est
relue à sa réouverture pour respecter le contrôle de version.

## Créer une prestation

Ouvrir le panneau GEMAPI-App dans le projet PostgreSQL associé à l’instance. Le compte individuel et les droits accordés par PostgreSQL déterminent les commandes disponibles. Choisir le rattachement métier, renseigner l’intitulé, le type, les dates, le statut, le prestataire et le technicien. Compléter la quantité et l’unité lorsqu’elles sont connues.

Chaque prestation conserve une géométrie. Dessiner sa propre emprise ou utiliser la capture de la géométrie du rattachement lorsque la cible en possède une. Les géométries multiparties conservent une seule fiche. Vérifier le dessin puis confirmer l’enregistrement.

## Gérer les prestations

Retrouver la prestation à partir du panneau ou de sa fiche dans le projet. Une modification des attributs conserve la date de capture et les mesures historiques. Le redessin et la nouvelle capture sont explicites. Après un conflit d’écriture, consulter la fiche courante avant de reprendre une modification.

## Produire un rapport

Choisir les filtres et regroupements puis préparer le PDF. Les mesures de la prestation proviennent de son emprise enregistrée. Les quantités sont regroupées par unité. Les photographies de la webapp sont conservées sur le serveur. Pour consulter une photo de visite, utiliser **Voir la photographie** sur sa fiche. Les aperçus et les photographies des rapports passent par la webapp de l’instance. À la première consultation, saisir le mot de passe du compte PostgreSQL individuel pour l’origine HTTPS affichée. L’administrateur configure cette origine sur le poste dans `GEMAPI_WEB_ORIGIN`. Le certificat du serveur doit être reconnu sur le poste.

## Patrimoine et tracés

Une digue et une section AH possèdent chacune leur tracé propre. Le rattachement hydrographique d’une digue ou d’un aménagement est descriptif. Les parties physiques, les structures constitutives et les ouvrages particuliers sont des familles du patrimoine. Les tronçons virtuels mesurent des intervalles le long de la digue orientée. Les formulaires natifs du projet présentent les relations autorisées par le schéma.


## Édition dans QGIS

Ouvrir le projet avec le service libpq individuel configuré pour le SIG. Le mode de transaction du projet doit être « Désactivé » et l’option PostgreSQL du service `default_transaction_read_only` doit être activée. L’extension rend les couches éditables selon les droits du compte. Lors de l’enregistrement, elle contrôle les révisions des objets modifiés. Si une autre personne a enregistré une modification depuis l’entrée en édition, le tampon reste accessible pour reprendre la saisie après relecture de l’objet.
