const {test, expect} = require("@playwright/test");
const {createHash} = require("node:crypto");
const {readFile} = require("node:fs/promises");
const {enterSession} = require("./fixtures/session-login");

test.use({serviceWorkers:"block"});

test("Base → Outils contrôle le kit QGIS de l’instance puis télécharge les octets qualifiés", async ({page}) => {
  const digest = process.env.GEMAPI_TEST_QGIS_SHA;
  const mode = process.env.GEMAPI_TEST_QGIS_MODE;
  test.skip(!digest, "Production locale jetable requise.");
  expect(["qualified", "pending", "absent"]).toContain(mode);
  await page.goto("/?retour=base");
  await expect(page.getByLabel("Identifiant PostgreSQL")).toHaveValue("");
  await enterSession(page, "personne");
  const checked = page.waitForResponse(r => r.url().endsWith("/api/qgis/archive") && r.request().method() === "HEAD");
  await page.getByRole("button", {name: "Outils", exact: true}).click({timeout:45000});
  const me = await (await page.request.get("/api/auth/me")).json();
  const headers = {"X-Gemapi-Context":me.context};
  try {
    if (mode === "qualified") {
      expect((await checked).status()).toBe(200);
      const button = page.getByRole("menuitem", {name:/Télécharger le kit QGIS 901/});
      await expect(button).toBeEnabled();
      const receipt = page.waitForEvent("download");
      await button.click();
      const download = await receipt;
      expect(download.suggestedFilename()).toBe("gemapi-qgis.zip");
      const content = await readFile(await download.path());
      const received = createHash("sha256").update(content).digest("hex");
      expect(received).toBe(digest);
      console.log("KIT_QGIS_TELECHARGE_SHA256=" + received);
    } else {
      expect((await checked).status()).toBe(503);
      const label = mode === "pending" ? /en attente de qualification/ : /indisponible pour cette instance/;
      await expect(page.getByRole("menuitem", {name:label})).toBeDisabled();
      const response = await page.request.get("/api/qgis/archive", {headers});
      expect(response.status()).toBe(503);
      expect((await response.json()).detail).toContain("901");
      console.log("KIT_QGIS_REFUS=" + mode + "/503");
    }
  } finally {
    await page.request.post("/api/auth/logout", {headers:{...headers,"Origin":new URL(page.url()).origin,"X-Gemapi-CSRF":"1"}});
  }
});
