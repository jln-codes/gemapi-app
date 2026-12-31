const {readFile, writeFile} = require("node:fs/promises");
const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");

const report = "/api/base/rapports-prestations";
const number = new Intl.NumberFormat("fr-FR");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette avec la démonstration PostgreSQL jetable.");
test.use({serviceWorkers:"block", trace:"off"});
test.describe.configure({timeout:150000});

const criterion = (dialog, key) => dialog.locator(`[data-report-criterion="${key}"]`);
const countLabel = dialog => dialog.locator("[data-report-count]");
const status = dialog => dialog.locator("[data-report-message]");
const generate = dialog => dialog.getByRole("button", {name:"Générer le PDF"});
const openMenu = page => page.getByRole("button", {name:"Outils", exact:true}).click();
const httpDuration = response => Math.round(response.request().timing().responseEnd);
const isReportResponse = (suffix, method = "POST") => response =>
  new URL(response.url()).pathname === report + suffix && response.request().method() === method;

async function login(page, user = "lecteur") {
  await page.goto("/?retour=base");
  await enterSession(page, user);
  await expect(page.getByRole("button", {name:"Outils", exact:true})).toBeEnabled({timeout:30000});
}

async function openReport(page) {
  await openMenu(page);
  await expect(page.locator("[data-tool-action=qgis-download]")).toHaveCount(0);
  await page.getByRole("menuitem", {name:"Éditer un rapport"}).click();
  const dialog = page.getByRole("dialog", {name:"Éditer un rapport"});
  await expect(dialog).toBeVisible();
  return dialog;
}

async function countFrom(response, dialog) {
  expect(response.ok()).toBe(true);
  const {effectif, revision} = await response.json();
  expect(typeof revision).toBe("string");
  await expect(countLabel(dialog)).toHaveText(new RegExp(`^${number.format(effectif)} prestation`));
  return {effectif, revision, http_ms:httpDuration(response)};
}

async function downloadPdf(page, dialog, info, filename, revision) {
  const started = Date.now();
  const created = page.waitForResponse(isReportResponse("/taches"));
  await generate(dialog).click();
  const task = await created;
  expect(task.status()).toBe(202);
  expect(task.request().postDataJSON().revision).toBe(revision);
  const button = dialog.getByRole("button", {name:"Télécharger le PDF"});
  await expect(button).toBeVisible({timeout:90000});
  const ready = Date.now() - started;
  const downloaded = page.waitForEvent("download");
  await button.click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const body = await readFile(await download.path());
  expect(body.subarray(0, 5).toString()).toBe("%PDF-");
  await download.saveAs(info.outputPath(filename));
  return {octets:body.length, generation_ms:ready, total_ms:Date.now() - started};
}

test("désordres dans le dialogue commun, état initial et rapports détaillés ou groupés", async ({page,context,baseURL}, info) => {
  await context.route("**/*",route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  try {
    await login(page);
    const dialog = await openReport(page);
    await dialog.locator("[data-report-family]").selectOption("desordres");
    await expect(countLabel(dialog)).toHaveText(/^26 désordres sélectionnés/);
    const groups = dialog.locator("[data-report-groups]");
    await expect(groups).toBeHidden();
    await expect(dialog.locator("[data-report-photo-mode]")).toHaveValue("2");
    await dialog.locator("[data-report-photo-mode]").selectOption("custom");
    await expect(dialog.locator("[data-report-photo-count]")).toBeVisible();
    await dialog.locator("[data-report-photo-count]").fill("3");
    await expect(generate(dialog)).toBeDisabled();
    await dialog.locator("[data-report-photo-count]").fill("4");
    await expect(dialog.locator("[data-report-photo-warning]")).toBeVisible();
    if (process.env.GEMAPI_REPORT_CAPTURES)
      await page.screenshot({path:info.outputPath("options-photographiques.png")});
    await expect(criterion(dialog,"annee")).toBeVisible();
    await expect(criterion(dialog,"urgence").getByText("Jamais observé")).toBeVisible();
    await expect(criterion(dialog,"urgence").getByText("Indéfini",{exact:true})).toBeVisible();
    await dialog.locator("[data-report-type]").selectOption("synthese");
    await expect(groups).toBeVisible();
    await expect(dialog.locator("[data-report-photo-mode]")).toBeHidden();
    await groups.locator("select").nth(0).selectOption("urgence");
    await expect(countLabel(dialog)).toHaveText(/^26 désordres sélectionnés/);
    await dialog.locator("[data-report-map]").selectOption("sans");
    await expect(dialog.locator("[data-report-background]")).toBeDisabled();
    await generate(dialog).click();
    const download = page.waitForEvent("download");
    await dialog.getByRole("button",{name:"Télécharger le PDF"}).click();
    await (await download).saveAs(info.outputPath("registre-desordres.pdf"));
  } finally {
    await closeTestSession({context,baseURL});
  }
});

test("les deux PDF sont générés depuis Outils avec le périmètre compté", async ({page, context, baseURL}, info) => {
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  try {
    await login(page);
    const options = page.waitForResponse(isReportResponse("/options", "GET"));
    const count = page.waitForResponse(isReportResponse("/compter"));
    const dialog = await openReport(page);
    const choices = await options;
    expect(choices.ok()).toBe(true);
    const {options:lookup} = await choices.json();
    const initial = await countFrom(await count, dialog);
    expect(initial.effectif).toBeGreaterThan(0);

    const multi = criterion(dialog, "statut").getByRole("checkbox");
    const updated = page.waitForResponse(response => isReportResponse("/compter")(response) &&
      response.request().postDataJSON().filtres.statut?.length === 2);
    await multi.nth(0).check();
    await multi.nth(1).check();
    await countFrom(await updated, dialog);
    await expect(criterion(dialog, "statut").locator("legend")).toHaveText(/\(2\)/);

    const communes = criterion(dialog, "commune");
    const search = communes.getByRole("searchbox");
    await search.fill("Aucun résultat pour cette recherche");
    await expect(communes.getByText("Aucun choix")).toBeVisible();
    await search.clear();
    await expect(communes.getByRole("checkbox").first()).toBeVisible();

    const reset = page.waitForResponse(response => isReportResponse("/compter")(response) &&
      Object.keys(response.request().postDataJSON().filtres).length === 0);
    await dialog.getByRole("button", {name:"Réinitialiser les filtres"}).click();
    expect((await countFrom(await reset, dialog)).effectif).toBe(initial.effectif);

    const se = lookup.systemes.find(item => /Yzeron/i.test(item.label)) || lookup.systemes[0];
    const countedScope = page.waitForResponse(response => isReportResponse("/compter")(response) &&
      response.request().postDataJSON().filtres.systemes?.includes(String(se.id)));
    await criterion(dialog, "systemes").getByRole("checkbox", {name:se.label,exact:true}).check();
    const scope = await countFrom(await countedScope, dialog);
    expect(scope.effectif).toBeGreaterThan(0);
    const fond = dialog.getByLabel("Fond cartographique");
    await fond.selectOption("orthophoto");
    await expect(fond).toHaveValue("orthophoto");
    await fond.selectOption("sans");
    await page.screenshot({path:info.outputPath("editeur-fiches.png")});
    const fiches = await downloadPdf(page, dialog, info, "fiches-se.pdf", scope.revision);

    await dialog.getByLabel("Type de rapport").selectOption("synthese");
    const levels = dialog.locator("[data-report-group]");
    await levels.nth(0).selectOption("digues");
    await expect(levels.nth(1).locator('option[value="systemes"]')).toHaveJSProperty("disabled", true);
    await expect(levels.nth(1).locator('option[value="digues"]')).toHaveJSProperty("disabled", true);
    await levels.nth(1).selectOption("annee");
    const grouped = page.waitForResponse(response => isReportResponse("/compter")(response) &&
      response.request().postDataJSON().regroupements.join(",") === "systemes,annee,digues");
    await levels.nth(0).selectOption("systemes");
    await levels.nth(2).selectOption("digues");
    const selected = await countFrom(await grouped, dialog);
    expect(selected.effectif).toBe(scope.effectif);
    await page.screenshot({path:info.outputPath("editeur-regroupements.png")});
    const synthese = await downloadPdf(page, dialog, info, "synthese-metier-se.pdf", selected.revision);
    await writeFile(info.outputPath("temps-chromium.json"), JSON.stringify({
      options_http_ms:httpDuration(choices), comptage_global_http_ms:initial.http_ms, comptage_se_http_ms:scope.http_ms,
      effectif_global:initial.effectif, effectif_selection:scope.effectif, fiches, synthese,
    }, null, 2));
    await dialog.getByRole("button", {name:"Fermer l’éditeur"}).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", {name:"Outils", exact:true})).toBeFocused();
  } finally {
    await closeTestSession({context, baseURL});
  }
});

test("segments incompatibles, révision périmée, annulation et changement de compte", async ({
  page, context, baseURL,
}, info) => {
  try {
    await page.setViewportSize({width:740, height:850});
    await login(page, "gestion");
    const optionsPromise = page.waitForResponse(isReportResponse("/options", "GET"));
    const dialog = await openReport(page);
    const {options} = await (await optionsPromise).json();
    const segment = options.troncons_virtuels.find(item => item.systeme_id);
    const other = options.systemes.find(item => item.id !== segment.systeme_id);
    const segments = criterion(dialog, "troncons_virtuels");
    const chosen = segments.getByRole("checkbox", {name:segment.label});
    await chosen.check();
    await criterion(dialog, "systemes").getByRole("checkbox", {name:other.label, exact:true}).check();
    await expect(chosen).toBeChecked();
    await expect(segments.getByText("Hors des SE ou digues sélectionnés")).toBeVisible();
    await expect(countLabel(dialog)).toHaveText(/^0 prestation/);
    await expect(generate(dialog)).toBeDisabled();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath("editeur-segment-hors-perimetre.png")});
    await dialog.getByRole("button", {name:"Réinitialiser les filtres"}).click();
    await expect(generate(dialog)).toBeEnabled();

    // Les réponses de tâche sont contrôlées ici pour exercer la fenêtre d’annulation
    // et l’erreur concurrente indépendamment de la vitesse réelle du moteur.
    const id = "550df5d9-03d0-41fb-8fd5-d7b30be1f7e7";
    let stale = true;
    await page.route("**" + report + "/taches", async route => {
      if (stale) {
        stale = false;
        await route.fulfill({status:409,json:{detail:{code:"revision_obsolete",message:"Périmètre modifié."}}});
      } else {
        await route.fulfill({status:202,json:{id,etat:"attente",faits:0,total:3}});
      }
    });
    let sentCancel = false;
    await page.route("**" + report + "/taches/" + id, async route => {
      if (route.request().method() === "DELETE") {
        expect(route.request().headers()["x-gemapi-csrf"]).toBe("1");
        expect(route.request().headers()["x-gemapi-context"]).toBeTruthy();
        sentCancel = true;
        await route.fulfill({json:{id,etat:"annule",faits:0,total:3}});
      } else {
        await route.fulfill({json:{id,etat:"encours",faits:1,total:3,etape:"Composition du PDF"}});
      }
    });
    await generate(dialog).click();
    await expect(status(dialog)).toContainText("Le périmètre a changé.");
    await expect(generate(dialog)).toBeEnabled();
    await generate(dialog).click();
    await expect(dialog.getByRole("progressbar")).toHaveJSProperty("value",1);
    await dialog.getByRole("button", {name:"Annuler la génération"}).click();
    await expect(status(dialog)).toHaveText("Génération annulée.");
    expect(sentCancel).toBe(true);

    await dialog.getByLabel("Type de rapport").selectOption("synthese");
    await dialog.locator("[data-report-group]").first().selectOption("statut");
    await dialog.getByRole("button", {name:"Fermer l’éditeur"}).click();
    await page.locator("#session-account").click();
    await expect(page.getByLabel("Identifiant PostgreSQL")).toBeVisible();
    await login(page, "prestataire");
    const reopened = await openReport(page);
    await expect(reopened.getByLabel("Type de rapport")).toHaveValue("fiches");
    await expect(reopened.locator("[data-report-group]").first()).toHaveValue("");

    // Ce refus ne doit ni télécharger de contenu ni fermer la session courante.
    await reopened.getByRole("button", {name:"Fermer l’éditeur"}).click();
    await page.route("**" + report + "/options", route =>
      route.fulfill({status:403,json:{detail:"Lecture non autorisée pour ce rapport."}}));
    const forbidden = await openReport(page);
    await expect(status(forbidden)).toHaveText("Lecture non autorisée pour ce rapport.");
    await expect(generate(forbidden)).toBeDisabled();
  } finally {
    await closeTestSession({context, baseURL});
  }
});

test("Carte ouvre le constructeur sur le patrimoine consulté dans le même onglet", async ({page,context,baseURL}, info) => {
  await context.route("**/*",route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  try {
    await login(page);
    const carte = await context.newPage();
    await carte.goto("/carte");
    await expect(carte.locator("#toggle-heritage")).toBeEnabled();
    await carte.locator("#toggle-heritage").click();
    const system = carte.locator(".tree-name[data-object-resource=systemes]").first();
    await expect(system).toBeVisible({timeout:30000});
    await carte.locator("#heritage-tree .tree-visibility").first().uncheck();
    const id = await system.getAttribute("data-object-id");
    await system.click();
    await expect(carte.locator("#map-read-detail")).toBeVisible();
    await carte.locator(".graphic-more:visible").click();
    await carte.locator("#map-read-detail").getByRole("button",{name:"Éditer un rapport"}).click();
    const dialog = carte.getByRole("dialog",{name:"Éditer un rapport"});
    await expect(dialog).toBeVisible();
    await expect(carte).toHaveURL(/\/carte(?:[?#]|$)/);
    await expect(page.getByRole("dialog",{name:"Éditer un rapport"})).toBeHidden();
    await expect(dialog.locator("[data-report-family]")).toHaveValue("desordres");
    await expect(criterion(dialog,"systemes").locator('input[type="checkbox"][value="'+id+'"]')).toBeChecked();
    expect(context.pages().length).toBe(2);
    if (process.env.GEMAPI_REPORT_CAPTURES)
      await carte.screenshot({path:info.outputPath("rapport-contextuel.png")});
    await dialog.locator("[data-report-family]").selectOption("prestations");
    await expect(criterion(dialog,"systemes").locator('input[type="checkbox"][value="'+id+'"]')).toBeChecked();
    await carte.close();
  } finally {
    await closeTestSession({context,baseURL});
  }
});
