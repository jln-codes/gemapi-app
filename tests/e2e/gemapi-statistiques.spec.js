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
  await page.goto("/base");
  await enterSession(page,user);
  await expect(page).toHaveURL(/\/base(?:[?#]|$)/);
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
  const group=page.locator(`[data-group="${family}"][aria-expanded=false]`);
  if (await group.count()) await group.click();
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

async function theme(page,value) {
  await page.locator("#open-interface-settings").click();
  await page.locator("#interface-theme").selectOption(value);
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme",value);
  const card = metric(page,"desordres");
  await expect.poll(() => card.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(value === "dark" ? "rgb(24, 38, 35)" : "rgb(255, 255, 255)");
}

async function capturePage(page,info,name) {
  // Étendre verticalement le viewport sans changer sa largeur ni masquer les panneaux réels.
  const viewport = page.viewportSize();
  const height = await page.locator("#data-statistics-view").evaluate(el => {
    el.scrollTop = 0;
    return Math.ceil(el.getBoundingClientRect().top + el.scrollHeight);
  });
  try {
    await page.setViewportSize({width:viewport.width,height:Math.max(viewport.height,height)});
    await expect(page).toHaveURL(/\/base(?:[?#]|$)/);
    await page.screenshot({path:info.outputPath(name+".png"),animations:"disabled",timeout:15000});
  } finally { await page.setViewportSize(viewport); }
}

async function checkDistributions(page,payload) {
  for (const [key,items] of Object.entries(payload.repartitions)) {
    if (!items.length) continue;
    const chart = page.locator(`[data-distribution="${key}"]`);
    await expect(chart).toBeVisible();
    const actual = await chart.locator("[data-count]").evaluateAll(rows => rows.map(row => ({
      id:row.dataset.category || null,effectif:Number(row.dataset.count),label:row.querySelector(".statistics-chart-label").textContent,
    })));
    const expected = items.map(item => ({id:item.id === "jamais_observe" && key === "desordres.urgence_actuelle" ? null : item.id,
      effectif:item.effectif,label:item.id === "jamais_observe" && key === "desordres.urgence_actuelle" ? "Sans observation" : item.libelle}));
    if (key === "desordres.urgence_actuelle") {
      const levels = await page.evaluate(() => DisorderUrgencyStyle.LEVELS.map(({id,label}) => ({id,label,effectif:0})));
      expected.push(...levels.filter(level => !expected.some(row => row.id === level.id)));
      const swatches = await chart.locator("[data-count]").evaluateAll(rows => rows.map(row => ({
        id:row.dataset.category || null, color:row.querySelector(".statistics-swatch").style.backgroundColor,
      })));
      const colors = await page.evaluate(() => DisorderUrgencyStyle.LEVELS.map(level => {
        const swatch = document.createElement("span"); swatch.style.backgroundColor = level.color;
        return {id:level.id,color:swatch.style.backgroundColor};
      }));
      expect(swatches).toEqual(colors);
    }
    if (key==="prestations.statut") {
      const statuses=await page.evaluate(()=>CartographicCharter.prestations.statuts);
      for (const row of expected) {
        const code=statuses.find(item=>item.id===row.id)?.code;
        row.label=({PLANIFIE:"Planifiées",EN_COURS:"En cours",TERMINE:"Terminées",ANNULE:"Annulées"})[code] || row.label;
      }
    }
    if (key==="observations.localisation") for (const row of expected)
      row.label=({Propre:"Position propre","Désordre":"Position du désordre",Patrimoine:"Position du patrimoine"})[row.label] || row.label;
    const order = rows => rows.sort((a,b) => a.label.localeCompare(b.label,"fr"));
    expect(order(actual)).toEqual(order(expected));
    const source = key.split(".")[0];
    expect(actual.reduce((sum,row) => sum + row.effectif,0)).toBe(payload.effectifs[source]);
    if (await chart.locator(".statistics-ring").count()) {
      await expect(chart.locator(".statistics-ring-total dd")).toHaveText(new Intl.NumberFormat("fr-FR").format(payload.effectifs[source]));
      await expect(chart.locator("svg circle")).toHaveCount(actual.filter(row=>row.effectif>0).length);
      const first=chart.locator(".stat-line").first();
      await first.focus();
      await expect(chart.locator(".stat-share")).toContainText("%");
      await first.press("Enter");
      await expect(first).toHaveAttribute("aria-pressed","true");
      await page.keyboard.press("Escape");
      await expect(first).toHaveAttribute("aria-pressed","false");
      await expect(chart.locator(".statistics-ring-total")).toBeVisible();
    }
  }
}

test("les quatre périmètres utilisent le panneau Patrimoine et les compteurs ouvrent les Vues filtrées", async ({
  page, context, baseURL,
}, info) => {
  await context.route(url => url.origin !== new URL(baseURL).origin, route => route.abort());
  try {
    await page.setViewportSize({width:1440,height:1000});
    const global = page.waitForResponse(statisticResponse,{timeout:45000});
    await login(page,"lecteur");
    const {effectifs} = await (await global).json();
    await expect(metric(page,"bassin_hydrographique")).toBeVisible();
    await expect(metric(page,"fichiers_disponibles")).toHaveText(/Non comptés/);
    await visibleCount(page,"communes",effectifs.communes);
    await visibleCount(page,"observations",effectifs.observations);
    await expect(metric(page,"stockages_ha")).toHaveText(/ha.*m².*km²/);
    await expect(metric(page,"quantites_declarees")).toBeVisible();
    await expect(page.getByRole("heading",{name:"Prestations par année de début"})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Dernière urgence"})).toBeVisible();
    await checkDistributions(page,await (await global).json());
    await capturePage(page,info,"statistiques-globales-clair");
    await page.locator('[data-chart-family="desordres"]').screenshot({path:info.outputPath("desordres-clair.png")});
    await theme(page,"dark");
    await capturePage(page,info,"statistiques-globales-sombre");
    await page.locator('[data-chart-family="desordres"]').screenshot({path:info.outputPath("desordres-sombre.png")});
    await theme(page,"light");
    await expect(page.locator("#statistics-perimeter")).toHaveText("Ensemble du territoire");

    const system = await chooseScope(page,"systemes");
    await expect(metric(page,"contour_administratif")).toHaveCount(0);
    await visibleCount(page,"digues",system.payload.effectifs.digues);
    await checkDistributions(page,system.payload);
    await capturePage(page,info,"statistiques-systeme");
    await theme(page,"dark");
    await expect(page.locator("#statistics-perimeter")).toHaveText(system.payload.patrimoine.libelle);
    await theme(page,"light");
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
    const ah = await chooseScope(page,"ah");
    await checkDistributions(page,ah.payload);
    await expect(metric(page,"stockages_ha")).toBeVisible();
    await expect(metric(page,"communes")).toHaveCount(0);
    expect(await page.locator("#data-statistics-view").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      document.querySelector("#family-statistics").getBoundingClientRect().left >
      document.querySelector("#toggle-heritage").getBoundingClientRect().right)).toBe(true);
    await capturePage(page,info,"statistiques-ah-ecran-etroit");
    await page.setViewportSize({width:1440,height:1000});
    await capturePage(page,info,"statistiques-ah");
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


test("statistiques vides et libellés longs, sans débordement à la largeur minimale",async ({page,context,baseURL},info) => {
  let empty = true;
  await page.route("**/api/base/statistiques",async route => {
    const response = await route.fetch();
    const data = await response.json();
    for (const key of Object.keys(data.effectifs)) data.effectifs[key] = 0;
    for (const key of Object.keys(data.mesures)) data.mesures[key] = key === "quantites_declarees" ? [] : 0;
    for (const key of Object.keys(data.repartitions)) data.repartitions[key] = [];
    for (const key of Object.keys(data.territoire || {})) data.territoire[key] = null;
    if (!empty) {
      data.effectifs.desordres = 1;
      data.effectifs.desordres_actifs = 1;
      data.repartitions["desordres.type_desordre"] = [{id:"temoin",libelle:"Libellé de qualification particulièrement long concernant un désordre observé sur plusieurs éléments du patrimoine hydraulique",effectif:1}];
      data.mesures.digues_km = 0.0007;
      data.mesures.stockages_ha = 0.00001;
      data.mesures.stockages_m2 = 0.1;
      data.mesures.stockages_km2 = 0.0000001;
    }
    await route.fulfill({response,json:data});
  });
  try {
    await page.setViewportSize({width:1440,height:1000});
    await login(page,"lecteur");
    await expect(metric(page,"desordres").locator("dd")).toHaveText("0");
    await expect(page.getByText("Aucune donnée de suivi ou d’intervention dans ce périmètre.")).toBeVisible();
    await capturePage(page,info,"statistiques-sans-donnees");
    empty = false;
    await page.setViewportSize({width:700,height:900});
    await page.reload();
    await expect(page.locator('[data-distribution="desordres.type_desordre"]')).toBeVisible({timeout:30000});
    await expect(metric(page,"digues_km").locator("dd").first()).toHaveText("1 m");
    await expect(metric(page,"stockages_ha").locator("dd").first()).toHaveText("< 1 m²");
    await expect.poll(()=>page.locator("#data-statistics-view").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.locator('[data-distribution="desordres.type_desordre"] .statistics-chart-label')).toContainText("Libellé de qualification particulièrement long");
    await capturePage(page,info,"statistiques-libelle-long-700px");
  } finally { await closeTestSession({context,baseURL}); }
});

test("Effet de la sélection, branche, cible, retour de fiche et exports figés",async({page,context,baseURL},info)=>{
  const fs=require("node:fs");
  await context.route(url=>url.origin!==new URL(baseURL).origin,route=>route.abort());
  const reads=[];
  page.on("response",response=>{if(statisticResponse(response)) reads.push(response);});
  const effect=page.locator("#statistics-effect");
  const check=async (name,full,result)=>{
    const data=await result.json(), reference=await full.json();
    const keys=["systemes","digues","digues_km","desordres","observations","prestations","photos"];
    await expect(effect.locator("summary")).toHaveText(data.patrimoine?"Effet sur la cible":"Effet de la sélection");
    await expect(effect.locator("thead th")).toHaveText(["Indicateur",data.patrimoine?"Cible":"Territoire","Retenu","Écart"]);
    const rows=effect.locator("tbody tr");
    await expect(rows).toHaveCount(keys.length);
    const measured=[];
    for (const [i,key] of keys.entries()) {
      const row=rows.nth(i);
      await expect(row).toHaveAttribute("data-indicator",key);
      const group=i===2?"mesures":"effectifs";
      const a=reference[group][key], b=data[group][key];
      const fmt=n=>n.toLocaleString("fr-FR",{minimumFractionDigits:+(i===2),maximumFractionDigits:+(i===2)});
      const delta=b-a;
      const diff=delta ? (delta<0?"−":"+")+fmt(Math.abs(delta)) : "—";
      await expect(row.locator("td")).toHaveText([fmt(a),fmt(b),diff]);
      if (i>=3 && delta) await expect(page.locator("#statistics-exclusions")).toContainText(diff);
      if (i!==2) await visibleCount(page,key,b);
      measured.push([key,a,b,delta]);
    }
    await checkDistributions(page,data);
    await page.mouse.move(0,0);
    await page.locator("#data-statistics-view").evaluate(el=>el.scrollTop=0);
    fs.writeFileSync(info.outputPath(name+".json"),JSON.stringify({measured,scope:result.request().postDataJSON(),
      notice:await page.locator("#statistics-exclusions").textContent(),series:data.repartitions["prestations.annee"]},null,2));
    await page.screenshot({path:info.outputPath(name+".png")});
    return data;
  };
  const changed=async action=>{
    const response=page.waitForResponse(statisticResponse);
    await action();
    const r=await response;
    expect(r.status()).toBe(200);
    await expect(page.locator("#family-statistics")).toHaveAttribute("aria-busy","false");
    return r;
  };
  try {
    await page.setViewportSize({width:1440,height:1000});
    await login(page,"lecteur");
    await page.locator("#toggle-heritage").click();
    const system=page.locator('.tree-row').filter({has:page.getByText("SE des Prés",{exact:true})}).first();
    const branch=system.locator("..");
    await system.locator(".tree-toggle").click();
    const digue=branch.locator(".tree-row").filter({has:page.getByText("Digue des Prés",{exact:true})}).first();
    const box=digue.getByRole("checkbox");
    await expect(box).toBeVisible();
    const global=reads[0];
    await expect(effect.locator("table")).toBeHidden();
    await expect(page.locator(".statistics-notice")).toBeHidden();
    await effect.locator("summary").click();
    await check("territoire",global,global);
    await effect.locator("summary").click();
    await expect(effect.locator("table")).toBeHidden();
    await effect.locator("summary").press("Enter");
    await expect(effect.locator("table")).toBeVisible();
    expect(reads.length).toBe(1);
    const dig=await changed(()=>box.uncheck());
    await expect(effect.locator("table")).toBeVisible();
    await expect(system.getByRole("checkbox")).toHaveJSProperty("indeterminate",true);
    expect(dig.request().postDataJSON().heritage_exclusions.digues).toEqual([await digue.locator(".tree-name").getAttribute("data-object-id")]);
    const partial=await check("digue",global,dig);
    await system.getByRole("checkbox").click();
    await expect(box).toBeChecked();
    await visibleCount(page,"desordres",(await global.json()).effectifs.desordres);
    await effect.locator("summary").click();
    const se=await changed(()=>system.getByRole("checkbox").uncheck());
    await expect(effect.locator("table")).toBeHidden();
    await effect.locator("summary").click();
    expect(se.request().postDataJSON().heritage_exclusions.digues.length).toBeGreaterThan(1);
    await check("systeme",global,se);
    await page.locator("#statistics-undo").click();
    await expect(box).toBeChecked();
    await changed(()=>box.uncheck());
    const summary=await changed(()=>system.locator(".tree-name").click());
    expect(summary.request().postDataJSON().heritage_exclusions).toEqual({});
    await expect(effect).toBeHidden();
    const filtered=page.waitForResponse(r=>statisticResponse(r) && r.request().postDataJSON().heritage_exclusions.digues);
    await page.getByRole("button",{name:"Statistiques de ce patrimoine"}).click();
    const selected=await filtered;
    await expect(page.locator("#statistics-perimeter")).toHaveText((await summary.json()).patrimoine.libelle);
    const result=await check("cible",summary,selected);
    for (const archive of ["actifs","archives"]) {
      const count=result.effectifs["desordres_"+archive];
      if (!count) continue;
      const viewed=page.waitForResponse(r=>r.url().endsWith("/api/data/view-query") && r.request().postDataJSON().archive===archive);
      await metric(page,"desordres_"+archive).getByRole("button").click();
      const response=await viewed;
      expect(response.request().postDataJSON()).toMatchObject(selected.request().postDataJSON());
      const view=await response.json();
      expect(view.total).toBe(count);
      await expect(page.locator("#data-view-perimeter-label")).toContainText("Sélection patrimoniale figée");
      await expect(page.locator("#statistics-effect")).toBeHidden();
      await page.screenshot({path:info.outputPath("vue-"+archive+".png")});
      await page.locator("#data-view-result-body button[data-entity-id]").first().click();
      await page.locator("#base-detail-close").click();
      const kind=view.export_format;
      const exported=page.waitForResponse(r=>r.url().endsWith("/api/data/export-"+kind));
      await page.locator("#data-view-export-"+kind).click();
      const file=await exported;
      expect(file.status()).toBe(200);
      expect(file.request().postDataJSON()).toMatchObject({...selected.request().postDataJSON(),archive});
      await page.locator("#show-statistics").click();
    }
    await page.locator("#statistics-global").click();
    await visibleCount(page,"desordres",partial.effectifs.desordres);
    await expect(box).not.toBeChecked();
    await changed(()=>page.locator("#statistics-all").click());
    await visibleCount(page,"systemes",0);
    await expect(page.locator("#statistics-exclusions")).toContainText("référentiel hydrographique général");
    await page.locator("#statistics-reset").click();
    await visibleCount(page,"desordres",(await global.json()).effectifs.desordres);
  } finally { await closeTestSession({context,baseURL}); }
});

test("Largeurs utiles, anneaux, séries longues et réponses obsolètes",async({page,context,baseURL},info)=>{
  await context.route(url=>url.origin!==new URL(baseURL).origin,route=>route.abort());
  try {
    await login(page,"lecteur");
    const statistics=page.locator("#data-statistics-view");
    const check=async()=>expect(await statistics.evaluate(el=>{
      const boxes=[el,...el.querySelectorAll(".statistics-panel,.statistics-chart,.stat-layout,.stat-inventory")];
      return boxes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className);
    })).toEqual([]);
    for (const mode of ["light","dark"]) {
      await theme(page,mode);
      for (const width of [1440,1280,1170,1150,780,770,740,700]) {
        await page.setViewportSize({width,height:900});
        await check();
        if ([1440,1280,740,700].includes(width)) {
          await page.screenshot({path:info.outputPath(mode+"-"+width+".png")});
          await capturePage(page,info,mode+"-"+width+"-complet");
        }
      }
    }
    await page.setViewportSize({width:1280,height:900});
    const chart=page.locator('[data-distribution="prestations.statut"]');
    const line=chart.locator(".stat-line").first();
    await line.hover();
    await expect(chart.locator("circle.current")).toHaveCount(1);
    await line.click();
    await page.mouse.move(0,0);
    await expect(line).toHaveAttribute("aria-pressed","true");
    await page.screenshot({path:info.outputPath("secteur.png")});
    await statistics.locator("h1").click();
    await expect(line).toHaveAttribute("aria-pressed","false");
    for (const width of [390,320]) {
      await page.locator("#family-statistics").evaluate((el,w)=>el.style.width=w+"px",width);
      await check();
    }
    await page.locator("#family-statistics").evaluate(el=>el.style.removeProperty("width"));
    await page.locator("#toggle-heritage").click();
    const box=page.locator(".tree-visibility").first();
    let release,seen;
    const pending=new Promise(resolve=>release=resolve);
    const started=new Promise(resolve=>seen=resolve);
    let failFull=false;
    await page.route("**/api/base/statistiques",async route=>{
      const request=route.request().postDataJSON();
      if (failFull && !Object.keys(request.heritage_exclusions).length)
        return route.fulfill({status:503,json:{detail:"Indisponible"}});
      const response=await route.fetch();
      if (!failFull) { seen(); await pending; }
      await route.fulfill({response});
    });
    const total=await metric(page,"systemes").locator("dd").textContent();
    await box.uncheck(); await started;
    await expect(metric(page,"systemes")).toHaveCount(0);
    await box.check();
    await expect(metric(page,"systemes").locator("dd")).toHaveText(total);
    const stale=page.waitForResponse(statisticResponse);
    release(); await stale;
    await expect(metric(page,"systemes").locator("dd")).toHaveText(total);
    failFull=true;
    await box.uncheck();
    await expect(metric(page,"systemes").locator("dd")).toHaveText(String(Number(total)-1));
    await page.reload();
    await expect(page.locator("#statistics-exclusions")).toContainText("Comparaison indisponible",{timeout:30000});
    await expect(metric(page,"systemes").locator("dd")).toHaveText(String(Number(total)-1));
  } finally { await closeTestSession({context,baseURL}); }
});

test("Cible exclue, réinclusion partielle et Vue indépendante du changement dans Carte",async({page,context,baseURL})=>{
  await context.route(url=>url.origin!==new URL(baseURL).origin,route=>route.abort());
  try {
    await login(page,"lecteur");
    const {id,payload}=await chooseScope(page,"systemes");
    const system=page.locator('.tree-row').filter({has:page.locator('[data-object-id="'+id+'"]')});
    const box=system.getByRole("checkbox");
    await system.locator(".tree-toggle").click();
    await box.uncheck();
    await visibleCount(page,"systemes",0);
    await expect(page.locator("#statistics-exclusions")).toContainText("Branche cible entièrement exclue");
    await system.locator("..").locator('.tree-visibility').nth(1).check();
    await visibleCount(page,"digues",1);
    await expect(page.locator("#statistics-exclusions")).toContainText("descendants restent inclus");
    await page.locator("#statistics-include").click();
    await visibleCount(page,"digues",payload.effectifs.digues);
    await expect(page.locator("#statistics-perimeter")).toHaveText(payload.patrimoine.libelle);
    const other=page.locator('.tree-row').filter({has:page.locator('.tree-name[data-object-resource="systemes"]:not([data-object-id="'+id+'"])')}).first();
    await other.getByRole("checkbox").uncheck();
    await expect(page.locator("#statistics-exclusions")).toContainText("Effectifs de suivi inchangés");
    await page.locator("#statistics-global").click();
    await expect(page.locator("#statistics-perimeter")).toHaveText("Sélection patrimoniale");
    const map=await context.newPage();
    await map.goto("/carte");
    await map.locator("#toggle-heritage").click();
    const remote=map.locator('.tree-row').filter({has:map.locator('.tree-name[data-object-id="'+await other.locator(".tree-name").getAttribute("data-object-id")+'"]')}).getByRole("checkbox");
    await expect(remote).toBeVisible();
    await expect(remote).not.toBeChecked();
    const query=()=>page.waitForResponse(r=>r.url().endsWith("/api/data/view-query"));
    const pending=query();
    await metric(page,"systemes").getByRole("button").click();
    const response=await pending;
    const frozen=response.request().postDataJSON().heritage_exclusions;
    expect(frozen.systemes.length).toBe(1);
    await remote.check();
    await expect(other.locator("input")).toBeChecked();
    const kind=(await response.json()).export_format;
    const exported=page.waitForResponse(r=>r.url().endsWith("/api/data/export-"+kind));
    await page.locator("#data-view-export-"+kind).click();
    expect((await exported).request().postDataJSON().heritage_exclusions).toEqual(frozen);
    const freed=query();
    await page.locator("#data-view-perimeter-clear").click();
    expect((await freed).request().postDataJSON().heritage_exclusions).toEqual({});
    await page.locator("#show-statistics").click();
    await expect(page.locator("#statistics-perimeter")).toHaveText("Ensemble du territoire");
    await expect(page.locator("#statistics-undo")).toBeDisabled();
    await map.close();
  } finally { await closeTestSession({context,baseURL}); }
});
