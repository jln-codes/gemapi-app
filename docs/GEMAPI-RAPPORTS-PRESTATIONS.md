# Rapports de prestations dans Base

Dans **Base → Outils → Éditer un rapport**, choisir **Prestations**, puis **Rapport détaillé** ou **Rapport synthétique**. On peut rechercher et sélectionner plusieurs valeurs par critère. Le comptage se met à jour avec les critères. **Générer le PDF** prépare le document, puis **Télécharger le PDF** remet le fichier. Le [contrat des rapports communs](GEMAPI-RAPPORTS.md) décrit le parcours de surveillance et les mécanismes partagés.

## Sélection et regroupement

Les valeurs d’un même critère se combinent par OU. Les critères distincts se combinent par ET. La commune provient de l’intersection avec la géométrie effective de la prestation. Une intervention terminée peut être sélectionnée pour un exercice qu’elle traverse. Le classement annuel utilise toujours l’année du début. Le code métier du statut détermine l’achèvement. Une sélection parent et descendant reste leur intersection.

La filiation de gestion PostgreSQL inclut les objets secondaires des unités structurantes et garde le support métier réel. Un cours d’eau sélectionne ses prestations directement rattachées. La référence hydrographique d’une digue ou d’un AH est descriptive. Le périmètre d’un AH inclut ses descendants de gestion. Les associations explicites du pivot `prestations_objets` ne changent ni le périmètre principal ni le regroupement patrimonial. Les fiches détaillées nomment séparément les composants et les désordres associés, avec le rôle informatif ou contributif de chaque lien. Les modifications du pivot et des cibles invalident une génération en cours ou un document conservé. Un groupe sans unité structurante de la famille demandée peut contenir des prestations rattachées à une autre racine.

Les tronçons proposés suivent les SE et digues cochés. Une sélection devenue incompatible reste affichée et peut être retirée. Le moteur vérifie l’appartenance à la digue avant le calcul des contacts avec le tracé. À une borne commune, le contact ponctuel relève du tronçon qui y commence. Une borne terminale reste incluse. Une intersection linéaire de longueur positive contribue à chaque tronçon concerné. Une surface traversée produit une longueur sur le tracé. La longueur, l’aire et le nombre de points portent sur la géométrie effective. La provenance et l’instant de capture décrivent le dessin propre.

Le rapport synthétique admet jusqu’à trois axes. Ils peuvent intercaler les axes métier dans SE → Digue → Tronçon ou AH → une famille de composantes AH. Un groupe se distingue par son identifiant même si son libellé est partagé. Les sous-totaux comptent les UUID distincts de leur périmètre. Une prestation peut apparaître dans plusieurs groupes. Le total général la compte une fois et la quantité déclarée reste entière. Les mesures sont cumulées séparément par dimension et une dimension absente demeure non renseignée. Les longueurs affichées en mètres sont arrondies à l’unité après calcul des totaux. Les quantités sont additionnées en décimal par unité. Les valeurs non finies historiques sont signalées et écartées des sommes.

## Génération et autorisations

Les routes privées sont sous `/api/base/rapports-prestations`. Les POST et DELETE exigent la protection CSRF de l’instance. Les choix, le comptage et la préparation utilisent la session PostgreSQL individuelle et ses droits effectifs. Les compteurs de révision des familles sources lient le comptage à l’instantané préparé. Si la révision change, recalculer l’effectif avant de générer.

Le moteur collecte les données dans une transaction cohérente en lecture seule et la libère avant les cartes et la composition ReportLab. Le travail de rendu se poursuit dans deux threads bornés au sein du processus HTTP. Chaque contexte possède au plus une génération active et un document conservé. Le registre conserve au plus six entrées. Le rendu peut s’interrompre à ses points de contrôle, avec un budget de 240 secondes. Le PDF final est limité à 32 Mio. Une sélection admet jusqu’à 300 fiches détaillées ou 750 prestations en synthèse, dans la limite de 4 500 contributions et d’un million de sommets historiques. Réduire la sélection si une limite est atteinte. Le résultat reste en mémoire pendant cinq minutes et disparaît à l’expiration du contexte. La remise du fichier revalide les autorisations et la révision. Si une donnée pertinente a changé depuis la génération, recommencer le comptage.

Les cartes des fiches et des groupes terminaux projettent les géométries effectives vers EPSG:3857 pour le dessin. Les longueurs et aires restent celles calculées dans le SCR métrique de stockage. **IGN Plan Épuré** utilise le renderer interne et **IGN Orthophotographies** le fond raster configuré par le code. **Sans fond** produit les emprises et le contexte disponible. Une indisponibilité du fond est signalée dans le PDF et conserve une carte vectorielle. Les options communes des fiches sont deux photographies par défaut, nombre personnalisé pair, ou Toutes. Les références sont classées par date de prise de vue décroissante (à défaut, fin de prestation) puis UUID croissant. La désignation, la date de prise de vue renseignée et le commentaire forment la légende. Une fiche sans original conserve son rang. La date de repli utilisée pour classer les fiches n’est pas présentée comme une date de prise de vue. Les photographies gardent leur ratio et sont lues via la variante privée d’aperçu du magasin filesystem. Le rapport distingue une absence de référence d’une photographie référencée indisponible. Le [contrat des rapports communs](GEMAPI-RAPPORTS.md#photographies-et-cartographie) décrit le cadrage automatique, les options et la pagination. Les registres présentent les dates, la prestation, les intervenants et le territoire avec les quantités déclarées et mesures cartographiées identifiées séparément (Déclaré et Carte).

La génération borne le temps réseau cumulé du fond à 40 secondes pour Épuré, compte tenu des mesures sur cache froid, et à 12 secondes pour les orthophotographies. Le délai de lecture des tuiles orthophotographiques reste de 2,5 secondes par tentative. Ce budget inclut les nouvelles tentatives. Une mosaïque incomplète ou uniforme laisse place à la carte vectorielle avec son message. Une emprise ayant échoué garde ce repli dans le document. Une autre emprise peut encore utiliser le fond si le budget le permet. Deux échecs de requête successifs arrêtent les acquisitions de ce document. Ces règles concernent les quatre compositions de rapports.

L’implémentation réutilise le catalogue PostgreSQL de filiation, le calcul PostGIS des contacts et les aides cartographiques de `gemapi/reports/`, la consultation privée des médias, ReportLab et Pillow. Le dialogue et la mise en page s’appuient sur les exemples publiés de gemapi-qgis 0.9.10. Le rendu et les sélections ont été écrits pour le socle Apache 2.0 de gemapi-app. [Référence fonctionnelle et graphique](https://github.com/jln-codes/gemapi-qgis/blob/f759a38/docs/GEMAPI-RAPPORTS-01A.md) · [Contrat métier commun](../model/README.md#contrat-métier-commun-et-différences-techniques)

## Contrôles sur une installation jetable

Pour reproduire la qualification sans Docker, utiliser l’environnement Python de l’application avec PostgreSQL/PostGIS et les dépendances Chromium. Exécuter depuis la racine du dépôt.

```bash
PYTHONPATH=tests/model python -m unittest test_prestation_report_http
python tests/model/qualify_base_browser.py gemapi-rapports-prestations.spec.js
python tests/model/qualify_prestation_reports.py audits/rapports-01-nouvelle-recette
```

La dernière commande reconstruit Montagny et produit les PDF avec le fond désactivé. Elle ajoute les prestations de charge uniquement à sa copie jetable. Le dossier de sortie doit être neuf.

## Recette Docker manuelle

Depuis un clone neuf dédié à la démonstration, utiliser l’installateur avec son cluster privé. Ouvrir l’origine qu’il affiche et contrôler dans Base les deux types de rapports, la concordance du comptage, le catalogue des désordres et les trois choix de fond. Tester aussi la génération avec un fond indisponible.

```bash
bash scripts/install-demo.sh --private-cluster
docker compose ps
docker compose logs --tail=80 app basemap
```

Sur une installation jetable existante du modèle 911, la commande suivante reconstruit les images et redémarre avec la base et les médias existants.

```bash
docker compose build app basemap
bash scripts/install-demo.sh --start-local
```

Pour reconstruire aussi Montagny dans cette installation **jetable**, `bash scripts/install-demo.sh --reset-demo` demande confirmation avant de remplacer les données de démonstration et les médias. La recette Docker est différée à la demande du gestionnaire. [Installation de démonstration](GEMAPI-DEPLOY.md)
