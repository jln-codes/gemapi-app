import json
from pathlib import Path
import shutil
import subprocess
import unittest


FRONTEND_DIRECTORY = Path(__file__).resolve().parents[1] / "frontend"


class TopNavigationTest(unittest.TestCase):
    def test_optional_pwa_settings_are_guarded_and_incompatible(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        program = r'''
const assert = require("node:assert/strict");
const { createController } = require("./webapp/frontend/js/top-navigation.js");
let standalone = false;
const doc = { activeElement: null, addEventListener() {} };
function entry(name) {
  return {
    toggleButton: { addEventListener() {}, focus() { doc.activeElement = name; } },
    closeButton: { addEventListener() {} },
    panel: { contains() { return false; } },
    setOpen(open) { this.open = open; },
  };
}
const entries = Object.fromEntries(
  ["heritage", "editor", "ai", "settings"].map((name) => [name, entry(name)]),
);
entries.settings.canOpen = () => standalone;
const controller = createController({ entries, documentTarget: doc });
controller.setLayout(390, 844);
controller.open("heritage");
controller.open("settings");
assert.equal(controller.getState().settings, false);
assert.equal(controller.getState().heritage, true);
standalone = true;
controller.open("settings");
assert.deepEqual(controller.getState(), {
  heritage: false, ai: false, settings: true, editor: false,
});
controller.open("editor");
assert.equal(controller.getState().settings, false);
controller.open("settings");
controller.open("ai");
assert.equal(controller.getState().settings, false);
controller.open("settings");
controller.setLayout(1200, 800);
controller.open("heritage");
assert.equal(controller.getState().settings, false);
controller.open("settings");
assert.equal(controller.getState().heritage, false);
controller.close("settings");
assert.equal(controller.getState().settings, false);
const base = createController({ entries: { heritage: entry("heritage") }, documentTarget: doc });
assert.deepEqual(base.getState(), { heritage: false });
'''
        subprocess.run([node, "-e", program], cwd=FRONTEND_DIRECTORY.parents[1], check=True)

    def test_responsive_modes_transitions_and_focus(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        program = r'''
const assert = require("node:assert/strict");
const { createController, layoutMode } = require("./webapp/frontend/js/top-navigation.js");
const dimensions = [[390,844], [844,390], [768,1024], [820,1180],
  [1024,768], [1180,820], [1366,768], [1920,1080]];
assert.deepEqual(dimensions.map(([w,h]) => layoutMode(w,h)), [
  "single-tool", "split-docked", "split-balanced", "split-balanced",
  "split-docked", "split-docked", "split-docked", "split-docked"]);
assert.equal(layoutMode(699, 900), "single-tool");
assert.equal(layoutMode(700, 900), "split-balanced");
assert.equal(layoutMode(960, 1200), "split-docked");
const doc = { activeElement: null, addEventListener() {} };
let lastMode;
const entries = Object.fromEntries(["heritage", "create", "tools", "ai", "editor"]
  .map(name => [name, {
    hidden: true, ariaExpanded: "false", draft: "unchanged",
    panel: { contains(element) { return element?.owner === name; } },
    toggleButton: { addEventListener() {}, focus() { doc.activeElement = { toggle: name }; } },
    setOpen(open) { this.hidden = !open; this.ariaExpanded = String(open); },
  }]));
const controller = createController({ entries, documentTarget: doc,
  additionalCompatiblePairs: [["heritage", "ai"], ["tools", "ai"]],
  onChange(state, mode) {
    lastMode = mode;
    for (const [name, open] of Object.entries(state)) {
      assert.equal(entries[name].hidden, !open);
      assert.equal(entries[name].ariaExpanded, String(open));
    }
  },
});
const open = () => Object.entries(controller.getState()).filter(([, v]) => v).map(([k]) => k);
controller.setLayout(390, 844);
controller.open("tools");
controller.open("ai");
assert.deepEqual(open(), ["ai"]);
controller.open("tools");
assert.deepEqual(open(), ["tools"]);
controller.setLayout(768, 1024);
controller.open("ai");
assert.deepEqual(open(), ["tools", "ai"]);
assert.equal(lastMode, "split-balanced");
doc.activeElement = { owner: "tools" };
controller.setLayout(390, 844);
assert.deepEqual(open(), ["ai"]);
assert.equal(doc.activeElement.toggle, "ai");
controller.setLayout(844, 390);
assert.deepEqual(open(), ["ai"]); // aucun panneau rouvert implicitement
controller.open("tools");
assert.deepEqual(open(), ["tools", "ai"]);
assert.equal(lastMode, "split-docked");
controller.setLayout(390, 844);
assert.deepEqual(open(), ["tools"]); // dernier ouvert conservé dans l'autre sens
controller.setLayout(768, 1024);
controller.open("heritage");
controller.open("create");
assert.deepEqual(open(), ["heritage", "create"]);
controller.close("create");
controller.open("editor");
assert.deepEqual(open(), ["heritage", "editor"]);
doc.activeElement = { owner: "heritage" };
controller.setLayout(390, 844);
assert.deepEqual(open(), ["editor"]);
assert.equal(doc.activeElement.toggle, "editor");
assert.equal(entries.editor.draft, "unchanged");
controller.open("heritage");
assert.deepEqual(open(), ["heritage"]);
controller.open("editor");
assert.deepEqual(open(), ["editor"]);
controller.setLayout(1024, 768);
controller.open("heritage");
assert.deepEqual(open(), ["heritage", "editor"]);
controller.close("editor");
controller.open("ai");
assert.deepEqual(open(), ["heritage", "ai"]);
controller.setLayout(390, 844);
assert.deepEqual(open(), ["ai"]);
controller.open("tools");
assert.deepEqual(open(), ["tools"]);
doc.activeElement = { owner: "tools" };
controller.close("tools");
assert.deepEqual(open(), []);
assert.equal(doc.activeElement.toggle, "tools");
'''
        subprocess.run([node, "-e", program], cwd=FRONTEND_DIRECTORY.parents[1], check=True)

    def test_fixed_menu_position_tracks_anchor_and_stays_inside_viewport(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible pour le test de navigation frontend.")

        program = r'''
const { fixedMenuPosition } = require("./webapp/frontend/js/top-navigation.js");
process.stdout.write(JSON.stringify({
  regular: fixedMenuPosition({ left: 120, bottom: 64 }, 288, 844),
  clippedRight: fixedMenuPosition({ left: 700, bottom: 64 }, 288, 844),
  scrolledLeft: fixedMenuPosition({ left: -40, bottom: 64 }, 288, 844),
}));
'''
        result = json.loads(
            subprocess.check_output(
                [node, "-e", program],
                cwd=FRONTEND_DIRECTORY.parents[1],
                text=True,
                encoding="utf-8",
            )
        )
        self.assertEqual(result["regular"], {"left": 120, "top": 64})
        self.assertEqual(result["clippedRight"], {"left": 548, "top": 64})
        self.assertEqual(result["scrolledLeft"], {"left": 8, "top": 64})

    def test_controller_accepts_page_specific_entry_sets(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        program = r'''
const assert = require("node:assert/strict");
const { createController } = require("./webapp/frontend/js/top-navigation.js");
const documentTarget = { activeElement: null, addEventListener() {} };
const makeEntry = () => ({
  toggleButton: { addEventListener() {} },
  setOpen(open) { this.open = open; },
});
const entries = { heritage: makeEntry(), tools: makeEntry(), ai: makeEntry() };
const controller = createController({ entries, documentTarget, additionalCompatiblePairs: [["tools","ai"]] });
controller.setLayout(1000, 700);
controller.open("tools");
controller.open("ai");
assert.deepEqual(controller.getState(), { heritage: false, tools: true, ai: true });
controller.open("heritage");
assert.deepEqual(controller.getState(), { heritage: true, tools: false, ai: false });
'''
        subprocess.run(
            [node, "-e", program],
            cwd=FRONTEND_DIRECTORY.parents[1],
            check=True,
        )


if __name__ == "__main__":
    unittest.main()
