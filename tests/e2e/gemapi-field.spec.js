const { test, expect } = require("@playwright/test");
const { closeTestSession } = require("./fixtures/close-test-session");
const fs = require("node:fs");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette terrain avec PostgreSQL jetable.");
test.use({ trace: "off" });
test.beforeEach(async ({ context, baseURL }) => {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort(),
  );
});
test.afterEach(async ({ context, baseURL }) => {
  await context.setOffline(false);
  const me = await context.request.get("/api/auth/me");
  if (me.ok())
    await context.request.post("/api/auth/logout", {
      headers: { Origin: baseURL, "X-Gemapi-CSRF": "1", "X-Gemapi-Context": (await me.json()).context },
    });
});
async function login(page, role) {
  await page.goto("/");
  await page.getByLabel("Identifiant PostgreSQL").fill(role);
  await page.getByLabel("Mot de passe").fill(process.env.GEMAPI_TEST_PASSWORD);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.waitForURL("**/carte");
}
async function openRecord(page, family, id) {
  const response = page.waitForResponse(
    (result) => new URL(result.url()).pathname === "/api/" + family + "/" + id,
  );
  await page.goto("/carte?entity=" + family + "&id=" + id);
  expect((await response).status()).toBe(200);
  await expect(page.locator("#map-read-detail")).toBeVisible({ timeout: 25000 });
}
async function dossier(page) {
  await page.locator("#toggle-tools-menu").click();
  await page.getByRole("menuitem", { name: "Dossier terrain…" }).click();
}
async function unlock(page, code) {
  await page.locator("#field-code").fill(code);
  await page.locator("#field-unlock").click();
  await expect(page.locator("#field-lock")).toBeVisible({timeout: 20000});
}
async function owner(page) {
  const me = await (await page.request.get("/api/auth/me")).json();
  return { "X-Gemapi-Context": me.context };
}
const parent = "da1449a0-5d93-541e-bed9-65321f37ebfd";
test("Réouverture sans réseau, saisie liée, original, synchronisation et isolation du dossier chiffré", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(220000);
  const suffix = require("node:crypto").randomUUID();
  const observationTitle = "Observation privée du terrain " + suffix;
  const photoTitle = "Original privé du terrain " + suffix;
  await login(page, "gestion");
  await openRecord(page, "observations", parent);
  const consultation = page.locator("#map-read-detail");
  await expect(consultation.getByText("10/01/2026", {exact:true})).toBeVisible();
  await expect(consultation.locator("[data-section=technical]").getByText("Oui", {exact:true})).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await dossier(page);
  await page.locator("#field-enrol").click();
  const secret = await page.locator("#field-code-issued").textContent();
  await unlock(page, secret);
  await page.locator("#prepare-offline").click();
  await expect(page.locator("#offline-status")).toHaveText("Fiche et choix de formulaire préparés.", {
    timeout: 20000,
  });
  await page.locator("#field-lock").click();
  await context.setOffline(true);
  await page.close();
  const field = await context.newPage();
  await field.setViewportSize({ width: 390, height: 844 });
  await field.goto("/carte");
  await dossier(field);
  await field.locator("#field-code").fill("0000-0000-0000-0000-0000-0000-0000-0000");
  await field.locator("#field-unlock").click();
  await expect(field.locator("#offline-status")).toContainText("Aucun dossier");
  await unlock(field, secret);
  await expect(field.locator("#toggle-create-menu")).toBeDisabled();
  const storedSheet = field.locator("#field-records");
  await storedSheet.getByRole("button", {name:"Érosion constatée", exact:true}).click();
  await expect(storedSheet.getByText("10/01/2026", {exact:true})).toBeVisible();
  await storedSheet.getByText("Informations techniques", {exact:true}).click();
  await expect(storedSheet.locator("details").getByText("Oui", {exact:true})).toBeVisible();
  await storedSheet.getByRole("button", {name:"Retour au dossier"}).click();
  await field
    .locator("#field-records")
    .getByRole("button", { name: "Créer · Observations", exact: true })
    .click();
  const form = field.locator("#terrain-local-edition");
  await expect(form.locator("[name=urgence_id]")).toHaveValue("RefUrgence:99");
  await expect(form.locator("[name=urgence_id] option[value='']")).toHaveCount(0);
  await form.locator("[name=designation]").fill(observationTitle);
  await form.locator("[name=date_observation]").fill("2026-11-17");
  await form.getByLabel("Famille patrimoniale").selectOption("desordre_id");
  const target = form.locator("[name=desordre_id]");
  await target.focus();
  await expect.poll(() => target.locator("option").count()).toBeGreaterThan(1);
  await target.selectOption({ index: 1 });
  const selectedParent = await target.inputValue();
  await expect(field.locator("#offline-status")).toContainText("Brouillon conservé");
  await field.locator("#field-lock").click();
  await unlock(field, secret);
  await field.getByRole("button", {name:/Reprendre le brouillon/}).click();
  await expect(form.getByLabel("Famille patrimoniale")).toHaveValue("desordre_id");
  await expect(target).toHaveValue(selectedParent);
  await form.getByRole("button", { name: "Enregistrer" }).click();
  await expect(field.locator("[data-count=pending]")).toHaveText("1");
  await field
    .locator("#field-records")
    .getByRole("button", { name: /Créer · Photo/ })
    .click();
  await form.locator("[name=designation]").fill(photoTitle);
  await form.locator("[name=famille_patrimoniale]").selectOption("observation_id");
  const observation = form.locator("[name=observation_id]");
  await form.locator('[name=observation_id] + input[type=search]').fill(observationTitle);
  await observation.selectOption({ label: observationTitle });
  await form.locator("[type=file]").setInputFiles("demo/photos/photo_4x3.jpg");
  await expect(field.locator("#offline-status")).toContainText("Brouillon conservé");
  await field.locator("#field-lock").click();
  await expect(form).toHaveCount(0);
  await field.close();
  const restored = await context.newPage();
  await restored.goto("/carte");
  await dossier(restored);
  await unlock(restored, secret);
  await restored
    .locator("#field-records")
    .getByRole("button", { name: /Reprendre le brouillon/ })
    .click();
  const photoForm = restored.locator("#terrain-local-edition");
  await expect(photoForm.locator("[name=designation]")).toHaveValue(photoTitle);
  expect(await photoForm.locator("[type=file]").evaluate((i) => i.files[0].size)).toBe(
    fs.statSync("demo/photos/photo_4x3.jpg").size,
  );
  await photoForm.getByRole("button", { name: "Enregistrer" }).click();
  await expect(restored.locator("[data-count=pending]")).toHaveText("3");
  const stored = await restored.evaluate(async () => {
    const listing = (await indexedDB.databases()).filter((x) => x.name?.startsWith("gemapi-terrain-v1-"));
    const db = await new Promise((resolve) => {
      const r = indexedDB.open(listing[0].name);
      r.onsuccess = () => resolve(r.result);
    });
    const entries = await Promise.all(
      ["metadata", "photoMedia"].map(
        (name) =>
          new Promise((resolve) => {
            const r = db.transaction(name).objectStore(name).getAll();
            r.onsuccess = () => resolve(r.result);
          }),
      ),
    );
    db.close();
    return {
      metadata: JSON.stringify(entries),
      files: entries[1].length,
      encrypted: entries.flat().every((row) => row.sealed?.ciphertext instanceof ArrayBuffer),
    };
  });
  expect(stored.encrypted).toBe(true);
  expect(stored.files).toBeGreaterThan(0);
  expect(stored.metadata.includes("privé")).toBe(false);
  expect(stored.metadata.includes(secret)).toBe(false);
  expect(stored.metadata.includes(process.env.GEMAPI_TEST_PASSWORD)).toBe(false);
  await context.setOffline(false);
  await expect(restored.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  await expect(restored.locator("#field-access-controls")).toBeVisible({ timeout: 20000 });
  await unlock(restored, secret);
  await restored.locator("[data-synchronize-now]").click();
  await expect(restored.locator("[data-count=synced]")).toHaveText("3", { timeout: 20000 });
  await restored.locator("[data-synchronize-now]").click();
  await expect(restored.locator("[data-count=synced]")).toHaveText("3");
  const result = await restored.request.get(
    "/api/consultation/recherche?famille=photos&q=" + encodeURIComponent(photoTitle),
    { headers: await owner(restored) },
  );
  expect(result.ok()).toBe(true);
  const rows = (await result.json()).items.filter((r) => r.famille === "photos");
  expect(rows.length).toBe(1);
  const content = await restored.request.get("/api/photos/" + rows[0].id + "/content", {
    headers: await owner(restored),
  });
  expect(await content.body()).toEqual(fs.readFileSync("demo/photos/photo_4x3.jpg"));
  const other = await context.newPage();
  await closeTestSession({ context, baseURL });
  await login(other, "prestataire");
  await expect(restored.locator("#field-access-controls")).toBeVisible();
  await restored.locator("#field-code").fill(secret);
  await restored.locator("#field-unlock").click();
  await expect(restored.locator("#offline-status")).toContainText("diffère");
  await expect(restored.locator("#field-records")).toBeEmpty();
});

test("Le replay conserve l’intention après perte du reçu ou conflit web et garde le contenu verrouillé si son intégrité est incertaine", async ({
  page,
}) => {
  test.setTimeout(120000);
  await login(page, "gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({ timeout: 20000 });
  const checks = await page.evaluate(async () => {
    const live = GemapiEditing,
      ops = FieldOperations;
    const scope = await live.send("/api/terrain/identite");
    const created = await live.mutation(
      "systemes",
      null,
      { designation: "Témoin de conflit terrain" },
      { creation_id: crypto.randomUUID() },
    );
    const pack = await live.send("/api/terrain/preparation/systemes/" + created.id);
    const code = FieldVault.newCode(),
      vault = await FieldVault.open(code, ops.initial(scope));
    await vault.update((d) => ops.install(d, pack));
    const model = await vault.read(),
      adapter = ops.adapter(vault, () => model);
    await adapter.mutation("systemes", created, { commentaire: "Écriture préparée" }, {});
    await live.mutation("systemes", created, { commentaire: "Autre rédacteur" }, {});
    const id = crypto.randomUUID();
    await adapter.mutation("systemes", null, { designation: "Réponse perdue" }, { creation_id: id });
    let sent = 0;
    const interrupted = {
      ...live,
      send: async (url, options) => {
        const response = await live.send(url, options);
        if (options?.method === "POST") {
          sent++;
          if (sent === 1) throw new Error("Coupure simulée après commit.");
        }
        return response;
      },
    };
    try {
      await ops.synchronize(vault, interrupted);
    } catch {}
    const uncertain = (await vault.read()).operations.at(-1).status;
    await ops.synchronize(vault, interrupted);
    const state = await vault.read(),
      confirmed = await live.loadForm("systemes", id),
      updated = await live.loadForm("systemes", created.id);
    await vault.close();
    const name = (await indexedDB.databases()).find((x) => x.name.startsWith("gemapi-terrain-v1-")).name;
    const db = await new Promise((r) => {
      let open = indexedDB.open(name);
      open.onsuccess = () => r(open.result);
    });
    await new Promise((r) => {
      const tx = db.transaction("metadata", "readwrite"),
        m = tx.objectStore("metadata"),
        read = m.get("terrain-chiffre-v1");
      read.onsuccess = () => {
        let row = read.result;
        new Uint8Array(row.sealed.ciphertext)[0] ^= 1;
        m.put(row);
      };
      tx.oncomplete = r;
    });
    db.close();
    let locked = false;
    try {
      await FieldVault.open(code);
    } catch {
      locked = true;
    }
    return {
      statuses: state.operations.map((x) => x.status),
      sent, uncertain,
      idPresent: confirmed.objet.id === id,
      latest: updated.objet.champs.commentaire,
      locked,
      original: state.operations[0].champs.commentaire,
    };
  });
  expect(checks).toEqual({
    statuses: ["refusee", "confirmee"],
    uncertain: "a_verifier",
    sent: 2,
    idPresent: true,
    latest: "Autre rédacteur",
    locked: true,
    original: "Écriture préparée",
  });
});

test("GPS de terrain simulé, réauthentification et reprise sur un écran étroit", async ({
  page,
  context,
  baseURL,
}) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 824 });
  await context.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = (q) =>
      q === "(display-mode: standalone)"
        ? { matches: true, addEventListener() {}, removeEventListener() {} }
        : media(q);
    window.fieldTracks = [];
    navigator.geolocation.watchPosition = success => window.fieldTracks.push(success);
    navigator.geolocation.clearWatch = () => {};
    navigator.geolocation.getCurrentPosition = (success) =>
      queueMicrotask(() =>
        success({ coords: { latitude: 50.2, longitude: 2.6, accuracy: 3 }, timestamp: Date.now() }),
      );
  });
  await login(page, "gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({ timeout: 45000 });
  const base = await page.evaluate(async () =>
    GemapiEditing.mutation(
      "desordres",
      null,
      { designation: "Désordre initial GPS", geometry: {type:"Point", coordinates:[2.6,50.2]}, ouvrage_particulier_id:
        (await GemapiEditing.send("/api/edition/desordres/options/ouvrage_particulier_id")).items[0].id },
      { creation_id: crypto.randomUUID() },
    ),
  );
  await openRecord(page, "desordres", base.id);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await dossier(page);
  await page.locator("#field-enrol").click();
  const code = await page.locator("#field-code-issued").textContent();
  await unlock(page, code);
  await page.locator("#prepare-offline").click();
  await expect(page.locator("#offline-status")).toContainText("Fiche et choix", { timeout: 20000 });
  const previous = await owner(page);
  await context.setOffline(true);
  await page.reload();
  await dossier(page);
  await unlock(page, code);
  await page.locator("#field-records").getByRole("button", { name: "Modifier", exact: true }).click();
  const form = page.locator("#terrain-local-edition");
  await form.locator("[name=designation]").fill("Brouillon GPS personnel");
  await form.locator("[name=geometry_type]").selectOption("LineString");
  const gps = page.locator("[data-gps-owner=desordres]").filter({has:page.locator("[data-gps=pause]:visible")});
  await form.locator("[data-gps=start]").click();
  await expect(page.locator("#offline-consultation-modal")).toBeHidden();
  await page.waitForFunction(() => window.fieldTracks.length > 0);
  await page.evaluate(() => {
    const now = Date.now();
    const receive = window.fieldTracks.at(-1);
    receive({coords:{longitude:2.6,latitude:50.2,accuracy:3},timestamp:now-6000});
    receive({coords:{longitude:2.6003,latitude:50.2,accuracy:3},timestamp:now});
  });
  // Même verrouillage que celui déclenché par la mise en arrière-plan.
  await page.locator("#field-lock").evaluate(button => button.click());
  await expect(form).toHaveCount(0);
  await unlock(page, code);
  await page.getByRole("button",{name:/Reprendre le brouillon/}).click();
  await expect(gps.locator("[data-gps=pause]")).toHaveText("Reprendre");
  await gps.locator("[data-gps=finish]").click();
  await page.locator(".gps-geometry-tracking--floating [data-gps=confirm]").click();
  await expect(form.locator("[name=designation]")).toHaveValue("Brouillon GPS personnel");
  await expect(page.locator("[data-count=pending]")).toHaveText("0");
  await form.locator("[name=geometry_type]").selectOption("Point");
  await form.getByRole("button", { name: "Utiliser ma position" }).click();
  await page.locator("#gps-candidate-accept").click();
  await page.locator("#finish-editor-map-interaction").click();
  await expect(form).toContainText("Position GPS reportée");
  await form.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("[data-count=pending]")).toHaveText("1");
  // L’expiration réelle a sa suite HTTP. Fermer ici la session SQL active pendant la coupure.
  const gone = await context.request.post("/api/auth/logout", {
    headers: { ...previous, Origin: baseURL, "X-Gemapi-CSRF": "1" },
  });
  expect(gone.ok()).toBe(true);
  await context.setOffline(false);
  const other = await context.newPage();
  await login(other, "lecteur");
  await page.goto("/carte");
  await dossier(page);
  await page.locator("#field-code").fill(code);
  await page.locator("#field-unlock").click();
  await expect(page.locator("#offline-status")).toContainText("diffère");
  await closeTestSession({ context, baseURL });
  await login(other, "gestion");
  await page.goto("/carte");
  await dossier(page);
  await unlock(page, code);
  await expect(page.locator("[data-count=pending]")).toHaveText("1");
  await page.locator("[data-synchronize-now]").click();
  await expect(page.locator("[data-count=synced]")).toHaveText("1", { timeout: 20000 });
  const result = await page.evaluate((id) => GemapiEditing.loadForm("desordres", id), base.id);
  expect(result.objet.champs.designation).toBe("Brouillon GPS personnel");
  expect(result.objet.champs.geometry.type).toBe("Point");
  expect(result.objet.champs.geometry.coordinates[0]).toBeCloseTo(2.6, 5);
});

test("Original photographique conservé après coupure de transfert et synchronisations simultanées", async ({
  page,
}) => {
  test.setTimeout(90000);
  await login(page, "gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({ timeout: 45000 });
  const base64 = fs.readFileSync("demo/photos/photo_4x3.jpg").toString("base64");
  const check = await page.evaluate(
    async ({ parent, base64 }) => {
      const api = GemapiEditing,
        ops = FieldOperations;
      const created = await api.mutation(
        "photos",
        null,
        { observation_id: parent, designation: "Transfert différé interrompu" },
        { creation_id: crypto.randomUUID() },
      );
      const pack = await api.send("/api/terrain/preparation/photos/" + created.id);
      const code = FieldVault.newCode(),
        v = await FieldVault.open(code, ops.initial(pack.identite));
      await v.update((d) => ops.install(d, pack));
      const original = new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "terrain.jpg", {
        type: "image/jpeg",
      });
      const state = await v.read();
      await ops.adapter(v, () => state).upload("photos", created, "original", original);
      let count = 0;
      const cut = {
        ...api,
        async send(url, options) {
          const answer = await api.send(url, options);
          if (options?.method === "PUT") {
            if (++count === 1) throw new Error("Reçu du transfert perdu.");
          }
          return answer;
        },
      };
      await Promise.allSettled([ops.synchronize(v, cut), ops.synchronize(v, cut)]);
      await v.close();
      const reopened = await FieldVault.open(code),
        held = await reopened.read();
      await ops.synchronize(reopened, api);
      const file = await reopened.file(held.operations[0].media);
      const response = await fetch("/api/photos/" + created.id + "/content", {
        headers: { "X-Gemapi-Context": api.context() },
        cache: "no-store",
      });
      const hash = async (blob) =>
        Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))).join("-");
      const cachesList = (
        await Promise.all(
          (await caches.keys()).map(async (name) =>
            (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname),
          ),
        )
      ).flat();
      await reopened.close();
      return {
        count,
        status: held.operations[0].status,
        same:
          (await hash(file)) === (await hash(original)) &&
          (await hash(file)) === (await hash(await response.blob())),
        privateCached: cachesList.some(
          (path) =>
            path.startsWith("/api/auth/") ||
            path.startsWith("/api/terrain/") ||
            path.includes("/api/photos/"),
        ),
      };
    },
    { parent, base64 },
  );
  expect(check).toEqual({ count: 2, status: "confirmee", same: true, privateCached: false });
});

test("Fermeture du processus Chromium et récupération après un quota IndexedDB simulé", async ({
  playwright,
  baseURL,
}, testInfo) => {
  test.setTimeout(130000);
  const profile = testInfo.outputPath("profil-jetable");
  const launch = () =>
    playwright.chromium.launchPersistentContext(profile, { baseURL, headless: true, args: ["--no-sandbox"] });
  let field = await launch(),
    code;
  try {
    let page = field.pages()[0];
    await field.route("**/*", (r) =>
      new URL(r.request().url()).origin === new URL(baseURL).origin ? r.continue() : r.abort(),
    );
    await login(page, "gestion");
    await openRecord(page, "observations", parent);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await dossier(page);
    await page.locator("#field-enrol").click();
    code = await page.locator("#field-code-issued").textContent();
    await unlock(page, code);
    await page.locator("#prepare-offline").click();
    await expect(page.locator("#offline-status")).toContainText("Fiche et choix", { timeout: 20000 });
    const me = await owner(page);
    await field.request.post("/api/auth/logout", {
      headers: { ...me, Origin: baseURL, "X-Gemapi-CSRF": "1" },
    });
    await field.close();
    field = await launch();
    await field.setOffline(true);
    page = field.pages()[0];
    await page.goto("/carte");
    await dossier(page);
    await unlock(page, code);
    await expect(page.locator("#field-records button").first()).toBeVisible();
    const result = await page.evaluate(async (code) => {
      const v = await FieldVault.open(code),
        original = LocalProjection.createStore;
      await v.close();
      let full = true;
      LocalProjection.createStore = (...args) => {
        const real = original(...args);
        return {
          ...real,
          sealedWrite: (...values) => {
            if (full) throw new DOMException("Quota témoin", "QuotaExceededError");
            return real.sealedWrite(...values);
          },
        };
      };
      try {
        const vault = await FieldVault.open(code),
          id = crypto.randomUUID(),
          file = new File(["Original non transmis"], "quota.jpg", { type: "image/jpeg" });
        let failed = false;
        try {
          await vault.update(
            (d) => {
              d.drafts.test_quota = { ref: id, nom: file.name, type: file.type };
            },
            [{ id, blob: file }],
          );
        } catch (e) {
          failed = e.name === "QuotaExceededError";
        }
        await vault.close();
        full = false;
        const resumed = await FieldVault.open(code),
          recovered = await resumed.file((await resumed.read()).drafts.test_quota);
        const restored = await recovered.text();
        await resumed.close();
        return { failed, restored };
      } finally {
        LocalProjection.createStore = original;
      }
    }, code);
    expect(result).toEqual({ failed: true, restored: "Original non transmis" });
  } finally {
    try {
      await field.close();
    } finally {
      await fs.promises.rm(profile, {recursive: true, force: true});
    }
  }
});

test("Deux onglets retrouvent la même intention après renouvellement du shell et confirment une seule création", async ({
  page,
  context,
}) => {
  test.setTimeout(180000);
  await login(page, "gestion");
  await page.waitForFunction(() => GemapiEditing.capabilities.has("systemes"));
  const pending = await page.evaluate(async () => {
    const api = GemapiEditing,
      ops = FieldOperations,
      code = FieldVault.newCode();
    const system = await api.mutation(
      "systemes",
      null,
      { designation: "Préparation multi-onglets" },
      { creation_id: crypto.randomUUID() },
    );
    const pack = await api.send("/api/terrain/preparation/systemes/" + system.id);
    const vault = await FieldVault.open(code, ops.initial(pack.identite));
    await vault.update((d) => ops.install(d, pack));
    const data = await vault.read(),
      id = crypto.randomUUID();
    await ops
      .adapter(vault, () => data)
      .mutation("systemes", null, { designation: "Intention multi-onglets" }, { creation_id: id });
    await vault.close();
    return { code, id };
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register("/service-worker.js?qualification=terrain", {scope:"/"});
    function watchCandidate() {
      const next = registration.installing || registration.waiting;
      if (!next) return;
      const activate = () => {
        if (next.state === "installed") next.postMessage({type:"SKIP_WAITING"});
      };
      next.addEventListener("statechange", activate);
      activate();
    }
    registration.addEventListener("updatefound", watchCandidate);
    watchCandidate();
  });
  await expect.poll(() => page.evaluate(async () => {
    const worker = navigator.serviceWorker;
    const registration = await worker.getRegistration("/");
    return {
      controller: worker.controller?.scriptURL.split("?")[1],
      installing: registration?.installing?.state,
      waiting: registration?.waiting?.state,
    };
  }), {timeout:90000}).toMatchObject({controller:"qualification=terrain"});
  const sibling = await context.newPage();
  await sibling.goto("/carte");
  await sibling.waitForFunction(() => GemapiEditing.capabilities.has("systemes"));
  async function sync(tab) {
    return tab.evaluate(async (code) => {
      const vault = await FieldVault.open(code),
        api = GemapiEditing;
      let sent = 0;
      await FieldOperations.synchronize(vault, {
        ...api,
        send: async (url, opts) => {
          if (opts?.method === "POST") sent++;
          return api.send(url, opts);
        },
      });
      const state = await vault.read();
      await vault.close();
      return { sent, status: state.operations[0].status };
    }, pending.code);
  }
  const results = await Promise.all([sync(page), sync(sibling)]);
  expect(results.map((x) => x.status)).toEqual(["confirmee", "confirmee"]);
  expect(results.reduce((sum, x) => sum + x.sent, 0)).toBe(1);
  const found = await page.evaluate((id) => GemapiEditing.loadForm("systemes", id), pending.id);
  expect(found.objet.champs.designation).toBe("Intention multi-onglets");
});

for (const version of [800, 901, 902, 903, 904]) test(`Une intention du dossier ${version} reste lisible avec son original local`, async ({page}) => {
  test.setTimeout(120000);
  await login(page, "gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout: 30000});
  const photo = fs.readFileSync("demo/photos/photo_1x1.jpg");
  const fixture = await page.evaluate(async ({base64, version}) => {
    const code = FieldVault.newCode();
    const vault = await FieldVault.open(code, FieldOperations.initial({version_modele: version, srid: 2154}));
    const original = new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))],
      "original-ancien.jpg", {type: "image/jpeg"});
    const media = {ref: crypto.randomUUID(), nom: original.name, type: original.type};
    const operation = {op: crypto.randomUUID(), id: crypto.randomUUID(), action: "update", status: "a_verifier", media,
      ...(version === 901 ? {family: "ah_stockage", champs: {categorie: "ZEC", surface_ha: 2}} :
        version === 904 ? {family: "photos", champs: {photographe:"Photographe fictif conservé", ordre:2}} :
        {family: "troncons", champs: {ancienne_cote: "12,34", indices_anciens: [3, 5, 8]}})};
    await vault.update(data => { data.operations.push(operation); }, [{id: media.ref, blob: original}]);
    await vault.close();
    return {code, operation};
  }, {base64: photo.toString("base64"), version});

  await dossier(page);
  await unlock(page, fixture.code);
  await expect(page.locator("#offline-status")).toContainText("modèle antérieur");
  await expect(page.locator("[data-synchronize-now]")).toBeDisabled();
  await expect(page.locator("#prepare-offline")).toBeHidden();
  await page.getByRole("button", {name: "Consulter l’intention conservée"}).click();
  const records = page.locator("#field-records");
  await expect(records.locator("pre")).toBeVisible();
  expect(JSON.parse(await records.locator("pre").textContent())).toEqual(fixture.operation);
  const original = records.getByRole("link", {name: "original-ancien.jpg"});
  await expect(original).toHaveAttribute("download", "original-ancien.jpg");
  const digest = await original.evaluate(async link => {
    const response = await fetch(link.href);
    const bytes = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
    return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
  });
  expect(digest).toBe(require("node:crypto").createHash("sha256").update(photo).digest("hex"));
  await page.locator("#field-lock").click();
  const result = await page.evaluate(async code => {
    const vault = await FieldVault.open(code);
    let calls = 0, message;
    try {
      await FieldOperations.synchronize(vault, {
        context: () => GemapiEditing.context(),
        send: () => { calls++; throw new Error("Émission inattendue"); },
      });
    } catch (error) { message = error.message; }
    const saved = await vault.read();
    await vault.close();
    return {calls, message, operations: saved.operations};
  }, fixture.code);
  expect(result.calls).toBe(0);
  expect(result.message).toMatch(/rapprochement/);
  expect(result.operations).toEqual([fixture.operation]);
});

test("Album terrain hors ligne, deux fichiers indépendants, ordre, retrait et perte du reçu", async ({page,context}) => {
  test.setTimeout(180000);
  await login(page,"prestataire");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  const setup = await page.evaluate(async () => {
    const api = GemapiEditing;
    const source = (await api.send("/api/prestations")).features[0].id;
    const {objet} = await api.loadForm("prestations", source);
    const copy = await api.mutation("prestations", null, {...objet.champs, designation:"Dossier photos"}, {creation_id:crypto.randomUUID()});
    const pack = await api.send("/api/terrain/preparation/prestations/" + copy.id);
    const code = FieldVault.newCode();
    const vault = await FieldVault.open(code, FieldOperations.initial(pack.identite));
    await vault.update(data => FieldOperations.install(data, pack));
    await vault.close();
    return {code,id:copy.id};
  });
  const image = fs.readFileSync("demo/photos/photo_1x1.jpg").toString("base64");
  await context.setOffline(true);
  const pending = await page.evaluate(async ({code,id,image}) => {
    const vault = await FieldVault.open(code);
    const data = await vault.read();
    const editor = FieldOperations.adapter(vault, () => data);
    const file = new File([Uint8Array.from(atob(image), c => c.charCodeAt(0))], "photo.jpg", {type:"image/jpeg"});
    const old = (await editor.loadForm("prestations",id)).objet;
    await editor.saveBundle("prestations",old,{description:"Dossier modifié"},{},[2,1].map(ordre => ({
      row:{id:crypto.randomUUID(),file},fields:{prestation_id:id,ordre,designation:"Vue " + ordre},
    })));
    const next = await vault.read();
    const entries = (await editor.loadForm("prestations",id)).objet.photos;
    await vault.close();
    return {count:next.operations.length, captions:entries.map(x=>x.champs.designation),
      refs:next.operations.filter(o=>o.media).map(o=>o.media.ref)};
  }, {...setup,image});
  expect(pending.count).toBe(5);
  expect(pending.captions).toEqual(["Vue 1","Vue 2"]);
  expect(new Set(pending.refs).size).toBe(2);
  await context.setOffline(false);
  await page.waitForFunction(() => Boolean(window.GemapiEditing?.context()), null, {timeout:45000});
  const result = await page.evaluate(async ({code,id}) => {
    const vault = await FieldVault.open(code);
    const api = GemapiEditing, ops = FieldOperations;
    await ops.synchronize(vault);
    const before = await vault.read();
    const editor = ops.adapter(vault, () => before);
    const parent = (await editor.loadForm("prestations",id)).objet;
    await editor.saveBundle("prestations",parent,{}, {},[
      {row:{original:parent.photos[0]},remove:true},
      {row:{original:parent.photos[1]},fields:{ordre:1,commentaire:"Sur site"}},
    ]);
    const cut = {...api, async send(url,options) {
      const response = await api.send(url,options);
      if (options?.method === "DELETE") throw new Error("Perte de la confirmation du retrait");
      return response;
    }};
    let lost = false;
    try { await ops.synchronize(vault,cut); } catch { lost = true; }
    await ops.synchronize(vault);
    const after = await vault.read();
    const photos = (await api.loadForm("prestations",id)).objet.photos;
    const retained = await vault.file(after.operations.find(o=>o.media).media);
    await vault.close();
    return {lost, statuses:after.operations.map(o=>o.status), retained:retained.size,
      photos:photos.map(row=>[row.champs.ordre,row.champs.commentaire,row.reference_fichier])};
  },setup);
  expect(result.lost).toBe(true);
  expect(result.statuses).toEqual(Array(7).fill("confirmee"));
  expect(result.photos).toEqual([[1,"Sur site",true]]);
  expect(result.retained).toBe(fs.statSync("demo/photos/photo_1x1.jpg").size);
});

test("Transfert hors ligne depuis la fiche préparée et reprise sous la même identité", async ({page,context}) => {
  await login(page,"gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  const {code,old} = await page.evaluate(async () => {
    const api = GemapiEditing;
    const {items} = await api.send("/api/consultation/recherche?famille=parties_physiques&q=&limite=1");
    const pack = await api.send("/api/terrain/preparation/parties_physiques/"+items[0].id);
    const code = FieldVault.newCode();
    const vault = await FieldVault.open(code,FieldOperations.initial(pack.identite));
    await vault.update(data => FieldOperations.install(data,pack));
    await vault.close();
    return {code,old:pack.objet};
  });
  const parents = ["digue_id","ah_ouvrage_id","ah_section_id"];
  const original = parents.find(key => old.champs[key]);
  const next = parents.find(key => key !== original);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await dossier(page);
  await unlock(page,code);
  await page.locator("#field-records button").first().click();
  await page.locator("#field-records").getByRole("button",{name:"Transférer"}).click();
  const dialog = page.locator(".heritage-transfer");
  await expect(dialog.locator("[name=family]")).toHaveValue(original);
  await dialog.locator("[name=family]").selectOption(next);
  const choice = dialog.locator("[name="+next+"]");
  await choice.focus();
  await expect(choice.locator("option").nth(1)).toBeAttached();
  await choice.selectOption({index:1});
  const proposed = await choice.inputValue();
  await dialog.locator("[data-confirm]").click();
  await expect(page.locator("[data-count=pending]")).toHaveText("1");
  await page.locator("#field-lock").click();
  await context.setOffline(false);
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({timeout:45000});
  await unlock(page,code);
  const read = () => page.evaluate(async id => (await GemapiEditing.loadForm("parties_physiques",id)).objet,old.id);
  expect((await read()).revision).toBe(old.revision);
  await page.locator("[data-synchronize-now]").click();
  await expect(page.locator("[data-count=synced]")).toHaveText("1",{timeout:20000});
  const saved = await read();
  expect(saved.champs[original]).toBeNull();
  expect(saved.champs[next]).toBe(proposed);
  expect(saved.champs.geometry).toEqual(old.champs.geometry);
  await page.evaluate(({saved,original,next,old}) => GemapiEditing.mutation("parties_physiques",saved,{
    [original]:old.champs[original],[next]:null,
  }),{saved,original,next,old});
});
