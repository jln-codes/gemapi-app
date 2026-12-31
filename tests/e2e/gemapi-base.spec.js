const {openRelationPicker} = require("./fixtures/relation-picker");
const {closeTestSession} = require("./fixtures/close-test-session");
const {expectLoginOnly} = require("./fixtures/session-login");
const {test,expect} = require("@playwright/test");
const path = require("node:path");
const password=process.env.GEMAPI_TEST_PASSWORD;
// La fixture optionnelle ajoute un désordre archivé, trois sites, 26 observations et 23 photos.
const withSheets=Boolean(process.env.GEMAPI_TEST_BASE_FICHES);
const expected={archives:withSheets?76:75,sites:withSheets?8:5,
  observations:withSheets?192:166,photos:withSheets?166:143};
test.skip(!password,"Recette avec le cluster SCRAM jetable.");
test.use({trace:"off",timezoneId:"Europe/Paris",serviceWorkers:"block"});
test.describe.configure({timeout:240000});
const diagnostics = new WeakMap();
test.beforeEach(async ({page}) => {
  const events=[];
  diagnostics.set(page,events);
  const record=message=>{events.push(message);if(events.length>40) events.shift();};
  page.on("pageerror",error=>record("Erreur de page · "+error.name));
  page.on("response",response=>{
    const route = new URL(response.url()).pathname;
    if (route.startsWith("/api/")) record(response.status()+" "+response.request().method()+" "+route);
  });
});
test.afterEach(async ({page},info)=>{
  if(info.status!==info.expectedStatus) await info.attach("Requêtes de consultation",{
    body:Buffer.from((diagnostics.get(page)||[]).join("\n")),contentType:"text/plain"});
});
test.afterEach(closeTestSession);
test.beforeEach(async ({context,baseURL}) => {
  await context.route("**/*",route=>new URL(route.request().url()).origin===new URL(baseURL).origin ? route.continue() : route.abort());
});
async function openBase(page,user) {
  await page.goto("/?retour=base");
  await page.getByLabel("Identifiant PostgreSQL").fill(user);
  await page.getByLabel("Mot de passe").fill(password);
  const summary=page.waitForResponse(r=>r.request().method()==="POST" && new URL(r.url()).pathname==="/api/base/statistiques");
  await page.getByRole("button",{name:"Se connecter"}).click();
  await page.waitForURL(url => url.pathname === "/base");
  expect((await summary).status()).toBe(200);
  await expect(page.locator("#family-statistics > section")).toHaveCount(8,{timeout:15000});
}
async function capture(page,name) {
  if (process.env.GEMAPI_BASE_CAPTURES) await page.screenshot({path:path.join(process.env.GEMAPI_BASE_CAPTURES,name+".png"),animations:"disabled"});
}
test("statistiques, racines, filtres, sélection, exports, fiche et retour à la ligne",async({page,context})=>{
  const errors=[]; page.on("pageerror",e=>errors.push(e.message));
  await openBase(page,"lecteur");
  await expect(page.locator("#family-statistics")).toContainText("Désordres archivés");
  await expect(page.locator("#toggle-queries")).toHaveCount(0);
  await capture(page,"statistiques");
  await page.locator("#toggle-help").click();
  await page.getByRole("button",{name:"Consulter le patrimoine dans Base"}).click();
  await expect(page.locator("#help-modal")).toContainText("Chaque ligne correspond");
  await page.keyboard.press("Escape");
  await page.locator("#toggle-views").click();
  const root=page.locator("#data-view-root"),rows=page.locator("#data-view-result-body tr");
  await expect(root).toHaveValue("desordres"); await expect(rows).toHaveCount(100);
  const sorted = page.waitForResponse(r => r.url().endsWith("/api/data/view-query") && r.request().postDataJSON()?.sort === 6);
  await page.getByRole("button",{name:"Date de début",exact:true}).click();
  const {rows:ordered} = await (await sorted).json();
  const rowDates = ordered.map(row => row.values[6]).filter(Boolean);
  expect(rowDates.length).toBeGreaterThan(1);
  expect(rowDates).toEqual([...rowDates].sort());
  await expect(rows.first().locator("td").nth(7)).toHaveText(rowDates[0].split("-").reverse().join("/"));
  await page.locator("#view-add-filter").click();
  await page.locator('input[value="$scope.archive"]').check();
  await page.getByLabel("Valeur du filtre").selectOption("archives");
  await page.locator("#view-picker-apply").click();
  await expect(rows).toHaveCount(expected.archives);
  await rows.filter({hasText:"Affaissement de crête réparé"}).getByRole("button",{name:"Fiche",exact:true}).click();
  await expect(page.locator('[data-field="localisation"]')).toContainText("Géométrie propre");
  await expect(page.locator("#data-entity-detail-map")).toBeVisible();
  await expect(page.locator(".heritage-path").getByRole("button",{name:"Crête de la digue des Prés"})).toBeVisible();
  await page.locator(".graphic-more:visible").click();
  await page.getByRole("button",{name:"Éditer un rapport"}).click();
  const report = page.getByRole("dialog",{name:"Éditer un rapport"});
  await expect(report.locator("[data-report-count]")).toHaveText("1 désordre sélectionné");
  await report.locator("[data-report-background]").selectOption("sans");
  await report.getByRole("button",{name:"Générer le PDF"}).click();
  const pdf=page.waitForEvent("download");
  await report.getByRole("button",{name:"Télécharger le PDF"}).click();
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
  await report.getByRole("button",{name:"Fermer l’éditeur"}).click();
  await page.locator("#base-detail-close").click(); await expect(rows).toHaveCount(expected.archives);
  await root.selectOption("prestations"); await expect(rows).toHaveCount(100);
  await page.locator("#data-view-add-field").click();
  await page.locator('#view-picker-fields details[data-family="vegetation"] > summary').click();
  await page.locator('input[value="vegetation.designation"]').check();
  await page.locator("#view-picker-apply").click();
  await expect(page.locator("#data-view-result-head")).toContainText("Végétation");
  await rows.first().getByRole("checkbox").check();
  await capture(page,"vues-prestations");
  const exportControl=page.locator("#data-view-export-bar button:visible");
  await expect(exportControl).toHaveCount(1);
  const kind=(await exportControl.getAttribute("id")).split("-").at(-1);
  const download=page.waitForEvent("download");
  await exportControl.click();
  expect((await download).suggestedFilename()).toContain(kind);
  const sitesLoaded=page.waitForResponse(r=>r.url().endsWith("/api/data/view-query") && r.request().postDataJSON()?.root==="milieux_naturels");
  await root.selectOption("milieux_naturels");
  expect((await sitesLoaded).status()).toBe(200);
  await expect(rows).toHaveCount(expected.sites);
  const link=rows.first().getByRole("button",{name:"Fiche",exact:true}); const id=await link.getAttribute("data-entity-id");
  await link.click(); await expect(page.locator("#data-entity-detail-read")).toContainText("Géométrie propre");
  await capture(page,"fiche-site");
  const popup=context.waitForEvent("page"); await page.locator("#data-entity-detail-map").click();
  const map=await popup;
  await expect(map.locator("#map-read-detail")).toBeVisible({timeout:20000});
  await map.close(); await page.locator("#base-detail-close").click();
  await expect(page.locator(`button[data-entity-id="${id}"]`).first()).toBeFocused();
  // La Carte s’ouvre séparément et Base conserve la ligne filtrée.
  const searchText = id;
  await page.locator("#view-filters [name=search]").fill(searchText);
  await page.getByRole("button",{name:"Rechercher",exact:true}).click();
  await link.click();
  const secondPopup = page.context().waitForEvent("page");
  await page.locator("#data-entity-detail-map").click();
  const secondMap = await secondPopup;
  await expect(secondMap.locator("#map-read-detail")).toBeVisible({timeout:20000});
  await secondMap.close();
  await expectLoadedFiche(page,id);
  await expect(page.locator('[data-field=localisation]')).toContainText("Géométrie propre");
  await page.locator("#base-detail-close").click();
  await expect(page.locator("#view-filters [name=search]")).toHaveValue(searchText);
  await expect(rows.first().getByRole("button",{name:"Fiche",exact:true})).toBeFocused();
  await page.getByRole("button", {name:/Se déconnecter$/}).click();
  expect(errors).toEqual([]);
});
test("arbre, catalogue, accès autonome au suivi et changement de compte",async({page,context})=>{
  await openBase(page,"gestion");
  await page.locator("#toggle-heritage").click(); const tree=page.locator("#heritage-tree");
  await expect(tree.locator(".heritage-branch")).toHaveCount(4,{timeout:20000});
  await tree.locator(".tree-name[data-object-resource=systemes]").first().click();
  await expect(page.locator("#data-entity-detail")).toContainText("Patrimoine rattaché");
  await page.locator(".graphic-more:visible").click();
  await page.locator("#data-entity-detail").getByRole("button",{name:"Éditer un rapport"}).click();
  const contextReport = page.getByRole("dialog",{name:"Éditer un rapport"});
  await expect(contextReport.locator("[data-report-family]")).toHaveValue("desordres");
  await expect(contextReport.locator("[data-report-selection]")).toContainText("Systèmes d’endiguement (1)");
  await contextReport.getByRole("button",{name:"Fermer l’éditeur"}).click();
  await page.locator("#toggle-views").click();
  for (const [key,n] of [["observations",expected.observations],["photos",expected.photos]]) {
    const loaded = page.waitForResponse(r => r.url().endsWith("/api/data/view-query") && r.request().postDataJSON()?.root === key);
    await expect(page.locator(`#data-view-root option[value="${key}"]`)).toHaveCount(1);
    await page.locator("#show-statistics").click();
    await page.locator(`#family-statistics button[data-metric="${key}"]`).click();
    const result = await (await loaded).json();
    expect(result.total).toBe(n);
    await expect(page.locator("#data-view-result-body tr").nth(result.rows.length-1)).toBeAttached();
  }
  await page.locator("#view-add-filter").click();
  await page.locator('input[value="$scope.commune"]').check();
  const commune = page.getByRole("searchbox",{name:"Filtrer Commune"});
  const foundCommune = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/territoire-administratif" && url.searchParams.get("q") === "Beauv";
  });
  await commune.fill("Beauv");
  const communeResponse = await foundCommune;
  expect(communeResponse.status()).toBe(200);
  expect(await communeResponse.json()).toEqual(expect.arrayContaining([expect.objectContaining({insee:"69179"})]));
  await expect(page.getByLabel("Valeur du filtre").locator('option[value="69179"]')).toBeAttached();
  await page.getByLabel("Valeur du filtre").selectOption("69179");
  await page.locator("#view-picker-apply").click();
  await expect(page.locator("#data-view-result-body tr")).toHaveCount(0);
  await page.locator("#view-active").getByRole("button",{name:/Retirer le filtre Commune/}).click();
  const photoRows = page.locator("#data-view-result-body tr");
  await expect(photoRows.nth(99)).toBeAttached();
  await photoRows.nth(99).scrollIntoViewIfNeeded();
  await expect(photoRows).toHaveCount(expected.photos);
  await page.locator("#view-filters [name=search]").fill("Détail du constat");
  await page.getByRole("button",{name:"Rechercher",exact:true}).click();
  const photo=page.locator("#data-view-result-body tr").filter({hasText:"Détail du constat"}).first();
  const link = photo.getByRole("button",{name:"Fiche",exact:true});
  const photoId = await link.getAttribute("data-entity-id");
  const preview = page.waitForResponse(r => new URL(r.url()).pathname === "/api/photos/"+photoId+"/content");
  await link.click();
  expect((await preview).status()).toBe(200);
  const image = page.locator(".base-photo-sheet img");
  await expect(image).toBeVisible();
  await image.click();
  await expect(page.locator(".base-photo-preview")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/");
  await other.locator("#session-account[title='Se déconnecter']").click();
  await expectLoginOnly(page);
  await openBase(other,"prestataire");
  await expect(page.locator(".base-photo-preview")).toHaveCount(0);
  await expect(page.locator("#data-view-result-body")).toBeEmpty();
  await other.getByRole("button", {name:/Se déconnecter$/}).click();
  await expectLoginOnly(page);
});

const ficheId = suffix => `00000000-0000-4000-8000-000000000${suffix}`;
async function expectValidation(pane,key,value) {
  const technical = pane.locator("[data-section=technical]");
  const field = pane.locator(`[data-field="${key}"]`);
  await expect(field).toHaveCount(1);
  await expect(technical.locator(`[data-field="${key}"]`)).toHaveText(key==="valide"
    ? (value ? "Oui" : "Non") : (value === null ? "Non renseignée" : value ? "Validée" : "À vérifier"));
  await expect(pane.locator(".base-detail__identity")).not.toContainText(/À vérifier|Géométrie à vérifier/);
}
async function expectChildForm(pane,child,parent) {
  const editor = pane.locator(".base-detail-editor");
  await expect(editor.getByRole("heading",{name:`Ajouter · ${child}`})).toBeVisible({timeout:30000});
  await expect(pane.locator(".base-detail__grid")).toBeHidden();
  await expect(pane.locator(".base-detail__actions")).toBeHidden();
  await expect(pane.locator(".base-detail__subtitle")).toContainText(parent);
  await expect(editor.locator(".entity-form__actions button:visible")).toHaveText(["Annuler","Enregistrer"]);
  const {form,viewport} = await editor.evaluate(element => ({form:element.clientWidth,viewport:element.parentElement.parentElement.clientWidth}));
  expect(form).toBeGreaterThan(viewport * .9);
}
async function checkPhoto(container, aspect) {
  await container.locator(".base-followup__thumbnail").scrollIntoViewIfNeeded();
  const img = container.locator("img");
  await expect(img).toBeVisible();
  const metrics = await img.evaluate(el => {
    const rect = el.getBoundingClientRect(), parent = el.parentElement.getBoundingClientRect();
    return {ratio:rect.width / rect.height, natural:el.naturalWidth / el.naturalHeight,
      width:rect.width,height:rect.height,frameWidth:parent.width,frameHeight:parent.height,
      fits:rect.left >= parent.left - 1 && rect.right <= parent.right + 1 &&
        rect.top >= parent.top - 1 && rect.bottom <= parent.bottom + 1};
  });
  expect(metrics.natural).toBeCloseTo(aspect,2);
  expect(metrics.ratio).toBeCloseTo(aspect,2);
  expect(metrics.fits).toBe(true);
  return metrics;
}
async function expectLoadedFiche(page,id) {
  await expect(page.locator("#data-entity-detail[aria-busy='false'] [data-field=id]")).toHaveText(id,{timeout:45000});
}
async function directFiche(page,key,id) {
  await page.goto(`/base?entity=${key}&id=${id}`,{waitUntil:"domcontentloaded"});
  await expectLoadedFiche(page,id);
}

test("Validation technique sur les fiches du catalogue de consultation",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  test.setTimeout(360000);
  await openBase(page,"lecteur");
  const examples = await page.evaluate(async () => {
    const catalogue = await BaseAccess.json("/api/consultation/catalogue-carte");
    const examples = [];
    for (const {famille,fiche} of catalogue) {
      const {items:[example]} = await BaseAccess.json(`/api/consultation/recherche?famille=${famille}&limite=1`);
      if (!example) continue;
      const {champs} = await BaseAccess.json(fiche + example.id);
      examples.push({famille,id:example.id,validations:Object.entries(champs).filter(([key,value]) =>
        ["valid","valide"].includes(key) && (value === null || typeof value === "boolean"))});
    }
    return examples;
  });
  expect(examples).toHaveLength(21);
  expect(examples.filter(row => row.validations.length)).toHaveLength(12);
  let summaries = 0;
  page.on("request",request => {
    if (new URL(request.url()).pathname === "/api/base/statistiques") summaries++;
  });
  for (const {famille,id,validations} of examples) await test.step(famille,async()=>{
    await directFiche(page,famille,id);
    const pane = page.locator("#data-entity-detail");
    await expect(pane.locator(".base-detail__grid")).toBeVisible();
    for (const [key,value] of validations) await expectValidation(pane,key,value);
    await expect(pane.locator("#data-entity-detail-edit")).toBeHidden();
  });
  expect(summaries).toBe(0);
  await page.getByRole("button",{name:"Statistiques",exact:true}).click();
  await expect(page.locator("#family-statistics > section")).toHaveCount(8,{timeout:30000});
  expect(summaries).toBe(1);
});

test("Fiches de Base, suivi chronologique, médias différés et trois profils",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  test.setTimeout(240000);
  const media = [];
  page.on("request",req=>{if (/\/api\/photos\/[^/]+\/content/.test(req.url())) media.push(new URL(req.url()));});
  await openBase(page,"lecteur");
  await directFiche(page,"desordres",ficheId(810));
  const timeline = page.locator("[data-section=suivi]");
  const cards = timeline.locator("[data-observation-id]");
  await expect(cards).toHaveCount(20);
  await timeline.getByRole("button",{name:"Liste",exact:true}).click();
  await expect(cards.nth(0).locator("summary")).toContainText("21/12/2024");
  await expect(cards.nth(1).locator("summary")).toContainText("Suivi précédent");
  await expect(timeline.getByRole("button",{name:"Ajouter une observation"})).toHaveCount(0);
  expect(media.every(url => url.searchParams.get("variant") === "preview" || url.searchParams.get("miniature") === "true")).toBe(true);
  await timeline.getByRole("button",{name:"Afficher la suite"}).click();
  await expect(cards).toHaveCount(24);
  const recent = cards.nth(0), previous = cards.nth(1);
  await recent.locator("summary").click();
  await previous.locator("summary").click();
  await expect(timeline.getByText(/^Validée?$/)).toHaveCount(0);
  await expect(recent.locator("figure")).toHaveCount(1);
  await expect(previous.locator("figure")).toHaveCount(1);
  await expect(recent.locator("figcaption").filter({hasText:"précédente"})).toHaveCount(0);
  const original = recent.getByRole("button",{name:"Ouvrir en grand · Vue récente A"});
  await original.scrollIntoViewIfNeeded();
  await expect(original.locator("img")).toBeVisible({timeout:30000});
  expect(media.every(url=>url.searchParams.get("variant") === "preview" || url.searchParams.get("miniature") === "true")).toBe(true);
  const dimensions = await original.locator("img").evaluate(img=>Math.max(img.naturalWidth,img.naturalHeight));
  expect(dimensions).toBeLessThanOrEqual(960);
  await original.click();
  const preview=page.getByRole("dialog",{name:"Vue récente A"});
  await expect(preview.locator("img")).toBeVisible();
  expect(await preview.locator("img").evaluate(img=>Math.max(img.naturalWidth,img.naturalHeight))).toBeGreaterThan(dimensions);
  await preview.getByRole("button",{name:"Taille réelle"}).click();
  await expect(preview).toHaveAttribute("data-original-size", "");
  await preview.getByRole("button",{name:"Fermer"}).click();
  await previous.getByRole("button",{name:"Photo suivante"}).click();
  const unavailable=previous.locator(".graphic-preview");
  await unavailable.scrollIntoViewIfNeeded();
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toContainText("Photographie indisponible");
  await capture(page,"fiche-suivi-bureau");
  await page.route("**/api/observations/"+ficheId(811),async route=>{
    const response = await route.fetch();
    const json = await response.json();
    json.champs.date_modification = "2024-12-21T23:59:58.123456Z";
    await route.fulfill({response,json});
  });
  await recent.getByRole("button",{name:"Ouvrir l’observation"}).click();
  const pane = page.locator("#data-entity-detail");
  await expect(pane.locator("[data-field=id]")).toHaveText(ficheId(811),{timeout:45000});
  await expectValidation(pane,"valid",true);
  await expect(pane.locator("[data-field=date_observation]")).toHaveText("21/12/2024");
  await expect(pane.locator("[data-section=technical] [data-field=date_modification]")).toHaveText("22/12/2024 à 00:59:58");
  await expect(pane.locator("#data-entity-detail-edit")).toBeHidden();
  await expect(page.locator("[data-section=photos] figure")).toHaveCount(1);
  await expect(page.locator("[data-section=photos] [aria-live]")).toHaveText("1 / 2");
  await page.locator("#data-entity-detail-back").click();
  await expect(page.locator(`[data-observation-id="${ficheId(811)}"]`)).toHaveAttribute("open", "");
  await expect(page.locator(`[data-observation-id="${ficheId(812)}"] [aria-live]`)).toHaveText("2 / 2");
  await previous.getByRole("button",{name:"Ouvrir l’observation"}).click();
  await expectValidation(pane,"valid",false);
  await expect(pane.locator("[data-field=date_observation]")).toHaveText("20/12/2024");
  await pane.getByRole("button",{name:"← Retour",exact:true}).click();
  await directFiche(page,"milieux_naturels",ficheId(813));
  await expect(page.locator("[data-observation-id] summary")).toHaveCount(0);
  await expect(page.locator("[data-observation-id] .graphic-media:visible")).toHaveCount(0);
  await directFiche(page,"milieux_naturels",ficheId(814));
  await expect(page.getByText("Aucune observation.")).toBeVisible();
  const checks = await page.evaluate(async () => {
    const catalog = await BaseAccess.json("/api/data/view-catalog");
    const system = (await BaseAccess.json("/api/consultation/recherche?famille=systemes&limite=1")).items[0];
    const refused = await BaseAccess.request(`/api/base/suivi/systemes/${system.id}`);
    return {parents:Object.keys(catalog.observation_parents).sort(), id:system.id, status:refused.status,
      cache:refused.headers.get("cache-control")};
  });
  expect(checks.parents).toEqual(["ah_ouvrage","ah_sections","ah_stockage","cheminements","desordres","digues","equipements_mesure",
    "milieux_naturels","ouvrages_hydrauliques","ouvrages_particuliers","parties_physiques","reseaux_equipements","structures_constitutives","vegetation"]);
  expect(checks.status).toBe(404);
  expect(checks.cache).toContain("no-store");
  await directFiche(page,"systemes",checks.id);
  await expect(page.locator("[data-section=suivi]")).toHaveCount(0);
  await page.getByRole("button",{name:/Se déconnecter$/}).click();
  await expectLoginOnly(page);
  await openBase(page,"prestataire");
  await directFiche(page,"milieux_naturels",ficheId(813));
  await expect(page.getByText("Observation directe du site")).toBeVisible();
  await expect(page.getByRole("button",{name:"Ajouter une observation"})).toHaveCount(0);
});

test("Fiches de Base, colonnes et carrousel chronologique à trois largeurs",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  test.setTimeout(240000);
  await openBase(page,"gestion");
  const media=[];
  page.on("request", r=>{const url=new URL(r.url()); if (/\/photos\/[^/]+\/content$/.test(url.pathname)) media.push(url.search);});
  await directFiche(page,"desordres",ficheId(810));
  const pane=page.locator("#data-entity-detail"), left=pane.locator(".base-detail__object"),
    right=pane.locator(".base-detail__children"), mode=right.getByRole("button",{name:/^Photographies · [1-9]\d*$/}),
    observations=right.getByRole("button",{name:"Liste",exact:true}), cards=right.locator("[data-observation-id]"),
    globalAlbum=right.locator("[data-section=suivi] .base-followup__carousel"), slide=globalAlbum.locator("figure"), counter=globalAlbum.locator("[aria-live]"),
    next=globalAlbum.getByRole("button",{name:"Photo suivante"}), previous=globalAlbum.getByRole("button",{name:"Photo précédente"});
  await expect(pane.locator(".read-columns > [data-section=technical]")).toHaveCount(1);
  await expect(left.locator("[data-action-zone=operations] [data-report]")).toHaveCount(1);
  await expect(left.locator("[data-field=designation]")).toHaveCount(0);
  await observations.click();
  for (const card of [cards.nth(0),cards.nth(1)]) {
    await card.locator("summary").click();
    await expect(card.locator("figure")).toHaveCount(1);
    await expect(card.locator("[aria-live]")).toHaveText("1 / 2");
  }
  for (const width of [1280,960,720]) {
    await page.setViewportSize({width,height:900});
    await pane.locator(".base-detail__scroll").evaluate(e=>e.scrollTop=0);
    const l=await left.boundingBox(), r=await right.boundingBox();
    if (width > 720) {
      expect(r.x).toBeGreaterThan(l.x+l.width-1);
      expect(Math.abs(l.y-r.y)).toBeLessThan(2);
      expect(l.width/(l.width+r.width)).toBeCloseTo(.45,1);
    } else {
      expect(r.x).toBeCloseTo(l.x,0);
      expect(r.y).toBeGreaterThanOrEqual(l.y+l.height);
    }
    const info=await cards.first().locator(".base-followup__observation-meta").boundingBox();
    const album=await cards.first().locator(".base-followup__album").boundingBox();
    expect(album.y).toBeGreaterThanOrEqual(info.y + info.height);
    expect(album.width).toBeCloseTo(info.width,0);
    expect(await pane.locator(".base-detail__scroll").evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
    const landscape = await checkPhoto(cards.first().locator("figure"),16/9);
    expect(landscape.width).toBeLessThanOrEqual(landscape.frameWidth + 1);
    await capture(page,"observations-"+width);
    await mode.click();
    await expect(slide.locator("img")).toBeVisible();
    await expect(slide.locator("time")).toHaveText("23/12/2024");
    await expect(counter).toHaveText("1 / 22");
    await checkPhoto(slide,1);
    await capture(page,"carrousel-"+width);
    await observations.click();
    await pane.locator("#data-entity-detail-edit").click();
    await expect(left.locator("form")).toBeVisible();
    await expect(right.locator("details[open]")).toHaveCount(2);
    const [editorColumn, contextColumn] = await Promise.all([left.boundingBox(), right.boundingBox()]);
    expect(contextColumn.x).toBeGreaterThanOrEqual(editorColumn.x + editorColumn.width);
    expect(Math.abs(editorColumn.y - contextColumn.y)).toBeLessThan(2);
    expect(editorColumn.width / (editorColumn.width + contextColumn.width)).toBeCloseTo(.45,1);
    await capture(page,"edition-objet-"+width);
    await left.getByRole("button",{name:"Annuler"}).click();
  }
  await cards.first().getByRole("button",{name:"Photo suivante"}).click();
  await expect(cards.first().locator("figcaption button")).toHaveText("Vue récente B ↗");
  await expect(cards.nth(1).locator("[aria-live]")).toHaveText("1 / 2");
  await checkPhoto(cards.first().locator("figure"),9/16);
  await cards.first().getByRole("button",{name:"Ouvrir la fiche photographique"}).click();
  await checkPhoto(pane.locator(".base-photo-sheet"),9/16);
  await pane.getByRole("button",{name:"← Retour",exact:true}).click();
  await expect(cards.first().locator("[aria-live]")).toHaveText("2 / 2");
  await mode.click();
  await expect(previous).toBeDisabled();
  expect(media).not.toContain("");
  await slide.getByRole("button",{name:"Ouvrir en grand · Vue précédente A"}).click();
  const dialog=page.getByRole("dialog",{name:"Vue précédente A"});
  await expect(dialog.locator("img")).toBeVisible();
  await dialog.getByRole("button",{name:"Fermer"}).click();
  const captions=[];
  for (let position=2; position<=22; position++) {
    await next.click(); await expect(counter).toHaveText(position+" / 22");
    if (position <= 3) captions.push(await globalAlbum.innerText());
  }
  expect(captions.some(t=>t.includes("Vue récente B") && t.includes("Suivi récent") && t.includes("21/12/2024"))).toBe(true);
  await expect(next).toBeDisabled();
  await previous.click(); await expect(counter).toHaveText("21 / 22");
  await previous.click(); await expect(counter).toHaveText("20 / 22");
  expect(media.filter(s=>s==="")).toHaveLength(1);
  await directFiche(page,"milieux_naturels",ficheId(815));
  await expect(mode).toHaveCount(0);
  await expect(cards.first().locator("summary")).toHaveCount(0);
  const individual=cards.first().locator(".base-followup__album");
  await checkPhoto(individual.locator("figure"),9/16);
  await expect(individual.locator(".base-followup__navigation")).toBeHidden();
  await expect(cards.first().locator(".followup-date")).toHaveText("15/11/2024");
  await expect(individual).toContainText("Vue du site");
  await expect(individual.locator("figure img")).toBeVisible();
  await capture(page,"carrousel-date-observation-720");
  await expect(individual.getByRole("button",{name:"Ouvrir la fiche photographique"})).toHaveText("Vue du site ↗");
  await directFiche(page,"milieux_naturels",ficheId(814));
  await expect(mode).toBeHidden();
  await expect(right.getByText("Aucune observation.")).toBeVisible();
  await expect(slide).toBeHidden();
  await expect(globalAlbum.locator(".base-followup__navigation")).toBeHidden();
  await capture(page,"carrousel-sans-photo");
  const photo=await page.evaluate(async()=> (await BaseAccess.json("/api/consultation/recherche?famille=photos&q=Vue%20du%20site")).items[0].id);
  await directFiche(page,"photos",photo);
  await expect(pane.locator(".heritage-path")).toBeVisible();
  await expect(right).toBeVisible();
  for (const width of [1280,720]) {
    await page.setViewportSize({width,height:900});
    const portrait = await checkPhoto(right.locator(".base-photo-sheet"),9/16);
    const l=await left.boundingBox(), r=await right.boundingBox();
    if (width === 1280) {
      expect(r.x).toBeGreaterThan(l.x + l.width - 1);
      expect(portrait.height).toBeGreaterThan(portrait.frameHeight * .95);
    } else {
      expect(r.x).toBeCloseTo(l.x,0);
      expect(r.y).toBeGreaterThan(l.y + l.height - 1);
    }
    await capture(page,"fiche-photo-portrait-"+width);
  }
});

test("Fiches de Base, albums et photographies portrait et paysage en lecture et édition",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  test.setTimeout(240000);
  await openBase(page,"gestion");
  await page.setViewportSize({width:1280,height:940});
  const pane = page.locator("#data-entity-detail");
  const left = pane.locator(".base-detail__object"), right = pane.locator(".base-detail__children");
  const album = right.locator(".base-followup__album"), slide = album.locator("figure");
  const navigation = album.locator(".base-followup__navigation");
  await directFiche(page,"observations",ficheId(816));
  const single = await checkPhoto(slide,9/16);
  await expect(navigation).toBeHidden();
  await expect(slide.locator("figcaption").getByRole("button",{name:"Ouvrir la fiche photographique"})).toHaveText("Vue du site ↗");
  await capture(page,"observation-photo-unique-portrait");
  const emptyObservation = await page.evaluate(async id => (await BaseAccess.json(`/api/base/suivi/milieux_naturels/${id}?offset=0`)).items[0].id, ficheId(813));
  await directFiche(page,"observations",emptyObservation);
  await expect(album.getByText("Aucune photographie.")).toBeVisible();
  await expect(navigation).toBeHidden();
  await expect(slide).toBeHidden();
  await capture(page,"observation-sans-photo");
  await directFiche(page,"observations",ficheId(811));
  const photoLink = slide.getByRole("button",{name:"Ouvrir la fiche photographique"});
  const individual = right.locator(".base-photo-sheet");
  for (const [index,orientation,ratio] of [[1,"paysage",16/9],[2,"portrait",9/16]]) {
    await expect(navigation).toBeVisible();
    await expect(navigation.locator("[aria-live]")).toHaveText(`${index} / 2`);
    const frame = await checkPhoto(slide,ratio);
    expect(frame.frameWidth).toBeLessThan(single.frameWidth);
    expect(frame.height).toBeLessThanOrEqual(300);
    await expect(slide.locator("img")).toHaveCount(1);
    await capture(page,`observation-deux-photos-${orientation}`);
    await photoLink.click();
    await checkPhoto(individual,ratio);
    await expect(pane.locator("[data-validation-field=valid]")).toContainText(/Validée|À vérifier|Non renseignée/);
    await expect(pane.locator(".heritage-path")).toBeVisible();
    const columns = await Promise.all([left.boundingBox(),right.boundingBox()]);
    expect(columns[1].x).toBeGreaterThan(columns[0].x + columns[0].width - 1);
    await capture(page,`fiche-photo-${orientation}-consultation`);
    await individual.locator(".base-followup__thumbnail").click();
    const preview = page.locator(".base-photo-dialog[open]");
    await expect(preview.locator("img")).toBeVisible();
    await preview.getByRole("button",{name:"Fermer"}).click();
    await pane.getByRole("button",{name:"Modifier",exact:true}).click();
    const editor = left.locator(".base-detail-editor");
    await expect(editor.locator('[name="photographe"]')).toHaveCount(0);
    await checkPhoto(individual,ratio);
    await capture(page,`fiche-photo-${orientation}-edition`);
    await editor.getByRole("button",{name:"Annuler"}).click();
    await pane.getByRole("button",{name:"← Retour",exact:true}).click();
    await expect(navigation.locator("[aria-live]")).toHaveText(`${index} / 2`);
    if (index === 1) await navigation.getByRole("button",{name:"Photo suivante"}).click();
  }
});

test("Fiches de Base, création, édition, annulation et largeur disponible",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  test.setTimeout(240000);
  await openBase(page,"gestion");
  await directFiche(page,"desordres",ficheId(810));
  const pane=page.locator("#data-entity-detail"), editor=pane.locator(".base-detail-editor"), title=pane.locator("h1");
  await expect(title).toContainText("Désordre de qualification");
  await pane.getByRole("button",{name:"Modifier",exact:true}).click();
  await expect(editor.locator('input[name="date_debut"]')).toBeVisible();
  await expect(title).toContainText("Désordre de qualification");
  const measure=formLocator=>formLocator.evaluate(form=>{
    const box=selector=>form.querySelector(selector).getBoundingClientRect().toJSON();
    return {form:box(".base-editor-fields"),start:box('[name="date_debut"]'),end:box('[name="date_fin"]'),
      comment:box('[name="commentaire"]'), overflow:form.scrollWidth>form.clientWidth+1};
  });
  const desktop=await measure(editor);
  expect(Math.abs(desktop.start.y-desktop.end.y)).toBeLessThan(2);
  expect(desktop.start.width).toBeLessThan(desktop.form.width / 2);
  expect(desktop.comment.width).toBeGreaterThan(desktop.form.width * .94);
  expect(desktop.overflow).toBe(false);
  await capture(page,"fiche-edition-bureau");
  if (process.env.GEMAPI_BASE_CAPTURES)
    require("node:fs").writeFileSync(path.join(process.env.GEMAPI_BASE_CAPTURES,"fiches-disposition-bureau.json"),JSON.stringify(desktop,null,2));
  await editor.locator('[name="commentaire"]').fill("Modification annulée");
  page.once("dialog",d=>d.accept());
  await editor.getByRole("button",{name:"Annuler"}).click();
  await expect(pane.locator('[data-field="commentaire"]')).toHaveText("Commentaire de qualification");
  const technical = pane.locator("[data-section=technical]");
  await technical.locator("summary").click();
  const addObservation = pane.getByRole("button",{name:"Ajouter une observation"});
  await addObservation.click();
  await expectChildForm(pane,"Observation","Contexte parental");
  await capture(page,"enfant-observation-depuis-desordre");
  await editor.locator('[name="designation"]').fill("Brouillon à annuler");
  page.once("dialog",d=>d.dismiss());
  await editor.getByRole("button",{name:"Annuler"}).click();
  await expect(editor.locator('[name="designation"]')).toHaveValue("Brouillon à annuler");
  page.once("dialog",d=>d.accept());
  await editor.getByRole("button",{name:"Annuler"}).click();
  await expect(technical).toHaveAttribute("open", "");
  await expect(addObservation).toBeFocused();
  await pane.locator(".graphic-more").click();
  await expect(pane.getByRole("button",{name:"Éditer un rapport"})).toBeVisible();
  await addObservation.click();
  await expect(editor.locator('[name="desordre_id"]')).toHaveCount(0);
  await editor.locator('[name="designation"]').fill("Observation créée dans Base");
  await editor.locator('[name="date_observation"]').fill("2025-01-17");
  await editor.locator('[name="urgence_id"]').focus();
  await expect(editor.locator('[name="urgence_id"] option').nth(1)).toBeAttached();
  await expect(editor.getByRole("searchbox",{name:"Filtrer Urgence"})).toBeHidden();
  await editor.getByRole("button",{name:"Enregistrer"}).click();
  const observation=pane.locator("[data-observation-id]").filter({hasText:"Observation créée dans Base"});
  await expect(technical).toHaveAttribute("open", "");
  const list = pane.getByRole("button",{name:"Liste",exact:true});
  if (await list.isVisible()) await list.click();
  await observation.locator("summary").click();
  await expect(observation.getByRole("button",{name:"Ajouter une photographie"})).toBeVisible();
  await expect(observation.getByRole("button",{name:"Modifier l’observation"})).toHaveCount(0);
  await observation.getByRole("button",{name:"Ouvrir l’observation"}).click();
  await expect(pane.getByRole("button",{name:"Fiche PDF"})).toHaveCount(0);
  await expect(pane.locator("[data-validation-field=valid]")).toContainText(/Validée|À vérifier|Non renseignée/);
  await pane.getByRole("button",{name:"Modifier",exact:true}).click();
  await openRelationPicker(editor.locator('[name="desordre_id"]'));
  await expect(editor.locator('.entity-form__field:has([name="desordre_id"])').getByRole("searchbox")).toBeVisible();
  await editor.locator('[name="commentaire"]').fill("Évolution modifiée dans Base");
  await editor.getByRole("button",{name:"Enregistrer"}).click();
  await expect(pane.locator('[data-field="commentaire"]')).toHaveText("Évolution modifiée dans Base");
  await technical.locator("summary").click();
  await pane.getByRole("button",{name:"Ajouter une photographie"}).click();
  await expectChildForm(pane,"Photo","Contexte parental");
  await capture(page,"enfant-photo-depuis-observation");
  await editor.locator('[name="designation"]').fill("Photographie ajoutée dans Base");
  const fixture = "photo_16x9.jpg";
  await editor.locator('[name="original"]').setInputFiles(path.join(__dirname,"../../demo/photos",fixture));
  await editor.getByRole("button",{name:"Enregistrer"}).click();
  const figure=pane.locator("figure").filter({hasText:"Photographie ajoutée dans Base"});
  await expect(figure).toBeVisible({timeout:30000});
  await expect(technical).toHaveAttribute("open", "");
  await expect(figure.getByRole("button",{name:"Modifier la photographie"})).toHaveCount(0);
  await figure.getByRole("button",{name:"Ouvrir la fiche photographique"}).click();
  await pane.getByRole("button",{name:"Modifier",exact:true}).click();
  await editor.locator('[name="commentaire"]').fill("Commentaire de qualification");
  await editor.getByRole("button",{name:"Enregistrer"}).click();
  await expect(pane.locator('[data-field="commentaire"]')).toHaveText("Commentaire de qualification");
  await pane.getByRole("button",{name:"← Retour",exact:true}).click();
  await expect(pane.locator("figure")).toHaveCount(1);
  await pane.getByRole("button",{name:"← Retour",exact:true}).click();
  await expect(title).toContainText("Désordre de qualification");
  await expect(observation).toHaveAttribute("open", "");
  await expect(technical).toHaveAttribute("open", "");
  await capture(page,"fiche-suivi-modifie");
});

test("Fiches de Base, substitution depuis un site et un album d’observation",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  await openBase(page,"gestion");
  const pane = page.locator("#data-entity-detail"), editor = pane.locator(".base-detail-editor");
  await directFiche(page,"milieux_naturels",ficheId(815));
  const technical = pane.locator("[data-section=technical]");
  await technical.locator("summary").click();
  await pane.getByRole("button",{name:"Ajouter une observation"}).click();
  await expectChildForm(pane,"Observation","Contexte parental");
  await editor.getByRole("button",{name:"Annuler"}).click();
  await expect(technical).toHaveAttribute("open", "");
  await page.setViewportSize({width:960,height:620});
  await directFiche(page,"desordres",ficheId(810));
  await technical.locator("summary").click();
  await pane.getByRole("button",{name:"Liste",exact:true}).click();
  const cards = pane.locator("[data-observation-id]");
  const recent = cards.filter({hasText:"Suivi récent"});
  await recent.locator("summary").click();
  await expect(recent.locator(".base-followup__thumbnail")).toBeVisible();
  const observation = cards.filter({hasText:"Suivi précédent"});
  await observation.locator("summary").click();
  const addPhoto = observation.getByRole("button",{name:"Ajouter une photographie"});
  await addPhoto.scrollIntoViewIfNeeded();
  const measure = () => pane.locator(".base-detail__scroll").evaluate(el=>el.scrollTop);
  const position = await measure();
  expect(position).toBeGreaterThan(0);
  await addPhoto.click();
  await expectChildForm(pane,"Photo","Observation — Suivi précédent");
  await capture(page,"enfant-photo-depuis-album");
  await editor.getByRole("button",{name:"Annuler"}).click();
  await expect(observation).toHaveAttribute("open", "");
  await expect(recent).toHaveAttribute("open", "");
  await expect(technical).toHaveAttribute("open", "");
  await expect(addPhoto).toBeFocused();
  expect(await measure()).toBeCloseTo(position,0);
});

test("Fiches de Base, création contextuelle pour chaque famille observable",async({page})=>{
  test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
  test.setTimeout(360000);
  await openBase(page,"gestion");
  const parents = await page.evaluate(async () => {
    const {observation_parents: fields} = await BaseAccess.json("/api/data/view-catalog");
    return Promise.all(Object.entries(fields).map(async ([family,field]) => {
      const {items:[example]} = await BaseAccess.json(`/api/consultation/recherche?famille=${family}&limite=1`);
      return {family,field,id:example?.id};
    }));
  });
  expect(parents).toHaveLength(13);
  const pane = page.locator("#data-entity-detail"), editor = pane.locator(".base-detail-editor");
  for (const {family,field,id} of parents) await test.step(family,async()=>{
    expect(id).toBeTruthy();
    await directFiche(page,family,id);
    const title = await pane.locator("h1").textContent();
    const action = pane.getByRole("button",{name:"Ajouter une observation"});
    await action.click();
    await expectChildForm(pane,"Observation","Contexte parental");
    await expect(editor.locator(`[name="${field}"]`)).toHaveCount(0);
    await editor.getByRole("button",{name:"Annuler"}).click();
    await expect(pane.locator("h1")).toHaveText(title);
    await expect(action).toBeFocused();
  });

  // Vérifier aussi le rattachement effectivement enregistré, après relecture depuis le serveur.
  const structure = parents.find(parent => parent.family === "structures_constitutives");
  expect(structure.field).toBe("structure_id");
  await directFiche(page, "structures_constitutives", structure.id);
  await pane.getByRole("button", {name: "Ajouter une observation"}).click();
  const designation = "Observation de recette de structure constitutive";
  await editor.locator('[name="designation"]').fill(designation);
  await editor.locator('[name="date_observation"]').fill("2026-01-17");
  await editor.getByRole("button", {name: "Enregistrer"}).click();
  const observation = pane.locator("[data-observation-id]").filter({hasText: designation});
  await expect(observation).toHaveCount(1);
  const observationId = await observation.getAttribute("data-observation-id");
  const detail = page.waitForResponse(response =>
    new URL(response.url()).pathname === `/api/observations/${observationId}` && response.request().method() === "GET");
  await observation.locator("summary").click();
  await observation.getByRole("button", {name: "Ouvrir l’observation"}).click();
  const response = await detail;
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    id: observationId, famille: "observations", libelle: designation,
    champs: {famille_cible: "structures_constitutives", id_cible: structure.id},
  });
  await expect(pane.locator(".read-kind")).toHaveText("Observation");
  await expect(pane.locator("h1")).toHaveText(designation);
});

test.describe("Fenêtre étroite",()=>{
  test.use({viewport:{width:720,height:900}});
  test("Fiches de Base, édition à 720 px",async({page})=>{
    test.skip(!process.env.GEMAPI_TEST_BASE_FICHES,"Jeu de qualification des fiches requis.");
    await openBase(page,"gestion");
    await directFiche(page,"desordres",ficheId(810));
    await page.locator("#data-entity-detail-edit").click();
    const form=page.locator(".base-detail-editor");
    await expect(form).toBeVisible();
    const sizes=await form.evaluate(form=>{
      const panel=form.closest(".base-detail__editor-host");
      return {width:form.clientWidth, scrollWidth:panel.scrollWidth, clientWidth:panel.clientWidth,
        date:form.querySelector('[name="date_debut"]').getBoundingClientRect().width};
    });
    expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth+1);
    expect(sizes.date).toBeLessThanOrEqual(sizes.width);
    await capture(page,"fiche-edition-720");
    if (process.env.GEMAPI_BASE_CAPTURES)
      require("node:fs").writeFileSync(path.join(process.env.GEMAPI_BASE_CAPTURES,"fiches-disposition-720.json"),JSON.stringify(sizes,null,2));
    await form.getByRole("button",{name:"Annuler"}).click();
    await expect(page.locator("#data-entity-detail-read")).toBeVisible();
  });
});

test("UI-01B fiche commune, thème, panneau compact et réutilisation de Base", async ({page,context}) => {
  await openBase(page,"gestion");
  const pick = family => page.evaluate(async family => {
    const rows = await GemapiEditing.send("/api/consultation/recherche?famille="+family);
    return rows.items[0].id;
  },family);
  await directFiche(page,"desordres",await pick("desordres"));
  await page.setViewportSize({width:1366,height:942});
  const pane = page.locator("#data-entity-detail");
  await expect(pane.locator(".base-detail__map-preview")).toBeVisible();
  await capture(page,"ui01b-base-consultation");
  await pane.getByRole("button",{name:"Modifier",exact:true}).click();
  const baseForm = pane.locator(".entity-form[data-presentation=extended]");
  const date = await baseForm.locator('input[name="date_debut"]').inputValue();
  await expect(baseForm.getByRole("tablist")).toHaveCount(0);
  await capture(page,"ui01b-base-modification");
  await baseForm.getByRole("button",{name:"Annuler"}).click();
  await page.locator("#open-interface-settings").click();
  await page.locator("#interface-theme").selectOption("dark");
  await page.locator("#interface-settings .app-modal-close").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await capture(page,"ui01b-base-sombre");
  const popup = context.waitForEvent("page");
  await pane.getByRole("button",{name:"Voir sur Carte"}).click();
  const map = await popup;
  await map.setViewportSize({width:1366,height:942});
  const sheet = map.locator("#map-read-detail");
  await expect(sheet).toBeVisible({timeout:30000});
  await expect(map.locator("html")).toHaveAttribute("data-theme","dark");
  await expect(sheet.getByRole("tablist")).toHaveCount(0);
  await expect(map.locator("#editor-panel")).toBeVisible();
  await expect(sheet.locator(".base-detail__map-preview")).toHaveCount(0);
  expect(await map.locator("#map").evaluate(el=>el.clientWidth)).toBeGreaterThan(400);
  await capture(map,"ui01b-carte-sombre");
  await sheet.getByRole("button",{name:"Modifier",exact:true}).click();
  const edit = map.locator("#business-editor-content .entity-form");
  await expect(edit.locator('input[name="date_debut"]')).toHaveValue(date);
  await map.setViewportSize({width:390,height:844});
  await expect(edit).toBeVisible();
  expect(await edit.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
  await expect(map.locator("#editor-panel")).toHaveCSS("background-color","rgb(24, 38, 35)");
  await capture(map,"ui01b-compact-modification-sombre");
  await map.locator("#open-interface-settings").click();
  await map.locator("#interface-theme").selectOption("light");
  await map.locator("#interface-settings .app-modal-close").click();
  await expect(map.locator("html")).toHaveAttribute("data-theme","light");
  await capture(map,"ui01b-compact-modification-clair");
  await edit.getByRole("button",{name:"Annuler"}).click();
  await map.setViewportSize({width:1366,height:942});
  await expect(sheet).toBeVisible();
  await pane.getByRole("button",{name:"Modifier",exact:true}).click();
  const comment = baseForm.locator('[name="commentaire"]');
  await comment.fill("Brouillon UI-01B à préserver");
  await sheet.getByRole("button",{name:"Voir dans Base"}).click();
  await expect(page.locator("#status")).toContainText("Terminez la modification");
  await expect(comment).toHaveValue("Brouillon UI-01B à préserver");
  expect(context.pages().length).toBe(2);
  page.once("dialog",dialog=>dialog.accept());
  await baseForm.getByRole("button",{name:"Annuler"}).click();
  await map.close();
  for (const family of ["systemes","ouvrages_hydrauliques","prestations"]) {
    await directFiche(page,family,await pick(family));
    await capture(page,"ui01b-"+family+"-consultation");
    await pane.getByRole("button",{name:"Modifier",exact:true}).click();
    await expect(baseForm.locator('[name="designation"]')).toBeVisible();
    await expect(baseForm.getByRole("tablist")).toHaveCount(0);
    await baseForm.getByRole("button",{name:"Annuler"}).click();
  }
});
