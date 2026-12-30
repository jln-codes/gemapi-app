// Port de form-localisation, troncon-form et reader-spatial-detail (Digues ebd35689).
const { test, expect } = require("@playwright/test");
const { enterSession } = require("./fixtures/session-login");
const { closeTestSession } = require("./fixtures/close-test-session");
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL/PostGIS de qualification requis.");
test.describe.configure({ timeout: 240_000 });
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
        { date_debut: "2024-01-01", designation: "Qualification coordonnées", ouvrage_particulier_id: parent, geometry },
        { creation_id: crypto.randomUUID() },
      ),
    { parent, geometry: shape },
  );
}
async function open(page, key, id, edit = false) {
  await page.goto("/carte?entity=" + key + "&id=" + id);
  await expect(page.locator("#map-read-detail")).toBeVisible({ timeout: 45000 });
  if (edit) {
    await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
    await expect(form(page)).toBeVisible({ timeout: 45000 });
  }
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
  for (const [axis, expected] of control.xy.entries()) {
    const value = await input(page, `start_${axis + 1}`).inputValue();
    expect(value).toMatch(/^-?\d+\.\d$/);
    expect(Math.abs(Number(value) - expected)).toBeLessThan(0.051);
  }
  const x = await input(page, "start_1").inputValue();
  await input(page, "start_1").fill("1700010");
  await input(page, "start_1").fill(x);
  await confirm(page).click();
  await mode(page, "lonlat").check();
  const longitude = await input(page, "start_1").inputValue();
  expect(longitude).toMatch(/^-?\d+\.\d{6}$/);
  await input(page, "start_1").fill("0");
  await input(page, "start_1").fill(longitude);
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
    for (const host of ["carte", "base"]) {
      await page.goto("/" + host + "?entity=desordres&id=" + rec.id);
      const panel = page.locator(host === "carte" ? "#map-read-detail" : "#data-entity-detail");
      await expect(panel).toContainText("Géométrie propre",{timeout:45000});
      const coordinates = panel.locator("[data-spatial-read] details");
      await expect(coordinates).not.toHaveAttribute("open","");
      await coordinates.locator("summary").click();
      await expect(coordinates.locator(".read-coordinates span")).toHaveText(["Position","700000 / 6989055","50,00000 / 3,00000"]);
      await expect(coordinates.getByText(/WGS 84/)).toHaveCount(1);
      if (role !== "gestion")
        await expect(panel.getByRole("button", { name: "Modifier", exact: true })).toHaveCount(0);
    }
    if (role === "gestion") {
      await open(page,"desordres",rec.id);
      await page.locator("#map-read-detail").getByRole("button",{name:"Modifier",exact:true}).click();
      await form(page).getByText("Coordonnées du dessin",{exact:true}).click();
      const coordinates = form(page).locator("[data-spatial-read]");
      await expect(coordinates).toContainText("X : 700000.0 · Y : 6989055.0 (EPSG:2154)");
      await expect(coordinates).toContainText("Position — longitude (EPSG:4326)");
      await expect(coordinates).toContainText("Position — latitude (EPSG:4326)");
      await expect(coordinates.locator("dd").first()).toHaveText("3.000000");
    }
    expect(mutations).toHaveLength(0);
  });
test("Partie physique en PWA : saisie des sommets 2D et conservation du tracé", async ({ page }) => {
  await page.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = (q) =>
      q === "(display-mode: standalone)"
        ? { matches: true, addEventListener() {}, removeEventListener() {} }
        : media(q);
  });
  await login(page);
  const id = await page.evaluate(async () => {
    const parent = (await GemapiEditing.send("/api/edition/parties_physiques/options/digue_id")).items[0].id;
    const record = await GemapiEditing.mutation("parties_physiques", null, {
      type_partie_id:"RISBERME", digue_id:parent, designation:"Essai de sommets",date_debut:"2024-01-01",
      geometry:{type:"LineString", coordinates:[[3,50],[3.1,50.1]]},
    }, {creation_id:crypto.randomUUID()});
    return record.id;
  });
  await open(page, "parties_physiques", id, true);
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
  await expect(mode(page, "lonlat")).toBeVisible();
});
test("Lecture des coordonnées sans exposer tous les sommets d’une surface multipartie", async ({ page }) => {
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
  await expect(page.locator("#map-read-detail [data-spatial-read] dt")).toHaveCount(0);
  await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
  await form(page).getByText("Coordonnées du dessin",{exact:true}).click();
  const details = form(page).locator("[data-spatial-read]");
  await expect(details).toContainText("Les sommets sont accessibles sur la carte.");
  await expect(details.getByRole("button", { name: "Sommets suivants" })).toHaveCount(0);
  await form(page).locator("[name=geometry_type]").selectOption("Point");
  await expect(mode(page, "lonlat")).toBeHidden();
  await expect(mode(page, "xy")).toBeHidden();
});
test("Carte hors réseau, lecture projetée et reprise de la saisie numérique", async ({
  page,
  context,
}) => {
  test.slow();
  await login(page);
  const rec = await create(page, { type: "Point", coordinates: [3, 50] });
  await open(page, "desordres", rec.id);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await require("./fixtures/prepare-field").prepare(page,["systemes","ah","milieux_naturels","cours_eau"]);
  await context.setOffline(true);
  try {
    await page.goto("/carte?entity=desordres&id="+rec.id);
    await expect(page.locator("#map-read-detail")).toContainText("Géométrie propre");
    await page.locator("#map-read-detail").getByRole("button", { name: "Modifier", exact: true }).click();
    const local = form(page);
    await local.getByText("Coordonnées du dessin",{exact:true}).click();
    await expect(local.locator("[data-spatial-read]")).toContainText("X : 700000.0 · Y : 6989055.0 (EPSG:2154)");
    await local.locator("[type=radio][value=xy]").check();
    await local.locator("[name=coordinate_start_1]").fill("700012.5");
    await expect(page.locator("#field-state")).toContainText("Brouillon conservé");
    await page.reload();
    await expect(local.locator("[name=coordinate_start_1]")).toHaveValue("700012.5",{timeout:45000});
    await local.getByRole("button", { name: "Confirmer les coordonnées" }).click();
    await local.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.locator("[data-count=pending]")).toHaveText("1");
    await page.locator("#map-read-detail").getByRole("button", {name:"Modifier",exact:true}).click();
    await local.getByText("Coordonnées du dessin",{exact:true}).click();
    await expect(local.locator("[data-spatial-read]")).toContainText("X : 700012.5 · Y : 6989055.0 (EPSG:2154)");
  } finally {
    if (!page.isClosed()) await context.setOffline(false);
  }
});

test("Observation rattachée, section AH indépendante et AH sans dessin en consultation", async ({
  page,
}) => {
  test.slow();
  await login(page);
  const located = await create(page, { type: "Point", coordinates: [3, 50] });
  const { observation, section, empty } = await page.evaluate(async (parent) => {
    const make = (key, champs, extra) =>
      GemapiEditing.mutation(key, null, champs, { creation_id: crypto.randomUUID(), ...extra });
    const observation = await make("observations", {
      desordre_id: parent,
      date_observation: "2026-01-01",
      designation: "Observation repérée",
    });
    const empty = await make("ah", { designation: "AH sans composant", date_debut: "2024-01-01" });
    const river = await make("cours_eau", {
      designation: "Cours descriptif", source: "Synthétique", direction: true,
      geom: {type:"MultiLineString",coordinates:[[[3,48],[3.1,48.1]]]},
    });
    const ah = await make("ah", { designation: "AH de recette", date_debut: "2024-01-01", cours_eau_id:river.id });
    const section = await make("ah_sections", {
      ah_id: ah.id, designation:"Cours AH de recette", date_debut:"2024-01-01", geom_reference: {type:"LineString",coordinates:[[3,50],[3.1,50.1]]},
    });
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
    return { observation: observation.id, section: section.id, empty: empty.id };
  }, located.id);
  for (const host of ["carte", "base"]) {
    for (const [family, id, origin] of [
      ["observations", observation, "Géométrie héritée du parent"],
      ["ah_sections", section, "Géométrie propre"],
      ["ah", empty, "Emprise non renseignée"],
    ]) {
      await page.goto("/" + host + "?entity=" + family + "&id=" + id);
      const detail = page.locator(host === "carte" ? "#map-read-detail" : "#data-entity-detail");
      await expect(detail).toContainText(origin,{timeout:45000});
      await expect(detail.locator("[data-spatial-read] dt")).toHaveCount(0);
    }
  }
});

test("Bornage métrique : prévisualiser, annuler, confirmer les extrémités et détecter un axe inversé", async ({
  page,
  context,
}) => {
  test.slow();
  await login(page);
  const { digue, record } = await page.evaluate(async () => {
    const parent = (await GemapiEditing.send("/api/edition/digues/options/systeme_endiguement_id")).items[0].id;
    const digue = await GemapiEditing.mutation(
      "digues", null, {
        systeme_endiguement_id: parent, designation: "Tracé métrique de recette", date_debut:"2024-01-01",
        geom: {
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
        designation: "Bornage de recette", date_debut:"2024-01-01",
        digue_id: digue.id,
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
    return { digue, record };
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
  await page.evaluate(async (digue) => {
    const geometry = digue.champs.geom;
    await GemapiEditing.mutation("digues", digue, {
      geom: { ...geometry, coordinates: geometry.coordinates.toReversed() },
    });
  }, digue);
  await apply.click();
  await expect(editor).toContainText("L’axe a changé");
  expect(requests).toHaveLength(1);
  await mode(page, "bornage").check();
  await distance("start").fill("0");
  await preview.click();
  await expect(apply).toBeEnabled();
  const endpoint = "**/digues/" + digue.id + "/axe?*";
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
  const reading = page.locator(".read-location-metrics").first();
  await expect(reading).toContainText("Position projetée sur le tracé de la digue");
  await expect(reading).toContainText("écart 0\u00a0m");
});
