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
    const upload = page.waitForResponse("**/api/import-sig/source?*");
    await modal.getByRole("button",{name:"Charger le fichier"}).click();
    expect((await upload).status()).toBe(200);
    await expect(modal.getByLabel("Couche source").locator("option")).toHaveCount(4);
    await modal.getByLabel("Couche source").selectOption(layer);
    await modal.getByLabel("Famille cible").selectOption(family);
    await expect(modal.getByLabel("Source pour Désignation",{exact:true})).toHaveValue("col:designation");
  }

  const preview = modal.getByRole("button",{name:"Prévalider"});
  const confirm = modal.getByRole("button",{name:"Confirmer l’import"});
  const close = modal.getByRole("button",{name:"Fermer"});
  await prepare("cours_eau","cours_eau");
  await expect(modal.getByLabel("Source pour Désignation",{exact:true}).locator("option"))
    .toHaveText(["Non mappé","designation","direction","source","type_ecoulement"]);
  await preview.click();
  await expect(status).toHaveText("105 lignes admissibles sur 105");
  await expect(modal.locator("[data-sig-preview] li")).toHaveText(["Reprojection vers EPSG:2154 · 105 objets"]);
  const sampleTable = modal.locator("[data-sig-preview] table");
  await expect(sampleTable).toBeHidden();
  await modal.getByText("Aperçu des données",{exact:true}).click();
  await expect(sampleTable).toBeVisible();
  await expect(sampleTable.getByRole("columnheader",{name:"Désignation"})).toBeVisible();
  await expect(sampleTable.getByRole("row")).toHaveCount(9);
  await expect(sampleTable.getByRole("columnheader",{name:"UUID source"})).toHaveCount(0);
  await close.click();

  await prepare("systemes","systemes");
  const sourceId = modal.getByLabel("Source pour UUID source",{exact:true});
  await expect(sourceId).toHaveValue("");
  await sourceId.selectOption("col:id");
  await preview.click();
  await expect(status).toHaveText("1 ligne admissible sur 1");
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
  await close.click();

  await prepare("digues","digues");
  await preview.click();
  await expect(status).toContainText("Correspondances obligatoires manquantes");
  await expect(confirm).toBeDisabled();
  const parent = modal.locator("tr").filter({hasText:"systemes"});
  await expect(parent).toHaveCount(1);
  await parent.getByRole("combobox").selectOption("col:parent_absent");
  await preview.click();
  await expect(status).toHaveText("0 lignes admissibles sur 1 · 1 erreur bloquante");
  await expect(modal.locator("[data-sig-preview] li")).toHaveText(["Ligne 1 · Systèmes d’endiguement · Référence absente."]);
  await expect(confirm).toBeDisabled();
  await parent.getByRole("combobox").selectOption("col:parent");
  await preview.click();
  await expect(status).toHaveText("1 ligne admissible sur 1");
  const changed = page.waitForResponse("**/api/import-sig/operations/*/confirmer");
  page.once("dialog",dialog => dialog.accept());
  await confirm.click();
  const result = await (await changed).json();
  await expect(status).toContainText(result.operation);
  await close.click();

  await page.getByRole("button",{name:"Rechercher sur la carte"}).click();
  const search = page.locator("#map-search");
  await search.locator('[name="q"]').fill("Digue importée dans Chromium");
  await search.getByRole("button",{name:"Rechercher",exact:true}).click();
  await page.locator("#map-results button").filter({hasText:"Digue importée dans Chromium"}).click();
  await expect(page.locator("#map-read-detail")).toContainText("Système importé dans Chromium");
  await page.goto("/base?entity=digues&id="+result.identites[0]);
  const imported = page.locator("#data-entity-detail[aria-busy=false]");
  await expect(imported.locator("h1")).toHaveText("Digue importée dans Chromium",{timeout:45000});
  await expect(imported.locator(".read-kind")).toHaveText("Digue");
});
