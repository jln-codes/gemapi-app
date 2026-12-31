const path = require("node:path");
const {test, expect} = require("@playwright/test");
const {closeTestSession} = require("./fixtures/close-test-session");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Une base de démonstration jetable est requise.");
test.use({trace:"off"});
test.afterEach(closeTestSession);

const resources = ["systemes","digues","parties_physiques","structures_constitutives","troncons_virtuels","ah",
  "ah_stockage","ah_sections","ah_ouvrage","cours_eau","milieux_naturels","vegetation",
  "cheminements","ouvrages_hydrauliques","ouvrages_particuliers","equipements_mesure"];
const rowFor = (page, resource, id) => page.locator(".tree-row").filter({
  has:page.locator(`.tree-name[data-object-resource="${resource}"]${id ? '[data-object-id="'+id+'"]' : ''}`),
}).first();

async function expand(page) {
  await page.locator("#toggle-heritage").click();
  await expect(page.locator(".tree-name").first()).toBeVisible({timeout:30000});
  await page.locator(".tree-toggle[aria-expanded=false]").evaluateAll(buttons => {
    for (const button of buttons) button.click();
  });
}

async function checkColumns(page) {
  await page.bringToFront();
  const tree = page.locator("#heritage-tree");
  const scroll = page.locator("#heritage-panel .navigation-panel-scroll");
  const positions = await tree.evaluate(el => {
    const first = el.querySelector(".tree-row-actions");
    return [...first.children].map(button => button.getBoundingClientRect().x);
  });
  const singly = await tree.locator(".tree-row-actions").first().evaluate(group => {
    const [check, focus] = group.children;
    check.hidden = true;
    const focusX = focus.getBoundingClientRect().x;
    check.hidden = false;
    focus.hidden = true;
    const checkX = check.getBoundingClientRect().x;
    focus.hidden = false;
    return [checkX, focusX];
  });
  expect(singly).toEqual(positions);
  if (process.env.GEMAPI_HERITAGE_CAPTURES) {
    await page.locator("#heritage-panel").screenshot({path:path.join(process.env.GEMAPI_HERITAGE_CAPTURES,
      new URL(page.url()).pathname.slice(1)+"-"+page.viewportSize().width+".png")});
  }
  for (const fraction of [0, .35, .72, 1]) {
    await scroll.evaluate((el, fraction) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction; },fraction);
    const geometry = await tree.evaluate(async el => {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const scroller = el.closest(".navigation-panel-scroll").getBoundingClientRect();
      const tabs = [...document.querySelectorAll(".navigation-tabs button")].map(b => b.getBoundingClientRect());
      const aligned = [...el.querySelectorAll(".tree-row")].filter(row => {
        const box = row.getBoundingClientRect();
        return box.height && box.top >= scroller.top && box.bottom <= scroller.bottom;
      });
      return {levels:aligned.map(row => row.getAttribute("aria-level")),
        positions:aligned.map(row => [...row.querySelector(".tree-row-actions").children].map(b => ({column:b.classList.contains("tree-zoom") ? 1 : 0, x:b.getBoundingClientRect().x}))),
        textClear:aligned.every(row => {
          const arrow = row.querySelector(".tree-toggle").getBoundingClientRect();
          return tabs.every(tab => tab.left >= scroller.right || arrow.top >= tab.bottom ||
            arrow.bottom <= tab.top || arrow.left >= tab.right);
        })};
    });
    expect(geometry.positions.length).toBeGreaterThan(3);
    for (const row of geometry.positions) for (const action of row) expect(action.x).toBe(positions[action.column]);
    expect(geometry.textClear).toBe(true);
  }
}

for (const width of [1280, 390]) test.describe(width + " px", () => {
  test.use({viewport:{width,height:800},hasTouch:width===390,reducedMotion:"reduce"});
  test("périmètre partagé Carte et Statistiques, colonnes fixes et commandes indépendantes",async ({page,context,baseURL}) => {
    test.setTimeout(240000);
    await servePublicBasemaps(page,context,baseURL);
    await page.goto("/"); await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
    await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
    await page.getByRole("button",{name:"Se connecter"}).click();
    await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:30000});
    await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
    // Témoin navigateur sans emprise sous une digue. La base de démonstration reste intacte.
    const sample = "00000000-0000-4000-8000-000000000099";
    await context.route("**/api/systemes-endiguement", async route => {
      const response = await route.fetch();
      const tree = await response.json();
      tree.systemes.flatMap(row => row.digues)[0].equipements_mesure.push({id:sample, libelle:"Capteur sans emprise", localisable:false});
      await route.fulfill({response, json:tree});
    });
    await page.locator("#toggle-map-legend").click();
    await expect(page.locator("#map-legend")).toBeVisible();
    await expand(page);
    await expect(page.locator("#map-legend")).toBeHidden();
    const base = await context.newPage();
    // Base bascule vers Carte sous 700 px. Qualifier aussi sa largeur desktop minimale.
    if (width === 390) await base.setViewportSize({width:700,height:800});
    await base.goto("/base");
    await expect(base.locator("#family-statistics dl").first()).toBeVisible({timeout:30000});
    await expand(base);
    await checkColumns(page);
    await expect(base.locator("#heritage-tree input[type=checkbox]").first()).toBeVisible();
    await expect(base.locator("#heritage-tree .tree-statistics, #heritage-tree .tree-zoom")).toHaveCount(0);
    if (process.env.GEMAPI_HERITAGE_CAPTURES) await base.locator("#heritage-panel").screenshot({path:path.join(process.env.GEMAPI_HERITAGE_CAPTURES,"base-"+width+".png")});
    await expect(page.locator(".navigation-tabs button").first()).toHaveId("toggle-heritage");
    expect((await page.locator("#toggle-heritage").boundingBox()).y).toBe(
      (await base.locator("#toggle-heritage").boundingBox()).y);
    const refresh = [];
    base.on("request", r => { if (r.url().endsWith("/api/base/statistiques")) refresh.push(r.postDataJSON()); });
    for (const resource of resources) {
      let row = rowFor(page,resource);
      if (resource === "cours_eau") {
        await expect(row.getByRole("checkbox")).toHaveCount(0);
        await expect(rowFor(base,resource).getByRole("checkbox")).toHaveCount(0);
        await expect(row.locator(".tree-zoom")).toBeEnabled();
        continue;
      }
      const id = await row.locator(".tree-name").getAttribute("data-object-id");
      const local = row.getByRole("checkbox");
      await local.uncheck();
      await expect(local).not.toBeChecked();
      const remote = rowFor(base,resource,id).getByRole("checkbox");
      await expect(remote).not.toBeChecked();
      await remote.check();
      await expect(local).toBeChecked();
    }
    await expect(page.locator("#map-read-detail")).toHaveCount(0);
    // Le filtrage n'active aucune couche que la légende a masquée.
    const layers = page.locator("[data-map-layer]:checked");
    const enabled = await layers.evaluateAll(nodes => nodes.map(n => n.dataset.mapLayer));
    const site = rowFor(page,"milieux_naturels");
    const id = await site.locator(".tree-name").getAttribute("data-object-id");
    const extent = page.waitForResponse(r => r.url().endsWith("/"+id+"/emprise"));
    await site.locator(".tree-zoom").click();
    expect((await extent).status()).toBe(200);
    await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:30000});
    const polygons = page.locator('#map path[fill="#8BAB66"]');
    await expect(polygons.first()).toBeAttached();
    const stat = base.locator(".base-summary-item").filter({has:base.getByText("Milieux naturels",{exact:true})}).locator("dd");
    const siteTotal = Number(await stat.textContent());
    const filtered = page.waitForResponse(r=>r.url().includes("/api/consultation/couches/milieux_naturels?") &&
      r.request().method()==="POST" && r.request().postDataJSON().heritage_exclusions.milieux_naturels?.includes(id));
    await rowFor(base,"milieux_naturels",id).getByRole("checkbox").uncheck();
    const layer = await filtered;
    expect(layer.status()).toBe(200);
    expect((await layer.json()).features.map(f=>f.id)).not.toContain(id);
    expect(await layers.evaluateAll(nodes => nodes.map(n=>n.dataset.mapLayer))).toEqual(enabled);
    const noLocation = rowFor(page,"equipements_mesure",sample);
    await expect(noLocation.locator(".tree-zoom")).toBeDisabled();
    const unlocated = noLocation.getByRole("checkbox");
    await unlocated.uncheck(); await expect(unlocated).not.toBeChecked(); await unlocated.check();
    await expect(stat).toHaveText(String(siteTotal-1));
    expect(refresh.some(r=>r.heritage_exclusions.milieux_naturels?.includes(id))).toBe(true);
    await site.getByRole("checkbox").check();
    await expect(stat).toHaveText(String(siteTotal));
    await site.getByRole("checkbox").uncheck();
    await expect(stat).toHaveText(String(siteTotal-1));
    await base.locator("#toggle-views").click();
    await expect(base.locator("#toggle-heritage")).toBeHidden();
    await expect(base.locator("#heritage-panel")).toBeHidden();
    const result = base.waitForResponse(r=>r.url().endsWith("/api/data/view-query") &&
      r.request().postDataJSON().root==="milieux_naturels");
    await base.locator("#data-view-root").selectOption("milieux_naturels");
    const dataset = await (await result).json();
    expect(dataset.rows.map(row=>row.id)).toContain(id);
    await expect(base.locator("#data-view-export-bar button:visible")).toHaveCount(1);
    for (const kind of [dataset.export_format]) {
      const exported = base.waitForResponse(r=>r.url().endsWith("/export-"+kind));
      await base.locator("#data-view-export-"+kind).click();
      const response = await exported;
      expect(response.status()).toBe(200);
      expect(response.request().postDataJSON().heritage_exclusions).toEqual({});
    }
    const remaining = base.locator("#data-view-result-body button[data-entity-id]").first();
    const retainedId = await remaining.getAttribute("data-entity-id");
    expect(retainedId).toBeTruthy();
    await remaining.click();
    await expect(base.locator("#toggle-heritage")).toBeVisible();
    await expect(base.locator("#heritage-panel")).toBeVisible();
    await base.locator("#base-detail-close").click();
    await expect(remaining).toHaveAttribute("data-entity-id", retainedId);
    await expect(base.locator(`#data-view-result-body tr:has(button[data-entity-id="${id}"])`)).toHaveCount(1);
    await base.locator("#show-statistics").click();
    await expect(base.locator("#heritage-panel")).toBeVisible();
    await expect(stat).toHaveText(String(siteTotal-1));
    await page.close();
    await base.reload();
    await expect(stat).toHaveText(String(siteTotal-1),{timeout:30000});
  });
});
