const {test, expect} = require("@playwright/test");
const {closeTestSession} = require("./fixtures/close-test-session");

const witness = process.env.GEMAPI_TEST_SIG;
test.skip(!witness || !process.env.GEMAPI_TEST_PASSWORD,"Démonstration et GeoPackage témoins requis.");
test.afterEach(closeTestSession);

test("importe une table puis une digue, rapproche une réponse perdue et relit le patrimoine",async ({page,context,baseURL}) => {
  test.setTimeout(120000);
  await context.route("**/*",route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  const tools = page.locator("#toggle-tools-menu");
  const modal = page.getByRole("dialog",{name:"Importer des données"});
  const status = modal.getByRole("status");

  async function prepare(layer, family) {
    await tools.click();
    await page.getByRole("menuitem",{name:"Importer des données…"}).click();
    await expect(status).toContainText("EPSG:2154");
    await modal.locator("[data-sig-file]").setInputFiles(witness);
    await modal.getByRole("button",{name:"Charger le fichier"}).click();
    await expect(modal.getByLabel("Couche source").locator("option")).toHaveCount(3);
    await modal.getByLabel("Couche source").selectOption(layer);
    await modal.getByLabel("Famille cible").selectOption(family);
    await expect(modal.getByLabel("Source pour Désignation",{exact:true})).toHaveValue("col:designation");
  }

  const preview = modal.getByRole("button",{name:"Prévalider"});
  const confirm = modal.getByRole("button",{name:"Confirmer l’import"});
  await prepare("systemes","systemes");
  await preview.click();
  await expect(status).toContainText("1 lignes admissibles sur 1");
  // Le serveur confirme, puis le navigateur perd la réponse.
  let receipt;
  await page.route("**/api/import-sig/operations/*/confirmer",async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    receipt = await response.json();
    await route.abort();
  },{times:1});
  page.once("dialog",dialog => dialog.accept());
  await confirm.click();
  await modal.getByRole("button",{name:"Retrouver le dernier reçu"}).click();
  await expect(status).toContainText(receipt.operation);
  await modal.getByRole("button",{name:"Fermer"}).click();

  await prepare("digues","digues");
  await preview.click();
  await expect(status).toContainText("Correspondances obligatoires manquantes");
  await expect(confirm).toBeDisabled();
  const parent = modal.locator("tr").filter({hasText:"systemes"});
  await expect(parent).toHaveCount(1);
  await parent.getByRole("combobox").selectOption("@constant");
  await parent.getByRole("textbox").fill(receipt.identites[0]);
  await preview.click();
  await expect(status).toContainText("1 lignes admissibles sur 1");
  const changed = page.waitForResponse("**/api/import-sig/operations/*/confirmer");
  page.once("dialog",dialog => dialog.accept());
  await confirm.click();
  const result = await (await changed).json();
  await expect(status).toContainText(result.operation);
  await modal.getByRole("button",{name:"Fermer"}).click();

  await page.getByRole("button",{name:"Rechercher sur la carte"}).click();
  const search = page.locator("#map-search");
  await search.locator('[name="q"]').fill("Digue importée dans Chromium");
  await search.getByRole("button",{name:"Rechercher",exact:true}).click();
  await page.locator("#map-results button").filter({hasText:"Digue importée dans Chromium"}).click();
  await expect(page.locator("#map-read-detail")).toContainText("Système importé dans Chromium");
  await page.goto("/base?entity=digues&id="+result.identites[0]);
  await expect(page.locator("#data-entity-detail[aria-busy=false] h1")).toHaveText("Digues — Digue importée dans Chromium",{timeout:45000});
});
