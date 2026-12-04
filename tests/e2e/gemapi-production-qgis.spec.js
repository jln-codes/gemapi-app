const {test, expect} = require("@playwright/test");
const {createHash} = require("node:crypto");
const {readFile} = require("node:fs/promises");
const {enterSession} = require("./fixtures/session-login");

test("Base → Outils distribue le projet et l’extension de la production", async ({page}) => {
  test.skip(!process.env.GEMAPI_TEST_QGIS_SHA, "Production locale jetable requise.");
  await page.goto("/?retour=base");
  await expect(page.getByLabel("Identifiant PostgreSQL")).toHaveValue("");
  await enterSession(page, "personne");
  await page.goto("/base");
  await page.getByRole("button", {name: "Outils", exact: true}).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", {name: /projet et l’extension QGIS/}).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe("gemapi-qgis.zip");
  expect(createHash("sha256").update(await readFile(await file.path())).digest("hex"))
    .toBe(process.env.GEMAPI_TEST_QGIS_SHA);
});
