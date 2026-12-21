from pathlib import Path
import shutil
import subprocess
import unittest


PROJECT_DIRECTORY = Path(__file__).resolve().parents[2]
FRONTEND_DIRECTORY = PROJECT_DIRECTORY / "webapp" / "frontend"


class HeritageSelectionSyncTest(unittest.TestCase):
    def test_preference_and_bidirectional_coordination(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")

        program = r'''
const assert = require("node:assert/strict");
const Sync = require("./webapp/frontend/js/heritage-selection-sync.js");

const stored = new Map();
globalThis.sessionStorage = {getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)};
function busPair() {
  const listeners = [new Map(),new Map()];
  return [0,1].map(index=>({
    publications: [],
    publish(type,payload) {this.publications.push({type,payload}); listeners[1-index].get(type)?.(payload);},
    subscribe(type,callback) {listeners[index].set(type,callback); return ()=>listeners[index].delete(type);},
  }));
}
const selection = id => ({excluded:{systemes:[id]}});
function heritage(initial) {
  let current = initial;
  return {getSelection:()=>current,applySelection(next){current=next; return true;}};
}
const [mapBus,baseBus] = busPair();
const map = heritage(selection("map")), base = heritage(selection("base"));
const mapSync = Sync.bindScope(mapBus,"session",map);
const baseSync = Sync.bindScope(baseBus,"session",base);
assert.deepEqual(base.getSelection(),map.getSelection());
const baseCount = baseBus.publications.length;
mapSync.publish(selection("from-map"));
assert.deepEqual(base.getSelection(),selection("from-map"));
assert.equal(baseBus.publications.length,baseCount);
baseSync.publish(selection("from-base"));
assert.deepEqual(map.getSelection(),selection("from-base"));
const terrain = heritage({excluded:{}});
const terrainSync = Sync.bindScope(null,"session",terrain,{terrain:true});
terrainSync.publish(selection("terrain"));
assert.deepEqual(map.getSelection(),selection("from-base"));
mapSync.close(); baseSync.close(); terrainSync.close();
'''
        subprocess.run([node, "-e", program], cwd=PROJECT_DIRECTORY, check=True)

    def test_selection_normalization(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")

        program = r'''
const assert = require("node:assert/strict");
const HeritagePanel = require("./webapp/frontend/js/heritage-panel.js");
assert.deepEqual(HeritagePanel.normalizeSelection({excluded:{systemes:["s1","s1"], ah:[], cours_eau:["r1"]}}),
  {excluded:{systemes:["s1"], cours_eau:["r1"]}});
assert.equal(HeritagePanel.normalizeSelection({tronconIds:["t1"]}), null);
assert.equal(HeritagePanel.normalizeSelection({excluded:{cours_eau:[null]}}), null);
assert.equal(HeritagePanel.normalizeSelection({excluded:{inconnu:["x"]}}), null);
'''
        subprocess.run([node, "-e", program], cwd=PROJECT_DIRECTORY, check=True)

    def test_both_pages_load_settings_and_sync_before_their_entry_point(self):
        header = (FRONTEND_DIRECTORY / "js" / "app-header.js").read_text(
            encoding="utf-8"
        )
        self.assertIn('id="interface-theme"', header)
        self.assertNotIn('id="sync-heritage-selection"', header)
        for name, entry_point in (("map.html", "map-consultation.js"), ("data.html", "data-view.js")):
            page = (FRONTEND_DIRECTORY / name).read_text(encoding="utf-8")
            with self.subTest(page=name):
                self.assertIn('src="/static/js/app-header.js"', page)
                self.assertLess(
                    page.index('src="/static/js/heritage-panel.js"'),
                    page.index('src="/static/js/heritage-selection-sync.js"'),
                )
                self.assertLess(
                    page.index('src="/static/js/heritage-selection-sync.js"'),
                    page.index(f'src="/static/js/{entry_point}"'),
                )


if __name__ == "__main__":
    unittest.main()
