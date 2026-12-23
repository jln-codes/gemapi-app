from pathlib import Path
import re
import unittest


FRONTEND = Path(__file__).resolve().parents[1] / "frontend"


class MapUiContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.page = (FRONTEND / "map.html").read_text(encoding="utf-8")
        cls.styles = (FRONTEND / "css" / "app.css").read_text(encoding="utf-8")
        cls.legend_styles = (
            FRONTEND / "css" / "map-disorder-legend.css"
        ).read_text(encoding="utf-8")
        cls.layer_controls = (
            FRONTEND / "js" / "map-layer-controls.js"
        ).read_text(encoding="utf-8")
        cls.service_worker = (
            FRONTEND / "service-worker.js"
        ).read_text(encoding="utf-8")

    def test_disorders_have_one_public_legend_control_and_three_internal_toggles(self):
        self.assertEqual(self.page.count("data-disorder-layer-master"), 1)
        self.assertEqual(self.page.count("data-disorder-layer-toggle"), 3)
        self.assertIn("<span>Désordres</span>", self.page)
        self.assertNotIn("Désordres ponctuels", self.page)

    def test_disorder_urgency_legend_is_collapsed_accessible_and_cached(self):
        self.assertIn('class="legend-disorders-toggle"', self.page)
        self.assertIn('aria-expanded="false"', self.page)
        self.assertIn('aria-controls="legend-disorder-urgencies"', self.page)
        self.assertIn('id="legend-disorder-urgencies"', self.page)
        self.assertIn('href="/static/css/map-disorder-legend.css"', self.page)
        self.assertEqual(
            self.service_worker.count('"/static/css/map-disorder-legend.css"'),
            1,
        )

    def test_disorder_urgency_legend_uses_the_canonical_palette(self):
        self.assertIn("urgencyStyle.resolve(id)", self.layer_controls)
        urgency_function = self.layer_controls.split(
            "function disorderUrgencyLegendItems", 1
        )[1].split("function createDisclosure", 1)[0]
        self.assertNotRegex(
            urgency_function,
            re.compile(r"#[0-9a-fA-F]{6}"),
        )
        self.assertIn(
            "background: var(--legend-urgency-color)", self.legend_styles
        )
        self.assertIn(
            "border: 2px solid var(--legend-urgency-border)",
            self.legend_styles,
        )

    def test_entity_forms_share_presentation_without_merging_panel_types(self):
        data_page = (FRONTEND / "data.html").read_text()
        self.assertIn('id="business-editor-content"', self.page)
        self.assertIn('src="/static/js/map-editing.js"', self.page)
        self.assertIn('src="/static/js/base-editing.js"', data_page)
        self.assertIn('class="data-page"', data_page)
        source = (FRONTEND / "js" / "entity-form-view.js").read_text()
        for section in ("identification", "attachments", "geometry", "characteristics", "actions"):
            self.assertIn(section, source)
        self.assertIn('role", "status"', source)
        self.assertIn('EntityFormView.create', (FRONTEND / "js" / "map-editing.js").read_text())
        base_editor = (FRONTEND / "js" / "base-editing.js").read_text()
        self.assertIn('base-editor-fields', base_editor)
        self.assertIn('EntityFormView.create', base_editor)
        self.assertIn('EntityFormView.bindEditingFields', base_editor)
        self.assertNotIn('function addField', base_editor)
        self.assertNotIn('base-editor-fields', (FRONTEND / "js" / "map-editing.js").read_text())
        base_styles, _responsive_styles = self.styles.split(
            "/* Responsive et container queries", 1
        )
        forms_styles = (FRONTEND / "css" / "entity-forms.css").read_text()
        for selector in (".entity-form", ".entity-form__field", ".entity-form__message",
                         ".entity-form__geometry", ".entity-form__actions"):
            self.assertIn(selector, forms_styles)
        self.assertIn("body.pwa-standalone .entity-form__geometry-methods .geometry-method-button",
                      forms_styles)
        self.assertIn(".app-modal-dialog", (
            FRONTEND / "css" / "modal.css"
        ).read_text(encoding="utf-8"))
        self.assertNotIn(".app-modal-dialog", base_styles)

    def test_disorder_selector_has_visible_accessible_sections(self):
        selector = (FRONTEND / "js" / "relation-selector.js").read_text(
            encoding="utf-8"
        )
        self.assertIn('selectedLabel = "Désordres associés"', selector)
        self.assertIn('searchFieldLabel.textContent = searchLabel', selector)
        self.assertIn('resultsTitle.textContent = "Résultats de la recherche"', selector)
        self.assertIn('container.setAttribute("aria-busy", "true")', selector)
        self.assertEqual(self.service_worker.count('"/static/css/app.css"'), 1)

    def test_business_layers_precede_a_discrete_external_group(self):
        business = self.page.index('id="legend-business-layers"')
        external = self.page.index('class="legend-external-group"')
        self.assertLess(business, external)
        self.assertIn("Pluviomètres Infoclimat", self.page[external:])
        self.assertIn("Stations Hub'Eau", self.page[external:])
        self.assertIn("Prévisions Météo-France", self.page[external:])
        self.assertTrue(self.page[external:].startswith('class="legend-external-group" data-capability="external-map-layers"'))
        context = self.page[self.page.index('id="legend-territories"'):business]
        self.assertIn('id="lidar-legend-item"', context)
        self.assertEqual(context.count('class="legend-opacity"'), 4)
        self.assertNotIn("data-terr-locate", self.page)
        self.assertIn("border-top: 1px solid var(--app-separator)", self.styles)

    def test_category_colors_are_central_and_urgency_palette_remains_separate(self):
        for key in (
            "digues", "desordres", "parties_physiques", "equipements-mesure",
            "structures_constitutives", "troncons_virtuels", "ouvrages-particuliers", "cheminements",
            "vegetation", "zones-stockage", "prestations",
        ):
            self.assertIn(f'{key}: Object.freeze' if "-" not in key else f'"{key}": Object.freeze', self.layer_controls)
        self.assertIn('desordres: Object.freeze({ color: "#c92f3c"', self.layer_controls)
        self.assertIn('vegetation: Object.freeze({ color: "#3f7d44"', self.layer_controls)
        self.assertIn('"zones-stockage": Object.freeze({ color: "#1769aa"', self.layer_controls)
        self.assertIn("urgencyStyle.resolve(id)", self.layer_controls)

    def test_point_marker_uses_the_canonical_urgency_variables(self):
        rule = self.styles.split(".desordre-point-marker span {", 1)[1].split("}", 1)[0]
        self.assertIn("background: var(--disorder-urgency-color", rule)
        self.assertIn("border: 2px solid var(--disorder-urgency-border", rule)
        self.assertNotIn("box-shadow", rule)

    def test_responsive_rules_remain_the_last_css_section(self):
        responsive = self.styles.split(
            "/* Responsive et container queries", 1
        )[1]
        self.assertIn('main[data-layout="single-tool"] .pwa-settings-panel', responsive)


if __name__ == "__main__":
    unittest.main()
