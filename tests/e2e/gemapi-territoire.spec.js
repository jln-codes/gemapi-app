const { test, expect } = require("@playwright/test");
const path = require("node:path");
const samples = process.env.GEMAPI_TEST_TERRITOIRES;
test.skip(!samples || !process.env.GEMAPI_TEST_PASSWORD, "Lot territorial et base jetable requis.");

test("Import SIG remplace les trois ensembles, consultables depuis la loupe et la légende", async ({page, context, baseURL}) => {
  test.setTimeout(180000);
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill("gestion");
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button",{name:"Se connecter"}).click();
  await expect(page.locator("#toggle-heritage")).toBeEnabled({timeout:30000});
  const modal = page.getByRole("dialog",{name:"Importer des données"});
  for (const [key, family, file, before, after] of [
    ["communes","communes","communes",64,64],
    ["administratif","contour_administratif","territoire_administratif",1,1],
    ["bassin","bassin_hydrographique","bassin_versant",1,1],
  ]) {
    await page.locator("#toggle-tools-menu").click();
    await page.getByRole("menuitem",{name:"Importer des données…",exact:true}).click();
    await expect(modal.getByRole("status")).toContainText("EPSG:");
    await modal.locator("[data-sig-file]").setInputFiles(path.join(samples,file+".gpkg"));
    await modal.getByRole("button",{name:"Charger le fichier"}).click();
    await modal.getByLabel("Couche source").selectOption(file);
    await modal.getByLabel("Famille cible").selectOption(family);
    await modal.getByRole("button",{name:"Prévalider"}).click();
    await expect(modal.getByRole("status")).toContainText("remplacement de "+before+" entités");
    page.once("dialog", dialog => dialog.accept());
    const geometryRead = page.waitForResponse(r => {
      const url = new URL(r.url());
      return url.pathname === "/api/territoires/"+key && url.searchParams.get("geometrie") === "true";
    });
    const [response] = await Promise.all([
      page.waitForResponse("**/api/import-sig/operations/*/confirmer"),
      modal.getByRole("button",{name:"Confirmer l’import"}).click(),
    ]);
    expect(response.status(), "Import de "+key).toBe(200);
    await expect(modal.getByRole("status")).toContainText(after+" entités après import");
    await modal.getByRole("button",{name:"Fermer"}).click();
    const communes = key === "communes";
    if (communes) {
      await page.getByRole("button",{name:"Rechercher sur la carte"}).click();
      await page.locator("#search-communes summary").click();
      await page.getByRole("button",{name:"Afficher et localiser les communes"}).click();
    } else {
      await page.locator("#toggle-map-legend").click();
      await page.locator(`[data-terr-layer="${key}"] [data-terr-visible]`).check();
    }
    const geojson = await geometryRead;
    expect(geojson.status(), "Lecture géographique de "+key).toBe(200);
    expect(await geojson.finished()).toBeNull();
    await expect(modal).toBeHidden();
    const paths = communes ? '#map path[stroke="#686868"]' : "#map .territoire-trait-"+key;
    await expect(page.locator(paths)).toHaveCount(after);
    if (communes) {
      await page.getByRole("button",{name:"Masquer les communes"}).click();
      await page.getByRole("button",{name:"Rechercher sur la carte"}).click();
    } else {
      await page.locator(`[data-terr-layer="${key}"] [data-terr-visible]`).uncheck();
      await page.locator("#toggle-map-legend").click();
    }
    await expect(page.locator(paths)).toHaveCount(0);
  }
});
