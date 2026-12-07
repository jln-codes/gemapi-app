const {test, expect} = require("@playwright/test");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Démonstration PostgreSQL jetable requise.");
test.afterEach(closeTestSession);

test("Montagny — consultation de la Sévenne sur Carte et des cinq sites dans Base", async ({page, context, baseURL}, info) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === new URL(baseURL).origin
    ? route.continue() : route.abort());
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("lecteur");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button", {name:"Se connecter"}).click();
  await page.getByRole("button", {name:"Rechercher sur la carte"}).click();
  const search = page.locator("#map-search");
  await search.locator("[name=family]").selectOption("cours_eau");
  await search.locator("[name=q]").fill("Sévenne");
  await search.getByRole("button", {name:"Rechercher", exact:true}).click();
  await search.getByRole("button", {name:/Sévenne/}).first().click();
  await expect(page.locator("#map-read-detail")).toContainText("Sévenne", {timeout:30000});
  if (process.env.GEMAPI_BROWSER_RESULTS)
    await page.screenshot({path: info.outputPath("carte-sevenne.png")});
  await page.goto("/base");
  await page.locator("#toggle-views").click();
  await page.locator("#data-view-root").selectOption("sites_terrestres");
  const rows = page.locator("#data-view-result-body tr");
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({hasText:"Prairie de gestion extensive"})).toHaveCount(1);
  await rows.filter({hasText:"Parc arboré de suivi urbain"}).getByRole("button", {name:"Fiche", exact:true}).click();
  await expect(page.locator("#data-entity-detail-read")).toContainText("Géométrie propre");
  if (process.env.GEMAPI_BROWSER_RESULTS)
    await page.screenshot({path: info.outputPath("base-site.png")});
});
