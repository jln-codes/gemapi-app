const {test, expect} = require("@playwright/test");
const {enterSession} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
const {randomUUID} = require("node:crypto");

test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette avec deux sessions PostgreSQL individuelles jetables.");
test.use({trace: "off"});

async function session(page, baseURL, login) {
  const context = page.context();
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ?
    route.continue() : route.abort());
  await context.addInitScript(() => {
    window.modificationsObservees = [];
    addEventListener("gemapi:modifications", ({detail}) => {
      window.modificationsObservees.push({familles: detail.families, heure: Date.now()});
    });
  });
  page.on("response", response => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/") && response.status() >= 500)
      console.log(login, response.request().method(), path, response.status());
  });
  await page.goto("/");
  await enterSession(page, login);
  await page.waitForURL("**/carte");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:30000});
}

async function current(page, id) {
  return page.evaluate(async id => (await GemapiEditing.loadForm("systemes", id)).objet, id);
}

async function edit(page, state, label) {
  return page.evaluate(async ({state, label}) =>
    GemapiEditing.mutation("systemes", state, {designation: label}, {}), {state, label});
}

test("Deux agents, rattrapage SSE, brouillon et rejeu terrain après perte de la réponse", async ({browser, baseURL}) => {
  test.setTimeout(300_000);
  const field = await browser.newPage({baseURL, serviceWorkers: "block"});
  const desk = await browser.newPage({baseURL, serviceWorkers: "block"});
  const id = randomUUID(), label = "Témoin deux sessions " + id;
  try {
    await session(field, baseURL, "gestion");
    await session(desk, baseURL, "patrimoine");
    // Une opération réelle de la file chiffrée atteint PostgreSQL. Playwright
    // coupe uniquement sa réponse HTTP après confirmation du serveur.
    let response, created;
    await field.route("**/api/systemes-endiguement", async route => {
      if (route.request().method() !== "POST") return route.fallback();
      response = await route.fetch();
      created = await response.json();
      await route.abort("connectionreset");
    });
    const first = await field.evaluate(async ({id, label}) => {
      const live = GemapiEditing, scope = await live.send("/api/terrain/identite");
      const existing = (await live.send("/api/consultation/recherche?famille=systemes&q=")).items[0];
      const pack = await live.send("/api/terrain/preparation/systemes/" + existing.id);
      window.testTerrain901 = await FieldVault.open(FieldVault.newCode(), FieldOperations.initial(scope));
      const vault = window.testTerrain901;
      await vault.update(data => FieldOperations.install(data, pack));
      const model = await vault.read();
      await FieldOperations.adapter(vault, () => model).mutation("systemes", null, {designation: label, date_debut:"2024-01-01"}, {creation_id: id});
      try { await FieldOperations.synchronize(vault, live); } catch { /* réponse interrompue */ }
      return (await vault.read()).operations.map(op => op.status);
    }, {id, label});
    expect(first).toEqual(["a_verifier"]);
    expect(response.status()).toBe(201);
    await field.unroute("**/api/systemes-endiguement");
    expect(created.id).toBe(id);
    const replay = await field.evaluate(async () => {
      await FieldOperations.synchronize(window.testTerrain901, GemapiEditing);
      const [op] = (await window.testTerrain901.read()).operations;
      await window.testTerrain901.close();
      return {statut: op.status, revision: op.receipt?.revision};
    });
    expect(replay).toEqual({statut:"confirmee", revision:created.revision});
    await expect.poll(() => desk.evaluate(() =>
      window.modificationsObservees.some(x => x.familles.length === 1 && x.familles[0] === "systemes"))).toBe(true);
    await desk.goto("/base?entity=systemes&id=" + id);
    const detail = desk.locator("#data-entity-detail-title");
    await expect(detail).toContainText(label, {timeout: 20000});
    const start = Date.now();
    const bureau = "Visible au bureau " + id;
    let state = await edit(field, created, bureau);
    await expect(detail).toContainText(bureau, {timeout: 15000});
    console.log("Commit terrain et affichage bureau sur boucle locale (ms)", Date.now() - start);

    // Les deux sessions lisent la même révision. La modification terrain
    // laisse le formulaire bureau ouvert et son texte intact.
    await desk.locator("#data-entity-detail-edit").click();
    const form = desk.locator(".base-detail__editor-host");
    const draft = form.locator('[name="designation"]');
    await draft.fill("Brouillon du bureau");
    state = await edit(field, state, "Seconde intervention");
    await expect(desk.locator("#status")).toContainText(/formulaire.*conservé/i);
    await expect(draft).toHaveValue("Brouillon du bureau");
    const conflict = desk.waitForResponse(r => r.request().method() === "PUT" &&
      r.url().endsWith("/api/systemes-endiguement/" + id));
    await form.getByRole("button", {name: "Enregistrer"}).click();
    expect((await conflict).status()).toBe(409);
    await expect(draft).toHaveValue("Brouillon du bureau");
    expect((await current(field, id)).champs.designation).toBe("Seconde intervention");

    desk.once("dialog", dialog => dialog.accept());
    await desk.goto("/base?entity=systemes&id=" + id, {waitUntil: "domcontentloaded"});
    await expect(detail).toContainText("Seconde intervention", {timeout: 20000});
    await desk.context().setOffline(true);
    const offline = "Saisi pendant la coupure";
    await edit(field, state, offline);
    await expect(detail).not.toContainText(offline);
    const resuming = Date.now();
    await desk.context().setOffline(false);
    await expect(detail).toContainText(offline, {timeout: 15000});
    console.log("Reconnexion et relecture bureau (ms)", Date.now() - resuming);
  } finally {
    for (const page of [desk,field]) {
      await page.context().setOffline(false);
      await closeTestSession({context:page.context(),baseURL});
      await page.context().close();
    }
  }
});
