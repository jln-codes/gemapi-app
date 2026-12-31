const {openRelationPicker} = require("./fixtures/relation-picker");
const {test, expect} = require("@playwright/test");
const {closeTestSession} = require("./fixtures/close-test-session");
const {prepare} = require("./fixtures/prepare-field");
const {servePublicBasemaps} = require("./fixtures/public-basemaps");

const disorder = "00000000-0000-4000-8000-000000000810";
const empty = "00000000-0000-4000-8000-000000000842";
const detail = id => "/carte?entity=desordres&id=" + id;
test.skip(!process.env.GEMAPI_TEST_PASSWORD,"Base 911 jetable requise.");
test.afterEach(closeTestSession);
test.beforeEach(async ({page,context,baseURL}) => {
  await servePublicBasemaps(page,context,baseURL);
});
async function connect(page, path, user = "gestion", pwa = true) {
  if (pwa) await page.addInitScript(() => {
    Object.defineProperty(navigator,"standalone",{value:true});
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)"
      ? {matches:true,addEventListener(){},removeEventListener(){}} : match(query);
  });
  await page.goto(path);
  await page.getByLabel("Identifiant PostgreSQL").fill(user);
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:45000});
}
const capture = async (testInfo, page, name) => {
  if (process.env.GEMAPI_BROWSER_RESULTS)
    await page.screenshot({path:testInfo.outputPath(name+".png")});
};

test("Montagny, synthèse directe, historique canonique et saisie antidatée", async ({page},info) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY === "1","Scénario Montagny.");
  await page.setViewportSize({width:390,height:844});
  await connect(page,detail(disorder));
  const sheet = page.locator(".terrain-sheet");
  await expect(sheet.getByRole("heading",{name:"Désordre de qualification"})).toBeVisible({timeout:30000});
  const recent=sheet.locator(".terrain-sheet__visit").first();
  await expect(recent.locator("summary")).toContainText("Suivi récent");
  await recent.locator("summary").click();
  const preview=recent.locator(".graphic-preview img");
  await expect(preview).toBeVisible({timeout:30000});
  await preview.evaluate(image=>image.decode());
  await capture(info,page,"desordre-clair");
  await recent.getByRole("button",{name:"Voir la photographie"}).click();
  await expect(page.locator("#lightbox-image")).toBeVisible();
  await page.locator("#close-lightbox").click();
  await sheet.getByRole("button",{name:"Ouvrir la fiche photographique — Vue récente A",exact:true}).first().click();
  await expect(sheet.locator("h1")).toHaveText("Vue récente A");
  await expect(sheet.locator(".terrain-sheet__map .leaflet-pane svg path[d]").first()).toBeVisible();
  await sheet.locator("[data-role=close]").click();
  await expect(sheet.locator("h1")).toHaveText("Désordre de qualification");
  await expect(sheet.getByRole("button",{name:"Liste",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(sheet.locator(".terrain-sheet__visit").first()).toContainText("Suivi récent",{timeout:30000});
  await expect(sheet.locator(".terrain-sheet__visit").nth(1)).toContainText("Départage après UUID",{timeout:30000});
  await capture(info,page,"historique");
  await recent.locator("summary").click();
  await recent.locator(".terrain-sheet__visit-link").click();
  await expect(page.locator("#map-read-detail")).toBeVisible();
  await page.locator("#map-read-detail [data-role=close]").click();
  await expect(sheet.getByRole("heading",{name:/Observations du désordre/})).toBeVisible();
  await sheet.getByRole("button",{name:/Ajouter une observation/}).click();
  const form = page.locator("#terrain-edition");
  await expect(form.getByRole("heading",{name:"Nouvelle observation",exact:true})).toBeVisible();
  await expect(form.getByRole("button",{name:"Indéfini"})).toHaveAttribute("aria-pressed","true");
  await expect(form.locator(".entity-form__geometry")).toBeHidden();
  await page.setViewportSize({width:320,height:680});
  await page.locator("html").evaluate(html => {html.dataset.theme="dark";});
  await capture(info,page,"observation-liee-320-sombre");
  await form.locator("[name=commentaire]").focus();
  await page.setViewportSize({width:320,height:430});
  await expect(form.getByRole("button",{name:"Enregistrer",exact:true})).toBeInViewport();
  await page.setViewportSize({width:320,height:680});
  await form.locator("[name=date_observation]").fill("2023-12-31");
  await form.getByRole("button",{name:"Élevée"}).click();
  await form.getByRole("button",{name:"Enregistrer",exact:true}).click();
  await expect(form.locator("[data-role=status]")).toContainText(/précéder|antérieure|début/);
  await form.locator("[name=date_observation]").fill("2024-12-18");
  await form.locator("[name=designation]").fill("Observation antidatée");
  await form.locator("[name=commentaire]").fill("Contrôle du formulaire terrain.");
  await form.getByRole("button",{name:"Enregistrer",exact:true}).click();
  await expect(recent.locator(".followup-name")).toHaveText("Suivi récent",{timeout:30000});
  await expect(sheet.locator(".terrain-sheet__last")).toContainText("Suivi récent");
  await sheet.locator(".terrain-sheet__path button").last().click();
  const patrimony = page.locator("#map-read-detail");
  await patrimony.locator('[data-section="observations"]').getByRole("button",{name:"Observation",exact:true}).click();
  await expect(form.locator(".terrain-sheet__urgent-field")).toBeHidden();
  await expect(form.locator("[name=urgence_id]")).toHaveValue("RefUrgence:99");
  await form.locator('input[aria-label="Galerie"]').setInputFiles(["demo/photos/photo_4x3.jpg","demo/photos/photo_16x9.jpg"]);
  await expect(form.locator(".photo-editor details")).toHaveCount(2);
  await page.setViewportSize({width:390,height:844});
  await capture(info,page,"observation-directe");
});

test("Montagny en consultation et Carte de bureau", async ({page,browser,baseURL},info) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY === "1","Scénario Montagny.");
  await page.setViewportSize({width:430,height:768});
  await connect(page,detail(empty),"lecteur");
  await expect(page.locator(".terrain-sheet__last")).toContainText("Aucune observation.",{timeout:30000});
  await expect(page.locator(".terrain-sheet").getByRole("button",{name:/Ajouter une observation|Modifier/})).toHaveCount(0);
  await page.setViewportSize({width:844,height:390});
  await expect(page.getByRole("button",{name:"Retour"})).toBeVisible();
  await capture(info,page,"consultation-paysage");
  const desktop = await browser.newContext({baseURL,viewport:{width:1280,height:850}});
  try {
    const web = await desktop.newPage();
    await servePublicBasemaps(web,desktop,baseURL);
    await connect(web,detail(empty),"lecteur",false);
    await expect(web.locator("#map-read-detail")).toBeVisible({timeout:30000});
    await expect(web.locator(".terrain-sheet")).toHaveCount(0);
  } finally {await desktop.close();}
});

test("B2 · consultation de l’historique dans le dossier hors connexion", async ({page,context}) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY === "1","Scénario Montagny.");
  test.setTimeout(240000);
  await page.setViewportSize({width:390,height:844});
  await connect(page,detail(disorder));
  const parent=await page.evaluate(async id=>(await GemapiEditing.loadForm("desordres",id)).objet.champs.digue_id,disorder);
  const sheet=page.locator(".terrain-sheet");
  await sheet.getByRole("button",{name:"Retour"}).click();
  await prepare(page,["digues"],0,parent);
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  try {
    await page.goto(detail(disorder));
    const first=sheet.locator(".terrain-sheet__visit summary").first();
    await expect(first.locator(".followup-date")).toHaveText("21/12/2024");
    await expect(first.locator(".followup-name")).toHaveText("Suivi récent");
    await first.click();
    await expect(sheet.getByText("Évolution renseignée · Contrôle")).toBeVisible();
    await expect(sheet.locator(".graphic-title")).toHaveText("Désordre de qualification");
  } finally { await context.setOffline(false); }
});

test("PWA, brouillon et observation liée enregistrés dans le dossier hors connexion", async ({page,context}) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY === "1","Scénario Montagny.");
  test.setTimeout(240000);
  await page.setViewportSize({width:390,height:844});
  await connect(page,detail(empty));
  const parent = await page.evaluate(async id => (await GemapiEditing.loadForm("desordres",id)).objet.champs.digue_id,empty);
  await page.locator(".terrain-sheet").getByRole("button",{name:"Retour"}).click();
  await prepare(page,["digues"],0,parent);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  try {
    await page.goto(detail(empty));
    const sheet = page.locator(".terrain-sheet");
    await sheet.getByRole("button",{name:/Ajouter une observation/}).click();
    const form = page.locator("#terrain-edition");
    await form.getByRole("button",{name:"Faible"}).click();
    await form.locator("[name=designation]").fill("Suivi conservé sans réseau");
    await expect(page.locator("#field-state")).toContainText("Brouillon conservé");
    await page.reload();
    await expect(form.locator("[name=designation]")).toHaveValue("Suivi conservé sans réseau",{timeout:45000});
    await expect(form.getByRole("button",{name:"Faible"})).toHaveAttribute("aria-pressed","true");
    await form.getByRole("button",{name:"Enregistrer",exact:true}).click();
    await expect(sheet.locator(".terrain-sheet__last")).toContainText("Suivi conservé sans réseau");
    await expect(page.locator("[data-count=pending]")).toHaveText("1");
  } finally {await context.setOffline(false);}
});

test("huit familles patrimoniales et prestations sur la présentation terrain commune", async ({page},info) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY === "1","Scénario Montagny.");
  test.setTimeout(240000);
  const rows = JSON.parse(process.env.GEMAPI_TEST_FAMILLES_PWA);
  const path = (key,id) => "/carte?entity="+key+"&id="+id;
  await page.setViewportSize({width:390,height:844});
  await connect(page,path("ouvrages_hydrauliques",rows.ouvrages_hydrauliques));
  const sheet = page.locator(".terrain-sheet");
  await expect(sheet.getByRole("heading",{name:"Ouvrage hydraulique",exact:true})).toBeVisible({timeout:30000});
  await capture(info,page,"patrimoine-portrait");
  await sheet.getByRole("button",{name:"Modifier",exact:true}).click();
  await expect(sheet.getByRole("heading",{name:"Modifier le patrimoine"})).toBeVisible();
  await expect(sheet.locator("[name=designation]")).toBeVisible();
  await sheet.getByRole("button",{name:"Annuler",exact:true}).click();
  for (const [family,id] of Object.entries(rows).filter(([family]) => family !== "prestations")) {
    if (family === "ouvrages_hydrauliques") continue;
    await page.goto(path(family,id));
    await expect(sheet.getByRole("heading",{name:await page.evaluate(key=>EntityFormView.familyLabel(key),family),exact:true})).toBeVisible({timeout:30000});
    await expect(sheet.locator("[data-section=characteristics] h2")).toBeVisible();
  }
  await page.goto(path("prestations",rows.prestations));
  await expect(sheet.getByRole("heading",{name:"Prestation",exact:true})).toBeVisible({timeout:30000});
  await capture(info,page,"prestation-portrait");
  await sheet.locator(".graphic-more").click();
  await sheet.getByRole("button",{name:"Gérer les associations",exact:true}).click();
  const modes = sheet.getByRole("group",{name:"Localisation de la prestation"});
  await expect(modes.getByRole("button",{name:"Associations",exact:true})).toBeVisible({timeout:30000});
  await expect(modes.getByRole("button",{name:"Parent",exact:true})).toBeVisible();
  await expect(modes.getByRole("button",{name:"Dessin propre",exact:true})).toBeVisible();
  await expect(sheet.getByRole("combobox",{name:"Rôle",exact:true}).first()).toBeVisible();
  await page.setViewportSize({width:844,height:390});
  await capture(info,page,"prestation-associations-paysage");
  await sheet.getByRole("button",{name:"Annuler",exact:true}).click();
  await sheet.getByRole("button",{name:"Modifier",exact:true}).click();
  const status = sheet.getByRole("group",{name:"Statut",exact:true});
  await expect(status).toBeVisible({timeout:30000});
  for (const name of ["Planifié","En cours","Terminé","Annulé"])
    await expect(status.getByRole("button",{name,exact:true})).toBeEnabled();
});

test("base neuve 3950, préférence de masque et fond restent utilisables", async ({page},info) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY !== "1","Base neuve 911 dédiée.");
  await page.setViewportSize({width:390,height:844});
  await connect(page,"/carte?lat=48&lon=2&zoom=13");
  await expect(page.locator("#map img.leaflet-tile-loaded").first()).toBeVisible();
  await page.getByRole("button",{name:"Légende",exact:true}).click();
  const control = page.locator('[data-terr-layer="masque"] [data-terr-visible]');
  const group = page.locator("#legend-territories > summary");
  if (!(await control.isVisible())) await group.click();
  await expect(control).toBeChecked();
  await expect(page.locator("#map .territoire-masque")).toHaveCount(0);
  await control.uncheck();
  await control.check();
  await page.reload();
  await expect(page.locator("#map img.leaflet-tile-loaded").first()).toBeVisible();
  await expect(page.locator("#map .territoire-masque")).toHaveCount(0);
  await capture(info,page,"base-vierge");
});

test("recherche de terrain à proximité et choix du rattachement sans présélection", async ({page,context},info) => {
  test.skip(process.env.GEMAPI_TEST_EMPTY === "1","Scénario Montagny.");
  await page.setViewportSize({width:360,height:800});
  await connect(page,"/carte");
  const point = await page.evaluate(async () => {
    const rows = await GemapiEditing.send("/api/consultation/recherche?famille=digues&limite=1");
    return (await GemapiEditing.loadForm("digues",rows.items[0].id)).objet.champs.geom.coordinates[0];
  });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({longitude:point[0],latitude:point[1],accuracy:8});
  await page.locator("#toggle-map-search").click();
  const search = page.locator("#map-search");
  await expect(search.locator("#search-communes")).toBeHidden();
  await search.locator('[name=family]').selectOption("digues");
  await search.getByLabel("Autour de ma position").check();
  await search.getByLabel("Rayon (km)").fill("0.5");
  const nearby = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/consultation/recherche" && url.searchParams.get("rayon_m") === "500";
  },{timeout:30000});
  await search.getByRole("button",{name:"Rechercher",exact:true}).click();
  expect((await nearby).status()).toBe(200);
  const first = page.locator("#map-results button").first();
  await expect(first).toContainText(/0 m$/,{timeout:15000});
  await capture(info,page,"recherche-proximite");
  await first.click();
  const sheet = page.locator("#map-read-detail");
  await expect(sheet.getByRole("heading",{level:1})).toBeVisible({timeout:30000});
  await capture(info,page,"digue-360");
  await sheet.getByText("Ajouter au patrimoine",{exact:true}).click();
  const contextual = sheet.locator('[data-action-zone="contextual-create"]');
  await expect(contextual.getByRole("button").first()).toBeVisible();
  await expect(sheet.locator("[data-section=observations]").getByRole("button",{name:"Observation",exact:true})).toBeVisible();
  await expect(sheet.locator(".terrain-sheet__footer")).toHaveCount(0);
  await expect(contextual).not.toContainText("Créer ·");
  await contextual.evaluate(list => list.scrollIntoView({block:"start"}));
  await capture(info,page,"digue-ajouts-contextuels");
  await page.setViewportSize({width:800,height:360});
  await expect(sheet.getByRole("button",{name:"Retour"})).toBeInViewport();
  await capture(info,page,"digue-paysage");
  await sheet.getByRole("button",{name:"Retour"}).click();
  await page.locator("#toggle-create-menu").click();
  const create = page.locator("[data-create-type=desordres]");
  await create.evaluate(button => button.closest("details").open = true);
  await create.click();
  const form = page.locator("#terrain-edition");
  await form.locator("[name=famille_patrimoniale]").selectOption("digue_id");
  const parent = form.locator("[name=digue_id]");
  const parentField = form.locator(".entity-form__field").filter({has:page.locator("[name=digue_id]")}).first();
  await openRelationPicker(parent);
  await parentField.getByLabel("Autour de ma position").check();
  await expect(parent.locator("option").filter({hasText:/0 m$/}).first()).toBeAttached({timeout:30000});
  await expect(parent).toHaveValue("");
});
