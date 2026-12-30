const {openRelationPicker} = require("./fixtures/relation-picker");
// Port de editor-map-interaction, pwa-map-candidate et gps-geometry-consumers
// de Digues ebd35689. Carte réelle, API et PostgreSQL jetables, GNSS synthétique.
const { test, expect } = require("@playwright/test");
const { enterSession } = require("./fixtures/session-login");
const { closeTestSession } = require("./fixtures/close-test-session");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "Recette PostgreSQL jetable requise.");
test.use({ serviceWorkers: "block" });
test.afterEach(closeTestSession);

async function loginWithGps(page, standalone) {
  await page.setViewportSize(standalone ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  await page.addInitScript((installed) => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      query === "(display-mode: standalone)"
        ? { matches: installed, addEventListener() {}, removeEventListener() {} }
        : media(query);
    window.fixes = [];
    window.watches = [];
    window.fixErrors = [];
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition(success, failure) {
          window.fixes.push(success);
          window.fixErrors.push(failure);
        },
        watchPosition(success) {
          window.watches.push(success);
          return window.watches.length;
        },
        clearWatch() {},
      },
    });
  }, standalone);
  await page.goto("/");
  try {
    await enterSession(page, "gestion");
    await expect(page.locator("#toggle-create-menu")).toBeEnabled({ timeout: 45000 });
  } finally {
    if (process.env.GEMAPI_TIMING_CARTE) {
      const state = await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        const resources = performance.getEntriesByType("resource")
          .filter(entry => new URL(entry.name).origin === location.origin)
          .map(entry => ({path: new URL(entry.name).pathname, begin: Math.round(entry.startTime),
            duration: Math.round(entry.duration), transfer: entry.transferSize, status:entry.responseStatus}));
        return {document: document.readyState, session: document.querySelector("#session-account")?.dataset.state,
          create: !document.querySelector("#toggle-create-menu")?.disabled, domInteractive: nav.domInteractive,
          domContentLoaded: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, duration: performance.now(),
          static:resources.filter(row => row.path.startsWith("/static/")).sort((a,b) => b.duration-a.duration).slice(0,10),
          api:resources.filter(row => row.path.startsWith("/api/")).slice(0,30)};
      });
      console.log("TEMPS_CARTE", JSON.stringify(state));
    }
  }
}

async function start(page, standalone, shape = null) {
  await loginWithGps(page, standalone);
  const parent = await page.evaluate(
    async () =>
      (await GemapiEditing.send("/api/edition/desordres/options/ouvrage_particulier_id")).items[0].id,
  );
  let baseline;
  if (shape) {
    const stored = await page.evaluate(
      async ({ parent, shape }) =>
        GemapiEditing.mutation(
          "desordres",
          null,
          { date_debut: "2024-01-01", designation: "Témoin géométrique", ouvrage_particulier_id: parent, geometry: shape },
          { creation_id: crypto.randomUUID() },
        ),
      { parent, shape },
    );
    baseline = stored.champs.geometry;
    await page.goto("/carte?entity=desordres&id=" + stored.id);
    await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
  } else {
    await page.locator("#toggle-create-menu").click();
    await page.locator("details:has([data-create-type=desordres]) > summary").click();
    await page.locator("[data-create-type=desordres]").click();
  }
  const form = page.locator("#terrain-edition");
  await form.locator("[name=designation]").fill("Attribut conservé");
  if (!shape) {
    await form.locator('[name="date_debut"]').fill("2024-01-01");
    await form.getByLabel("Famille patrimoniale").selectOption("ouvrage_particulier_id");
    const select = form.locator("[name=ouvrage_particulier_id]");
    await openRelationPicker(select);
    await select.selectOption(parent);
  }
  const writes = [];
  page.on("request", (r) => {
    if (
      ["POST", "PUT", "DELETE", "PATCH"].includes(r.method()) &&
      new URL(r.url()).pathname.startsWith("/api/desordres")
    )
      writes.push(r);
  });
  async function save() {
    expect(writes).toHaveLength(0);
    await expect(form.locator("[name=designation]")).toHaveValue("Attribut conservé");
    await expect(form.locator("[name=ouvrage_particulier_id]")).toHaveValue(parent);
    const saved = page.waitForResponse(
      (r) =>
        ["POST", "PUT"].includes(r.request().method()) &&
        new URL(r.url()).pathname.startsWith("/api/desordres"),
    );
    await form.getByRole("button", { name: "Enregistrer", exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(shape ? 200 : 201);
    expect(writes).toHaveLength(1);
    const record = await response.json();
    const reread = await page.evaluate(
      async (id) => (await GemapiEditing.loadForm("desordres", id)).objet,
      record.id,
    );
    expect(reread.champs.geometry).toEqual(record.champs.geometry);
    expect(reread.champs.ouvrage_particulier_id).toBe(parent);
    return reread.champs.geometry;
  }
  return {
    form,
    baseline,
    type: form.locator("[name=geometry_type]"),
    draw: form.locator("[data-role=draw]"),
    point: form.getByRole("button", { name: "Utiliser ma position" }),
    writes,
    save,
  };
}
const finish = (page) => page.locator("#finish-editor-map-interaction");
const cancel = (page) => page.locator("#cancel-editor-map-interaction");
async function sample(page, method, index, lng, accuracy = 5) {
  await page.waitForFunction(([m, i]) => window[m].length > i, [method, index]);
  await page.evaluate(
    ([method, index, lng, accuracy]) => {
      // Une marche de quelques dizaines de mètres en cinq secondes.
      const delta = Math.round((lng - 2.6) * 100);
      const tracking = method === "watches";
      window[method][index]({
        coords: {
          longitude: tracking ? 2.6 + delta * 0.0003 : lng,
          latitude: 48.2 + (tracking && delta === 3 ? 0.0003 : 0),
          accuracy,
        },
        timestamp: Date.now() - 30000 + delta * 5000,
      });
    },
    [method, index, lng, accuracy],
  );
}

test("Candidat Point : visibilité par type, précision, réessai, annulation et retour tardif", async ({
  page,
}) => {
  // Une lecture distante de la première observation ne doit pas exposer un
  // formulaire parent dont les sélecteurs ne sont pas encore raccordés.
  await page.route("**/api/edition/observations/formulaire", async route => {
    await new Promise(resolve=>setTimeout(resolve,300));
    await route.continue();
  });
  const { type, point, save } = await start(page, true);
  for (const kind of ["LineString", "Polygon", "Point", "Polygon", "Point"]) {
    await type.selectOption(kind);
    if (kind === "Point") await expect(point).toBeVisible();
    else await expect(point).toBeHidden();
  }
  await point.click();
  const panel = page.locator("#gps-position-candidate");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Annuler" }).click();
  await type.selectOption("LineString");
  await sample(page, "fixes", 0, 2.6);
  await expect(type).toHaveValue("LineString");
  await type.selectOption("Point");
  await point.click();
  await sample(page, "fixes", 1, 2.6, 500);
  await expect(panel).toContainText(/précision insuffisante/i);
  await panel.getByRole("button", { name: "Réessayer" }).click();
  await sample(page, "fixes", 2, 2.61, 6);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator("#gps-candidate-accept")).toBeFocused();
  await expect(panel).toContainText(/6\s*m/);
  await expect(page.locator(".leaflet-map-candidate-pane .map-candidate-marker")).toHaveCount(1);
  await page.locator("#gps-candidate-accept").click();
  await expect(finish(page)).toBeFocused();
  await finish(page).click();
  const g = await save();
  expect(g.type).toBe("Point");
  expect(g.coordinates[0]).toBeCloseTo(2.61, 8);
});

for (const kind of ["Point", "LineString", "Polygon"])
  test("Dessin desktop partagé · " + kind, async ({ page }) => {
    const { form, type, draw, save, point } = await start(page, false);
    await type.selectOption(kind);
    await expect(point).toBeHidden();
    await draw.click();
    await expect(form).toBeVisible();
    await expect(page.locator("#editor-panel")).toHaveJSProperty("inert", true);
    expect(await page.locator("#map").evaluate(el=>getComputedStyle(el).cursor)).toContain("16 16");
    const clicks = [
      [150, 180],
      [240, 185],
      [200, 260],
    ].slice(0, { Point: 1, LineString: 2, Polygon: 3 }[kind]);
    for (const [x, y] of clicks) await page.locator("#map").click({ position: { x, y } });
    await finish(page).click();
    await expect(draw).toBeFocused();
    expect(await page.locator("#map").evaluate(el=>getComputedStyle(el).cursor)).toBe("grab");
    const g = await save();
    expect(g.type).toBe(kind);
    if (kind === "LineString") expect(g.coordinates).toHaveLength(2);
    if (kind === "Polygon") {
      expect(g.coordinates[0]).toHaveLength(4);
      expect(g.coordinates[0][3]).toEqual(g.coordinates[0][0]);
    }
  });

for (const kind of ["LineString", "Polygon"])
  test("Dessin annulé et remplacement par tracking · " + kind, async ({ page }, info) => {
    const { form, type, draw, writes, save } = await start(page, true, {
      type: "Point",
      coordinates: [2.6, 48.2],
    });
    page.on("dialog", (d) => d.accept());
    await expect(form.getByText("Effacer la géométrie propre", { exact: true })).toBeVisible();
    await type.selectOption(kind);
    await draw.click();
    await expect(page.locator("#editor-panel")).toBeHidden();
    await cancel(page).click();
    const gps = page.locator(".gps-geometry-tracking[data-gps-owner=desordres]");
    await expect(form.locator("[data-gps=start]")).toBeEnabled();
    await form.locator("[data-gps=start]").click();
    await expect(page.locator("#editor-panel")).toBeHidden();
    await expect(page.locator("#map")).toHaveJSProperty("inert", false);
    await expect(page.locator(".app-header")).toHaveJSProperty("inert", true);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(form).toBeVisible();
    await expect(page.locator("#editor-panel")).toHaveJSProperty("inert", true);
    const gpsBounds = await gps.boundingBox();
    const editorBounds = await page.locator("#editor-panel").boundingBox();
    expect(gpsBounds.x+gpsBounds.width).toBeLessThanOrEqual(editorBounds.x);
    await page.locator("#map").click({ position: { x: 120, y: 110 } });
    await draw.evaluate((button) => button.click());
    await expect(page.locator("#editor-map-interaction")).toBeHidden();
    await form.locator("form").evaluate((f) => f.requestSubmit());
    expect(writes).toHaveLength(0);
    await sample(page, "watches", 0, 2.6);
    await sample(page, "watches", 0, 2.61);
    if (kind === "Polygon") await sample(page, "watches", 0, 2.63);
    expect(await page.evaluate(() => window.watches.length)).toBe(1);
    if (process.env.GEMAPI_BROWSER_RESULTS && kind === "LineString")
      await page.screenshot({path:info.outputPath("tracking-gps-actif-paysage.png")});
    await gps.locator("[data-gps=pause]").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await gps.locator("[data-gps=finish]").click();
    await gps.locator("[data-gps=confirm]").click();
    await expect(form).toBeVisible();
    // Annuler un deuxième relevé doit rendre le premier, entièrement validé.
    await form.locator("[data-gps=start]").click();
    await gps.locator("[data-gps=cancel]").click();
    const g = await save();
    expect(g.type).toBe(kind);
    const coords = kind === "Polygon" ? g.coordinates[0] : g.coordinates;
    expect(coords).toHaveLength(kind === "Polygon" ? 4 : 2);
    expect(coords[1][0]).toBeCloseTo(2.6003, 8);
  });

test("Ajustement conservé quand un redessin est annulé", async ({ page }) => {
  const { form, draw, save } = await start(page, false, { type: "Point", coordinates: [2.6, 48.2] });
  await form.getByText("Déplacer", { exact: true }).click();
  const marker = page.locator(".leaflet-marker-draggable").last();
  expect(await marker.evaluate(el=>getComputedStyle(el).cursor)).toBe("move");
  const rect = await marker.boundingBox();
  expect(rect).toBeTruthy();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 30, rect.y + rect.height / 2, { steps: 5 });
  await page.mouse.up();
  await finish(page).click();
  page.once("dialog", (d) => d.accept());
  await draw.click();
  await cancel(page).click();
  const g = await save();
  expect(g.type).toBe("Point");
  expect(Math.abs(g.coordinates[0] - 2.6)).toBeGreaterThan(0.000001);
});

test.describe("Dessin tactile en PWA", () => {
  test.use({ hasTouch: true });
  for (const kind of ["Point", "LineString", "Polygon"])
    test(kind + " et rotation", async ({ page }) => {
      const { type, draw, save } = await start(page, true);
      await type.selectOption(kind);
      await draw.click();
      await expect(page.locator("#editor-panel")).toBeHidden();
      const map = page.locator("#map");
      const count = page.locator("#editor-map-interaction-status");
      await map.tap({ position: { x: 90, y: 170 } });
      await expect(count).toContainText("1 sommet");
      await page.setViewportSize({ width: 844, height: 390 });
      if (kind !== "Point") {
        await expect(page.locator("#editor-panel")).toHaveJSProperty("inert", true);
        await expect.poll(() => map.evaluate(el => el.clientWidth)).toBeGreaterThan(390);
        const layerAtNextVertex = await map.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return !!document.elementFromPoint(rect.left + 170, rect.top + 175)?.closest(".leaflet-interactive");
        });
        expect(layerAtNextVertex).toBe(false);
        await map.tap({ position: { x: 170, y: 175 } });
        await expect(count).toContainText("2 sommet");
        if (kind === "Polygon") {
          await map.tap({ position: { x: 140, y: 225 } });
          await expect(count).toContainText("3 sommet");
        }
      }
      await finish(page).click();
      await expect(draw).toBeFocused();
      const g = await save();
      expect(g.type).toBe(kind);
      if (kind === "LineString") expect(g.coordinates).toHaveLength(2);
      if (kind === "Polygon") expect(g.coordinates[0]).toHaveLength(4);
    });
});

test("Refus GPS puis candidat accepté et annulé, géométrie précédente conservée", async ({ page }) => {
  const shape = { type: "Point", coordinates: [2.6, 48.2] };
  const { point, save, baseline, writes } = await start(page, true, shape);
  await point.click();
  await page.waitForFunction(() => window.fixErrors.length === 1);
  await page.evaluate(() => window.fixErrors[0]({ code: 1 }));
  await expect(page.locator("#gps-candidate-status")).toContainText("refusé");
  await page.locator("#gps-candidate-retry").click();
  await sample(page, "fixes", 1, 2.61);
  await page.locator("#gps-candidate-accept").click();
  await cancel(page).click();
  expect(await save()).toEqual(baseline);
  expect(writes[0].postDataJSON().champs).not.toHaveProperty("geometry");
});

test("Session interrompue en plein dessin, reprise des sommets et des attributs", async ({
  page,
  context,
}) => {
  const { type, draw, save } = await start(page, true);
  await type.selectOption("LineString");
  await draw.click();
  await page.locator("#map").click({ position: { x: 120, y: 200 } });
  await context.setOffline(true);
  await expect(page.locator("#terrain-edition")).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.locator("#editor-map-interaction")).toBeVisible({ timeout: 30000 });
  await expect(finish(page)).toBeHidden();
  await page.locator("#map").click({ position: { x: 190, y: 210 } });
  await finish(page).click();
  const g = await save();
  expect(g.type).toBe("LineString");
  expect(g.coordinates).toHaveLength(2);
});

for (const [family, kind] of [
  ["ah_ouvrage", "LineString"],
  ["ah_stockage", "Polygon"],
  ["prestations", "LineString"],
  ["parties_physiques", "LineString"],
  ["structures_constitutives", "Polygon"],
  ["digues", "LineString"],
])
  test("Contrat métier après tracking · " + family, async ({ page }) => {
    await loginWithGps(page, true);
    const fixture = await page.evaluate(async (family) => {
      const firstOption = async (owner, field) =>
        (await GemapiEditing.send("/api/edition/" + owner + "/options/" + field)).items[0].id;
      let id;
      if (family === "prestations") {
        const fields = {
          designation: "Prestation GPS sur site",
          date_debut: "2026-01-21",
          date_fin: "2026-01-22",
          geom: { type: "MultiPoint", coordinates: [[2.6, 48.2]] },
        };
        for (const field of [
          "milieu_naturel_id",
          "type_prestation_id",
          "statut_id",
          "prestataire_id",
          "technicien_id",
        ])
          fields[field] = await firstOption(family, field);
        id = (await GemapiEditing.mutation(family, null, fields, { creation_id: crypto.randomUUID() })).id;
      } else if (family === "digues") {
        id = (await GemapiEditing.mutation("digues",null,{
          systeme_endiguement_id:await firstOption("digues","systeme_endiguement_id"), designation:"Digue GPS",date_debut:"2024-01-01",
          geom:{type:"LineString",coordinates:[[2,48],[2.1,48.1]]},
        },{creation_id:crypto.randomUUID()})).id;
      } else {
        const link = {parties_physiques:"partie_physique_id",structures_constitutives:"structure_id"};
        id = await firstOption("desordres", link[family] || family + "_id");
      }
      const original = (await GemapiEditing.loadForm(family, id)).objet;
      return { id, original: original.champs, path: GemapiEditing.capabilities.get(family).path + "/" + id };
    }, family);
    await page.goto("/carte?entity=" + family + "&id=" + fixture.id);
    await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
    const form = page.locator("#terrain-edition");
    const writes = [];
    page.on("request", (r) => {
      if (r.method() === "PUT" && new URL(r.url()).pathname === fixture.path) writes.push(r);
    });
    const type = form.locator("[name=geometry_type]");
    if (["ah_ouvrage", "ah_stockage", "digues"].includes(family)) {
      await expect(type).toBeHidden();
      await expect(type.locator("option")).toHaveCount(1);
      await expect(form.locator(".entity-form__geometry-fixed-type")).toHaveCount(0);
    } else {
      await type.selectOption(kind);
    }
    await expect(type).toHaveValue(kind);
    await expect(form.getByRole("button", { name: "Utiliser ma position" })).toBeHidden();
    const gps = page.locator(".gps-geometry-tracking[data-gps-owner=" + family + "]");
    await form.locator("[data-gps=start]").click();
    await sample(page, "watches", 0, 2.6);
    await sample(page, "watches", 0, 2.61);
    if (kind === "Polygon") await sample(page, "watches", 0, 2.63);
    await gps.locator("[data-gps=finish]").click();
    await gps.locator("[data-gps=confirm]").click();
    expect(writes).toHaveLength(0);
    const response = page.waitForResponse(
      (r) => r.request().method() === "PUT" && new URL(r.url()).pathname === fixture.path,
    );
    await form.getByRole("button", { name: "Enregistrer", exact: true }).click();
    expect((await response).status()).toBe(200);
    expect(writes).toHaveLength(1);
    const stored = await page.evaluate(
      async ({ family, id }) => (await GemapiEditing.loadForm(family, id)).objet.champs,
      { family, id: fixture.id },
    );
    const field = ["parties_physiques","structures_constitutives"].includes(family) ? "geometry" : "geom";
    const shape = stored[field];
    expect(shape.type).toBe(kind);
    const coords = kind === "Polygon" ? shape.coordinates[0] : shape.coordinates;
    expect(coords).toHaveLength(kind === "Polygon" ? 4 : 2);
    expect(coords[1][0]).toBeCloseTo(2.6003, 8);
    expect(Object.keys(writes[0].postDataJSON().champs)).toEqual([field]);
    for (const parent of ["milieu_naturel_id", "ah_id", "digue_id"])
      if (fixture.original[parent]) expect(stored[parent]).toBe(fixture.original[parent]);
  });

test("Remplacement ponctuel annulé après placement : toutes les parties du Multi sont conservées", async ({
  page,
}) => {
  const shape = {
    type: "MultiPolygon",
    coordinates: [
      [
        [
          [2.6, 48.2],
          [2.603, 48.2],
          [2.603, 48.203],
          [2.6, 48.203],
          [2.6, 48.2],
        ],
        [
          [2.601, 48.201],
          [2.601, 48.202],
          [2.602, 48.202],
          [2.602, 48.201],
          [2.601, 48.201],
        ],
      ],
      [
        [
          [2.605, 48.2],
          [2.606, 48.2],
          [2.606, 48.201],
          [2.605, 48.2],
        ],
      ],
    ],
  };
  const { form, type, draw, save, writes, baseline } = await start(page, false, shape);
  await expect(type).toHaveValue("Polygon");
  await form.getByRole("button", { name: "Ajuster les sommets" }).click();
  await finish(page).click();
  await type.selectOption("Point");
  page.once("dialog", (dialog) => dialog.accept());
  await draw.click();
  await page.locator("#map").click({ position: { x: 130, y: 190 } });
  await expect(finish(page)).toBeVisible();
  await cancel(page).click();
  const g = await save();
  const payload = writes[0].postDataJSON().champs.geometry;
  expect(payload).toBeUndefined();
  expect(g).toEqual(baseline);
  expect(g.type).toBe("MultiPolygon");
  expect(g.coordinates.map((polygon) => polygon.map((ring) => ring.length))).toEqual([[5, 5], [4]]);
});

test("Ajout d’une partie sur une ligne, annulation puis confirmation sous le même UUID", async ({ page }) => {
  const shape = {type:"LineString", coordinates:[[2.6,48.2],[2.6003,48.2],[2.601,48.2]]};
  const {form,baseline,writes,save} = await start(page,false,shape);
  const append = form.getByRole("button",{name:"Ajouter une partie"});
  const map = page.locator("#map");
  await append.click();
  await map.click({position:{x:120,y:190}});
  await cancel(page).click();
  await expect(append).toBeEnabled();
  await append.click();
  await map.click({position:{x:160,y:175}});
  await map.click({position:{x:235,y:225}});
  await finish(page).click();
  expect(writes).toHaveLength(0);
  const reread = await save();
  const proposed = writes[0].postDataJSON().champs.geometry;
  expect(proposed.type).toBe("MultiLineString");
  expect(proposed.coordinates).toHaveLength(2);
  expect(proposed.coordinates[0]).toEqual(baseline.coordinates);
  expect(proposed.coordinates[1]).toHaveLength(2);
  expect(reread.type).toBe("MultiLineString");
  expect(reread.coordinates.map(part => part.length)).toEqual([3,2]);
});
