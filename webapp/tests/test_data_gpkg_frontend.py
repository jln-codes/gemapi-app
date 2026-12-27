import json
from pathlib import Path
import shutil
import subprocess
import unittest


FRONTEND_DIRECTORY = Path(__file__).resolve().parents[1] / "frontend"


class DataGeoPackageFrontendTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.page = (FRONTEND_DIRECTORY / "data.html").read_text(encoding="utf-8")
        cls.data_script = (FRONTEND_DIRECTORY / "js" / "data-view.js").read_text(
            encoding="utf-8"
        )

    def test_export_controls_and_module_are_scoped_to_data(self):
        for identifier in (
            "data-view-export-csv", "data-view-export-gpkg",
            "data-view-export-bar",
        ):
            self.assertIn(f'id="{identifier}"', self.page)
        self.assertIn('src="/static/js/data-gpkg-export.js"', self.page)
        self.assertIn("onDatasetChange:data => exports.forEach(e => e.setDataset(data))", self.data_script)
        self.assertNotIn('src="/static/js/map-consultation.js"', self.page)
        self.assertNotIn('src="/static/js/map-print.js"', self.page)

    def test_views_button_visibility_tracks_complete_result_format(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        module_path = FRONTEND_DIRECTORY / "js" / "data-gpkg-export.js"
        program = f'''const Export = require({json.dumps(str(module_path))});
const button = {{ disabled: false, hidden: false, listeners: {{}},
  addEventListener(name, callback) {{ this.listeners[name] = callback; }},
  closest() {{ return {{ hidden: false }}; }} }};
const status = {{ textContent: "" }};
const controller = Export.createController({{
  button, status,
  fetchImpl: async () => {{ throw new Error("Ne doit pas être appelé"); }},
  documentTarget: {{}}, urlApi: {{}},
}});
const states = [button.hidden];
controller.setDataset({{ root: "digues", exportFormat: "gpkg", fields: [{{table: "digues", field: "designation"}}], entityClasses: ["digues"] }});
states.push(button.hidden);
controller.setDataset({{ root: "desordres", exportFormat: "csv", fields: [{{table: "desordres", field: "designation"}}], entityClasses: ["desordres"] }});
states.push(button.hidden);
process.stdout.write(JSON.stringify({{ states, enabled: !button.disabled }}));'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result, {"states": [True, False, True], "enabled": False})

    def test_export_posts_the_view_definition_not_the_visible_page(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        module_path = FRONTEND_DIRECTORY / "js" / "data-gpkg-export.js"
        program = f'''const Export = require({json.dumps(str(module_path))});
const button = {{ disabled: false, listeners: {{}},
  addEventListener(name, callback) {{ this.listeners[name] = callback; }},
  closest() {{ return {{ hidden: false }}; }} }};
const status = {{ textContent: "" }};
const link = {{ clickCount: 0, click() {{ this.clickCount += 1; }}, remove() {{}} }};
const requests = [];
const controller = Export.createController({{
  button, status,
  fetchImpl: async (url, options) => {{ requests.push({{url, options}}); return {{
    ok: true, headers: {{ get: () => "attachment; filename=vue.gpkg" }},
    blob: async () => ({{ size: 4 }}),
  }}; }},
  documentTarget: {{ createElement: () => link, body: {{ append() {{}} }} }},
  urlApi: {{ createObjectURL: () => "blob:test", revokeObjectURL() {{}} }},
}});
const dataset = {{
  root: "desordres",
  exportFormat: "gpkg",
  fields: [{{ table: "desordres", field: "designation" }}],
  selection: {{ axes: [] }},
  entityClasses: ["desordres"],
  rows: [{{ values: ["Cette page ne doit pas partir"] }}],
}};
controller.setDataset(dataset);
(async () => {{ await controller.exportDataset(); process.stdout.write(JSON.stringify({{
  url: requests[0].url,
  method: requests[0].options.method,
  body: JSON.parse(requests[0].options.body),
  download: link.download,
  clicks: link.clickCount,
  status: status.textContent,
}})); }})();'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result["url"], "/api/data/export-gpkg")
        self.assertEqual(result["method"], "POST")
        self.assertEqual(result["body"]["root"], "desordres")
        self.assertEqual(result["body"]["fields"], [
            {"table": "desordres", "field": "designation"},
        ])
        self.assertEqual(result["body"]["axes"], [])
        self.assertNotIn("entity_classes", result["body"])
        self.assertNotIn("rows", result["body"])
        self.assertEqual(result["download"], "vue.gpkg")
        self.assertEqual(result["clicks"], 1)
        self.assertEqual(result["status"], "GeoPackage téléchargé.")

    def test_csv_export_uses_the_same_complete_view_definition(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        module_path = FRONTEND_DIRECTORY / "js" / "data-gpkg-export.js"
        program = f'''const Export = require({json.dumps(str(module_path))});
const button = {{ disabled: false, listeners: {{}}, addEventListener(name, callback) {{ this.listeners[name] = callback; }} }};
const status = {{ textContent: "" }};
const link = {{ click() {{}}, remove() {{}} }};
const requests = [];
const controller = Export.createCsvController({{
  button, status,
  fetchImpl: async (url, options) => {{ requests.push({{url, options}}); return {{ ok: true, headers: {{ get: () => "attachment; filename=vue.csv" }}, blob: async () => ({{}}) }}; }},
  documentTarget: {{ createElement: () => link, body: {{ append() {{}} }} }},
  urlApi: {{ createObjectURL: () => "blob:test", revokeObjectURL() {{}} }},
}});
controller.setDataset({{ root: "prestations", exportFormat: "csv", fields: [{{table: "photos", field: "date"}}], selection: {{ axes: ["annee"] }} }});
(async () => {{ await controller.exportDataset(); process.stdout.write(JSON.stringify({{url: requests[0].url, body: JSON.parse(requests[0].options.body), status: status.textContent}})); }})();'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))
        self.assertEqual(result["url"], "/api/data/export-csv")
        self.assertEqual(result["body"], {
            "root": "prestations",
            "fields": [{"table": "photos", "field": "date"}],
            "heritage_exclusions": {}, "axes": ["annee"],
        })
        self.assertEqual(result["status"], "CSV téléchargé.")


if __name__ == "__main__":
    unittest.main()
