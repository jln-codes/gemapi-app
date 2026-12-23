const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");

test.use({serviceWorkers:"block"});

test("Base conserve son catalogue et le téléchargement QGIS est suspendu", async ({page}) => {
  test.skip(process.env.GEMAPI_TEST_PRODUCTION !== "1", "Production locale jetable requise.");
  const archiveRequests = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/qgis/archive") archiveRequests.push(request.method());
  });
  await page.goto("/?retour=base");
  await expect(page.getByLabel("Identifiant PostgreSQL")).toHaveValue("");
  await enterSession(page, "personne");
  const me = await (await page.request.get("/api/auth/me")).json();
  const headers = {"X-Gemapi-Context":me.context};
  try {
    await page.getByRole("button", {name:"Outils", exact:true}).click();
    await expect(page.getByRole("menuitem", {name:"Éditer un rapport…",exact:true})).toBeVisible();
    await expect(page.locator("[data-tool-action=qgis-download]")).toHaveCount(0);
    for (const method of ["GET","HEAD"]) {
      const response = await page.request.fetch("/api/qgis/archive", {method,headers});
      expect(response.status()).toBe(404);
    }
    expect(archiveRequests).toEqual([]);
  } finally {
    await page.request.post("/api/auth/logout", {headers:{...headers,"Origin":new URL(page.url()).origin,"X-Gemapi-CSRF":"1"}});
  }
});
