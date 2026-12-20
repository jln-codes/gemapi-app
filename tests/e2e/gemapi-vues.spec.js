const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Démonstration PostgreSQL jetable");
test.use({trace:"off",serviceWorkers:"block"});
test.afterEach(closeTestSession);

test("Vues · descendants filtrés, regroupements et exports",async ({page,context,baseURL},info) => {
  test.setTimeout(240000);
  await context.route("**/*",route=>new URL(route.request().url()).origin===new URL(baseURL).origin ? route.continue() : route.abort());
  await page.setViewportSize({width:1440,height:950});
  await page.goto("/?retour=base");
  await enterSession(page,"lecteur");
  await expect(page.locator("#family-statistics button[data-metric=photos]")).toBeVisible();
  await page.locator("#toggle-views").click();
  const root = page.getByLabel("Famille principale");
  const rows = page.locator("#data-view-result-body tr");
  await expect(root).toHaveValue("desordres");
  await expect(root.locator("option")).toHaveCount(19);
  await expect(page.locator("#heritage-panel")).toBeHidden();
  await root.selectOption("digues");
  await expect(rows).toHaveCount(5);
  await page.locator("#data-view-table").selectOption("prestations");
  await expect(page.locator("#data-view-field option[value=date_debut]")).toHaveCount(0);
  await page.locator("#data-view-field").selectOption("effectif");
  await page.locator("#data-view-add-field").click();
  await expect(page.locator("#data-view-result-head")).toContainText("Prestations · Effectif");
  const filters=page.locator("#view-filters");
  await filters.locator("[name=family]").selectOption("prestations");
  await filters.locator("[name=column]").selectOption("annee");
  await filters.locator("[name=value]").fill("1800");
  await filters.locator("button").click();
  await expect(page.locator("#view-active")).toContainText("Descendants seuls");
  await expect(rows.locator("td:last-child")).toHaveText(["0","0","0","0","0"]);
  await page.screenshot({path:info.outputPath("descendants.png")});
  await rows.first().getByRole("button",{name:"Fiche",exact:true}).click();
  await page.locator("#data-entity-detail-back").click();
  await expect(page.locator("#view-active")).toContainText("1800");
  await page.locator("#view-active button").click();
  await root.selectOption("prestations");
  const axes = ["annee","prestataire","type_prestation"];
  for (const [i,key] of axes.entries()) {
    const response = page.waitForResponse(r=>r.url().endsWith("/api/data/view-query") && r.request().postDataJSON().axes?.length===i+1);
    await page.getByLabel("Regroupement " + (i+1)).selectOption(key);
    const data = await (await response).json();
    expect(data.granularity).toBe("group");
    expect(data.rows.reduce((total,row)=>total+row.values[i+1],0)).toBe(100);
    await expect(rows).toHaveCount(data.total);
  }
  await expect(rows.locator("button,input")).toHaveCount(0);
  await page.screenshot({path:info.outputPath("groupes.png")});
  for (const kind of ["csv","gpkg"]) {
    const request = page.waitForRequest(r=>r.url().endsWith("/api/data/export-"+kind));
    const download = page.waitForEvent("download");
    await page.locator("#data-view-export-"+kind).click();
    expect((await request).postDataJSON().axes).toEqual(axes);
    expect((await download).suggestedFilename()).toContain(kind);
  }
  for (let i=3;i>0;i--) await page.getByLabel("Regroupement "+i).selectOption("");
  await expect(rows).toHaveCount(100);
  await expect(rows.first().getByRole("button",{name:"Fiche",exact:true})).toBeVisible();
  const table = page.locator("#data-view-table"), field = page.locator("#data-view-field");
  await table.selectOption("associes_desordres");
  await field.selectOption("designation");
  await page.locator("#data-view-add-field").click();
  await expect(page.locator("#data-view-result-head")).toContainText("Désordres · association explicite");
  const link = rows.locator('button[data-entity-class="desordres"]').first();
  await expect(link).toBeVisible();
  await table.selectOption("associes_desordres");
  await field.selectOption("role_association");
  await page.locator("#data-view-add-field").click();
  await expect(page.locator("#data-view-result-head")).toContainText("Rôle de l’association");
  await page.screenshot({path:info.outputPath("associations.png")});
  await link.click();
  await expect(page.locator("#data-entity-detail")).toBeVisible();
  await page.locator("#data-entity-detail-back").click();
  await expect(root).toHaveValue("prestations");
});
