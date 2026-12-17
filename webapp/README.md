# Backend FastAPI et consultation

Depuis la racine du dépôt, installer les distributions `gemapi-app` (import
`gemapi`) et `gemapi-webapp` (import `gemapi_webapp`) de la même révision avec
`python -m pip install . ./webapp`. Utiliser un environnement Python dédié,
car le [paquet homonyme sur PyPI](https://pypi.org/project/gemapi/) emploie
aussi le nom `gemapi`. Les ressources web sont incluses dans la wheel du
backend. Le point d’entrée ASGI est `uvicorn gemapi_webapp.app:app`.

## Consultation de Carte et Base

Les lectures métier utilisent la session PostgreSQL individuelle, une transaction
`READ ONLY` et des réponses privées à cache désactivé. Les POST de consultation
vérifient l’origine configurée et l’en-tête `X-Gemapi-CSRF: 1`.
[Contrat de session](../docs/GEMAPI-AUTH.md)

- Carte découvre les familles et les routes dans `GET /api/consultation/catalogue-carte`.
  Les couches spatiales utilisent le GeoJSON en longitude et latitude. La recherche
  `GET /api/consultation/recherche` permet aussi d’ouvrir une fiche sans emprise.
- Les fiches de Carte et Base lisent les relations par
  `GET /api/consultation/{famille}/{id}/relations`. Le parcours suit les clés
  de filiation du modèle. La visibilité des couches relève de Carte. Base
  conserve son propre objet consulté et ses périmètres d’analyse.
- `POST /api/base/statistiques` calcule le bilan territorial ou celui d’un
  système, d’une digue, d’un aménagement hydraulique ou d’un site terrestre.
  Les compteurs ouvrent Vues avec le périmètre et les critères du bilan.
- `GET /api/base/suivi/{famille}/{id}` pagine les observations directement
  rattachées, de la plus récente à la plus ancienne. Pour une observation ou
  une prestation, il livre les métadonnées de son album par ordre puis UUID.
  La lecture du média passe par `GET /api/photos/{photo_id}/content`.

[Guide de consultation](frontend/consultation.md) · [Contrat des mutations](../docs/GEMAPI-MUTATIONS.md)

### Vues relationnelles

`GET /api/data/view-catalog` expose les familles, les relations, les champs et
les axes autorisés. `POST /api/data/view-query` accepte jusqu’à 100 champs,
huit filtres et trois axes, avec des pages de 2 000 lignes au maximum.
La requête est construite côté serveur à partir de ce catalogue.

Sans axe, une ligne correspond à un UUID de la famille principale. Les
ascendants univoques sont affichés directement. Les descendants de chaque
branche sont synthétisés indépendamment. Un filtre descendant réduit la
synthèse de sa branche et conserve les lignes principales, y compris sans
descendant correspondant. Les filtres appliqués à une même famille de
descendants doivent être satisfaits par le même objet. Les regroupements utilisent
l’identité des valeurs liées et les quantités déclarées restent séparées par unité.
Les observations et les photographies sont accessibles comme familles associées.

Les POST `/api/data/export-csv` et `/api/data/export-gpkg` appliquent les
mêmes critères et regroupements, dans la limite de 10 000 lignes. Le GeoPackage
conserve le SCR de stockage des objets spatiaux. Les groupes de synthèse sont
exportés sous forme de table attributaire.
