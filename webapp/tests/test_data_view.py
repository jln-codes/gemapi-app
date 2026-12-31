import json
from pathlib import Path
import shutil
import subprocess
import unittest


FRONTEND_DIRECTORY = Path(__file__).resolve().parents[1] / "frontend"


class DataViewTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.map_page = (FRONTEND_DIRECTORY / "map.html").read_text(encoding="utf-8")
        cls.data_page = (FRONTEND_DIRECTORY / "data.html").read_text(encoding="utf-8")
        cls.data_script = (
            FRONTEND_DIRECTORY / "js" / "data-view.js"
        ).read_text(encoding="utf-8")
        cls.header_script = (
            FRONTEND_DIRECTORY / "js" / "app-header.js"
        ).read_text(encoding="utf-8")
        cls.app_css = (
            FRONTEND_DIRECTORY / "css" / "app.css"
        ).read_text(encoding="utf-8")

    def test_map_and_data_entry_points_have_relative_page_navigation(self):
        self.assertIn('class="map-page" data-interface="map"', self.map_page)
        self.assertIn('class="data-page" data-interface="data"', self.data_page)
        self.assertIn('switchHref: "/base"', self.header_script)
        self.assertIn('switchTarget: "data"', self.header_script)
        self.assertIn('switchLabel: "Base de données"', self.header_script)
        self.assertIn('switchHref: "/carte"', self.header_script)
        self.assertIn('switchTarget: "map"', self.header_script)
        self.assertIn('switchLabel: "Cartographie"', self.header_script)

    def test_interface_action_is_a_direct_link_without_dropdown(self):
        for page, interface_type in ((self.map_page, "map"), (self.data_page, "data")):
            self.assertIn(
                f'<header class="app-header" data-interface="{interface_type}"></header>',
                page,
            )
            self.assertEqual(page.count('src="/static/js/app-header.js"'), 1)
        self.assertEqual(self.header_script.count('class="app-brand view-switcher"'), 1)
        self.assertNotIn("view-switcher-menu", self.header_script)
        self.assertNotIn("view-switcher-toggle", self.header_script)
        self.assertNotIn(".view-switcher-menu", self.app_css)
        self.assertNotIn(".view-switcher-toggle", self.app_css)

    def test_view_switcher_stays_in_reserved_header_actions_without_clipping(self):
        navigation = self.header_script.split(
            '<nav class="main-navigation"', 1
        )[1].split("</nav>", 1)[0]
        self.assertNotIn('id="open-interface-settings"', navigation)
        self.assertLess(navigation.index("${commands}"), navigation.index('id="toggle-ai"'))
        actions = self.header_script.split('<div class="header-actions"', 1)[1].split(
            '<p id="status"', 1
        )[0]
        self.assertLess(actions.index('id="toggle-map-search"'), actions.index('id="open-interface-settings"'))
        self.assertLess(actions.index('id="open-interface-settings"'), actions.index('id="network-status"'))
        self.assertIn('id="session-account"', actions)
        group_rule = self.app_css.split(".header-navigation", 1)[1].split(
            "}", 1
        )[0]
        viewport_rule = self.app_css.split(".app-navigation-viewport", 1)[
            1
        ].split("}", 1)[0]
        navigation_rule = self.app_css.split(".main-navigation", 1)[1].split(
            "}", 1
        )[0]
        self.assertIn("display: flex", group_rule)
        self.assertNotIn("gap:", group_rule)
        self.assertIn("display: flex", viewport_rule)
        self.assertIn("align-self: stretch", navigation_rule)

    def test_map_page_contains_only_map_navigation_modules(self):
        for label in ("Créer", "Outils", "Intégrations", "Mistral AI"):
            self.assertIn(label, self.header_script)
        self.assertIn('id="toggle-heritage"', self.header_script)
        self.assertNotIn('id="toggle-queries"', self.map_page)
        self.assertNotIn('id="queries-view"', self.map_page)
        self.assertNotIn('src="/static/js/sql-tool.js"', self.map_page)

    def test_sql_editor_is_absent_and_assistant_is_loaded(self):
        self.assertNotIn('id="queries-view"', self.data_page)
        self.assertNotIn('sql-tool.js', self.data_page)
        self.assertIn('src="/static/js/ai-panel.js"', self.data_page)

    def test_statistics_placeholder_is_the_initial_central_section(self):
        statistics = self.data_page.split('id="data-statistics-view"', 1)[1].split('</section>', 1)[0]
        self.assertNotIn("hidden", statistics.split(">", 1)[0])
        self.assertIn('id="data-statistics-title">Statistiques</h1>', statistics)
        self.assertNotIn('id="data-disorders-view"', self.data_page)
        self.assertNotIn('id="show-disorders"', self.data_page)
        self.assertNotIn("DataDisorders", self.data_script)

    def test_base_home_contains_a_discreet_extensible_summary(self):
        self.assertIn('id="base-summary"', self.data_page)
        self.assertIn('id="base-summary" class="view-crs"', self.data_page)
        self.assertIn("Système de coordonnées", self.data_page)
        self.assertNotIn('id="base-summary"', self.map_page)
        self.assertNotIn("RGF93 / CC50", self.data_page)
        self.assertIn('json("/api/base/statistiques",', self.data_script)
        self.assertIn('$("#base-summary-crs").textContent=data.crs.label', self.data_script)

        grid_rule = self.app_css.split(".stat-inventory { grid-template-columns:", 1)[1].split("}", 1)[0]
        self.assertIn("grid-template-columns:25% minmax(0,1fr)", self.app_css)
        self.assertIn("@container stats (min-width:720px)", self.app_css)
        self.assertIn("grid-column:2; grid-row:2 / span 2", self.app_css)
        self.assertIn("background:var(--app-white)", self.app_css.split(".base-summary-item {", 1)[1].split("}", 1)[0])
        self.assertIn('id="statistics-effect"', self.data_page)
        self.assertNotIn('id="statistics-effect"', self.map_page)
        self.assertIn("repeat(auto-fit", grid_rule)
        self.assertIn("minmax(min(100%", grid_rule)
        self.assertIn('src="/static/js/data-statistics.js"', self.data_page)

    def test_ai_panel_follows_page_content_and_is_aligned_to_the_right(self):
        map_primary_position = self.map_page.index('id="primary-area"')
        map_ai_position = self.map_page.index('id="ai-panel"')
        disorders_position = self.data_page.index('id="data-statistics-view"')
        builder_position = self.data_page.index('id="data-view-builder-workspace"')
        heritage_position = self.data_page.index('id="heritage-panel"')
        ai_position = self.data_page.index('id="ai-panel"')

        self.assertLess(map_primary_position, map_ai_position)
        self.assertLess(disorders_position, ai_position)
        self.assertLess(builder_position, ai_position)
        self.assertLess(heritage_position, ai_position)

        data_ai_rule = self.app_css.split(".data-page .ai-panel", 1)[1].split(
            "}", 1
        )[0]
        self.assertIn("margin-left: auto", data_ai_rule)

    def test_data_heritage_panel_overlays_the_workspace(self):
        data_workspace_rule = self.app_css.split(".data-workspace {", 1)[1].split(
            "}", 1
        )[0]
        data_heritage_rule = self.app_css.split(".navigation-panel {", 1)[1].split("}", 1)[0]
        disorders_rule = self.app_css.split(".data-statistics-view {", 1)[1].split(
            "}", 1
        )[0]
        builder_rule = self.app_css.split(
            "\n.data-view-builder-workspace {", 1
        )[1].split("}", 1)[0]

        self.assertIn("display: flex", data_workspace_rule)
        self.assertIn("overflow: hidden", data_workspace_rule)
        self.assertIn("position: absolute", data_heritage_rule)
        self.assertIn("left: 0", data_heritage_rule)
        self.assertNotIn("flex:", data_heritage_rule)
        self.assertIn("flex: 1 1 auto", disorders_rule)
        self.assertIn("min-width: 0", disorders_rule)
        self.assertIn("flex: 1 1 auto", builder_rule)
        self.assertIn("min-width: 0", builder_rule)

        self.assertIn('id="heritage-selection-summary"', self.data_page)

    def test_views_opens_the_dedicated_builder_workspace(self):
        self.assertIn('id="toggle-views"', self.header_script)
        self.assertIn('aria-controls="data-view-builder-workspace"', self.header_script)
        self.assertIn('id="data-view-builder-workspace"', self.data_page)
        self.assertNotIn('id="data-placeholder"', self.data_page)
        self.assertIn('builder.setOpen(mode === "views")', self.data_script)
        self.assertIn(
            "builder.prepareStatisticsView({root, archive, patrimoine:activeScope",
            self.data_script,
        )

    def test_data_page_shares_pwa_updates_without_becoming_install_entry(self):
        self.assertNotIn('rel="manifest"', self.data_page)
        self.assertIn('id="pwa-update-notice"', self.data_page)
        self.assertIn('src="/static/js/pwa.js"', self.data_page)


if __name__ == "__main__":
    unittest.main()
