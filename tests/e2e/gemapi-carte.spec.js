const {expectLoginOnly} = require("./fixtures/session-login");
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const {closeTestSession} = require("./fixtures/close-test-session");
const password = process.env.GEMAPI_TEST_PASSWORD;
test.skip(!password, "Recette en ligne sur la démonstration PostgreSQL jetable.");
test.use({ trace:"off" });
test.afterEach(closeTestSession);
test.beforeEach(async ({ context,baseURL }) => {
  const origin = new URL(baseURL).origin;
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});
async function login(page, account) {
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill(account);
  await page.getByLabel("Mot de passe").fill(password);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-map-search")).toBeEnabled({timeout:30000});
}
async function capture(page,name) {
  if (process.env.GEMAPI_MAP_CAPTURES)
    await page.screenshot({path:path.join(process.env.GEMAPI_MAP_CAPTURES,name+".png"),animations:"disabled"});
}
test("visibilités, légende, arbre patrimonial et sélection des descendants",async ({page}) => {
  const errors = [], reads = [];
  page.on("pageerror",err => errors.push(err.message));
  page.on("request",req => { if (req.url().includes("bbox=")) reads.push(new URL(req.url()).pathname); });
  await login(page,"lecteur");
  await page.locator("#toggle-map-legend").click();
  const layers = page.locator("[data-map-layer]");
  await expect(layers).toHaveCount(21);
  await expect(page.locator('[data-map-layer="reseaux_equipements"]')).toHaveCount(1);
  const division = page.locator("#legend-business-layers > details")
    .filter({has:page.getByText("Patrimoine structurant",{exact:true})});
  expect(await division.locator("[data-map-layer]").evaluateAll(nodes=>nodes.map(n=>n.dataset.mapLayer)))
    .toEqual(["troncons_virtuels","digues","systemes","ah_sections","ah_ouvrage","ah_stockage","ah","milieux_naturels","cours_eau"]);
  expect(await layers.evaluateAll(nodes => nodes.filter(n=>n.checked).map(n=>n.dataset.mapLayer).sort()))
    .toEqual(["ah","ah_ouvrage","ah_sections","ah_stockage","cheminements","cours_eau","desordres","digues","equipements_mesure","milieux_naturels","observations","ouvrages_hydrauliques","ouvrages_particuliers","parties_physiques","reseaux_equipements","structures_constitutives","systemes","troncons_virtuels","vegetation"]);
  const elements = page.locator("#legend-business-layers > details")
    .filter({has:page.getByText("Patrimoine secondaire",{exact:true})});
  expect(await elements.locator("[data-map-layer]").evaluateAll(nodes => nodes.map(n=>n.dataset.mapLayer).sort()))
    .toEqual(["cheminements","equipements_mesure","ouvrages_hydrauliques","ouvrages_particuliers","parties_physiques","reseaux_equipements","structures_constitutives","vegetation"]);
  // La légende est interactive pendant le chargement des géométries.
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  await expect(page.locator("[class*='leaflet-gemapi-'] path").first()).toBeAttached();
  expect(reads).not.toContain("/api/prestations");
  await expect(page.locator('path[fill="#8BAB66"]').first()).toBeAttached();
  await capture(page,"carte-initiale");
  await page.locator('[data-map-layer="prestations"]').check();
  await page.getByRole("button",{name:"Afficher les catégories · Désordres"}).click();
  await expect(page.getByText("Sans observation",{exact:true})).toBeVisible();
  await expect(page.locator('path[stroke="#8C43B5"]').first()).toBeAttached();
  await page.locator("#legend-categories-desordres").scrollIntoViewIfNeeded();
  await capture(page,"legende-prestations");
  await page.locator("#toggle-map-legend").click();
  const heritageLoaded = page.waitForResponse(r => new URL(r.url()).pathname === "/api/systemes-endiguement");
  await page.locator("#toggle-heritage").click();
  expect((await heritageLoaded).status()).toBe(200);
  await expect(page.locator("#heritage-tree .heritage-branch")).toHaveCount(4);
  const system = page.locator(".tree-name[data-object-resource=systemes]").filter({hasText:"SE du Merdanson occidental"});
  const systemId = await system.getAttribute("data-object-id");
  const systemRead = page.waitForResponse(r => new URL(r.url()).pathname === "/api/systemes-endiguement/"+systemId);
  await system.click();
  expect((await systemRead).status()).toBe(200);
  await expect(page.locator("#map-read-detail")).toContainText("Localiser les descendants");
  await expect(page.locator(".map-read-relation").first()).toBeVisible();
  await page.getByRole("button",{name:"Localiser les descendants"}).click();
  await expect(page.locator('path[stroke="#ffab00"]').first()).toBeAttached();
  await expect(system).toHaveAttribute("aria-current","true");
  await page.locator("#toggle-map-legend").click();
  await expect(page.locator("#heritage-panel")).toBeHidden();
  await page.locator("#toggle-heritage").click();
  await expect(system).toHaveAttribute("aria-current","true");
  await expect(page.locator("#map-read-detail")).toContainText("Localiser les descendants");
  await capture(page,"patrimoine-systeme");
  const base = await page.context().newPage();
  await base.goto("/base");
  await expect(base.locator("#data-entity-detail[aria-busy=false] h1")).toContainText((await system.textContent()).trim(), {timeout:45000});
  await expect(base.locator("#map-selection-return")).toHaveCount(0);
  await expect(base.locator("#data-entity-detail-map")).toBeEnabled();
  await page.reload();
  await page.locator("#toggle-map-legend").click();
  await expect(page.locator('[data-map-layer="prestations"]')).toBeChecked();
  expect(errors).toEqual([]);
  await page.getByRole("button", {name:/Se déconnecter$/}).click();
});
test("recherche, objets sans géométrie, galerie et changement de compte",async ({page,context}) => {
  await login(page,"prestataire");
  const form = page.locator("#map-search");
  const search = page.getByRole("button",{name:"Rechercher sur la carte"});
  await expect(form).toBeHidden();
  await expect(page.locator("#heritage-panel #map-search")).toHaveCount(0);
  async function find(key, query = "") {
    await search.click();
    await expect(form.locator("[name=q]")).toBeFocused();
    await form.locator("[name=q]").fill(query);
    await form.locator("[name=family]").selectOption(key);
    const found = page.waitForResponse(response => new URL(response.url()).pathname === "/api/consultation/recherche");
    await form.getByRole("button",{name:"Rechercher",exact:true}).click();
    const response = await found;
    expect(response.status(), response.url()).toBe(200);
    expect((await response.json()).items.length, response.url()).toBeGreaterThan(0);
    await form.locator("#map-results button").first().click();
    await expect(form).toBeHidden();
    await expect(page.locator("#map-read-detail")).toBeVisible({timeout:20000});
  }
  await find("desordres", "Érosion en berge");
  await expect(page.locator("#map-read-detail")).toContainText("Géométrie propre");
  await page.locator("#map-read-detail").getByRole("button",{name:"Localiser",exact:true}).click();
  await page.locator("#map-read-detail [data-role=close]").click();
  await find("photos","1152e948-40b5-5e58-98c1-e49578a17d46");
  const jpeg = page.waitForResponse(response => new URL(response.url()).pathname === "/api/photos/1152e948-40b5-5e58-98c1-e49578a17d46/content");
  await page.getByRole("button",{name:"Voir la photographie"}).first().click();
  expect((await jpeg).status()).toBe(200);
  await expect(page.locator("#lightbox-image")).toBeVisible({timeout:30000});
  await page.locator("#close-lightbox").click();
  await page.locator("#map-read-detail [data-role=close]").click();
  await find("milieux_naturels");
  await expect(page.locator("#map-read-detail")).toContainText("Géométrie propre");
  const tab = await context.newPage();
  await tab.goto("/");
  await tab.locator("#session-account[title='Se déconnecter']").click();
  await expectLoginOnly(page);
  await login(tab,"gestion");
  await expect(page.locator("#map-read-detail")).toHaveCount(0);
  await expect(page.locator("#map-results")).toBeEmpty();
  await expect(form).toBeHidden();
  await tab.getByRole("button", {name:/Se déconnecter$/}).click();
  await expectLoginOnly(page);
  await expect(page.locator("#heritage-tree .tree-row")).toHaveCount(0);
});

test("filtre communal, tronçons, aménagements et archives depuis Carte", async ({page}) => {
  await login(page,"gestion");
  const form = page.locator("#map-search");
  await page.getByRole("button",{name:"Rechercher sur la carte"}).click();
  const communesLoaded = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/territoire-administratif" && url.searchParams.has("offset");
  });
  await form.locator("#search-communes summary").click();
  const communes = await communesLoaded;
  expect(communes.status()).toBe(200);
  expect((await communes.json()).length).toBe(64);
  const choices = form.locator("#search-commune-choices input");
  await expect(choices.first()).toBeVisible();
  const code = await choices.first().inputValue();
  const lookup = page.waitForResponse(r => {
    const url = new URL(r.url());
    return url.pathname === "/api/territoire-administratif" && url.searchParams.get("q") === code;
  });
  await form.locator("#search-commune-query").fill(code);
  expect((await lookup).status()).toBe(200);
  await expect(choices).toHaveCount(1);
  await choices.first().check();
  const filtered = page.waitForRequest(r => r.method() === "GET" && r.url().includes("bbox=") && r.url().includes("commune="+code));
  await form.locator("#search-commune-apply").click();
  await filtered;
  await expect(page.locator("#sig-import")).toBeHidden();
  await expect(form.locator('input[type=file]')).toHaveCount(0);
  const local = form.locator("#search-commune-choices input");
  await form.locator("#search-commune-query").fill("");
  await expect(local).toHaveCount(64);
  const second = (await local.first().inputValue()) === code ? local.nth(1) : local.first();
  await second.check();
  await form.locator("#search-commune-query").fill(code);
  await expect(local).toHaveCount(1); await expect(local.first()).toBeChecked();
  const request = page.waitForRequest(r => new URL(r.url()).pathname === "/api/consultation/recherche");
  await form.getByRole("button",{name:"Rechercher",exact:true}).click();
  expect(new URL((await request).url()).searchParams.getAll("commune")).toHaveLength(2);
  await form.locator("[name=family]").selectOption("communes");
  await expect(form.locator("#search-communes")).toBeHidden();
  await expect(form.locator("[name=archives]")).toBeHidden();
  await form.locator("[name=family]").selectOption("");
  await form.locator("#search-communes summary").click();
  await form.locator("#search-commune-query").fill("");
  await expect(local).toHaveCount(64);
  await form.locator("#search-commune-clear").click();
  await form.locator("#search-communes summary").click();
  await form.locator("[name=family]").selectOption("troncons_virtuels");
  await form.getByRole("button",{name:"Rechercher",exact:true}).click();
  await page.locator("#map-results button").filter({hasText:"Tronçons"}).first().click();
  await expect(page.locator("#map-read-detail")).toContainText("Tracé calculé sur la digue");
  await page.locator(".entity-relation-group").filter({has:page.getByRole("heading",{name:"Digues",exact:true})}).locator(".map-read-relation button").first().click();
  await expect(page.locator("#map-read-detail")).toContainText("Géométrie propre");
  await page.locator("#map-read-detail [data-role=close]").click();
  await page.locator("#toggle-heritage").click();
  await page.locator('[data-object-resource="ah"]').first().click();
  await expect(page.locator("#map-read-detail")).toContainText("Aménagement hydraulique");
  await expect(page.locator(".map-read-relation").first()).toBeVisible();
  await expect(page.locator("#map-read-detail").getByRole("button",{name:"Éditer un rapport"})).toBeVisible();
  await page.locator("#map-read-detail [data-role=close]").click();
  if (!await form.isVisible()) await page.locator("#toggle-map-search").click();
  await form.locator("[name=family]").selectOption("desordres");
  const archived = page.waitForResponse(r => r.url().includes("/api/consultation/recherche?") && r.url().includes("archives=true"));
  await form.locator("[name=archives]").check();
  await form.getByRole("button",{name:"Rechercher",exact:true}).click(); expect((await archived).status()).toBe(200);
  await page.getByRole("button", {name:/Se déconnecter$/}).click();
});

test("lecture en vue étroite et suppression des couches à la déconnexion", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await login(page,"lecteur");
  await page.locator("#toggle-map-legend").click();
  await expect(page.locator('[data-map-layer="parties_physiques"]')).toBeChecked();
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  await expect(page.locator('path[fill="#8BAB66"]').first()).toBeAttached();
  await capture(page,"carte-mobile");
  await page.locator("#toggle-map-legend").click();
  const search = page.getByRole("button",{name:"Rechercher sur la carte"});
  await search.click();
  await expect(page.locator("#map-search [name=q]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#map-search")).toBeHidden();
  await expect(search).toBeFocused();
  await page.getByRole("button", {name:/Se déconnecter$/}).click();
  await expect(page.getByRole("heading", {name:"Connexion"})).toBeVisible();
  await page.goto("/carte");
  await expect(search).toBeHidden();
  await expectLoginOnly(page);
  await expect(page.locator("#heritage-tree .tree-row")).toHaveCount(0);
  await expect(page.locator("[class*='leaflet-gemapi-'] path")).toHaveCount(0);
});
