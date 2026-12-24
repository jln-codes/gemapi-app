const {expectLoginOnly, enterSession} = require("./fixtures/session-login");
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const {closeTestSession} = require("./fixtures/close-test-session");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL jetable requis");
test.use({ trace: "off" });
test.afterEach(closeTestSession);

async function shot(page, name) {
  if (process.env.GEMAPI_UI03_CAPTURES) await page.screenshot({
    path:path.join(process.env.GEMAPI_UI03_CAPTURES,name+".png"), animations:"disabled" });
}

async function checkLayout(page, panel, width, height, touch) {
  const tabs = page.locator(".navigation-tabs button");
  const zoom = page.locator(".leaflet-control-zoom");
  const [heritage, legend, controls] = await Promise.all([tabs.first().boundingBox(), tabs.last().boundingBox(), zoom.boundingBox()]);
  const box = panel ? await panel.boundingBox() : null;
  expect(legend.x).toBe(box ? box.x+box.width : 0);
  expect(heritage.x).toBe(legend.x);
  expect(legend.width).toBe(heritage.width);
  expect(legend.width).toBeGreaterThanOrEqual(touch ? 44 : 24);
  expect(legend.y).toBeGreaterThanOrEqual(heritage.y + heritage.height);
  expect(legend.y + legend.height).toBeLessThanOrEqual(height);
  const map = await page.locator("#map").boundingBox();
  expect(map.x + map.width - controls.x - controls.width).toBe(controls.y - map.y);
  for (const tab of [heritage,legend]) {
    const overlap = controls.x < tab.x+tab.width && controls.x+controls.width > tab.x &&
      controls.y < tab.y+tab.height && controls.y+controls.height > tab.y;
    expect(overlap).toBe(false);
  }
  expect(controls.x + controls.width).toBeLessThanOrEqual(width);
  if (box) {
    expect(box.x).toBe(0);
    expect(box.x + box.width).toBeLessThanOrEqual(controls.x);
    expect(box.y).toBeGreaterThanOrEqual(await page.locator(".app-header").evaluate(h => h.getBoundingClientRect().bottom - 1));
  }
  await zoom.locator(".leaflet-control-zoom-in").click({trial: true});
}

for (const [width,height,touch] of [[1280,844,false],[820,1024,true],[390,844,true],[844,390,true]]) {
  test.describe(width + " × " + height, () => {
    test.use({viewport:{width,height}, hasTouch:touch, reducedMotion:"reduce"});
    test("alternance, fond actif, dépliants, défilement et place de l’éditeur", async ({page,context,baseURL}) => {
      const {catalogue:{basemaps:entries}} = await servePublicBasemaps(page,context,baseURL);
      await page.goto("/");
      await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
      await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
      await page.getByRole("button",{name:"Se connecter"}).click();
      const legendTab = page.locator("#toggle-map-legend"), treeTab = page.locator("#toggle-heritage");
      const legend = page.locator("#map-legend"), tree = page.locator("#heritage-panel");
      await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:30000});
      await expect(legend).toBeHidden();
      await expect(tree).toBeHidden();
      await expect(page.locator(".map-action-buttons #toggle-map-legend, #open-technical-basemaps")).toHaveCount(0);
      await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
      await checkLayout(page,null,width,height,touch);
      await shot(page,"fermes-"+width);
      await legendTab.click();
      await expect(legendTab).toHaveAttribute("aria-expanded","true");
      await expect(treeTab).toHaveAttribute("aria-expanded","false");
      const contextGroup = legend.locator("#legend-territories");
      await expect(contextGroup.locator("summary")).toHaveText("Contexte territorial");
      const funds = legend.locator("#legend-basemaps");
      const choices = funds.getByRole("radio");
      expect(entries).toHaveLength(3);
      await expect(choices).toHaveCount(3);
      await shot(page,"legende-"+width);
      for (const entry of entries) {
        const radio = funds.getByRole("radio", {name: entry.name, exact: true});
        await radio.check();
        await expect(radio).toBeChecked();
        await expect(funds.locator("input:checked[type=radio]")).toHaveCount(1);
      }
      const slider = legend.locator("[data-terr-layer=bassin] [data-terr-opacity]");
      await slider.focus();
      await slider.press("Home");
      await slider.press("ArrowRight");
      await expect(slider).toHaveValue("1");
      await checkLayout(page,legend,width,height,touch);
      await shot(page,"legende-territoires-"+width);
      const scroll = legend.locator(".navigation-panel-scroll");
      const scrollTop = await scroll.evaluate(e => { e.scrollTop = e.scrollHeight; return e.scrollTop; });
      expect(scrollTop).toBeGreaterThan(0);
      await treeTab.click();
      await expect(legend).toBeHidden();
      const branch = tree.locator('.tree-toggle[aria-expanded="false"]:visible').first();
      await expect(branch).toBeVisible({timeout:30000});
      const branchNode = await branch.elementHandle();
      await branch.click();
      await expect(tree.locator(".tree-toggle[aria-expanded=true]").first()).toBeVisible();
      await checkLayout(page,tree,width,height,touch);
      await shot(page,"patrimoine-"+width);
      const treeScroll = tree.locator(".navigation-panel-scroll");
      const treeTop = await treeScroll.evaluate(e => { e.scrollTop = Math.min(65,e.scrollHeight); return e.scrollTop; });
      await legendTab.click();
      await expect(tree).toBeHidden();
      expect(await scroll.evaluate(e => e.scrollTop)).toBe(scrollTop);
      await expect(slider).toHaveValue("1");
      await expect(funds.getByRole("radio", {name: entries.at(-1).name, exact: true})).toBeChecked();
      await expect(legend.locator("#legend-territories")).toHaveAttribute("open","");
      await treeTab.click();
      expect(await treeScroll.evaluate(e => e.scrollTop)).toBe(treeTop);
      expect(await branchNode.getAttribute("aria-expanded")).toBe("true");

      const create = page.locator("#toggle-create-menu");
      await create.click();
      const group = page.locator('#create-menu-list details:has([data-create-type="cours_eau"])');
      await group.locator("summary").click();
      await group.locator('[data-create-type="cours_eau"]').click();
      const editor = page.locator("#editor-panel");
      await expect(editor).toBeVisible({timeout:30000});
      const input = editor.locator("input[type=text]:visible").first();
      await input.fill("Brouillon de qualification");
      if (width <= 960) {
        await expect(tree).toBeHidden();
        await expect(page.locator(".navigation-tabs")).toBeHidden();
      } else {
        await legendTab.click();
        const right = await editor.boundingBox(), left = await legend.boundingBox();
        expect(left.x+left.width).toBeLessThan(right.x);
        const zoom = await page.locator(".leaflet-control-zoom").boundingBox();
        expect(zoom.x + zoom.width).toBeLessThan(right.x);
        await legend.locator("#close-map-legend").click();
        await expect(legendTab).toBeFocused();
      }
      await expect(input).toHaveValue("Brouillon de qualification");
      await shot(page,"edition-"+width);
    });
  });
}

for (const width of [1280,390]) test.describe("Navigation publique à "+width+" px", () => {
test.use({viewport:{width,height:844}, hasTouch:width===390, reducedMotion:"reduce"});
test("connexion seule au démarrage, légende hors ligne et panneau commun de Base", async ({page,context,baseURL}) => {
  await servePublicBasemaps(page,context,baseURL);
  await page.goto("/carte");
  const legend = page.locator("#map-legend"), tab = page.locator("#toggle-map-legend");
  await expectLoginOnly(page);
  await enterSession(page);
  await context.setOffline(true);
  await tab.click();
  await expect(legend.getByRole("radio")).toHaveCount(0);
  await expect(legend.locator(".basemap-selector-status")).toContainText(/hors connexion/);
  await expect(legend.getByText("Patrimoine structurant", {exact:true})).toBeVisible();
  await expect(legend.locator("[data-map-layer=cours_eau]")).toBeDisabled();
  await expect(legend.locator("[data-terr-layer=bassin] input[type=range]")).toBeDisabled();
  const group = legend.locator("details").filter({has:page.locator('summary:text-is("Patrimoine structurant")')});
  await group.locator("summary").click();
  await expect(group).not.toHaveAttribute("open","");
  await expect(legend.locator("[data-map-layer]")).toHaveCount(21);
  await expect(legend.locator("[data-map-layer]:enabled")).toHaveCount(0);
  await page.locator("#toggle-heritage").click();
  await expect(legend).toBeHidden();
  await expect(page.locator("#heritage-panel")).toContainText("Connectez-vous pour consulter le patrimoine.");
  await tab.click();
  await expect(group).not.toHaveAttribute("open","");
  await page.keyboard.press("Escape");
  await expect(legend).toBeHidden();
  await expect(tab).toBeFocused();
  await context.setOffline(false);
  if (width === 390) return;
  await page.goto("/base");
  await expect(page.locator("#toggle-map-legend")).toHaveCount(0);
  await expect(page.locator("#heritage-panel.navigation-panel .navigation-panel-title h2")).toHaveText("Patrimoine");
});
});

test.describe("Zoom tactile de la PWA", () => {
  test.use({hasTouch:true, viewport:{width:390,height:844}});
  test("les boutons de zoom sont masqués dans les deux orientations", async ({page}) => {
    await page.addInitScript(() => Object.defineProperty(navigator,"standalone",{value:true}));
    await page.goto("/carte");
    await enterSession(page);
    for (const viewport of [{width:390,height:844},{width:844,height:390}]) {
      await page.setViewportSize(viewport);
      await expect(page.locator(".app-header")).toHaveAttribute("data-runtime","standalone");
      await expect(page.locator(".leaflet-control-zoom")).toBeHidden();
    }
  });
});
