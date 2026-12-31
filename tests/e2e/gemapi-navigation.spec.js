const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Démonstration PostgreSQL jetable requise.");
test.use({trace:"off",serviceWorkers:"block"});
test.afterEach(closeTestSession);
test.describe.configure({timeout:200000});

async function base(page, user) {
  await page.goto("/?retour=base");
  await enterSession(page,user);
  await expect(page.locator("#family-statistics dl").first()).toBeVisible({timeout:45000});
}
const familyRow = (page, family) => {
  const rows = page.locator('#heritage-tree .tree-name[data-object-resource="' + family + '"]');
  // Les essais de reprise terrain créent aussi des systèmes sans digue.
  return family === "systemes" ? rows.filter({hasText:"SE des Prés"}) : rows.first();
};

test("Fiches structurantes et périmètre des compteurs", async ({page},info) => {
  const global = page.waitForResponse(r=>r.url().endsWith("/api/base/statistiques") &&
    !r.request().postDataJSON().patrimoine);
  await base(page,"lecteur");
  const total = (await (await global).json()).effectifs.prestations;
  await page.locator("#toggle-heritage").click();
  await expect(page.locator("#heritage-tree .tree-name").first()).toBeVisible({timeout:30000});
  const metrics = page.locator(".heritage-metrics");
  for (const key of ["systemes","digues","milieux_naturels","ah"]) {
    if (key === "digues") await familyRow(page,"systemes").locator("..").locator(".tree-toggle").click();
    const group=page.locator(`[data-group="${key}"][aria-expanded=false]`);
    if (await group.count()) await group.click();
    const row = familyRow(page,key);
    const id = await row.getAttribute("data-object-id");
    const result = page.waitForResponse(r=>r.url().endsWith("/api/base/statistiques") &&
      r.request().postDataJSON().patrimoine?.id === id);
    await row.click();
    const data = await (await result).json();
    await expect(metrics.locator('[data-metric="prestations"] strong')).toHaveText(String(data.effectifs.prestations));
    await expect(metrics.locator('[data-metric="desordres_actifs"] strong')).toHaveText(String(data.effectifs.desordres_actifs));
    if (key === "ah") await expect(metrics.locator('[data-metric="ah_sections"] strong')).toHaveText(String(data.effectifs.ah_sections));
    await page.screenshot({path:info.outputPath(key+".png")});
    await page.locator("#base-detail-close").click();
  }
  await familyRow(page,"systemes").click();
  await expect(page.locator("#data-entity-detail")).toHaveAttribute("aria-busy","false",{timeout:30000});
  const button = metrics.locator('[data-metric="prestations"]');
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  const expected = Number(await button.locator("strong").textContent());
  const view = page.waitForResponse(r=>r.url().endsWith("/api/data/view-query") &&
    r.request().postDataJSON().root === "prestations");
  await button.click();
  const response = await view;
  expect(response.request().postDataJSON().patrimoine.famille).toBe("systemes");
  expect((await response.json()).total).toBe(expected);
  await expect(page.locator("#data-view-perimeter")).toBeVisible();
  await expect(page.locator("#toggle-heritage")).toBeHidden();
  await page.locator("#data-view-perimeter-clear").click();
  await expect(page.locator("#data-view-perimeter")).toBeHidden();
  await expect(page.locator("#data-view-result-status")).toContainText("sur "+total);
});

test("Transfert explicite, annulation et refus de révision périmée", async ({page},info) => {
  await base(page,"gestion");
  const key = "parties_physiques";
  const old = await page.evaluate(async key => {
    const {items} = await GemapiEditing.send("/api/consultation/recherche?famille="+key+"&q=&limite=1");
    return (await GemapiEditing.loadForm(key,items[0].id)).objet;
  },key);
  await page.goto("/base?entity="+key+"&id="+old.id);
  const dialog = page.locator(".heritage-transfer");
  const parents = ["digue_id","ah_ouvrage_id","ah_section_id"];
  const original = parents.find(name => old.champs[name]);
  const target = parents.find(name => name !== original);
  const read = () => page.evaluate(async ({key,id}) => (await GemapiEditing.loadForm(key,id)).objet,{key,id:old.id});
  async function prepare() {
    await page.locator(".graphic-more:visible").click();
    await page.locator("#transfer-object").click();
    await expect(dialog.locator("[data-current]")).not.toBeEmpty();
    await expect(dialog.locator("[name=family]")).toHaveValue(original);
    await dialog.locator("[name=family]").selectOption(target);
    const select = dialog.locator("select[name="+target+"]");
    await require("./fixtures/relation-picker").openRelationPicker(select);
    await expect(dialog.getByRole("searchbox",{name:"Filtrer Nouveau parent"})).toBeVisible();
    await expect(select.locator("option").nth(1)).toBeAttached();
    await select.selectOption({index:1});
    await expect(dialog.locator("[data-proposal]")).toContainText(await select.locator("option:checked").textContent());
    return select.inputValue();
  }
  await prepare();
  await dialog.locator("[data-cancel]").click();
  expect((await read()).revision).toBe(old.revision);
  await prepare();
  await page.evaluate(({key,old}) => GemapiEditing.mutation(key,old,{commentaire:"Édition concurrente"}),{key,old});
  await dialog.locator("[data-confirm]").click();
  await expect(dialog.getByRole("status")).toContainText("Transfert refusé");
  await dialog.locator("[data-cancel]").click();
  const id = await prepare();
  await page.screenshot({path:info.outputPath("transfert.png")});
  const update = page.waitForResponse(r=>r.request().method()==="PUT" && r.url().endsWith("/"+old.id));
  await dialog.locator("[data-confirm]").click();
  await page.locator(".business-dialog").getByRole("button",{name:"Confirmer",exact:true}).click();
  const response = await update;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().champs).toEqual(Object.fromEntries(parents.map(k=>[k,k===target?id:null])));
  const changed = await response.json();
  expect(changed.champs.geometry).toEqual(old.champs.geometry);
  expect(changed.champs.commentaire).toBe("Édition concurrente");
  await expect(dialog).toHaveCount(0);
  await page.evaluate(({key,changed,old,original,target})=>GemapiEditing.mutation(key,changed,{
    [original]:old.champs[original],[target]:null,commentaire:old.champs.commentaire,
  }),{key,changed,old,original,target});
});

test("Fil d’Ariane, retour de Carte et Vue de la fiche en navigation synchronisée", async ({page,context,baseURL},info) => {
  await context.route("**/*",route=>new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await base(page,"lecteur");
  await page.locator("#toggle-heritage").click();
  await familyRow(page,"systemes").click();
  const child = page.locator(".entity-relation-group").filter({has:page.getByRole("heading",{name:/^Digues\s*[1-9]\d*$/})}).locator(".base-relation button").first();
  const childName=await child.textContent();
  await child.click();
  const trail = page.getByRole("navigation",{name:"Fil d’Ariane patrimonial"});
  const current = page.locator("#data-entity-detail h1");
  await expect(page.locator("#data-entity-detail")).toHaveAttribute("aria-busy","false",{timeout:30000});
  await expect(current).toHaveText(childName);
  await expect(trail.getByRole("button")).toBeVisible();
  await expect(current).toBeVisible();
  const name = await current.textContent();
  await expect(page.locator("#transfer-object")).toHaveCount(0);
  await page.screenshot({path:info.outputPath("chemin-digue.png")});
  await trail.getByRole("button").click();
  await expect(child).toBeVisible({timeout:30000});
  await page.locator("#data-entity-detail-back").click();
  await expect(current).toHaveText(name,{timeout:30000});
  if (!await page.locator("#heritage-panel").isVisible()) await page.locator("#toggle-heritage").click();
  const digue = page.locator('.tree-row').filter({has:page.locator('.tree-name[data-object-resource="digues"]').filter({hasText:name})}).first();
  await digue.getByRole("checkbox").uncheck();
  const popup = context.waitForEvent("page");
  await page.locator("#data-entity-detail-map").click();
  const map = await popup;
  await expect(map.locator("#map-read-detail .entity-form__title")).toHaveText(name,{timeout:30000});
  await expect(map.locator("#map .leaflet-gemapi-selection-pane path").first()).toBeAttached();
  await expect(digue.getByRole("checkbox")).not.toBeChecked();
  await page.locator("#data-entity-detail-map").click();
  expect(context.pages().length).toBe(2);
  await map.getByRole("button",{name:"Voir dans Base"}).click();
  await expect(page.locator("#data-entity-detail h1")).toHaveText(name);
  expect(context.pages().length).toBe(2);
  await map.close();
  await page.locator("#data-entity-detail-back").click();
  await expect(child).toBeVisible({timeout:30000});
  await child.click();
  await expect(current).toHaveText(name,{timeout:30000});
  await page.locator(".graphic-more:visible").click();
  await page.locator("#view-object").click();
  await expect(page.locator("#data-view-perimeter-label")).toHaveText(name,{timeout:30000});
  await expect(page.locator("#data-view-result-status")).toContainText("sur 1");
  await page.locator("#data-view-perimeter-clear").click();
  await expect(page.locator("#data-view-result-status")).toContainText("sur 5");
});

test("Deux onglets synchronisent la consultation dans les deux sens", async ({page,context,baseURL}) => {
  await context.addInitScript(()=>{
    localStorage.setItem("gemapi-dev:heritage-selection-sync-enabled","false");
    localStorage.setItem("gemapi-dev:interface-open-new-tab-enabled","false");
    localStorage.setItem("gemapi:base:vues:lecteur:url","object");
  });
  await context.route("**/*",route=>new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await base(page,"lecteur");
  const map = await context.newPage();
  await map.goto("/carte");
  await expect(map.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  await page.locator("#toggle-heritage").click();
  const system = familyRow(page,"systemes");
  const id = await system.getAttribute("data-object-id");
  await system.click();
  await expect(map.locator("#map-read-detail")).toContainText(id,{timeout:15000});
  const zoom = map.waitForResponse(r=>r.url().endsWith("/"+id+"/emprise"));
  await page.locator("#data-entity-detail-map").click();
  expect((await zoom).ok()).toBe(true);
  expect(context.pages().length).toBe(2);
  const child = map.locator(".entity-relation-group").filter({has:map.getByRole("heading",{name:/^Digues\s*[1-9]\d*$/})}).locator(".map-read-relation button").first();
  const childName = await child.textContent();
  await child.click();
  const name = map.locator("#map-read-detail .entity-form__title");
  await expect(name).toHaveText(childName);
  await expect(page.locator("#data-entity-detail h1")).toHaveText(await name.textContent());
  await map.close();
});

test.describe("Intégrations", () => {
  test.use({hasTouch:true, viewport:{width:1440,height:1000}});
  test("menu Web commun, assistant Web et commande masquée en PWA", async ({page, baseURL}, info) => {
    await page.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    let chats = 0;
    await page.route("**/api/ai/chat", route => {
      expect(route.request().headers()["x-gemapi-context"]).toBeTruthy();
      chats++;
      return route.fulfill({json:{answer:"Deux digues fictives.",topics:["digues"],executed_queries:[]}});
    });
    await page.goto("/?retour=base");
    await enterSession(page,"lecteur");
    const trigger = page.getByRole("button",{name:"Intégrations",exact:true});
    const menu = page.getByRole("menu",{name:"Intégrations"});
    const dialog = page.locator("#integration-dialog");
    const assistant = page.locator("#ai-panel");
    const ai = page.locator("#toggle-ai");
    for (const [screen, theme] of [["base","light"],["carte","dark"]]) {
      await page.goto("/"+screen);
      await expect(trigger).toBeEnabled({timeout:30000});
      await expect(ai).toBeEnabled({timeout:30000});
      await page.locator("#open-interface-settings").click();
      await page.locator("#interface-theme").selectOption(theme);
      const settings = page.locator("#interface-settings");
      const closed = settings.evaluate(dialog => new Promise(resolve => dialog.addEventListener("close", () => resolve(true), {once:true})));
      await page.locator("#interface-settings .app-modal-close").click();
      await closed;
      if (screen === "carte") await page.locator("#toggle-heritage").click();
      await trigger.focus();
      await trigger.press("ArrowDown");
      await expect(menu.getByRole("menuitem")).toHaveText(["QGIS","Mistral AI","Kraaft"],{useInnerText:true});
      await expect(menu.getByRole("menuitem",{name:"QGIS"})).toBeFocused();
      for (const [i,name] of ["qgis","mistral","kraaft"].entries()) {
        const image = menu.locator("img").nth(i);
        await expect(image).toHaveAttribute("src","/branding/integrations/"+name+"_symbole.svg");
        await expect.poll(()=>image.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
      }
      await page.screenshot({path:info.outputPath(screen+"-"+theme+".png")});
      await page.keyboard.press("End");
      await expect(menu.getByRole("menuitem",{name:"Kraaft"})).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog.getByRole("heading")).toHaveText("Kraaft");
      await expect(dialog).toContainText("Chantier en cours");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      if (screen === "carte") {
        await expect(page.locator("#toggle-heritage")).toHaveAttribute("aria-expanded","true");
        await page.locator("#toggle-heritage").click();
      }
      await trigger.click();
      await menu.getByRole("menuitem",{name:"QGIS"}).click();
      await expect(dialog.getByRole("heading")).toHaveText("QGIS");
      await expect(dialog).toContainText("Chantier en cours");
      await page.screenshot({path:info.outputPath(screen+"-qgis.png")});
      await dialog.getByRole("button",{name:"Fermer",exact:true}).click();
      await expect(dialog).toBeHidden();
      await trigger.click();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.click();
      await page.locator("#toggle-tools-menu").click();
      await expect(menu).toBeHidden();
      await trigger.click();
      await expect(page.locator("#tools-menu-list")).toBeHidden();
      await menu.getByRole("menuitem",{name:"Mistral AI"}).click();
      await expect(assistant).toBeVisible();
      await expect(menu).toBeHidden();
      await page.locator("#ai-message").fill("Combien de digues ?");
      await page.locator("#ai-send").click();
      await expect(assistant.locator(".ai-message-assistant")).toContainText("Deux digues fictives.");
      await page.locator("#close-ai").click();
      await expect(assistant).toBeHidden();
    }
    await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
    await page.setViewportSize({width:390,height:844});
    await page.goto("/carte");
    await expect(trigger).toBeHidden();
    await expect(menu).toBeHidden();
    await expect(ai).toBeHidden();
    await expect(page.getByRole("link",{name:"Base",exact:true})).toHaveCount(0);
    await page.screenshot({path:info.outputPath("pwa.png")});
    await expect(assistant).toBeHidden();
    expect(chats).toBe(2);
  });
});

test("Menu Outils commun, navigation contextuelle sans nouvel onglet et URL de position", async ({page,context,baseURL},info) => {
  await context.route("**/*",route=>new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await base(page,"gestion");
  await page.locator("#toggle-heritage").click();
  const system = familyRow(page,"systemes");
  const id = await system.getAttribute("data-object-id");
  await system.click();
  const labels = ["Importer des données…","Éditer une carte…","Éditer un rapport…"];
  async function tools(tab) {
    await tab.locator("#toggle-tools-menu").click();
    await expect(tab.locator("#tools-menu-list [role=menuitem]:visible")).toHaveText(labels);
  }
  await tools(page);
  await page.screenshot({path:info.outputPath("outils-base.png")});
  const popup = context.waitForEvent("page");
  await page.getByRole("menuitem",{name:labels[1]}).click();
  const map = await popup;
  const print = map.locator("#map-print-modal");
  await expect(print).toBeVisible({timeout:45000});
  await expect(print.locator('[name=patrimony]')).toHaveValue(id,{timeout:30000});
  await print.getByRole("button",{name:"Annuler"}).click();
  await map.locator("#toggle-create-menu").click();
  await expect(map.locator("#create-menu-list > details > summary")).toHaveText([
    "Suivi","Interventions","Patrimoines secondaires, ouvrages et équipements","Patrimoines structurants"
  ]);
  await map.screenshot({path:info.outputPath("creer-carte.png")});
  await map.keyboard.press("Escape");
  await expect.poll(()=>new URL(map.url()).searchParams.has("zoom")).toBe(true);
  for (const key of ["lat","lon","zoom"]) expect(new URL(map.url()).searchParams.has(key)).toBe(true);
  expect(new URL(map.url()).searchParams.has("entity")).toBe(false);
  await tools(map);
  await map.screenshot({path:info.outputPath("outils-carte.png")});
  await map.getByRole("menuitem",{name:labels[2]}).click();
  const report = map.locator("#prestation-report");
  await expect(report).toBeVisible({timeout:30000});
  await expect(report.locator(`input[value="${id}"]`).first()).toBeChecked();
  await expect(map).toHaveURL(/\/carte(?:\?|$)/);
  await report.getByRole("button",{name:"Fermer l’éditeur"}).click();
  expect(context.pages().length).toBe(2);
  await tools(page);
  await page.getByRole("menuitem",{name:labels[0]}).click();
  await expect(map.locator("#sig-import")).toBeVisible({timeout:30000});
  expect(context.pages().length).toBe(2);
  await map.close();
});
