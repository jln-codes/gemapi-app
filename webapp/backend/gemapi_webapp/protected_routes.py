"""Entrées protégées, fermées sauf opération explicitement qualifiée.

Les permissions indiquées sont celles retrouvées dans le donneur. Une entrée
à None reste à cartographier avec la décision d’accès.
"""

from fastapi import HTTPException


PROTECTED_ROUTES = {
    ('GET', '/api/admin/basemap-caches'): 'exploitation à arbitrer',
    ('GET', '/api/admin/diagnostics'): 'exploitation à arbitrer',
    ('POST', '/api/ai/chat'): 'ai.read',
    ('GET', '/api/amenagements-hydrauliques'): 'business.read',
    ('POST', '/api/amenagements-hydrauliques'): 'business.create',
    ('GET', '/api/amenagements-hydrauliques/relations/options'): 'business.read',
    ('GET', '/api/base-summary'): 'business.read',
    ('GET', '/api/cheminements'): 'business.read',
    ('POST', '/api/cheminements'): 'business.create',
    ('GET', '/api/coordinates/transform'): 'business.read',
    ('POST', '/api/data/export-csv'): 'exports.read',
    ('POST', '/api/data/export-gpkg'): 'exports.read',
    ('GET', '/api/data/view-catalog'): 'business.read',
    ('GET', '/api/data/view-options/{root}/{family}/{field}'): 'business.read',
    ('POST', '/api/data/view-query'): 'business.read',
    ('GET', '/api/desordres'): 'business.read',
    ('POST', '/api/desordres'): 'business.create',
    ('GET', '/api/desordres/search'): 'business.read',
    ('GET', '/api/desordres/selection'): 'business.read',
    ('POST', '/api/digues'): 'business.create',
    ('GET', '/api/equipements-mesure'): 'business.read',
    ('POST', '/api/equipements-mesure'): 'business.create',
    ('GET', '/api/help/documents'): None,
    ('GET', '/api/hydrometrie/sites'): 'business.read',
    ('POST', '/api/lidar/blocks/v1/plan'): 'business.read',
    ('POST', '/api/lidar/blocks/v1/read'): 'business.read',
    ('POST', '/api/lidar/masks/v1'): 'business.read',
    ('GET', '/api/lidar/policy'): 'business.read',
    ('GET', '/api/meteo/precipitations'): 'business.read',
    ('GET', '/api/meteo/precipitations/echances'): 'business.read',
    ('POST', '/api/observations'): None,
    ('GET', '/api/ouvrages-particuliers'): 'business.read',
    ('POST', '/api/ouvrages-particuliers'): 'business.create',
    ('GET', '/api/patrimoine/geometries/v1'): None,
    ('POST', '/api/photos'): 'business.create',
    ('GET', '/api/prestations'): 'business.read',
    ('POST', '/api/prestations'): 'business.create',
    ('GET', '/api/prestations/relations/options'): 'business.read',
    ('GET', '/api/referentiels/categories-desordre'): 'business.read',
    ('GET', '/api/referentiels/types-desordre'): 'business.read',
    ('GET', '/api/systemes-endiguement'): None,
    ('POST', '/api/systemes-endiguement'): None,
    ('GET', '/api/territoire-administratif'): 'business.read',
    ('GET', '/api/vegetation'): 'business.read',
    ('POST', '/api/vegetation'): 'business.create',
    ('GET', '/api/vegetation/relations/options'): 'business.read',
    ('GET', '/api/zones-stockage'): 'business.read',
    ('POST', '/api/zones-stockage'): 'business.create',
    ('GET', '/api/zones-stockage/relations/options'): 'business.read',
    ('GET', '/api/amenagements-hydrauliques/{identifier}'): 'business.read',
    ('PUT', '/api/amenagements-hydrauliques/{identifier}'): 'business.update',
    ('GET', '/api/amenagements-hydrauliques/{identifier}/observations'): 'business.read',
    ('GET', '/api/cheminements/{identifier}'): 'business.read',
    ('PUT', '/api/cheminements/{identifier}'): 'business.update',
    ('GET', '/api/cheminements/{identifier}/observations'): 'business.read',
    ('GET', '/api/desordres/{desordre_id}'): 'business.read',
    ('PUT', '/api/desordres/{desordre_id}'): 'business.update',
    ('PUT', '/api/desordres/{desordre_id}/endpoints'): 'business.update',
    ('PUT', '/api/desordres/{desordre_id}/geometry'): 'business.update',
    ('GET', '/api/desordres/{desordre_id}/objets-associes'): 'business.read',
    ('GET', '/api/desordres/{desordre_id}/observations'): 'business.read',
    ('PUT', '/api/desordres/{desordre_id}/reperage'): 'business.update',
    ('GET', '/api/digues/{digue_id}'): None,
    ('PUT', '/api/digues/{digue_id}'): 'business.update',
    ('GET', '/api/equipements-mesure/{identifier}'): 'business.read',
    ('PUT', '/api/equipements-mesure/{identifier}'): 'business.update',
    ('GET', '/api/equipements-mesure/{identifier}/observations'): 'business.read',
    ('GET', '/api/help/documents/{document_id}'): None,
    ('GET', '/api/observations/{observation_id}'): None,
    ('PUT', '/api/observations/{observation_id}'): None,
    ('GET', '/api/ouvrages-particuliers/{identifier}'): 'business.read',
    ('PUT', '/api/ouvrages-particuliers/{identifier}'): 'business.update',
    ('GET', '/api/ouvrages-particuliers/{identifier}/observations'): 'business.read',
    ('GET', '/api/photos/{photo_id}'): 'business.read',
    ('PUT', '/api/photos/{photo_id}'): 'business.update',
    ('GET', '/api/photos/{photo_id}/content'): 'business.read',
    ('PUT', '/api/photos/{photo_id}/localisation'): 'business.update',
    ('GET', '/api/photos/{photo_id}/localisation-options'): 'business.read',
    ('GET', '/api/prestations/{identifier}'): 'business.read',
    ('PUT', '/api/prestations/{identifier}'): 'business.update',
    ('GET', '/api/prestations/{identifier}/observations'): 'business.read',
    ('GET', '/api/referentiels/{catalog}'): 'business.read',
    ('GET', '/api/systemes-endiguement/{systeme_id}'): None,
    ('PUT', '/api/systemes-endiguement/{systeme_id}'): None,
    ('GET', '/api/vegetation/{identifier}'): 'business.read',
    ('PUT', '/api/vegetation/{identifier}'): 'business.update',
    ('GET', '/api/vegetation/{identifier}/observations'): 'business.read',
    ('GET', '/api/zones-stockage/{identifier}'): 'business.read',
    ('PUT', '/api/zones-stockage/{identifier}'): 'business.update',
    ('GET', '/api/zones-stockage/{identifier}/observations'): 'business.read',
}


def access_closed():
    raise HTTPException(403, "Les accès protégés sont fermés.", headers={"Cache-Control": "no-store"})


def register_closed_routes(app, opened=()):
    for method, path in PROTECTED_ROUTES:
        if (method, path) in opened:
            continue
        app.add_api_route(path, access_closed, methods=[method], include_in_schema=False)
