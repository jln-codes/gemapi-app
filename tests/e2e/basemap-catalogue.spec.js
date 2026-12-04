const { test, expect } = require("@playwright/test");
const { servePublicBasemaps, tilePrefix } = require("./fixtures/public-basemaps");

// Vrai catalogue FastAPI et sélecteur Leaflet, tuiles de qualification locales.
test.use({serviceWorkers:"block"});
test("les trois fonds de la légende gardent leurs tuiles et le choix au rechargement", async ({context,page,baseURL}, testInfo) => {
  const {catalogue, calls} = await servePublicBasemaps(page,context,baseURL);
  expect(catalogue.default_basemap_id).toBe("ign-epure");
  expect(catalogue.basemaps.map(row => row.id)).toEqual(["ign-epure","ign-plan","ign-ortho"]);
  await page.setViewportSize({width:1280,height:800});
  await page.goto("/carte?lat=50.607&lon=2.807&zoom=15");
  await page.locator("#toggle-map-legend").click();
  const choices = page.getByRole("radiogroup",{name:"Fonds de carte disponibles"});
  await expect(choices.getByRole("radio")).toHaveCount(3);
  await expect(choices.locator("input:checked")).toHaveValue(catalogue.default_basemap_id);
  for (const entry of catalogue.basemaps) {
    await choices.getByRole("radio", {name: entry.name, exact: true}).check();
    await expect(choices.locator("input:checked")).toHaveValue(entry.id);
    await expect.poll(() => calls.get(entry.id)).toBeGreaterThan(0);
    await expect.poll(() => page.locator("#map img.leaflet-tile-loaded").evaluateAll(
      (images, prefix) => images.length > 0 && images.every(image =>
        new URL(image.src).origin === location.origin && new URL(image.src).pathname.startsWith(prefix)),
      tilePrefix(entry.id))).toBe(true);
    await expect(page.locator("img.leaflet-tile-loaded").first()).toBeVisible();
  }
  await page.locator("#close-map-legend").click();
  await page.screenshot({path:testInfo.outputPath("trois-fonds-orthophoto-selectionnee.png")});
  await page.reload();
  await page.locator("#toggle-map-legend").click();
  await expect(choices.locator("input:checked")).toHaveValue("ign-ortho");
});
