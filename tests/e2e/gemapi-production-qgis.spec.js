const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");

test("Base → Outils signale la suspension du kit QGIS 901", async ({page}) => {
  test.skip(!process.env.GEMAPI_TEST_QGIS_SHA, "Production locale jetable requise.");
  await page.goto("/?retour=base");
  await expect(page.getByLabel("Identifiant PostgreSQL")).toHaveValue("");
  await enterSession(page, "personne");
  await page.goto("/base");
  await page.getByRole("button", {name: "Outils", exact: true}).click();
  await expect(page.getByRole("menuitem", {name: /Kit QGIS 901 en attente/})).toBeDisabled();
  const me = await (await page.request.get("/api/auth/me")).json();
  const response = await page.request.get("/api/qgis/archive", {headers:{"X-Gemapi-Context":me.context}});
  expect(response.status()).toBe(503);
  expect((await response.json()).detail).toContain("901");
});
