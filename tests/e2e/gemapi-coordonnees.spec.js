// Port de form-localisation, troncon-form et reader-spatial-detail (Digues ebd35689).
const { test, expect } = require("@playwright/test");
const { enterSession } = require("./fixtures/session-login");
const { closeTestSession } = require("./fixtures/close-test-session");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL/PostGIS de qualification requis.");
test.afterEach(closeTestSession);
const form = (page) => page.locator("#terrain-edition");
const mode = (page, name) => form(page).locator('input[type=radio][value="' + name + '"]');
const input = (page, name) => form(page).locator('[name="coordinate_' + name + '"]');
const confirm = (page) => form(page).getByRole("button", { name: "Confirmer les coordonnées" });
async function login(page, role = "gestion") {
  await page.goto("/");
  await enterSession(page, role);
  if (role === "gestion") await expect(page.locator("#toggle-create-menu")).toBeEnabled({ timeout: 45000 });
}
async function create(page, shape) {
  let parent;
  // La découverte des couches de Carte peut détenir brièvement la connexion
  // individuelle. Attendre la lecture du rattachement avant l'unique mutation.
  await expect
    .poll(
      async () => {
        parent = await page.evaluate(async () => {
          try {
            return (await GemapiEditing.send("/api/edition/desordres/options/ouvrage_particulier_id"))
              .items[0].id;
          } catch (error) {
            if (error.status !== 503) throw error;
            return null;
          }
        });
        return parent;
      },
      { timeout: 30000 },
    )
    .toBeTruthy();
  return page.evaluate(
    ({ parent, geometry }) =>
      GemapiEditing.mutation(
        "desordres",
        null,
        { designation: "Qualification coordonnées", ouvrage_particulier_id: parent, geometry },
        { creation_id: crypto.randomUUID() },
      ),
    { parent, geometry: shape },
  );
}
async function open(page, key, id, edit = false) {
  await page.goto("/carte?entity=" + key + "&id=" + id);
  await expect(page.locator("#map-read-detail")).toBeVisible({ timeout: 45000 });
  if (edit)
    await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
}
function writes(page, id) {
  const requests = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith("/" + id)) requests.push(r);
  });
  return requests;
}
async function save(page, id) {
  const finished = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/" + id));
  await form(page).getByRole("button", { name: "Enregistrer", exact: true }).click();
  const response = await finished;
  expect(response.status()).toBe(200);
  return response.json();
}
test("Point X/Y du schéma, confirmation identique sans réécriture, longitude zéro", async ({ page }) => {
  await login(page);
  const srid = Number(process.env.GEMAPI_TEST_COORDINATE_SRID || 2154);
  const control =
    srid === 3950
      ? { lonlat: [3, 50], xy: [1700000, 9200000] }
      : require("../fixtures/metropolitan-crs-controls.json").controls.find((c) => c.srid === srid);
  const rec = await create(page, { type: "Point", coordinates: control.lonlat });
  await open(page, "desordres", rec.id, true);
  const requests = writes(page, rec.id);
  await mode(page, "xy").check();
  await expect(
    form(page)
      .getByText("X (EPSG:" + srid + ")", { exact: true })
      .first(),
  ).toBeVisible();
  expect(Number(await input(page, "start_1").inputValue())).toBeCloseTo(control.xy[0], 3);
  expect(Number(await input(page, "start_2").inputValue())).toBeCloseTo(control.xy[1], 3);
  const x = await input(page, "start_1").inputValue();
  await input(page, "start_1").fill("1700010");
  await input(page, "start_1").fill(x);
  await confirm(page).click();
  await form(page).locator("[name=designation]").fill("Attribut uniquement");
  expect(requests).toHaveLength(0);
  expect((await save(page, rec.id)).champs.geometry).toEqual(rec.champs.geometry);
  expect(requests[0].postDataJSON().champs).not.toHaveProperty("geometry");
  await open(page, "desordres", rec.id, true);
  await mode(page, "lonlat").check();
  await input(page, "start_1").fill("0");
  await confirm(page).click();
  expect(requests).toHaveLength(1);
  expect((await save(page, rec.id)).champs.geometry.coordinates[0]).toBeCloseTo(0, 10);
});
test("Ligne numérique : saisie suspendue, refus incomplet, annulation et conservation des sommets", async ({
  page,
  context,
}) => {
  await login(page);
  const rec = await create(page, {
    type: "LineString",
    coordinates: [
      [2, 48],
      [2.5, 48.5],
      [3, 49],
      [3.5, 49.5],
    ],
  });
  await open(page, "desordres", rec.id, true);
  const requests = writes(page, rec.id);
  await mode(page, "lonlat").check();
  await input(page, "end_2").fill("");
  await form(page).getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(form(page)).toContainText("Confirmez ou annulez");
  await confirm(page).click();
  await expect(form(page)).toContainText("Renseignez les deux coordonnées");
  await input(page, "start_1").fill("1.123456789012");
  await context.setOffline(true);
  await expect(form(page)).toHaveCount(0);
  await context.setOffline(false);
  await expect(input(page, "start_1")).toHaveValue("1.123456789012", { timeout: 45000 });
  await expect(input(page, "end_2")).toHaveValue("");
  await form(page).getByRole("button", { name: "Annuler la saisie" }).click();
  expect(Number(await input(page, "start_1").inputValue())).toBeCloseTo(2, 10);
  await input(page, "end_2").fill("49.75");
  await confirm(page).click();
  expect(requests).toHaveLength(0);
  const saved = await save(page, rec.id);
  const proposed = requests[0].postDataJSON().champs.geometry;
  expect(proposed.coordinates.slice(0, -1)).toEqual(rec.champs.geometry.coordinates.slice(0, -1));
  expect(saved.champs.geometry.coordinates.at(-1)[1]).toBeCloseTo(49.75, 10);
});
for (const role of ["lecteur", "prestataire", "gestion"])
  test("Fiche Carte et Base, coordonnées communes · " + role, async ({ page, context, baseURL }) => {
    await login(page);
    const rec = await create(page, { type: "Point", coordinates: [3, 50] });
    if (role !== "gestion") {
      await closeTestSession({ context, baseURL });
      await login(page, role);
    }
    const mutations = writes(page, rec.id);
    let first;
    for (const host of ["carte", "base"]) {
      await page.goto("/" + host + "?entity=desordres&id=" + rec.id);
      const panel = page.locator("[data-spatial-read]").first();
      await panel.locator("summary").click({ timeout: 45000 });
      await expect(panel).toContainText("Géométrie propre");
      await expect(panel).toContainText("Position — longitude (EPSG:4326)");
      await expect(panel).toContainText("Position — latitude (EPSG:4326)");
      await expect(panel).toContainText("X : 700000.000 · Y : 6989055.007 (EPSG:2154)");
      const coordinate = (label) =>
        panel.locator("dt").filter({ hasText: label }).locator("+ dd").textContent();
      expect(Number(await coordinate("latitude (EPSG:4326)"))).toBeCloseTo(50, 10);
      expect(Number(await coordinate("longitude (EPSG:4326)"))).toBeCloseTo(3, 10);
      const text = await panel.innerText();
      if (first) expect(text).toBe(first);
      else first = text;
      if (role === "lecteur")
        await expect(page.getByRole("button", { name: "Modifier", exact: true })).toHaveCount(0);
    }
    expect(mutations).toHaveLength(0);
  });
test("Tronçon en PWA : liste de sommets 2D et consultation de l’axe indépendant", async ({ page }) => {
  await page.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = (q) =>
      q === "(display-mode: standalone)"
        ? { matches: true, addEventListener() {}, removeEventListener() {} }
        : media(q);
  });
  await login(page);
  const id = await page.evaluate(
    async () => (await GemapiEditing.send("/api/edition/desordres/options/troncon_id")).items[0].id,
  );
  await open(page, "troncons", id);
  await expect(page.getByText("Coordonnées de l’axe de repérage", { exact: true })).toBeVisible();
  await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
  await form(page).locator("[name=geometry_type]").selectOption("LineString");
  await mode(page, "vertices").check();
  const points = form(page).getByLabel("Sommets — longitude latitude, une ligne par sommet");
  await points.fill("3 50 0\n3.1 50.1 0");
  await confirm(page).click();
  await expect(form(page)).toContainText("Deux coordonnées");
  await points.fill("3 50\n3.05 50.08\n3.1 50.1");
  const requests = writes(page, id);
  await confirm(page).click();
  expect(requests).toHaveLength(0);
  await save(page, id);
  expect(requests[0].postDataJSON().champs).toEqual({
    geometry: {
      type: "LineString",
      coordinates: [
        [3, 50],
        [3.05, 50.08],
        [3.1, 50.1],
      ],
    },
  });
  const rec = await create(page, { type: "Point", coordinates: [3, 50] });
  await open(page, "desordres", rec.id, true);
  await expect(mode(page, "lonlat")).toHaveCount(0);
});
test("Lecture paginée de deux parties et d’un trou, zéro et dernière coordonnée", async ({ page }) => {
  await login(page);
  const ring = Array.from({ length: 105 }, (_, i) => [
    3 + Math.cos((i * 2 * Math.PI) / 105) * 0.1,
    50 + Math.sin((i * 2 * Math.PI) / 105) * 0.1,
  ]);
  ring.push(ring[0]);
  const hole = [
    [2.99, 50],
    [3.01, 50],
    [3, 50.01],
    [2.99, 50],
  ];
  const separate = [
    [0, 48],
    [0.01, 48],
    [0, 48.01],
    [0, 48],
  ];
  const rec = await create(page, { type: "MultiPolygon", coordinates: [[ring, hole], [separate]] });
  await open(page, "desordres", rec.id);
  const details = page.locator("[data-spatial-read]").first();
  await details.locator("summary").click();
  await expect(details).toContainText("partie.anneau.sommet");
  await expect(details.locator("dt")).toHaveCount(150);
  const next = details.getByRole("button", { name: "Sommets suivants" });
  await next.click();
  await next.click();
  await expect(details).toContainText("Sommet 1.2.1");
  await expect(details).toContainText("Sommet 2.1.4");
  await expect(next).toBeDisabled();
  await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
  await form(page).locator("[name=geometry_type]").selectOption("Point");
  await expect(mode(page, "lonlat")).toBeHidden();
  await expect(mode(page, "xy")).toBeHidden();
});
test("Dossier déverrouillé hors réseau : lecture projetée et saisie numérique dans le même coffre", async ({
  page,
  context,
}) => {
  test.slow();
  await login(page);
  const rec = await create(page, { type: "Point", coordinates: [3, 50] });
  await open(page, "desordres", rec.id);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  async function dossier() {
    await page.locator("#toggle-tools-menu").click();
    await page.getByRole("menuitem", { name: "Dossier terrain…" }).click();
  }
  async function unlock(code) {
    await page.locator("#field-code").fill(code);
    await page.locator("#field-unlock").click();
    await expect(page.locator("#field-lock")).toBeVisible({ timeout: 30000 });
  }
  await dossier();
  await page.locator("#field-enrol").click();
  await expect(page.locator("#field-code-issued")).toHaveText(/\S+/);
  const code = await page.locator("#field-code-issued").textContent();
  await unlock(code);
  await page.locator("#prepare-offline").click();
  await expect(page.locator("#offline-status")).toContainText("Fiche et choix", { timeout: 30000 });
  await context.setOffline(true);
  try {
    await page.goto("/carte");
    await dossier();
    await unlock(code);
    const list = page.locator("#field-records");
    await list.getByRole("button", { name: "Qualification coordonnées" }).click();
    const detail = list.locator("[data-spatial-read]");
    await detail.locator("summary").click();
    await expect(detail).toContainText("X : 700000.000 · Y : 6989055.007 (EPSG:2154)");
    await list.getByRole("button", { name: "Retour au dossier" }).click();
    await list.getByRole("button", { name: "Modifier", exact: true }).click();
    const local = page.locator("#terrain-local-edition");
    await local.locator("[type=radio][value=xy]").check();
    await local.locator("[name=coordinate_start_1]").fill("700012.5");
    await page.locator("#field-lock").click();
    await unlock(code);
    await list.getByRole("button", { name: /Reprendre le brouillon/ }).click();
    await expect(local.locator("[name=coordinate_start_1]")).toHaveValue("700012.5");
    await local.getByRole("button", { name: "Confirmer les coordonnées" }).click();
    await local.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.locator("[data-count=pending]")).toHaveText("1");
    await list.getByRole("button", { name: "Qualification coordonnées" }).click();
    await list.locator("[data-spatial-read] summary").click();
    await expect(list).toContainText("X : 700012.500");
  } finally {
    if (!page.isClosed()) await context.setOffline(false);
  }
});

test("Provenance du rattachement, référence périmée et géométrie absente en consultation", async ({
  page,
}) => {
  test.slow();
  await login(page);
  const located = await create(page, { type: "Point", coordinates: [3, 50] });
  const empty = await create(page, null);
  const { observation, section } = await page.evaluate(async (parent) => {
    const make = (key, champs, extra) =>
      GemapiEditing.mutation(key, null, champs, { creation_id: crypto.randomUUID(), ...extra });
    const observation = await make("observations", {
      desordre_id: parent,
      date_observation: "2026-01-01",
      designation: "Observation repérée",
    });
    const ah = await make("ah", { nom: "AH de recette" });
    const river = await make("cours_eau", {
      nom: "Ligne de recette",
      source: "Synthétique",
      direction: true,
      geom: {
        type: "MultiLineString",
        coordinates: [
          [
            [3, 50],
            [3.1, 50.1],
          ],
        ],
      },
    });
    const { signature } = await GemapiEditing.send("/api/edition/reference/" + river.id + "/apercu");
    const section = await make(
      "ah_sections",
      { ah_id: ah.id, cours_eau_id: river.id, debut_fraction: 0, fin_fraction: 1 },
      { signature },
    );
    await GemapiEditing.mutation("cours_eau", river, {
      geom: {
        type: "MultiLineString",
        coordinates: [
          [
            [3, 50],
            [3.2, 50.1],
          ],
        ],
      },
    });
    return { observation: observation.id, section: section.id };
  }, located.id);
  for (const host of ["carte", "base"]) {
    for (const [family, id, origin, value] of [
      ["observations", observation, "Géométrie du rattachement", "X : 700000.000"],
      ["ah_sections", section, "Géométrie de référence", "État de la référence · REFERENTIEL_MODIFIE"],
      ["desordres", empty.id, "Sans géométrie", "Géométrie non renseignée"],
    ]) {
      await page.goto("/" + host + "?entity=" + family + "&id=" + id);
      const detail = page.locator("[data-spatial-read]").first();
      await detail.locator("summary").click({ timeout: 45000 });
      await expect(detail).toContainText(origin);
      await expect(detail).toContainText(value);
      if (family === "desordres") await expect(detail.getByText(/EPSG:4326/)).toHaveCount(0);
    }
  }
});

test("Bornage métrique : prévisualiser, annuler, confirmer les extrémités et détecter un axe inversé", async ({
  page,
  context,
}) => {
  test.slow();
  await login(page);
  const { trunk, record } = await page.evaluate(async () => {
    const parent = (await GemapiEditing.send("/api/edition/troncons/options/digue_id")).items[0].id;
    const trunk = await GemapiEditing.mutation(
      "troncons",
      null,
      {
        type_troncon_id: "INDETERMINE",
        digue_id: parent,
        designation: "Axe métrique",
        geometry_reperage: {
          type: "LineString",
          coordinates: [
            [3, 50],
            [3.005, 50],
            [3.005, 50.01],
          ],
        },
      },
      { creation_id: crypto.randomUUID() },
    );
    const record = await GemapiEditing.mutation(
      "desordres",
      null,
      {
        designation: "Bornage de recette",
        troncon_id: trunk.id,
        geometry: {
          type: "LineString",
          coordinates: [
            [2.99, 50],
            [3.003, 50.02],
            [3.02, 50],
          ],
        },
      },
      { creation_id: crypto.randomUUID() },
    );
    return { trunk, record };
  });
  await open(page, "desordres", record.id, true);
  const requests = writes(page, record.id);
  const editor = form(page);
  const distance = (end) => editor.locator("[name=bornage_" + end + "_distance]");
  const preview = editor.getByRole("button", { name: "Prévisualiser le bornage" });
  const apply = editor.getByRole("button", { name: "Confirmer le bornage" });
  await mode(page, "bornage").check();
  await distance("start").fill("0");
  await editor.locator("[name=bornage_end_borne]").selectOption("fin");
  await distance("end").fill("0");
  await preview.click();
  await expect(editor).toContainText("Position proposée");
  await editor.getByRole("button", { name: "Annuler la saisie" }).click();
  await expect(apply).toBeDisabled();
  await distance("start").fill("12.25");
  await distance("end").fill("0");
  await context.setOffline(true);
  await expect(editor).toHaveCount(0);
  await context.setOffline(false);
  await expect(mode(page, "bornage")).toBeChecked({ timeout: 45000 });
  await expect(distance("start")).toHaveValue("12.25");
  await expect(editor.locator("[name=bornage_end_borne]")).toHaveValue("fin");
  await expect(apply).toBeDisabled();
  await preview.click();
  await apply.click();
  await expect(editor).toContainText("Bornage confirmé");
  expect(requests).toHaveLength(0);
  const saved = await save(page, record.id);
  expect(requests[0].postDataJSON().champs.geometry.coordinates[1]).toEqual(
    record.champs.geometry.coordinates[1],
  );
  expect(saved.champs.geometry.coordinates.at(-1)[1]).toBeCloseTo(50.01, 10);
  await open(page, "desordres", record.id, true);
  await editor.locator("[name=geometry_type]").selectOption("Point");
  await mode(page, "bornage").check();
  await distance("start").fill("0");
  await preview.click();
  await expect(apply).toBeEnabled();
  await page.evaluate(async (trunk) => {
    const geometry = trunk.champs.geometry_reperage;
    await GemapiEditing.mutation("troncons", trunk, {
      geometry_reperage: { ...geometry, coordinates: geometry.coordinates.toReversed() },
    });
  }, trunk);
  await apply.click();
  await expect(editor).toContainText("L’axe a changé");
  expect(requests).toHaveLength(1);
  await mode(page, "bornage").check();
  await distance("start").fill("0");
  await preview.click();
  await expect(apply).toBeEnabled();
  const endpoint = "**/troncons/" + trunk.id + "/axe?*";
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(endpoint, async route => { await hold; await route.continue(); }, {times:1});
  const calculating = page.waitForRequest(endpoint);
  try {
    await apply.click();
    await calculating;
    await expect(editor.getByRole("button", {name:"Enregistrer", exact:true})).toBeDisabled();
    expect(requests).toHaveLength(1);
  } finally {
    release();
  }
  await expect(editor).toContainText("Bornage confirmé");
  const point = await save(page, record.id);
  expect(point.champs.geometry.type).toBe("Point");
  expect(point.champs.geometry.coordinates[1]).toBeCloseTo(50.01, 10);
  await open(page, "desordres", record.id);
  const reading = page.locator("[data-spatial-read]").first();
  await reading.locator("summary").click();
  await expect(reading).toContainText("Position projetée sur l’axe du tronçon");
  await expect(reading).toContainText("écart à la position réelle 0.000 m");
});
