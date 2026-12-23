const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette avec la démonstration PostgreSQL jetable.");
test.use({trace:"off",serviceWorkers:"block"});
test.describe.configure({timeout:180000});

function metric(page, key) {
  return page.locator(`#family-statistics .base-summary-item[data-metric="${key}"]`);
}

async function login(page, user) {
  const received = page.waitForResponse(statisticResponse,{timeout:45000});
  await page.goto("/?retour=base");
  await enterSession(page,user);
  expect((await received).ok()).toBe(true);
  await expect(page.locator("#statistics-perimeter")).toHaveText("Ensemble du territoire");
  await expect(metric(page,"desordres")).toBeVisible();
}

function statisticResponse(response) {
  return new URL(response.url()).pathname === "/api/base/statistiques";
}

async function chooseScope(page, family, {index=0, expandSystem=false}={}) {
  if (!await page.locator("#heritage-panel").isVisible()) await page.locator("#toggle-heritage").click();
  const names = key => {
    const rows = page.locator(`#heritage-tree .tree-name[data-object-resource="${key}"]`);
    return key === "systemes" ? rows.filter({hasText:"SE des Prés"}) : rows;
  };
  if (expandSystem) {
    const toggle=names("systemes").first().locator("..").locator(".tree-toggle");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  }
  const target = names(family).filter({visible:true}).nth(index);
  await expect(target).toBeVisible();
  const id = await target.getAttribute("data-object-id");
  const received = page.waitForResponse(response => statisticResponse(response) &&
    response.request().postDataJSON()?.patrimoine?.id === id);
  await target.click();
  await received;
  const stats = page.waitForResponse(response => statisticResponse(response) && response.request().postDataJSON()?.patrimoine?.id === id);
  await page.getByRole("button",{name:"Statistiques de ce patrimoine",exact:true}).click();
  const response = await stats;
  expect(response.status()).toBe(200);
  const payload = await response.json();
  await expect(page.locator("#statistics-perimeter")).toHaveText(payload.patrimoine.libelle);
  await expect(page.locator("#statistics-partial")).toBeVisible();
  return {id,payload};
}

async function returnGlobal(page) {
  const received = page.waitForResponse(response => statisticResponse(response) &&
    !response.request().postDataJSON()?.patrimoine);
  await page.locator("#statistics-global").click();
  expect((await received).status()).toBe(200);
  await expect(page.locator("#statistics-partial")).toBeHidden();
  await expect(metric(page,"contour_administratif")).toBeVisible();
}

async function visibleCount(page, family, number) {
  await expect(metric(page,family).locator("dd")).toHaveText(
    new Intl.NumberFormat("fr-FR").format(number));
}

test("les quatre périmètres utilisent le panneau Patrimoine et les compteurs ouvrent les Vues filtrées", async ({
  page, context, baseURL,
}, info) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  try {
    await page.setViewportSize({width:1440,height:1000});
    const global = page.waitForResponse(statisticResponse);
    await login(page,"lecteur");
    const {effectifs} = await (await global).json();
    await expect(metric(page,"bassin_hydrographique")).toBeVisible();
    await expect(metric(page,"fichiers_disponibles")).toHaveText(/Non comptés/);
    await visibleCount(page,"communes",effectifs.communes);
    await visibleCount(page,"observations",effectifs.observations);
    await expect(metric(page,"stockages_ha")).toHaveText(/ha.*m².*km²/);
    await expect(metric(page,"quantites_declarees")).toBeVisible();
    const distributions = page.getByText("Répartitions des interventions et du suivi",{exact:true});
    await distributions.click();
    await expect(page.getByRole("heading",{name:"Prestations par année de début"})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Dernière urgence des désordres"})).toBeVisible();
    await page.screenshot({path:info.outputPath("repartitions.png")});
    await distributions.click();
    await page.screenshot({path:info.outputPath("statistiques-globales.png")});

    const system = await chooseScope(page,"systemes");
    await expect(metric(page,"contour_administratif")).toHaveCount(0);
    await visibleCount(page,"digues",system.payload.effectifs.digues);
    await page.screenshot({path:info.outputPath("statistiques-systeme.png")});
    const archive = system.payload.effectifs.desordres_actifs > 0 ? "actifs" : "archives";
    const count = system.payload.effectifs[`desordres_${archive}`];
    expect(count).toBeGreaterThan(0);
    const viewed = page.waitForResponse(response => response.url().endsWith("/api/data/view-query") &&
      response.request().postDataJSON()?.patrimoine?.id === system.id);
    await metric(page,`desordres_${archive}`).getByRole("button").click();
    const response = await viewed;
    const view = await response.json();
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().archive).toBe(archive);
    expect(view.total).toBe(count);
    await expect(page.locator("#data-view-perimeter-label")).toHaveText(system.payload.patrimoine.libelle);
    await expect(page.locator("#view-active")).toContainText(archive === "actifs" ? "Actifs" : "Archivés");
    await expect(page.locator("#data-view-result-status")).toHaveText(new RegExp(`sur ${count}$`));
    await page.screenshot({path:info.outputPath("vues-desordres-perimetre.png")});
    await expect(page.locator("#data-view-export-bar button:visible")).toHaveCount(1);
    for (const kind of [view.export_format]) {
      const exported = page.waitForRequest(request => request.url().endsWith("/api/data/export-" + kind));
      const download = page.waitForEvent("download");
      await page.locator("#data-view-export-"+kind).click();
      expect((await exported).postDataJSON()).toMatchObject({
        patrimoine:{famille:"systemes",id:system.id}, archive,
      });
      expect((await download).suggestedFilename()).toContain(kind);
    }
    await page.locator("#show-statistics").click();
    await expect(page.locator("#statistics-perimeter")).toHaveText(system.payload.patrimoine.libelle);
    await returnGlobal(page);

    await chooseScope(page,"digues",{expandSystem:true});
    await expect(metric(page,"digues_km")).toBeVisible();
    await returnGlobal(page);
    await chooseScope(page,"milieux_naturels");
    await expect(metric(page,"milieux_naturels")).toBeVisible();
    await returnGlobal(page);

    await page.setViewportSize({width:740,height:900});
    await chooseScope(page,"ah");
    await expect(metric(page,"stockages_ha")).toBeVisible();
    await expect(metric(page,"communes")).toHaveCount(0);
    expect(await page.locator("#data-statistics-view").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      document.querySelector("#family-statistics").getBoundingClientRect().left >
      document.querySelector("#toggle-heritage").getBoundingClientRect().right)).toBe(true);
    await page.screenshot({path:info.outputPath("statistiques-ah-ecran-etroit.png")});
    await returnGlobal(page);
    await page.getByRole("button",{name:"Outils",exact:true}).click();
    await page.getByRole("menuitem",{name:"Éditer un rapport…",exact:true}).click();
    const report = page.getByRole("dialog",{name:"Éditer un rapport"});
    await expect(report.locator("[data-report-family]")).toHaveValue("prestations");
    await report.getByRole("button",{name:"Fermer l’éditeur"}).click();
    await expect(page.locator("[data-tool-action=qgis-download]")).toHaveCount(0);
    for (const method of ["GET","HEAD"])
      expect((await page.request.fetch("/api/qgis/archive",{method})).status()).toBe(404);
  } finally {
    await closeTestSession({context,baseURL});
  }
});

test("l’archivage se propage à un lecteur indépendant et le flux rattrape une coupure", async ({
  page, browser, context, baseURL,
}) => {
  const writerContext = await browser.newContext({baseURL, serviceWorkers:"block"});
  const writer = await writerContext.newPage();
  let archived;
  try {
    await login(writer,"gestion");
    expect(await writer.evaluate(() => GemapiEditing.capabilities.get("desordres").edition)).toBe(true);
    await login(page,"lecteur");
    expect(await page.evaluate(() => GemapiEditing.capabilities.get("desordres").edition)).toBeFalsy();
    const active = Number(await metric(page,"desordres_actifs").getByRole("button").textContent());
    const archives = Number(await metric(page,"desordres_archives").getByRole("button").textContent());
    const first = await writer.evaluate(async () => {
      const response = await BaseAccess.json("/api/data/view-query", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({root:"desordres",fields:[{table:"desordres",field:"designation"}],
          archive:"actifs",page_size:1}),
      });
      return response.rows[0].id;
    });
    expect(first).toBeTruthy();
    await page.bringToFront();
    await writer.evaluate(async id => {
      const item = (await GemapiEditing.loadForm("desordres",id)).objet;
      await GemapiEditing.mutation("desordres",item,{date_fin:item.champs.date_debut || "2099-12-31"});
    },first);
    archived = first;
    await visibleCount(page,"desordres_actifs",active-1);
    await visibleCount(page,"desordres_archives",archives+1);

    await context.setOffline(true);
    await writer.evaluate(async id => {
      const item = (await GemapiEditing.loadForm("desordres",id)).objet;
      await GemapiEditing.mutation("desordres",item,{date_fin:null});
    },archived);
    archived = null;
    await context.setOffline(false);
    await visibleCount(page,"desordres_actifs",active);
    await visibleCount(page,"desordres_archives",archives);

    await page.locator("#session-account").click();
    await expect(page.getByLabel("Identifiant PostgreSQL")).toBeVisible();
    await login(page,"prestataire");
    await visibleCount(page,"desordres_actifs",active);
    await expect(page.locator("#statistics-global")).toBeHidden();
  } finally {
    if (archived) await writer.evaluate(async id => {
      const item = (await GemapiEditing.loadForm("desordres",id)).objet;
      await GemapiEditing.mutation("desordres",item,{date_fin:null});
    },archived);
    await context.setOffline(false);
    await closeTestSession({context,baseURL});
    await closeTestSession({context:writerContext,baseURL});
    await writerContext.close();
  }
});

test("création, géométrie, rattachement et suppression d’un stockage actualisent la surface d’AH", async ({
  page, browser, context, baseURL,
}) => {
  const writerContext = await browser.newContext({baseURL, serviceWorkers:"block"});
  const writer = await writerContext.newPage();
  let extra;
  async function mutate(id, champs) {
    return writer.evaluate(async ({id,champs}) => {
      const current = id ? (await GemapiEditing.loadForm("ah_stockage",id)).objet : null;
      return GemapiEditing.mutation("ah_stockage",current,champs);
    },{id,champs});
  }
  async function remove(id) {
    await writer.evaluate(async storage => {
      const current = (await GemapiEditing.loadForm("ah_stockage",storage)).objet;
      await GemapiEditing.send(`/api/edition/ah_stockage/${storage}`,{
        method:"DELETE",headers:{"If-Match":`"${current.revision}"`},
      });
    },id);
  }
  try {
    await login(writer,"gestion");
    await login(page,"lecteur");
    const globalCount = Number(await metric(page,"ah_stockage").getByRole("button").textContent());
    const scope = await chooseScope(page,"ah");
    const baseline = scope.payload.effectifs.ah_stockage;
    expect(baseline).toBeGreaterThan(0);
    const surface = await metric(page,"stockages_ha").locator("dd").first().textContent();
    const revision = () => writer.evaluate(async id =>
      (await GemapiEditing.loadForm("ah",id)).objet.revision,scope.id);
    const originalRevision = await revision();
    const original = await writer.evaluate(async id => {
      const data = await BaseAccess.json("/api/data/view-query", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({root:"ah_stockage",fields:[{table:"ah_stockage",field:"designation"}],
          patrimoine:{famille:"ah",id},page_size:1}),
      });
      return (await GemapiEditing.loadForm("ah_stockage",data.rows[0].id)).objet.champs.geom;
    },scope.id);
    const destination = await writer.evaluate(async origin => {
      const data = await GemapiEditing.send("/api/consultation/recherche?famille=ah&limite=10");
      return data.items.find(row => row.id !== origin)?.id;
    },scope.id);
    expect(destination).toBeTruthy();
    await page.bringToFront();

    extra = (await mutate(null,{ah_id:scope.id,designation:"Stockage de qualification",date_debut:"2024-01-01",geom:original})).id;
    await visibleCount(page,"ah_stockage",baseline+1);
    const doubled = await metric(page,"stockages_ha").locator("dd").first().textContent();
    expect(doubled).not.toBe(surface);
    const [anchor] = original.coordinates[0];
    const larger = {...original,coordinates:original.coordinates.map(ring =>
      ring.map(point => point.map((axis,index) => anchor[index] + 1.5 * (axis-anchor[index]))))};
    const updated = page.waitForResponse(response => statisticResponse(response) &&
      response.request().postDataJSON()?.patrimoine?.id === scope.id);
    await mutate(extra,{geom:larger});
    expect((await (await updated).json()).mesures.stockages_ha).toBeGreaterThan(scope.payload.mesures.stockages_ha);
    await expect(metric(page,"stockages_ha").locator("dd").first()).not.toHaveText(doubled);

    await mutate(extra,{ah_id:destination});
    await visibleCount(page,"ah_stockage",baseline);
    await expect(metric(page,"stockages_ha").locator("dd").first()).toHaveText(surface);
    await returnGlobal(page);
    await visibleCount(page,"ah_stockage",globalCount+1);
    await remove(extra);
    extra = null;
    await visibleCount(page,"ah_stockage",globalCount);
    expect(await revision()).toBe(originalRevision);
  } finally {
    if (extra) await remove(extra);
    await closeTestSession({context,baseURL});
    await closeTestSession({context:writerContext,baseURL});
    await writerContext.close();
  }
});
