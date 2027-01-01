"""A/B, ~1 min: simulated metadata/SSL and real bounded probe scheduling.

No provider or application DSN. Negative cases cover redirects before follow,
HTTP-200 HTML, bounds, trickling bodies, expiring certificates and secret leaks.
Business cache/session invariance is checked against the actual module objects.
"""
import asyncio
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import os
import ssl
from threading import Event
import time
import unittest
from unittest.mock import MagicMock, patch

import requests
from gemapi_webapp import diagnostic_external as ext
from gemapi_webapp import weather, vigicrues, hydrometry, service_observations

WCS = b'''<wcs:Capabilities xmlns:wcs="http://www.opengis.net/wcs/2.0" xmlns:ows="http://www.opengis.net/ows/2.0" version="2.0.1"><ows:ServiceIdentification><ows:ServiceType>WCS</ows:ServiceType></ows:ServiceIdentification>'''
WMTS = b'<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1"><ows:ServiceIdentification><ows:ServiceType>OGC WMTS</ows:ServiceType></ows:ServiceIdentification>'
WMS = b'<WMS_Capabilities xmlns="http://www.opengis.net/wms"><Service><Name>WMS</Name></Service>'
HUB = json.dumps({'count': 4, 'data': [{'code_site': 'synthetic'}]}).encode()
VIG = json.dumps({'GrdSimul': 'H', 'ListEntVigiCru': [{'CdEntVigiCru': 'synthetic', 'TypEntVigiCru': 7}]}).encode()
WFS = b'<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" numberMatched="0" numberReturned="0"/>'


class Response:
    def __init__(self, body, *, status=200, headers=None):
        self.raw = BytesIO(body); self.status_code = status; self.headers = headers or {}; self.history = []; self.url = ''; self.closed = False
    def __enter__(self): return self
    def __exit__(self, *_): self.closed = True


class ActiveMetadataTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'AROME_API_KEY': 'private-sentinel-arome', 'ARPEGE_API_KEY': 'private-sentinel-arpege'}))
        self.session = MagicMock()
        self.enterContext(patch.object(ext.requests, 'Session', return_value=self.session))
        self.session.__enter__.return_value = self.session

    def response(self, body, **kw):
        response = Response(body, **kw)
        def get(url, **options):
            response.url = url; self.options = options; return response
        self.session.get.side_effect = get
        return response

    def test_all_provider_contracts_reuse_urls_without_business_state_or_large_catalogues(self):
        session = weather._weather_session
        snapshots = [deepcopy(v) for v in [weather._weather_cache, hydrometry._discovery_cache, hydrometry._structural_cache,
                    hydrometry._observation_cache, hydrometry._forecast_cache, service_observations._observations]]
        with patch.object(weather, '_make_clients', side_effect=AssertionError('No business session')):
            for name, body, status in [('arome', WCS + b'CATALOGUE-MUST-NOT-BE-READ'*100000, 200), ('arpege', WCS, 200),
                                      ('hubeau', HUB, 206), ('topage', WFS, 200), ('vigicrues', VIG, 200),
                                      ('ign', WMTS, 200), ('ign_lidar', WMS, 200)]:
                with self.subTest(name=name):
                    r = self.response(body, status=status); value = ext.probe(name)
                    self.assertEqual(value['status'], 'ok', value)
                    self.assertLessEqual(value['response_bytes'], ext.MAX_BYTES)
                    self.assertTrue(r.closed)
                    self.assertFalse(self.session.trust_env)
                    self.assertFalse(self.options['allow_redirects'])
                    self.assertTrue(self.options['stream'])
                    self.assertEqual(self.options['timeout'], (ext.IO_TIMEOUT, ext.IO_TIMEOUT))
                    self.assertNotIn('private-sentinel', json.dumps(value))
                    if name == 'arome': self.assertLess(r.raw.tell(), len(body))
        self.assertIs(weather._weather_session, session)
        self.assertEqual(snapshots, [weather._weather_cache, hydrometry._discovery_cache, hydrometry._structural_cache,
                    hydrometry._observation_cache, hydrometry._forecast_cache, service_observations._observations])

    def test_missing_model_key_does_not_probe_other_model_or_connect(self):
        for name, envkey in [('arome', 'AROME_API_KEY'), ('arpege', 'ARPEGE_API_KEY')]:
            with patch.dict(os.environ, {envkey: ''}):
                result = ext.probe(name)
                self.assertEqual(result['status'], 'not_configured'); self.assertFalse(result['network_attempted'])
        self.session.get.assert_not_called()

    def test_unconfigured_keyed_providers_do_not_connect(self):
        for name, envkey in [('infoclimat', 'INFOCLIMAT_API_KEY'), ('mistral', 'MISTRAL_API_KEY')]:
            with patch.dict(os.environ, {envkey: ''}):
                result = ext.probe(name)
                self.assertEqual(result['status'], 'not_configured')
                self.assertFalse(result['network_attempted'])
        self.session.get.assert_not_called()

    def test_mistral_checks_the_configured_model_without_inference(self):
        from gemapi_webapp.ai import MISTRAL_MODEL
        with patch.dict(os.environ, {'MISTRAL_API_KEY':'private-sentinel-mistral'}):
            self.assertEqual(ext.configuration('mistral')['status'],'not_verified')
            self.response(json.dumps({'id':'mistral-small', 'aliases':[MISTRAL_MODEL]}).encode())
            result = ext.probe('mistral')
            self.assertEqual(result['status'],'ok')
            self.assertEqual(result['access'],'authenticated')
            self.assertNotIn('private-sentinel',json.dumps(result))
            url = self.session.get.call_args.args[0]
            self.assertTrue(url.endswith('/models/'+MISTRAL_MODEL))
            self.assertEqual(self.options['headers']['Authorization'],'Bearer private-sentinel-mistral')
            self.response(b'{"id":"other-model","aliases":[]}')
            self.assertEqual(ext.probe('mistral')['status'],'access_denied')

    def test_infoclimat_uses_one_bounded_technical_witness_and_keeps_no_measurements(self):
        with patch.dict(os.environ, {'INFOCLIMAT_API_KEY':'private-sentinel-infoclimat'}), (
                patch.object(ext.http.client,'HTTPSConnection')) as connect:
            response=connect.return_value.getresponse.return_value
            response.status=200
            response.getheader.side_effect=lambda name, default: default
            body=json.dumps({'status':'OK','errors':[], 'stations':[{'id':'07156','license':{}}],
                             'hourly':{'07156':[]}}).encode()
            response.read1.side_effect=BytesIO(body).read1
            result=ext.probe('infoclimat')
            self.assertEqual(result['status'],'ok',result)
            self.assertEqual(result['access'],'authenticated')
            self.assertNotIn('07156',json.dumps(result))
            self.assertNotIn('private-sentinel',json.dumps(result))
            connect.assert_called_with('www.infoclimat.fr',timeout=ext.IO_TIMEOUT)
            call=connect.return_value.request.call_args
            self.assertEqual(call.args[0],'GET')
            self.assertIn('stations%5B%5D=07156',call.args[1])
            connect.return_value.close.assert_called_once()
            response.read1.side_effect=BytesIO(b'Could not authenticate').read1
            self.assertEqual(ext.probe('infoclimat')['status'],'auth_refused')
            response.status=400
            response.read1.side_effect=BytesIO(b'IP address outside whitelist: private-sentinel').read1
            refused=ext.probe('infoclimat')
            self.assertEqual(refused['status'],'access_denied')
            self.assertNotIn('private-sentinel',json.dumps(refused))

    def test_http_success_is_not_functional_success(self):
        for name, body in [('arome', b'<html>ok</html>'), ('arpege', WCS.replace(b'>WCS<', b'>WRONG<')),
                           ('hubeau', b'{"data":[],"count":0}'), ('vigicrues', b'{}'), ('topage', b'<error numberMatched="0" numberReturned="0"/>'),
                           ('topage', b'<!DOCTYPE a [<!ENTITY x "secret">]><a/>'), ('topage', b'\xff'),
                           ('vigicrues', b'{"GrdSimul":"Q","ListEntVigiCru":[]}')]:
            with self.subTest(name=name, body=body):
                self.response(body); result = ext.probe(name)
                self.assertEqual(result['status'], 'error'); self.assertEqual(result['code'], 'format')

    def test_redirects_refused_before_follow_and_errors_do_not_echo_secrets(self):
        for status in [301, 302, 307, 308, 401, 403, 429, 503]:
            self.session.get.reset_mock()
            self.response(b'private-sentinel-body', status=status, headers={'Location': 'https://evil.invalid/?secret=private-sentinel'})
            with self.assertNoLogs('gemapi_webapp', level='WARNING'):
                value = ext.probe('arome')
            self.assertEqual(value['status'], ext.HTTP_FAILURES.get(status,'error')); self.assertNotIn('private-sentinel', json.dumps(value))
            self.assertEqual(value['code'], 'redirect' if status < 400 else ext.HTTP_FAILURES.get(status,'http_status'))
            self.assertEqual(value['http_status'], status)
            self.session.get.assert_called_once()
        for error in [requests.Timeout('private-sentinel'), requests.ConnectionError('private-sentinel'), requests.exceptions.SSLError('private-sentinel')]:
            self.session.get.side_effect = error
            value = ext.probe('arome')
            self.assertEqual(value['status'], 'timeout' if isinstance(error, requests.Timeout) else 'error')
            self.assertNotIn('private-sentinel', json.dumps(value))

    def test_response_size_encoding_and_absolute_deadline_are_bounded(self):
        for body, headers, code in [(b' '* (ext.MAX_BYTES+1), {}, 'too_large'), (b'{}', {'Content-Length': str(ext.MAX_BYTES+1)}, 'too_large'),
                                    (b'{}', {'Content-Encoding': 'gzip'}, 'encoding')]:
            r = self.response(body, headers=headers); value = ext.probe('hubeau')
            self.assertEqual(value['code'], code); self.assertLessEqual(r.raw.tell(), ext.MAX_BYTES+1)
        r = self.response(b' ' * 100000)
        clock = iter([0, .1, .2, .3, .4, .5, .6, .7])
        with patch.object(ext.time, 'monotonic', side_effect=lambda: next(clock)):
            with self.assertRaises(ext.ProbeFailure) as caught:
                ext._read(hydrometry.HUBEAU_SITES_URL, {}, {}, .35)
        self.assertEqual(caught.exception.code, 'timeout'); self.assertLess(r.raw.tell(), 100000)

    def test_wcs_entity_or_truncation_is_not_accepted_and_cross_chunk_metadata_is(self):
        validator = ext.WcsMetadata(); data = bytearray()
        for chunk in [WCS[:8], WCS[8:70], WCS[70:]]:
            data.extend(chunk); completed = validator.feed(chunk, data)
        self.assertTrue(completed)
        for body in [WCS[:50], b'<!DOCTYPE x [<!ENTITY x "secret">]>' + WCS, WCS.replace(b'WCS', b'bad')]:
            self.response(body); self.assertEqual(ext.probe('arome')['status'], 'error')


class HttpsTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"GEMAPI_PUBLIC_ORIGIN": "https://business.test"}))
        self.context = MagicMock(); self.context.check_hostname = True; self.context.verify_mode = ssl.CERT_REQUIRED
        self.connect = self.enterContext(patch.object(ext.socket, 'create_connection'))
        self.create_context = self.enterContext(patch.object(ext.ssl, 'create_default_context', return_value=self.context))
        self.peer = self.context.wrap_socket.return_value.__enter__.return_value
        self.peer.getpeercert.return_value = {'notAfter': (datetime.now(timezone.utc)+timedelta(days=20)).strftime('%b %d %H:%M:%S %Y GMT')}

    def test_configured_origin_uses_verified_tls_and_reports_expiration_only(self):
        value = ext.probe('https_business'); self.assertEqual(value['status'], 'ok'); self.assertGreater(value['certificate_remaining_days'], 18)
        self.assertIn('certificate_expires_at', value); self.connect.assert_called_with(('business.test', 443), timeout=ext.IO_TIMEOUT)
        self.assertEqual(self.context.wrap_socket.call_args.kwargs['server_hostname'], 'business.test')
        self.assertEqual(self.create_context.call_count, 1)
        self.assertTrue(self.context.check_hostname); self.assertEqual(self.context.verify_mode, ssl.CERT_REQUIRED)
        self.assertNotIn('key', json.dumps(value))

    def test_expired_and_untrusted_certificate_never_report_ok(self):
        self.peer.getpeercert.return_value = {'notAfter': 'Jan 01 00:00:00 2020 GMT'}
        self.assertEqual(ext.probe('https_business')['code'], 'certificate_expired')
        error = ssl.SSLCertVerificationError('private-sentinel'); error.verify_code = 10
        self.context.wrap_socket.side_effect = error
        value = ext.probe('https_business'); self.assertEqual(value['code'], 'certificate_expired'); self.assertNotIn('private-sentinel', json.dumps(value))
        error.verify_code = 62; self.assertEqual(ext.probe('https_business')['code'], 'certificate_invalid')

    def test_missing_http_and_invalid_origins_do_not_connect(self):
        for origin, status in [('', 'not_configured'), ('http://localhost', 'error'),
                                          ('https://secret@bad.test', 'error')]:
            with patch.dict(os.environ, {'GEMAPI_PUBLIC_ORIGIN': origin}):
                value = ext.probe('https_business'); self.assertEqual(value['status'], status); self.assertFalse(value['network_attempted'])
        self.connect.assert_not_called()
