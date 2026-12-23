import json
import shutil
import subprocess
import unittest
from pathlib import Path


FRONTEND = Path(__file__).resolve().parents[1] / "frontend"


class EntityNavigationTest(unittest.TestCase):
    def test_navigation_starts_after_all_business_editors_have_registered(self):
        page = (FRONTEND / 'map.html').read_text()
        scripts = ['map-editing.js', 'entity-navigation.js', 'map-consultation.js', 'technical-shell.js']
        offsets = [page.index(f'<script src="/static/js/{name}"') for name in scripts]
        self.assertEqual(offsets, sorted(offsets))
        consultation = (FRONTEND / 'js/map-consultation.js').read_text()
        self.assertLess(consultation.index('MapEditing.mount('), consultation.index('await formEditor.resume()'))
        self.assertLess(consultation.index('await formEditor.resume()'), consultation.index('await inspect(family,id,{reveal:true})'))

    def test_explicit_position_and_login_search_are_bounded(self):
        module = FRONTEND / "js" / "entity-navigation.js"
        program = f"""
const assert = require('node:assert/strict');
const Navigation = require({json.dumps(str(module))});
assert.deepEqual(Navigation.positionFromSearch('?lat=0&lon=0&zoom=0'), {{lat:0,lon:0,zoom:0}});
for (const invalid of ['lat=90.01&lon=1&zoom=4', 'lat=%20&lon=0&zoom=1',
    'lat=0&lon=180.1&zoom=8', 'lat=0&lon=0&zoom=25', 'lat=1&lon=0&zoom=1.5', 'lat=0&lon=0']) {{
  assert.equal(Navigation.positionFromSearch(invalid), null);
}}
const query = Navigation.mapSearch('lat=45.5&lon=4.25&zoom=10&entity=cours_eau&id='
  + '00000000-0000-4000-8000-000000000001&retour=https%3A%2F%2Fexample.test&extra=1');
assert.equal(query, 'lat=45.5&lon=4.25&zoom=10&entity=cours_eau&id=00000000-0000-4000-8000-000000000001');
assert.equal(Navigation.mapSearch('entity=/admin&id=bad&next=https://example.test'), '');
const report = 'entity=digues&id=00000000-0000-4000-8000-000000000001&report=1';
assert.equal(Navigation.fromSearch(report).report, true);
assert.equal(Navigation.mapSearch(report), report);
const tool = Navigation.toolUrl('print-map', {{entityClass:'systemes',id:'00000000-0000-4000-8000-000000000001'}});
assert.ok(tool.startsWith('/carte?tool=print-map&'));
assert.equal(Navigation.fromSearch(tool.split('?')[1]).tool,'print-map');
assert.equal(Navigation.fromSearch('?tool=prestation-report').tool,'prestation-report');
assert.equal(Navigation.fromSearch('?tool=unknown'),null);
assert.equal(Navigation.mapSearch('?tool=offline-consultation'),'tool=offline-consultation');

assert.equal(Navigation.automaticUrl('/base?'+report,{{view:'data',mode:'minimal'}}),'/base');
"""
        subprocess.run(["node", "-e", program], check=True, timeout=30, capture_output=True, text=True)

    def test_automatic_address_modes_do_not_restrict_incoming_links(self):
        module = FRONTEND / "js" / "entity-navigation.js"
        program = f"""
const assert = require('node:assert/strict');
const N = require({json.dumps(str(module))});
const id = '00000000-0000-4000-8000-000000000701';
const href = '/carte?lang=fr&lat=43.62&lon=4.71&zoom=16&entity=vegetation&id='+id;
const position = {{lat:43.62,lon:4.71,zoom:16}};
const selected = {{entityClass:'vegetation',id}};
assert.equal(N.fromSearch(href.split('?')[1]).id,id);
assert.equal(N.automaticUrl(href,{{view:'map',mode:'minimal',position,selected}}),'/carte?lang=fr');
assert.equal(N.automaticUrl(href,{{view:'map',mode:'position',position,selected}}),
  '/carte?lang=fr&lat=43.620000&lon=4.710000&zoom=16');
assert.equal(N.automaticUrl(href,{{view:'map',mode:'object',position,selected}}),
  '/carte?lang=fr&lat=43.620000&lon=4.710000&zoom=16&entity=vegetation&id='+id);
assert.equal(N.automaticUrl(href,{{view:'map',mode:'object',selected}}),
  '/carte?lang=fr&entity=vegetation&id='+id);
assert.equal(N.automaticUrl('/base?lang=fr&lat=2&entity=vegetation&id='+id,
  {{view:'data',mode:'object',position,selected}}),'/base?lang=fr&entity=vegetation&id='+id);
assert.equal(N.automaticUrl(href,{{view:'map',mode:'object',position,selected:{{entityClass:'inconnue',id}}}}),
  '/carte?lang=fr&lat=43.620000&lon=4.710000&zoom=16');
assert.equal(N.automaticUrl('/base?lang=fr&entity=vegetation',{{view:'data',mode:'minimal'}}),
  '/base?lang=fr');
"""
        subprocess.run(["node", "-e", program], check=True, timeout=30, capture_output=True, text=True)

    def test_explicit_category_contract_and_business_base(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        module = FRONTEND / "js" / "entity-navigation.js"
        program = f"""
const Navigation = require({json.dumps(str(module))});
const id = '00000000-0000-4000-8000-000000000701';
const urls = Navigation.ENTITY_CLASSES.map(entityClass => Navigation.mapUrl(entityClass, id, {{origin:'https://example.test'}}));
const parsed = Navigation.fromSearch('?lang=fr&entity=vegetation&id=' + id);
const errors = [];
for (const search of ['?entity=vegetation', '?entity=unknown&id=' + id, '?entity=vegetation&id=no']) {{
  try {{ Navigation.fromSearch(search); }} catch (error) {{ errors.push(error.message); }}
}}
process.stdout.write(JSON.stringify({{classes:Navigation.ENTITY_CLASSES, urls, parsed, errors}}));
"""
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        active = set("communes cours_eau systemes digues parties_physiques structures_constitutives troncons_virtuels ah ah_ouvrage ah_stockage ah_sections "
                     "milieux_naturels vegetation cheminements ouvrages_hydrauliques ouvrages_particuliers "
                     "equipements_mesure reseaux_equipements prestations desordres observations photos".split())
        self.assertCountEqual(result["classes"], active)
        self.assertEqual(result["parsed"], {
            "entityClass": "vegetation",
            "id": "00000000-0000-4000-8000-000000000701",
        })
        for entity_class, url in zip(result["classes"], result["urls"]):
            self.assertEqual(
                url,
                f"/carte?entity={entity_class}&id=00000000-0000-4000-8000-000000000701",
            )
        self.assertEqual(len(result["errors"]), 3)

    def test_entry_points_and_precache_load_the_shared_contract(self):
        data = (FRONTEND / "data.html").read_text(encoding="utf-8")
        map_page = (FRONTEND / "map.html").read_text(encoding="utf-8")
        worker = (FRONTEND / "service-worker.js").read_text(encoding="utf-8")
        resource = '/static/js/entity-navigation.js'
        self.assertIn(resource, data)
        self.assertIn(resource, map_page)
        self.assertIn(f'"{resource}"', worker)
        self.assertIn('id="data-entity-detail"', data)
        self.assertIn('/static/js/base-detail-controller.js', data)
        self.assertIn('/static/js/map-consultation.js', map_page)


if __name__ == "__main__":
    unittest.main()
