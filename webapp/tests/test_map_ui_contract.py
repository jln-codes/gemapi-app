from pathlib import Path
import re
import json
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

    def test_classifications_use_the_same_accessible_disclosure_and_symbols(self):
        for expression in ('button.setAttribute("aria-controls", panel.id)', 'button.setAttribute("aria-expanded"',
                           'panel.hidden = !expanded', 'symbolsHtml(key,cartography.family(key).geometries',
                           'defaultUrgencyStyle.LEVELS', 'cartography.charter.prestations.statuts'):
            self.assertIn(expression, self.layer_controls)
        self.assertIn('href="/static/css/map-disorder-legend.css"', self.page)
        self.assertEqual(self.service_worker.count('"/static/css/map-disorder-legend.css"'), 1)
        self.assertIn('.legend-categories[hidden]', self.legend_styles)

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
        self.assertIn('[data-presentation="terrain"] .entity-form__geometry-toolbar', forms_styles)
        self.assertIn('commands.dataset.geometryToolbar', source)
        self.assertIn('headerActions.append(context, navigation)', source)
        self.assertIn('element.append(headerActions, messages, general)', source)
        self.assertIn('.entity-form__command-bar', forms_styles)
        self.assertIn('actionRegion(document,"submit",actions)', source)
        self.assertIn(".app-modal-dialog", (
            FRONTEND / "css" / "modal.css"
        ).read_text(encoding="utf-8"))
        self.assertNotIn(".app-modal-dialog", base_styles)

    def test_feature_hosts_use_the_named_ports(self):
        js = FRONTEND / "js"
        for name in ("map-editing", "base-editing", "map-consultation", "pwa-followup"):
            source = (js / f"{name}.js").read_text()
            self.assertNotIn("view.extensions", source, name)
        edit = (js / "map-editing.js").read_text()
        self.assertIn("view.navigation.append(api.compareLink(", edit)
        self.assertIn("view.destructive.append(remove)", edit)
        self.assertIn("RelationSelector.optionPicker", (js / "editing.js").read_text())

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
        context = self.page[self.page.index('id="legend-territories"'):self.page.index('id="legend-basemaps"')]
        self.assertIn('id="lidar-legend-item"', context)
        self.assertEqual(context.count('class="legend-opacity"'), 4)
        self.assertNotIn("data-terr-locate", self.page)
        self.assertIn("border-top: 1px solid var(--app-separator)", self.styles)

    def test_category_colors_are_central_and_urgency_palette_remains_separate(self):
        charter = json.loads((FRONTEND.parents[1] / "gemapi/cartography/charter.json").read_text())
        families = {family["id"] for family in charter["families"]}
        self.assertEqual(len(families), 23)
        self.assertIn("cartography.pathStyle", self.layer_controls)
        self.assertIn("cartography.legendSymbol", self.layer_controls)
        self.assertIn("defaultUrgencyStyle.LEVELS", self.layer_controls)

    def test_point_marker_uses_the_canonical_svg(self):
        self.assertIn("cartography.marker(part,options)", self.layer_controls)
        self.assertIn("iconAnchor:[mark.size/2,mark.size/2]", self.layer_controls)
        self.assertIn('"/static/js/cartographic-charter-data.js"', self.service_worker)
        self.assertIn('"/static/js/cartographic-style.js"', self.service_worker)

    def test_responsive_rules_remain_the_last_css_section(self):
        responsive = self.styles.split(
            "/* Responsive et container queries", 1
        )[1]
        self.assertIn('main[data-layout="single-tool"] .pwa-settings-panel', responsive)


if __name__ == "__main__":
    unittest.main()
