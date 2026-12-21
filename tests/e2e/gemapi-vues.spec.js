const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Démonstration PostgreSQL jetable");
test.use({trace:"off",serviceWorkers:"block"});
test.afterEach(closeTestSession);

async function selectField(page, key) {
  const dialog = page.locator("#view-field-dialog");
  const [family] = key.split(".");
  const group = dialog.locator(`details[data-family="${family}"]`);
  if (!await group.evaluate(el => el.open)) await group.locator("summary").first().click();
  await group.locator(`input[value="${key}"]`).check();
}

async function addColumns(page, keys) {
  await page.locator("#data-view-add-field").click();
  for (const key of keys) await selectField(page,key);
  await page.locator("#view-picker-apply").click();
}

test("Vues · descendants filtrés, regroupements et exports",async ({page,context,baseURL},info) => {
  test.setTimeout(240000);
  const errors=[]; page.on("pageerror",e=>{errors.push(e.message); console.log(e.message);});
  await context.route("**/*",route=>new URL(route.request().url()).origin===new URL(baseURL).origin ? route.continue() : route.abort());
  await page.setViewportSize({width:1440,height:950});
  await page.goto("/?retour=base");
  await enterSession(page,"lecteur");
  await expect(page.locator("#family-statistics button[data-metric=photos]")).toBeVisible();
  await page.locator("#toggle-views").click();
  const root = page.getByLabel("Famille principale");
  const rows = page.locator("#data-view-result-body tr");
  await expect(root).toHaveValue("desordres");
  await expect(root.locator("option")).toHaveCount(21);
  await expect(page.locator("#heritage-panel")).toBeHidden();
  await expect(rows).toHaveCount(100);
  await page.screenshot({path:info.outputPath("liste-detaillee.png")});
  await page.locator("#view-add-filter").click();
  await selectField(page,"desordres.categorie_desordre");
  const choices=page.getByLabel("Valeur du filtre");
  await expect(choices.locator("option").nth(1)).toBeAttached();
  await choices.selectOption({index:1});
  await page.locator("#view-picker-apply").click();
  await page.locator("#view-add-filter").click();
  const types=page.waitForResponse(r=>r.url().includes("/api/data/view-options/desordres/desordres/type_desordre?") && new URL(r.url()).searchParams.has("categorie"));
  await selectField(page,"desordres.type_desordre");
  expect((await types).status()).toBe(200);
  await expect(choices.locator("option").nth(1)).toBeAttached();
  await choices.selectOption({index:1});
  await page.locator("#view-picker-apply").click();
  await expect(page.locator("#view-active .view-filter-chip")).toHaveCount(2);
  await page.locator("#view-clear-filters").click();
  await expect(rows).toHaveCount(100);
  await root.selectOption("digues");
  await expect(rows).toHaveCount(5);
  await page.locator("#data-view-add-field").click();
  await page.locator("#view-picker-search").fill("prestations");
  await expect(page.locator('#view-picker-fields input[value="prestations.date_debut"]')).toHaveCount(0);
  await selectField(page,"prestations.effectif");
  await selectField(page,"prestations.quantite");
  await page.screenshot({path:info.outputPath("colonnes.png")});
  await page.locator("#view-picker-apply").click();
  await expect(page.locator("#data-view-result-head")).toContainText("Prestations · Effectif");
  const chips=page.locator("#data-view-field-list");
  await chips.locator('[data-field="prestations.effectif"]').getByRole("button",{name:/Déplacer.*à gauche/}).click();
  await expect(chips.locator(".data-view-field-chip").nth(2)).toHaveAttribute("data-field","prestations.effectif");
  await chips.locator('[data-field="prestations.quantite"]').getByRole("button",{name:/Retirer/}).click();
  await expect(chips.locator('[data-field="prestations.quantite"]')).toHaveCount(0);
  await page.locator("#view-add-filter").click();
  await selectField(page,"prestations.annee");
  await page.getByLabel("Valeur du filtre").fill("1800");
  await page.locator("#view-picker-apply").click();
  await expect(page.locator("#view-active")).toContainText("1800");
  const countColumn=async()=>await page.locator("#data-view-result-head th").allTextContents().then(h=>h.findIndex(x=>x.includes("Prestations · Effectif")));
  await expect(rows.locator(`td:nth-child(${1+await countColumn()})`)).toHaveText(["0","0","0","0","0"]);
  await page.screenshot({path:info.outputPath("filtres-relationnels.png")});
  await page.locator("#view-scope").selectOption("primary");
  await expect(rows).toHaveCount(0);
  await page.locator("#view-scope").selectOption("associated");
  await expect(rows).toHaveCount(5);
  await rows.first().getByRole("button",{name:"Fiche",exact:true}).click();
  await page.locator("#data-entity-detail-back").click();
  await expect(page.locator("#view-active")).toContainText("1800");
  await page.locator("#view-active").getByRole("button",{name:/Modifier le filtre/}).click();
  await expect(page.getByLabel("Valeur du filtre")).toHaveValue("1800");
  await page.locator("#view-picker-back").click();
  await page.locator("#view-active").getByRole("button",{name:/Retirer le filtre/}).click();
  await root.selectOption("prestations");
  await page.getByRole("button",{name:"Synthèse",exact:true}).click();
  const axes = ["annee","prestataire","type_prestation"];
  for (const [i,key] of axes.entries()) {
    const control=page.getByLabel("Regroupement " + (i+1));
    const response = page.waitForResponse(r=>r.url().endsWith("/api/data/view-query") && r.request().postDataJSON().axes?.[i]===key);
    await control.selectOption(key);
    const data = await (await response).json();
    expect(data.granularity).toBe("group");
    expect(data.rows.reduce((total,row)=>total+row.values[i+1],0)).toBe(100);
    await expect(rows).toHaveCount(data.total);
  }
  await expect(rows.locator("button,input")).toHaveCount(0);
  await page.screenshot({path:info.outputPath("synthese.png")});
  for (const kind of ["csv","gpkg"]) {
    const request = page.waitForRequest(r=>r.url().endsWith("/api/data/export-"+kind));
    const download = page.waitForEvent("download");
    await page.locator("#data-view-export-"+kind).click();
    expect((await request).postDataJSON().axes).toEqual(axes);
    expect((await download).suggestedFilename()).toContain(kind);
  }
  await page.getByRole("button",{name:"Liste détaillée",exact:true}).click();
  await expect(rows).toHaveCount(100);
  await expect(rows.first().getByRole("button",{name:"Fiche",exact:true})).toBeVisible();
  await addColumns(page,["associes_desordres.designation","associes_desordres.role_association"]);
  await expect(page.locator("#data-view-result-head")).toContainText("Désordres · association explicite");
  const link = rows.locator('button[data-entity-class="desordres"]').first();
  await expect(link).toBeVisible();
  await expect(page.locator("#data-view-result-head")).toContainText("Rôle de l’association");
  await page.screenshot({path:info.outputPath("associations.png")});
  await link.click();
  await expect(page.locator("#data-entity-detail")).toBeVisible();
  await page.locator("#data-entity-detail-back").click();
  await expect(root).toHaveValue("prestations");
  await page.locator("#open-interface-settings").click();
  await page.locator("#interface-theme").selectOption("dark");
  await page.keyboard.press("Escape");
  await page.screenshot({path:info.outputPath("theme-sombre.png")});
  await page.locator("#show-statistics").click();
  await page.locator("#family-statistics button[data-metric=photos]").click();
  await expect(root).toHaveValue("photos");
  await expect(page.locator("#data-view-result-head")).toContainText("Objet de rattachement");
  await expect(rows).toHaveCount(100);
  const selected=rows.first().getByRole("checkbox"); await selected.check();
  const selectedRequest=page.waitForRequest(r=>r.url().endsWith("/api/data/export-csv"));
  const selectedDownload=page.waitForEvent("download");
  await page.locator("#data-view-export-csv").click();
  expect((await selectedRequest).postDataJSON().selected_ids).toHaveLength(1);
  await selectedDownload; await selected.uncheck();
  const batches=[]; page.on("request",r=>{if(r.url().endsWith("/api/data/view-query")) batches.push(r.postDataJSON().offset);});
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(143);
  expect(batches).toEqual([100]);
  expect(errors).toEqual([]);
  await page.locator("#data-view-resizer").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#data-view-resizer")).toHaveAttribute("aria-valuenow", /\d+/);

  await page.screenshot({path:info.outputPath("photographies.png")});
});
