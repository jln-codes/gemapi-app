"""Isolated, bounded external checks. No business cache or business session.

Provider URLs, credentials and response contracts come from the existing clients.
Their data-acquisition methods intentionally aren't called: retries, full catalogues
and raster/dataset budgets belong to business use, not administrative diagnostics.
"""
from datetime import datetime, timedelta, timezone
import codecs
import http.client
import json
import os
import re
import socket
import ssl
import time
from urllib.parse import quote, urlsplit
from xml.etree import ElementTree as ET

import requests
from urllib3.exceptions import TimeoutError as TransportTimeout

CACHE_SECONDS = 300
MAX_BYTES = 128 * 1024
IO_TIMEOUT = 1
PROBE_SECONDS = 3
PROVIDERS = ('ign', 'ign_lidar', 'hubeau', 'vigicrues', 'infoclimat', 'arome', 'arpege', 'radar',
             'topage', 'mistral', 'legifrance', 'https_business')
CREDENTIALS = {'arome': 'AROME_API_KEY', 'arpege': 'ARPEGE_API_KEY', 'infoclimat': 'INFOCLIMAT_API_KEY',
               'radar': 'RADAR_API_KEY', 'mistral': 'MISTRAL_API_KEY', 'https_business': 'GEMAPI_PUBLIC_ORIGIN'}
HTTP_FAILURES = {401: 'auth_refused', 403: 'access_denied', 429: 'quota'}
REASONS = {
    'timeout': 'Délai court de la sonde dépassé.',
    'transport': 'Connexion fournisseur indisponible.',
    'tls': 'Vérification TLS refusée.',
    'certificate_expired': 'Certificat HTTPS expiré.',
    'certificate_invalid': 'Certificat HTTPS non valide pour cette origine ou chaîne non reconnue.',
    'redirect': 'Redirection refusée ; aucune autre destination contactée.',
    'http_status': 'Réponse HTTP inattendue du fournisseur.',
    'format': 'Format fonctionnel attendu absent ou invalide.',
    'too_large': 'Métadonnées dépassant la limite de lecture.',
    'encoding': 'Encodage de transport inattendu.',
    'configuration': 'Configuration de la sonde invalide.',
    'auth_refused': 'Authentification refusée.',
    'access_denied': 'Accès au produit refusé.',
    'quota': 'Quota ou limite de requêtes atteint.',
    'restricted': 'Accès restreint. Vérifier l’IPv4 de sortie déclarée chez Infoclimat.',
    'no_data': 'Le catalogue ne propose pas de donnée pour le produit vérifié.',
}


def configuration(name):
    key = CREDENTIALS.get(name)
    keys = ('LEGIFRANCE_CLIENT_ID', 'LEGIFRANCE_CLIENT_SECRET') if name == 'legifrance' else ((key,) if key else ())
    if any(not os.getenv(item, '').strip() for item in keys):
        return {'status': 'not_configured', 'check': 'Configuration absente.', 'network_attempted': False}
    return {'status': 'not_verified', 'network_attempted': False}


def collection_results(monitoring):
    """Réutilise une donnée reçue récemment ou un refus encore en temporisation.

    Une tâche terminée ou un cache consulté ne prouve pas une connexion réussie.
    Une donnée archivée ne valide pas non plus la clé actuellement configurée.
    """
    results = {}
    now = time.time()
    freshness = dict(radar=900, arome=7200, arpege=14400, hubeau=1800, vigicrues=1800, infoclimat=10800)
    for name, info in monitoring.get('sources', {}).items():
        if name not in freshness or configuration(name)['status'] == 'not_configured':
            continue
        received, attempt = info.get('received', 0), info.get('attempt', 0)
        error = info.get('error')
        # La collecte agrège certains motifs (notamment Infoclimat). Restituer
        # l’incertitude au lieu d’attribuer un refus à une cause précise.
        failures = {'HTTP 401': 'auth_refused', 'HTTP 403': 'access_denied', 'HTTP 429': 'quota'}
        if error in failures and attempt and now < info.get('retry', 0):
            status = failures[error]
            check = ('Collecte · Refus Infoclimat. L’abonnement et l’IPv4 de sortie restent à vérifier.'
                     if name == 'infoclimat' and error == 'HTTP 403'
                     else 'Collecte · ' + REASONS[status])
            failure = {'status': 'restricted' if name == 'infoclimat' and error == 'HTTP 403' else status,
                       'check': check, 'checked_at': datetime.fromtimestamp(attempt, timezone.utc).isoformat()}
            results[name] = {**failure, 'last_failure': failure}
        elif not error and 0 <= now - received <= freshness[name] and info.get('present', 0) > 0:
            results[name] = {'status': 'ok', 'access': 'collected',
                             'check': 'Collecte · Donnée récente archivée. Aucune nouvelle vérification de la clé.',
                             'checked_at': datetime.fromtimestamp(received, timezone.utc).isoformat()}
        if name in results and received:
            results[name]['last_success_at'] = datetime.fromtimestamp(received, timezone.utc).isoformat()
    return results


class ProbeFailure(Exception):
    def __init__(self, code, http_status=None):
        self.code = code
        self.http_status = http_status


def _xml_text(payload):
    try:
        text = payload.decode('utf-8-sig')
    except UnicodeError:
        raise ProbeFailure('format') from None
    if '\x00' in text or re.search(r'<!\s*(?:DOCTYPE|ENTITY)', text, re.I):
        raise ProbeFailure('format')
    return text


class WcsMetadata:
    """Validate the complete ServiceIdentification, not the unbounded catalogue.

    MF ignores the OWS sections parameter. Stop reading after this metadata node
    instead of downloading megabytes of CoverageIds. Never request GetCoverage.
    """
    def __init__(self):
        self.parser = ET.XMLPullParser(events=('start', 'end'))
        self.decoder = codecs.getincrementaldecoder('utf-8-sig')()
        self.started = False

    def feed(self, chunk, payload):
        # Reject DTD/entity declarations across chunk boundaries before feeding.
        if b'\x00' in payload or re.search(br'<!\s*(?:DOCTYPE|ENTITY)', payload, re.I):
            raise ProbeFailure('format')
        try:
            self.parser.feed(self.decoder.decode(chunk))
            for event, element in self.parser.read_events():
                if not self.started:
                    if event != 'start' or element.tag != '{http://www.opengis.net/wcs/2.0}Capabilities' or element.get('version') != '2.0.1':
                        raise ProbeFailure('format')
                    self.started = True
                if event == 'end' and element.tag in {'{http://www.opengis.net/ows/2.0}ServiceIdentification', '{http://www.opengis.net/ows/1.1}ServiceIdentification'}:
                    types = [e.text for e in element if e.tag in {'{http://www.opengis.net/ows/2.0}ServiceType', '{http://www.opengis.net/ows/1.1}ServiceType'}]
                    if types != ['WCS']:
                        raise ProbeFailure('format')
                    return True
        except (ET.ParseError, UnicodeError):
            raise ProbeFailure('format') from None
        return False


class WmsMetadata:
    """Stop at the GetCapabilities service metadata, before the layer catalogue."""
    def __init__(self, wmts=False):
        self.parser = ET.XMLPullParser(events=('start', 'end'))
        self.started = False
        self.wmts = wmts

    def feed(self, chunk, payload):
        if b'\x00' in payload or re.search(br'<!\s*(?:DOCTYPE|ENTITY)', payload, re.I):
            raise ProbeFailure('format')
        self.parser.feed(chunk)
        for event, element in self.parser.read_events():
            if not self.started:
                root = '{http://www.opengis.net/wmts/1.0}Capabilities' if self.wmts else '{http://www.opengis.net/wms}WMS_Capabilities'
                if event != 'start' or element.tag != root:
                    raise ProbeFailure('format')
                self.started = True
            if event == 'end' and element.tag.rsplit('}', 1)[-1] == ('ServiceIdentification' if self.wmts else 'Service'):
                child_name = 'ServiceType' if self.wmts else 'Name'
                expected = ('WMTS','OGC WMTS') if self.wmts else ('WMS',)
                if not any(child.tag.rsplit('}', 1)[-1] == child_name and child.text in expected for child in element):
                    raise ProbeFailure('format')
                return True
        return False


def _read_body(response, get_header, deadline, prefix=None):
    if get_header('Content-Encoding', 'identity').lower() not in ('', 'identity'):
        raise ProbeFailure('encoding')
    # Prefix checks deliberately leave the rest of the catalogue unread.
    length = get_header('Content-Length', '')
    if not prefix and length and (not length.isdigit() or int(length) > MAX_BYTES):
        raise ProbeFailure('too_large')
    payload = bytearray()
    while True:
        if time.monotonic() >= deadline:
            raise ProbeFailure('timeout')
        # A single buffered read keeps wall time under control even for slow streams.
        chunk = response.read1(min(4096, MAX_BYTES + 1 - len(payload)))
        if time.monotonic() >= deadline:
            raise ProbeFailure('timeout')
        if not chunk:
            break
        payload.extend(chunk)
        if len(payload) > MAX_BYTES:
            raise ProbeFailure('too_large')
        if prefix and prefix.feed(chunk, payload):
            return bytes(payload)
    if prefix:
        raise ProbeFailure('format')
    return bytes(payload)


def _status(status):
    if 300 <= status < 400:
        raise ProbeFailure('redirect', status)
    if status not in (200, 206):
        raise ProbeFailure(HTTP_FAILURES.get(status, 'http_status'), status)


def _read(url, params, headers, deadline, *, prefix=None):
    # Fixed provider URL or configured origin only, never an HTTP query parameter.
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.fragment or parsed.query or parsed.port not in (None, 443):
        raise ProbeFailure('configuration')
    with requests.Session() as session:
        session.trust_env = False
        with session.get(url, params=params, headers={'Accept-Encoding': 'identity', **headers},
                         timeout=(IO_TIMEOUT, IO_TIMEOUT), allow_redirects=False, stream=True) as response:
            if response.history:
                raise ProbeFailure('redirect', response.status_code)
            if response.url.split('?', 1)[0] != url:
                raise ProbeFailure('redirect')
            _status(response.status_code)
            return _read_body(response.raw, response.headers.get, deadline, prefix)


def _infoclimat(deadline):
    from . import infoclimat
    key = os.environ['INFOCLIMAT_API_KEY'].strip()
    # Une seule station publique documentée, une seule journée close.
    stations = ['07156']
    day = datetime.now(timezone.utc).date() - timedelta(days=2)
    connection = http.client.HTTPSConnection(infoclimat.HOST, timeout=IO_TIMEOUT)
    try:
        # Le fournisseur exige le jeton dans la requête ; http.client ne journalise pas l'URL.
        connection.request('GET', infoclimat.measurement_path(stations, day, day, key),
                           headers={'Accept': 'application/json', 'Accept-Encoding': 'identity'})
        reply = connection.getresponse()
        if reply.status in (400, 403):
            error = _read_body(reply, reply.getheader, deadline).lower()
            for code, pattern in (
                ('restricted', br'ip address|adresse ip|whitelist|white.?list'),
                ('auth_refused', br'could not authenticate|invalid (?:token|key)'),
                ('quota', br'quota|rate.?limit|too many requests'),
            ):
                if re.search(pattern, error):
                    raise ProbeFailure(code, reply.status)
        _status(reply.status)
        body = _read_body(reply, reply.getheader, deadline)
    finally:
        connection.close()
    if b'could not authenticate' in body[:512].lower():
        raise ProbeFailure('auth_refused')
    try:
        infoclimat.parse_measurements(json.loads(body), stations, day, day, key)
    except infoclimat.ProviderError as error:
        raise ProbeFailure('auth_refused' if error.code == 'authentification' else 'format') from None
    return body


def _legifrance(deadline):
    from .external_sources import piste

    witness = 'LEGIARTI000006419280'
    try:
        config = piste.PisteConfig.from_environment()
        with requests.Session() as session:
            session.trust_env = False
            transport = piste.PisteTransport(session=session, timeout=IO_TIMEOUT, max_response_bytes=MAX_BYTES)
            token = piste.PisteOAuthClient(config, transport).access_token()
            if time.monotonic() >= deadline:
                raise ProbeFailure('timeout')
            try:
                response = transport.request_api(config, '/consult/getArticle', token, {'id': witness})
            except piste.PisteUnauthorizedError:
                raise ProbeFailure('auth_refused') from None
            except piste.PisteAuthenticationError:
                raise ProbeFailure('access_denied') from None
            article = response.get('article')
            if not isinstance(article, dict) or article.get('id') != witness:
                raise ProbeFailure('format')
            if time.monotonic() >= deadline:
                raise ProbeFailure('timeout')
    except piste.PisteConfigurationError:
        raise ProbeFailure('configuration') from None
    except piste.PisteAuthenticationError:
        raise ProbeFailure('auth_refused') from None
    except piste.PisteTimeoutError:
        raise ProbeFailure('timeout') from None
    except piste.PisteRateLimitError:
        raise ProbeFailure('quota') from None
    except piste.PisteDocumentUnavailableError:
        raise ProbeFailure('no_data') from None
    except piste.PisteUnavailableError:
        raise ProbeFailure('transport') from None
    return {'status':'ok', 'check':'Jeton OAuth obtenu et lecture d’un article public vérifiée.',
            'access':'authenticated', 'network_attempted':True}


def _provider(name, deadline):
    from . import weather, vigicrues, hydrometry
    access = 'public'
    if name == 'ign':
        data = _read('https://data.geopf.fr/wmts',
                     {'service':'WMTS','version':'1.0.0','request':'GetCapabilities'}, {}, deadline, prefix=WmsMetadata(wmts=True))
        scope = 'Métadonnées WMTS IGN validées ; aucune tuile téléchargée.'
    elif name == 'ign_lidar':
        data = _read('https://data.geopf.fr/wms-r/wms',
                     {'service':'WMS','version':'1.3.0','request':'GetCapabilities'}, {}, deadline, prefix=WmsMetadata())
        scope = 'Métadonnées WMS IGN validées ; couverture, tuiles et rasters non téléchargés.'
    elif name == 'infoclimat':
        data = _infoclimat(deadline)
        access = 'authenticated'
        scope = 'Accès Open Data vérifié sur une station publique et un jour clos. Aucune mesure conservée.'
    elif name == 'mistral':
        from . import ai
        endpoint = ai.MISTRAL_CHAT_URL.rsplit('/chat/', 1)[0] + '/models/' + quote(ai.MISTRAL_MODEL, safe='')
        data = _read(endpoint, {}, {'Authorization': 'Bearer '+os.environ['MISTRAL_API_KEY'].strip()}, deadline)
        model = json.loads(data)
        if not isinstance(model, dict) or not isinstance(model.get('id'), str):
            raise ProbeFailure('format')
        aliases = model.get('aliases')
        if model['id'] != ai.MISTRAL_MODEL and not (isinstance(aliases, list) and ai.MISTRAL_MODEL in aliases):
            raise ProbeFailure('access_denied')
        access = 'authenticated'
        scope = 'Modèle configuré accessible dans le catalogue authentifié. Aucune inférence exécutée.'
    elif name == 'legifrance':
        return _legifrance(deadline)
    elif name in ('arome', 'arpege'):
        key = weather.load_arome_api_key() if name == 'arome' else weather._load_api_key(weather.ARPEGE_API_KEY_ENV)
        if not key:
            return {'status': 'not_configured', 'check': 'Clé de ce modèle absente du processus serveur.', 'network_attempted': False}
        endpoint = weather.AROME_WCS_ENDPOINT if name == 'arome' else weather.WCS_ENDPOINT
        data = _read(endpoint.rstrip('/') + '/GetCapabilities',
                     {'service': 'WCS', 'version': '2.0.1', 'language': 'fre'}, {'apikey': key}, deadline, prefix=WcsMetadata())
        access = 'product_metadata'
        scope = ('Métadonnées du produit WCS reçues avec la clé configurée. '
                 'Authentification et accès aux rasters non établis par ces seules métadonnées.')
    elif name == 'radar':
        from .hydrometeo.observations import RADAR, radar_product
        data = _read(RADAR, {}, {'apikey': os.environ['RADAR_API_KEY'].strip(),
                                 'Accept': 'application/json'}, deadline)
        if radar_product(json.loads(data)) is None:
            raise ProbeFailure('no_data')
        access = 'product_metadata'
        scope = ('Catalogue LAME_D_EAU : mosaïque 500 m datée annoncée. '
                 'Le fichier et son autorisation de téléchargement restent non vérifiés.')
    elif name == 'hubeau':
        data = _read(hydrometry.HUBEAU_SITES_URL, {'size': '1', 'format': 'json'}, {'Accept': 'application/json'}, deadline)
        p = json.loads(data)
        rows = p.get('data') if isinstance(p, dict) else None
        if (not isinstance(rows, list) or len(rows) != 1 or not isinstance(p.get('count'), int)
                or isinstance(p['count'], bool) or p['count'] < 1 or not isinstance(rows[0], dict)
                or not isinstance(rows[0].get('code_site'), str) or not rows[0]['code_site']):
            raise ProbeFailure('format')
        scope = 'Référentiel Hub’Eau : une seule ligne valide, sans observations ni pagination.'
    elif name == 'vigicrues':
        data = _read(vigicrues.VIGICRUES_FORECASTS_URL, {'GrdSimul': 'H', 'FormatDate': 'iso'}, {'Accept': 'application/json'}, deadline)
        p = json.loads(data)
        if (not isinstance(p, dict) or p.get('GrdSimul') != 'H' or not isinstance(p.get('ListEntVigiCru'), list)
                or not all(isinstance(row, dict) and isinstance(row.get('CdEntVigiCru'), str)
                           and row.get('TypEntVigiCru') in (7, '7') for row in p['ListEntVigiCru'])):
            raise ProbeFailure('format')
        vigicrues.parse_forecast_catalog(p)
        scope = 'Catalogue de prévisions Vigicrues H validé ; aucune série de station téléchargée.'
    elif name == 'topage':
        data = _read(hydrometry.TOPAGE_WFS_URL, {'service': 'WFS', 'version': '2.0.0', 'request': 'GetFeature',
                     'resultType': 'hits', 'typeNames': hydrometry.TOPAGE_TYPE_NAME,
                     'bbox': '48.8500,2.3500,48.8501,2.3501,urn:ogc:def:crs:EPSG::4326'}, {'Accept': 'application/xml'}, deadline)
        p = ET.fromstring(_xml_text(data))
        if (p.tag != '{http://www.opengis.net/wfs/2.0}FeatureCollection' or
                not p.get('numberMatched', '').isdigit() or p.get('numberReturned') != '0'):
            raise ProbeFailure('format')
        scope = 'WFS TOPAGE : décompte hits sur une emprise technique minuscule, aucune géométrie téléchargée.'
    else:
        raise ProbeFailure('configuration')
    return {'status': 'ok', 'check': scope, 'access': access, 'response_bytes': len(data), 'network_attempted': True}


def _https(deadline):
    value = os.getenv("GEMAPI_PUBLIC_ORIGIN")
    if not value:
        return {'status': 'not_configured', 'check': 'Origine HTTPS non configurée.', 'network_attempted': False}
    origin = urlsplit(value)
    if (origin.scheme != "https" or not origin.hostname or origin.username or origin.password
            or origin.path not in {"", "/"} or origin.query or origin.fragment):
        raise ProbeFailure('configuration')
    context = ssl.create_default_context()
    with socket.create_connection((origin.hostname, origin.port or 443), timeout=IO_TIMEOUT) as connection:
        with context.wrap_socket(connection, server_hostname=origin.hostname) as secure:
            cert = secure.getpeercert()
            expires = datetime.fromtimestamp(ssl.cert_time_to_seconds(cert['notAfter']), timezone.utc)
            now = datetime.now(timezone.utc)
            if expires <= now:
                raise ProbeFailure('certificate_expired')
            if time.monotonic() >= deadline:
                raise ProbeFailure('timeout')
    return {'status': 'ok', 'check': 'Handshake TLS, nom, chaîne de confiance et validité du certificat vérifiés ; aucun accès aux clés Caddy.',
            'certificate_expires_at': expires.isoformat(), 'certificate_remaining_days': int((expires - now).total_seconds() // 86400),
            'network_attempted': True}


def probe(name):
    start = time.monotonic()
    try:
        configured = configuration(name)
        if configured['status'] == 'not_configured':
            return configured
        value = _https(start + PROBE_SECONDS) if name == 'https_business' else _provider(name, start + PROBE_SECONDS)
    except Exception as error:
        if isinstance(error, ProbeFailure):
            code = error.code
        elif isinstance(error, ssl.SSLCertVerificationError):
            code = 'certificate_expired' if getattr(error, 'verify_code', None) == 10 else 'certificate_invalid'
        elif isinstance(error, (requests.exceptions.SSLError, ssl.SSLError)):
            code = 'tls'
        elif isinstance(error, (requests.Timeout, TimeoutError, TransportTimeout)):
            code = 'timeout'
        elif isinstance(error, (ValueError, ET.ParseError, KeyError, TypeError)):
            code = 'format'
        else:
            code = 'transport'
        # Never return or log exception text, body, request URL, headers or secrets.
        status_name = code if code in {*HTTP_FAILURES.values(), 'timeout', 'restricted'} else (
            'unavailable' if code in {'transport', 'no_data'} or (getattr(error, 'http_status', 0) or 0) >= 500
            else 'error')
        value = {'status': status_name, 'check': REASONS[code], 'code': code, 'network_attempted': code != 'configuration'}
        status = getattr(error, 'http_status', None)
        if isinstance(status, int) and 100 <= status <= 599:
            value['http_status'] = status
    return {**value, 'active_probe': True, 'checked_at': datetime.now(timezone.utc).isoformat(),
            'latency_ms': round((time.monotonic() - start) * 1000) if value['network_attempted'] else None,
            'result_cache_seconds': CACHE_SECONDS}
