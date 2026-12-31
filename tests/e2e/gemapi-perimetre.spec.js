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
  await page.locator(".group-toggle[aria-expanded=false]").evaluateAll(buttons=>buttons.forEach(b=>b.click()));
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
      if (resource === "cours_eau") await expect(row.locator(".tree-zoom")).toBeEnabled();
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

test("Patrimoine commun · sélection, consultation et cadrage indépendants",async({page,context,baseURL},info)=>{
  test.setTimeout(240000);
  await servePublicBasemaps(page,context,baseURL);
  await page.setViewportSize({width:1280,height:940});
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:30000});
  const base=await context.newPage({viewport:{width:1280,height:940}});
  const reads=[];
  base.on("response",response=>{
    if (response.url().endsWith("/api/base/statistiques")) reads.push(response);
  });
  await base.goto("/base");
  const ready=()=>expect(base.locator("#statistics-effect tbody tr")).toHaveCount(7,{timeout:30000});
  const panel=p=>p.locator("#heritage-panel");
  const system=p=>p.locator(".tree-row").filter({has:p.getByText("SE des Prés",{exact:true})});
  const digue=p=>p.locator(".tree-row").filter({has:p.getByText("Digue des Prés",{exact:true})});
  const box=row=>row.getByRole("checkbox");
  const snap=async(p,name)=>{
    const el=panel(p);
    await el.screenshot({path:info.outputPath(name+".png")});
    expect(await el.evaluate(e=>e.scrollWidth<=e.clientWidth && e.querySelector(".heritage-tree-section").scrollWidth<=e.querySelector(".heritage-tree-section").clientWidth)).toBe(true);
  };
  await ready();
  for (const p of [page,base]) {
    await p.locator("#toggle-heritage").click();
    await system(p).locator(".tree-toggle").click();
    await expect(box(digue(p))).toBeChecked();
  }
  const record=async state=>{
    await ready();
    const response=reads.at(-1), data=await response.json();
    require("node:fs").writeFileSync(info.outputPath(state+".json"),JSON.stringify({
      scope:response.request().postDataJSON(),effectifs:data.effectifs,mesures:data.mesures,
      count:await base.locator("#heritage-selection-summary").textContent(),
      comparison:await base.locator("#statistics-effect tbody").innerText(),
    },null,2));
    await snap(page,"carte-"+state);
    await snap(base,"statistiques-"+state);
  };
  await record("inclus");
  const groups=p=>panel(p).locator(".group-toggle");
  const group=groups(base).first();
  const counts=await groups(base).locator(".group-count").allTextContents();
  for (const p of [page,base]) {
    expect(await groups(p).evaluateAll(buttons=>buttons.map(b=>b.ariaExpanded))).toEqual(["true","false","false","false"]);
    expect(await groups(p).locator(".group-count").allTextContents()).toEqual(counts);
    expect(await panel(p).locator(".heritage-items").evaluateAll(items=>items.map(el=>String(el.querySelectorAll(":scope > .tree-node").length)))).toEqual(counts);
  }
  await expect(page.locator("#statistics-effect")).toHaveCount(0);
  await expect(panel(base).locator(".tree-zoom")).toHaveCount(0);
  await group.press("Enter");
  await expect(digue(base)).toBeHidden();
  const initialReads=reads.length;
  await base.locator("#close-heritage").click();
  await box(digue(page)).uncheck();
  await expect(system(base).locator("input")).toHaveJSProperty("indeterminate",true);
  await ready();
  expect(reads.length).toBe(initialReads+1);
  await base.locator("#toggle-heritage").click();
  await expect(group).toHaveAttribute("aria-expanded","false");
  await group.press("Space");
  await expect(group).toBeFocused();
  await expect(box(system(base))).toHaveJSProperty("indeterminate",true);
  await expect(system(base)).toHaveAttribute("data-state","mixed");
  await expect(digue(base)).toHaveAttribute("data-state","off");
  await expect(box(system(base))).toHaveAttribute("aria-checked","mixed");
  await expect(digue(base).locator(".tree-name")).toHaveCSS("text-decoration-line","none");
  await record("partiel");
  const zoom=digue(page).locator(".tree-zoom");
  const zoomId=await zoom.getAttribute("data-id");
  const extent=page.waitForResponse(r=>r.url().endsWith("/"+zoomId+"/emprise"));
  await zoom.click();
  expect((await extent).ok()).toBe(true);
  await expect(box(digue(page))).not.toBeChecked();
  await page.setViewportSize({width:390,height:844});
  await snap(page,"carte-390");
  await page.setViewportSize({width:1280,height:940});
  await box(system(base)).click();
  await expect(box(digue(page))).toBeChecked();
  await ready();
  await box(system(base)).uncheck();
  await expect(box(digue(page))).not.toBeChecked();
  await record("exclu");
  expect(await groups(base).locator(".group-count").allTextContents()).toEqual(counts);
  await expect(system(base).locator("..").locator("input:checked")).toHaveCount(0);
  await expect(system(page).locator("..").locator("input:checked")).toHaveCount(0);
  await expect(zoom).toBeEnabled();
  for (const p of [page,base]) {
    await p.evaluate(()=>document.documentElement.dataset.theme="dark");
    const colors = async () => groups(p).evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return [style.backgroundColor, style.color].join("/");
    }));
    const dark = await colors();
    expect(new Set(dark).size).toBe(1);
    await snap(p,p===page?"carte-sombre":"statistiques-sombre");
    await p.evaluate(()=>document.documentElement.dataset.theme="light");
    const light = await colors();
    expect(new Set(light).size).toBe(1);
    expect(light[0]).not.toBe(dark[0]);
  }
  await digue(base).locator(".tree-name").click();
  await expect(base.locator("#data-entity-detail h1")).toHaveText("Digue des Prés");
  await expect(base.locator("#statistics-effect")).toBeHidden();
  await expect(box(digue(base))).not.toBeChecked();
  await snap(base,"base-fiche");
  const beforeCollapse=reads.length;
  await group.click();
  await expect(base.locator("#data-entity-detail h1")).toHaveText("Digue des Prés");
  await group.click();
  await expect(digue(base).locator(".tree-name")).toHaveAttribute("aria-current","true");
  await expect(digue(base).locator(".tree-name")).toHaveCSS("text-decoration-line","underline");
  expect(reads.length).toBe(beforeCollapse);
  await base.locator("#base-detail-close").click();
  await ready();
  await expect(box(digue(base))).not.toBeChecked();
  const prior=reads.length;
  for (const p of [base,page]) {
    await groups(p).nth(1).click();
    await groups(p).nth(2).click();
    const river=rowFor(p,"cours_eau");
    await expect(river.locator("input")).toBeChecked();
    await expect(river.locator(".tree-zoom")).toHaveCount(p===page ? 1 : 0);
    await panel(p).evaluate(el=>el.style.setProperty("--heritage-panel-width","320px"));
    await snap(p,p===page?"carte-320":"base-320");
    expect(await panel(p).locator(".tree-name:visible").evaluateAll(names=>
      names.every(n=>n.scrollWidth<=n.clientWidth+1 && n.getBoundingClientRect().right<=n.nextElementSibling.getBoundingClientRect().left+1))).toBe(true);
    await panel(p).evaluate(el=>el.style.removeProperty("--heritage-panel-width"));
  }
  expect(reads.length).toBe(prior);

  const all = base.locator("#statistics-all");
  const excluded = base.waitForResponse(response => response.url().endsWith("/api/base/statistiques") &&
    response.request().postDataJSON().heritage_exclusions.cours_eau?.length);
  await all.click();
  await expect(all).toHaveText("Tout inclure");
  await expect(rowFor(page,"cours_eau").getByRole("checkbox")).not.toBeChecked();
  const response = await excluded;
  expect(response.status()).toBe(200);
  const empty = await response.json();
  await expect(base.locator("#statistics-exclusions")).toContainText("référentiel hydrographique général", {timeout:30000});
  expect(empty.effectifs).toMatchObject({desordres:0,observations:0,prestations:0,photos:0});
  require("node:fs").writeFileSync(info.outputPath("tout-exclu.json"),JSON.stringify(empty,null,2));
  const readsBeforeRestore = reads.length;
  const initial = await reads[0].json();
  await all.click();
  await expect(rowFor(page,"cours_eau").getByRole("checkbox")).toBeChecked();
  await expect(base.locator(".statistics-notice")).toBeHidden();
  await ready();
  for (const key of ["desordres","observations","prestations","photos"]) {
    const restored = base.locator(`#statistics-effect tr[data-indicator="${key}"] td:nth-child(3)`);
    await expect(restored).toHaveText(String(initial.effectifs[key]));
  }
  // Tout inclure réutilise la réponse de référence de la même session.
  expect(reads.length).toBe(readsBeforeRestore);
});

test("Contrôleur isolé · homonymes, dépliage de navigation et renouvellement des enfants",async({page})=>{
  const frontend=path.resolve(__dirname,"../../webapp/frontend");
  const source=require("node:fs").readFileSync(path.join(frontend,"map.html"),"utf8");
  const aside=source.slice(source.indexOf('<aside id="heritage-panel"')).split("</aside>")[0];
  await page.setContent('<button id="toggle-heritage"></button>'+aside+"</aside>");
  await page.addStyleTag({path:path.join(frontend,"css/app.css")});
  await page.addScriptTag({path:path.join(frontend,"js/heritage-panel.js")});
  const result=await page.evaluate(()=>{
    const changes=[];
    const controller=HeritagePanel.createController({canZoom:()=>false,onScopeChange:(scope,event)=>changes.push(event.origin)});
    const data={systemes:[],cours_eau:[],milieux_naturels:[],amenagements_hydrauliques:[
      {id:"a",libelle:"Même nom",zones_stockage:[{id:"zone",libelle:"Stockage isolé",
        parties_physiques:[{id:"p",libelle:"Un libellé très long sur plusieurs lignes dans une branche profonde"}]}]},
      {id:"b",libelle:"Même nom"},
    ]};
    controller.setOpen(true,{loadTree:false});
    controller.render(data);
    const group=()=>document.querySelector('[data-group="ah"]');
    const row=id=>document.querySelector('[data-object-id="'+id+'"]').closest(".tree-row");
    controller.focusResource("parties_physiques","p");
    const visible=!!row("p").offsetHeight;
    row("a").querySelector("input").click();
    const sibling=row("b").querySelector("input").checked;
    const children=data.amenagements_hydrauliques[0].zones_stockage[0].parties_physiques;
    children.push({id:"q",libelle:"Nouvel enfant"});
    controller.render(data);
    const inherited=controller.getSelection().excluded.parties_physiques;
    const reopened=!!row("q").offsetHeight;
    group().click();
    children.shift();
    controller.render(data);
    const hidden=group().ariaExpanded;
    const cleaned=controller.getSelection().excluded.parties_physiques;
    controller.focusResource("parties_physiques","q");
    return {visible,sibling,inherited,reopened,hidden,cleaned,changes,disabled:row("q").querySelector(".tree-zoom").disabled};
  });
  expect(result).toEqual({visible:true,sibling:true,inherited:["p","q"],reopened:true,hidden:"false",cleaned:["q"],
    changes:["user","refresh","refresh"],disabled:true});
});
