import json
from pathlib import Path
import re
import shutil
import subprocess
import unittest


FRONTEND_DIRECTORY = Path(__file__).resolve().parents[1] / "frontend"


class DataViewBuilderFrontendTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.page = (FRONTEND_DIRECTORY / "data.html").read_text(encoding="utf-8")
        cls.script = (FRONTEND_DIRECTORY / "js" / "data-view-builder.js").read_text(
            encoding="utf-8"
        )
        cls.data_script = (FRONTEND_DIRECTORY / "js" / "data-view.js").read_text(
            encoding="utf-8"
        )
        cls.css = (FRONTEND_DIRECTORY / "css" / "app.css").read_text(
            encoding="utf-8"
        )

    def test_builder_structure_replaces_the_views_placeholder(self):
        for identifier in (
            "data-view-builder-workspace",
            "data-view-root",
            "view-field-dialog",
            "view-picker-fields",
            "view-add-filter",
            "view-mode",
            "data-view-add-field",
            "data-view-field-list",
            "data-view-resizer",
            "data-view-result-table",
        ):
            self.assertIn(f'id="{identifier}"', self.page)
        self.assertNotIn('id="data-placeholder"', self.page)
        self.assertIn("Ajoutez un champ pour construire la vue.", self.page)
        self.assertIn('role="separator"', self.page)
        self.assertIn('aria-orientation="horizontal"', self.page)
        builder = self.page.split('id="data-view-builder-workspace"', 1)[1].split('id="data-entity-detail"', 1)[0]
        self.assertNotIn("leaflet", builder.casefold())
        self.assertNotIn('src="/static/js/map.js"', self.page)

    def test_builder_uses_shared_table_style_and_remains_beside_ai(self):
        self.assertEqual(self.page.count('class="data-grid-table"'), 1)
        self.assertIn(
            'class="data-view-result-scroll data-grid-scroll"', self.page
        )
        self.assertIn(".data-grid-table", self.css)
        self.assertNotIn(".data-view-result .data-grid-table", self.css)
        self.assertNotIn(".data-view-result > .data-grid-scroll", self.css)
        self.assertLess(
            self.page.index('id="data-view-builder-workspace"'),
            self.page.index('id="ai-panel"'),
        )
        self.assertIn(
            'main.data-page[data-layout="single-tool"].ai-open .data-view-builder-workspace',
            self.css,
        )

    def test_workspace_has_a_real_resizable_vertical_split(self):
        def rule(selector):
            match = re.search(rf"(?m)^{re.escape(selector)}\s*\{{([^}}]+)\}}", self.css)
            self.assertIsNotNone(match)
            return match.group(1)

        workspace_rule = rule(".data-view-builder-workspace")
        builder_rule = rule(".data-view-builder")
        resizer_rule = rule(".data-view-resizer")
        result_rule = rule(".data-view-result")

        self.assertIn("display: flex", workspace_rule)
        self.assertIn("flex-direction: column", workspace_rule)
        self.assertIn("height: 100%", workspace_rule)
        self.assertIn("flex: 0 0 var(--data-view-builder-height)", builder_rule)
        self.assertIn("min-height: 5.5rem", builder_rule)
        self.assertIn("flex: 0 0 0.5rem", resizer_rule)
        self.assertIn("cursor: row-resize", resizer_rule)
        self.assertIn("flex: 1 1 0", result_rule)
        self.assertIn("min-height: 7.5rem", result_rule)

        builder_position = self.page.index('class="data-view-builder"')
        resizer_position = self.page.index('id="data-view-resizer"')
        result_position = self.page.index('class="data-view-result"')
        self.assertLess(builder_position, resizer_position)
        self.assertLess(resizer_position, result_position)

    def test_catalog_selection_order_filter_and_resize_helpers(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("Node.js indisponible")
        module_path = FRONTEND_DIRECTORY / "js" / "data-view-builder.js"
        program = f'''const Builder = require({json.dumps(str(module_path))});
const catalog = Builder.normalizeCatalog({{
  default_root: "desordres",
  roots: [{{ id: "digues", label: "Digues" }}, {{ id: "desordres", label: "Désordres" }}],
  tables: [
  {{ id: "desordres", label: "Désordres", fields: [
    {{ id: "designation", label: "Désignation", type: "text" }},
    {{ id: "type", label: "Type", type: "text" }}
  ] }},
  {{ id: "digues", label: "Digues", fields: [
    {{ id: "designation", label: "Désignation", type: "text" }}
  ] }}
] }});
let selected = Builder.addSelectedField([], "desordres", "type");
selected = Builder.addSelectedField(selected, "digues", "designation");
selected = Builder.addSelectedField(selected, "desordres", "designation");
const ordered = selected.map((field) => `${{field.table}}.${{field.field}}`);
const remainingDisorderFields = Builder.availableFields(catalog, "desordres", selected);
selected = Builder.removeSelectedField(selected, 1);
process.stdout.write(JSON.stringify({{
  roots: catalog.roots.map((root) => root.id),
  tableFields: catalog.tables.map((table) => [table.id, table.fields.map((field) => field.id)]),
  ordered,
  afterRemoval: selected.map((field) => `${{field.table}}.${{field.field}}`),
  remainingDisorderFields,
  low: Builder.clampBuilderHeight(10, 500),
  high: Builder.clampBuilderHeight(490, 500),
}}));'''
        result = json.loads(subprocess.check_output([node, "-e", program], text=True))

        self.assertEqual(
            result["roots"], ["digues", "desordres"],
        )
        self.assertEqual(
            result["tableFields"],
            [["desordres", ["designation", "type"]], ["digues", ["designation"]]],
        )
        self.assertEqual(
            result["ordered"],
            ["desordres.type", "digues.designation", "desordres.designation"],
        )
        self.assertEqual(
            result["afterRemoval"], ["desordres.type", "desordres.designation"]
        )
        self.assertEqual(result["remainingDisorderFields"], [])
        self.assertEqual(result["low"], 88)
        self.assertEqual(result["high"], 372)

    def test_add_remove_query_and_heritage_wiring_are_explicit(self):
        self.assertIn('fetchJson("/api/data/view-catalog")', self.script)
        self.assertIn('fetchJson("/api/data/view-query"', self.script)
        self.assertIn(
            "heritage_exclusions:activeDefinition.heritageExclusions",
            self.script,
        )
        self.assertIn("page_size: 100", self.script)
        self.assertIn('querySelector(".data-view-result-scroll")', self.script)
        self.assertNotIn('id="data-view-previous"', self.page)
        self.assertNotIn('id="data-view-next"', self.page)
        self.assertNotIn("Précédente", self.page)
        self.assertNotIn("Suivante", self.page)
        self.assertIn("builder.prepareStatisticsView({root, archive, patrimoine:activeScope", self.data_script)
        self.assertIn('builder.setOpen(mode === "views")', self.data_script)

    def test_shared_picker_and_explicit_filter_scope(self):
        self.assertIn('id="view-field-dialog"', self.page)
        self.assertNotIn('id="data-view-table"', self.page)
        self.assertIn('value="associated"', self.page)
        self.assertIn('value="primary"', self.page)
        self.assertIn('showPicker("columns")', self.script)
        self.assertIn('showPicker("filter")', self.script)
        self.assertIn('if (generation !== requestSequence)', self.script)
        self.assertIn('loadingRequest?.generation === generation', self.script)


if __name__ == "__main__":
    unittest.main()
