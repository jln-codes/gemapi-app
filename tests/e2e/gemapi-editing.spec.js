const { test, expect } = require("@playwright/test");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Cluster d'écriture jetable requis.");
test.use({ trace: "off" });
test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", (r) =>
    new URL(r.request().url()).origin === new URL(baseURL).origin ? r.continue() : r.abort(),
  );
});
test.afterEach(async ({ page, baseURL }) => {
  const me = await page.request.get("/api/auth/me");
  if (me.ok())
    await page.request.post("/api/auth/logout", {
      headers: { Origin: baseURL, "X-Gemapi-CSRF": "1", "X-Gemapi-Context": (await me.json()).context },
    });
});
async function login(page, login) {
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill(login);
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.waitForURL("**/carte");
}
test("Patrimoine crée dans Carte et modifie la même identité dans la fiche desktop", async ({ page }) => {
  page.on("pageerror", (error) => console.error("Erreur UI:", error.message));
  await login(page, "gestion");
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type="systemes"]) > summary').click();
  await page.locator('[data-create-type="systemes"]').click();
  const form = page.locator("#terrain-edition");
  await form.locator('[name="designation"]').fill("Système E2E");
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/api/systemes-endiguement") && r.request().method() === "POST",
  );
  await form.getByRole("button", { name: "Enregistrer" }).click();
  const res = await response;
  expect(res.status()).toBe(201);
  const state = await res.json();
  await expect(page.locator("#map-read-detail")).toContainText("Système E2E", {timeout:20000});
  await page.goto("/base?entity=systemes&id=" + state.id);
  await page.locator("#data-entity-detail-edit").click();
  const base = page.locator(".base-detail__editor-host");
  await base.locator('[name="commentaire"]').fill("Édition desktop");
  await base.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("#data-entity-detail-read")).toContainText("Édition desktop");
  const detailRead=page.waitForResponse(r=>r.request().method()==="GET" && new URL(r.url()).pathname==="/api/systemes-endiguement/"+state.id);
  await page.goto("/carte?entity=systemes&id=" + state.id);
  expect((await detailRead).status()).toBe(200);
  await expect(page.locator("#map-read-detail")).toContainText("Édition desktop");
});
test("Prestations et Consultation voient uniquement les commandes permises", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "prestataire");
  await page.locator("#toggle-create-menu").click();
  await expect(page.locator("#create-menu-list button")).toHaveCount(1);
  await page.locator('details:has([data-create-type=prestations]) > summary').click();
  await page.locator("[data-create-type=prestations]").click();
  await expect(page.locator("#terrain-edition")).toBeVisible();
  await expect(page.locator("#terrain-edition [name=quantite]")).toBeVisible();
  const form = page.locator("#terrain-edition");
  for (const [field, value] of [["cote","RefCote:99"], ["position","RefPosition:99"], ["rive","RefRive:99"]])
    await expect(form.locator(`[name=${field}_id]`)).toHaveValue(value);
  const family = form.locator("[name=famille_patrimoniale]");
  const bank = form.locator("[name=rive_id]");
  await expect(bank).toBeHidden();
  await family.selectOption("cours_eau_id");
  await bank.focus();
  await bank.selectOption("RefRive:2");
  await family.selectOption("digue_id");
  await expect(bank).toBeHidden();
  await expect(bank).toHaveValue("RefRive:99");
  await form.locator("[name=designation]").fill("Témoin non enregistré");
  page.once("dialog", (d) => d.dismiss());
  await page.locator("#terrain-edition [data-role=close]").click();
  await expect(page.locator("#terrain-edition [name=designation]")).toHaveValue("Témoin non enregistré");
});

test("GPS simulé sur écran étroit et dessin surfacique dans le formulaire Carte", async ({
  context,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      query === "(display-mode: standalone)"
        ? { matches: true, addEventListener() {}, removeEventListener() {} }
        : media(query);
    navigator.geolocation.getCurrentPosition = (success) =>
      queueMicrotask(() =>
        success({
          coords: { latitude: 50.2, longitude: 2.6, accuracy: 4 },
          timestamp: Date.now(),
        }),
      );
  });
  await login(page, "gestion");
  const form = page.locator("#terrain-edition");
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type=desordres]) > summary').click();
  await page.locator("[data-create-type=desordres]").click();
  await form.locator("[name=designation]").fill("Position simulée");
  await form.getByLabel("Famille patrimoniale").selectOption("ouvrage_particulier_id");
  const parent = form.locator("[name=ouvrage_particulier_id]");
  await parent.focus();
  await expect(parent.locator("option").nth(1)).toBeAttached({timeout:20000});
  await parent.selectOption({ index: 1 });
  await form.getByRole("button", { name: "Utiliser ma position" }).click();
  await page.locator("#gps-candidate-accept").click();
  await page.locator("#finish-editor-map-interaction").click();
  await expect(form).toContainText("Position GPS reportée dans le brouillon.");
  const gps = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/desordres"),
  );
  await form.getByRole("button", { name: "Enregistrer" }).click();
  const response = await gps;
  expect(response.status()).toBe(201);
  const point = (await response.json()).champs.geometry;
  expect(point.type).toBe("Point");
  expect(point.coordinates[0]).toBeCloseTo(2.6, 5);
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type=sites_terrestres]) > summary').click();
  await page.locator("[data-create-type=sites_terrestres]").click();
  await form.locator("[name=designation]").fill("Site dessiné dans Chromium");
  await form.locator("[data-role=draw]").click();
  const map = page.locator("#map");
  for (const [x, y] of [
    [230, 250],
    [312, 252],
    [290, 310],
  ])
    await map.click({ position: { x, y } });
  await page.locator("#finish-editor-map-interaction").click();
  const polygon = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/api/sites-terrestres"),
  );
  await form.getByRole("button", { name: "Enregistrer" }).click();
  const saved = await polygon;
  expect(saved.status()).toBe(201);
  const site = await saved.json();
  expect(site.champs.geom.type).toBe("MultiPolygon");
  // Le scénario Montagny utilise ensuite le même cluster pour compter les cinq sites d'origine.
  await page.evaluate(({id, revision}) => GemapiEditing.send("/api/edition/sites_terrestres/" + id, {
    method:"DELETE", headers:{"If-Match":`"${revision}"`},
  }), site);
});

test("Le formulaire rattache et restitue l’original d’une observation", async ({ page }) => {
  await login(page, "gestion");
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type=photos]) > summary').click();
  await page.locator("[data-create-type=photos]").click();
  const form = page.locator("#terrain-edition"),
    parent = form.locator("[name=observation_id]");
  const options = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/edition/photos/options/observation_id" && response.ok(), { timeout:30000 });
  await parent.click();
  await page.keyboard.press("Escape");
  expect((await options).status()).toBe(200);
  await expect.poll(() => parent.locator("option").count(), {timeout:15000}).toBeGreaterThan(1);
  await parent.selectOption({ index: 1 });
  await form.locator("[name=designation]").fill("Photographie de qualification");
  await form.locator("[type=file]").setInputFiles("demo/photos/photo_4x3.jpg");
  const transfer = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().endsWith("/medias/original"),
  );
  await form.getByRole("button", { name: "Enregistrer" }).click();
  const result = await transfer;
  expect(result.status()).toBe(200);
  const id = new URL(result.url()).pathname.split("/")[4];
  await expect(page.locator("#map-read-detail")).toContainText("Photographie de qualification", { timeout: 45000 });
  const me = await (await page.request.get("/api/auth/me")).json();
  const original = await page.request.get("/api/photos/" + id + "/content", {
    headers: { "X-Gemapi-Context": me.context },
  });
  expect(original.status()).toBe(200);
  expect(await original.body()).toEqual(require("node:fs").readFileSync("demo/photos/photo_4x3.jpg"));
});

test("Une coupure conserve la saisie et l’original dans l’onglet du propriétaire", async ({
  context,
  page,
}) => {
  await login(page, "gestion");
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type=photos]) > summary').click();
  await page.locator("[data-create-type=photos]").click();
  const form = page.locator("#terrain-edition");
  await form.locator("[name=designation]").fill("Brouillon personnel interrompu");
  await form.locator("[type=file]").setInputFiles("demo/photos/photo_4x3.jpg");
  await context.setOffline(true);
  await expect(form).toHaveCount(0);
  await context.setOffline(false);
  await expect(form.locator("[name=designation]")).toHaveValue("Brouillon personnel interrompu", {
    timeout: 20000,
  });
  expect(await form.locator("[type=file]").evaluate((input) => input.files[0]?.name)).toBe("photo_4x3.jpg");
  const other = await context.newPage();
  await login(other, "prestataire");
  await expect(form).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Brouillon personnel interrompu");
  await login(other, "gestion");
  await expect(form.locator("[name=designation]")).toHaveValue("Brouillon personnel interrompu", {
    timeout: 20000,
  });
  page.once("dialog", (d) => d.accept());
  await form.locator("[data-role=close]").click();
});

test("Familles patrimoniales, validation et changement atomique du parent depuis Base", async ({page}) => {
  await login(page, "gestion");
  await expect(page.locator("#map")).toHaveAttribute("aria-busy","false",{timeout:45000});
  const counts = await page.evaluate(async () => {
    const families = ["desordres","observations","prestations","vegetation","ouvrages_particuliers","cheminements","parties_physiques","structures_constitutives"];
    const counts = [];
    // Le compte de recette possède une seule connexion PostgreSQL individuelle.
    for (const family of families) {
      const {champs} = await GemapiEditing.loadForm(family);
      counts.push(champs.filter(f => f.parent_unique).length);
    }
    return counts;
  });
  expect(counts).toEqual([12,13,13,5,5,5,3,4]);
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type=desordres]) > summary').click();
  await page.locator("[data-create-type=desordres]").click();
  const form = page.locator("#terrain-edition");
  const family = form.getByLabel("Famille patrimoniale");
  await expect(family.locator("option")).toHaveCount(13);
  await form.locator("[name=designation]").fill("Rattachement de recette");
  await form.getByRole("button",{name:"Enregistrer"}).click();
  expect(await family.evaluate(el => el.validity.valueMissing)).toBe(true);
  await family.selectOption("digue_id");
  const first = form.locator("[name=digue_id]");
  await first.focus();
  await expect(first.locator("option").nth(1)).toBeAttached();
  await first.selectOption({index:1});
  await form.locator('input[type=radio][value=lonlat]').check();
  await form.locator('[name=coordinate_start_1]').fill("4.8");
  await form.locator('[name=coordinate_start_2]').fill("45.6");
  await form.getByRole("button", {name:"Confirmer les coordonnées"}).click();
  if (process.env.GEMAPI_BASE_CAPTURES) await form.screenshot({path:process.env.GEMAPI_BASE_CAPTURES+"/parent-carte.png"});
  const create = page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/desordres"));
  await form.getByRole("button",{name:"Enregistrer"}).click();
  const created = await (await create).json();
  await page.goto("/base?entity=desordres&id="+created.id);
  await page.locator("#data-entity-detail-edit").click();
  const base = page.locator(".base-detail-editor");
  await expect(base.getByLabel("Famille patrimoniale")).toHaveValue("digue_id");
  await expect(base.locator("[name=digue_id]")).toHaveValue(created.champs.digue_id);
  await base.getByLabel("Famille patrimoniale").selectOption("ouvrage_particulier_id");
  const second = base.locator("[name=ouvrage_particulier_id]");
  await second.focus();
  await expect(second.locator("option").nth(1)).toBeAttached();
  await second.selectOption({index:1});
  const id = await second.inputValue();
  const update = page.waitForResponse(r=>r.request().method()==="PUT" && r.url().endsWith("/api/desordres/"+created.id));
  await base.getByRole("button",{name:"Enregistrer"}).click();
  const result = await update;
  expect(result.request().postDataJSON().champs).toEqual({digue_id:null,ouvrage_particulier_id:id});
  expect((await result.json()).champs).toMatchObject({digue_id:null,ouvrage_particulier_id:id});
});
