const { existsSync } = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { enterSession } = require("./fixtures/session-login");
const { closeTestSession } = require("./fixtures/close-test-session");
const { servePublicBasemaps } = require("./fixtures/public-basemaps");
const { openRelationPicker } = require("./fixtures/relation-picker");

const referenceDir = path.resolve(process.env.GEMAPI_UI_VISUAL_REFERENCE_DIR ||
  path.join(__dirname, "visual-references", "forms"));
const approved = existsSync(referenceDir);
const mapRead = "#map-read-detail";
const mapEdit = "#terrain-edition";
const baseRead = "#data-entity-detail";
const screenshotOptions = { animations: "disabled", caret: "hide", scale: "css" };

test.use({ locale: "fr-FR", timezoneId: "Europe/Paris", deviceScaleFactor: 1,
  geolocation: { longitude: 4.65, latitude: 45.63 }, permissions: ["geolocation"],
  serviceWorkers: "block", reducedMotion: "reduce" });
test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL 911 jetable requis.");
test.beforeAll(({}, info) => {
  if (approved && info.config.updateSnapshots !== "none") {
    throw new Error("Utiliser --update-snapshots=none pour préserver les références graphiques.");
  }
});
test.afterEach(closeTestSession);

async function setup({ page, context, baseURL }, terrain) {
  if (terrain) await page.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)"
      ? { matches: true, addEventListener() {}, removeEventListener() {} } : match(query);
  });
  await servePublicBasemaps(page, context, baseURL);
  await page.goto("/");
  await enterSession(page, "gestion");
  await expect(page.locator("#toggle-create-menu")).toBeEnabled({ timeout: 45000 });
}

async function objectId(page, family, withGeometry) {
  return page.evaluate(async ({ family, withGeometry }) => {
    const { items } = await GemapiEditing.send(`/api/consultation/recherche?famille=${family}&limite=60`);
    for (const { id } of items.sort((a, b) => a.id.localeCompare(b.id))) {
      if (withGeometry == null) return id;
      const { objet } = await GemapiEditing.loadForm(family, id);
      if (Boolean(objet.champs.geom) === withGeometry) return id;
    }
    throw new Error("Témoin introuvable pour " + family);
  }, { family, withGeometry });
}

async function record(page, route, family, id) {
  await page.goto(`/${route}?entity=${family}&id=${id}`);
  const sheet = page.locator(route === "base" ? baseRead : mapRead);
  await expect(sheet.getByRole("button", { name: "Modifier", exact: true })).toBeVisible({ timeout: 30000 });
  return sheet;
}

async function layout(sheet) {
  // Contrôle la géométrie des zones, y compris au-delà du bord visible du défilement.
  const problems = await sheet.evaluate(root => {
    const rect = element => element.getBoundingClientRect();
    const visible = element => rect(element).width > 0 && rect(element).height > 0;
    const containsX = (outer, inner) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
    const issues = [];
    if (root.matches("#map-read-detail, #data-entity-detail")) {
      const grid = root.querySelector(".read-columns");
      if (!grid || !grid.querySelector(":scope > .read-main + .read-context")) issues.push("Composition de consultation absente");
      const technical = grid?.querySelector(":scope > [data-section=technical]");
      if (!technical || technical.open || technical !== grid.lastElementChild) issues.push("Informations techniques non terminales ou ouvertes");
      for (const section of root.querySelectorAll(".read-block")) {
        if (visible(section) && (!containsX(rect(root),rect(section)) || section.scrollWidth > section.clientWidth + 1))
          issues.push("Section trop large · " + section.dataset.section);
      }
      const buttons = [...root.querySelectorAll("button")].filter(visible).map(b=>b.textContent.trim());
      if (root.id === "map-read-detail" && buttons.includes("Localiser")) issues.push("Localisation redondante");
      const ops = ["Éditer un rapport", "Transférer", "Reclasser"].filter(name=>buttons.includes(name));
      if (ops.some((name,i)=>i && buttons.indexOf(name)<buttons.indexOf(ops[i-1]))) issues.push("Ordre des opérations");
      const expand = root.querySelector(".terrain-sheet__overview > button");
      if (expand && (rect(expand).height < 44 || rect(expand).width < 44 ||
          getComputedStyle(expand.firstElementChild).backgroundColor === "rgba(0, 0, 0, 0)"))
        issues.push("Commande illisible sur le fond cartographique");
      const readHead = root.querySelector(".read-heading, .base-detail__identity, .entity-form__identity");
      if (/À vérifier|Géométrie à vérifier/.test(readHead?.innerText || ""))
        issues.push("Validation métier hors des informations techniques");
      const chevron = (element, pseudo) => {
        const style = getComputedStyle(element, pseudo);
        return style.display !== "none" && style.content.includes("›");
      };
      for (const link of root.querySelectorAll(".terrain-sheet__path button + button")) {
        if (chevron(link.previousElementSibling, "::after") && chevron(link, "::before"))
          issues.push("Double séparateur du fil d’Ariane");
      }
      const path = root.querySelector(".read-heading nav");
      if (path && visible(path) && rect(path).bottom > rect(root.querySelector(".read-heading h1")).top + 1)
        issues.push("Désignation sur le fil d’Ariane");
    }
    const minimumHeight = root.matches('.terrain-sheet, [data-presentation="terrain"]') || root.querySelector(".terrain-sheet") ? 44 : 36;
    const zones = [...root.querySelectorAll(".entity-form__command-bar, [data-geometry-toolbar], [data-action-zone=operations], [data-action-zone=submit]")].filter(visible);
    for (const zone of zones) {
      const bounds = rect(zone);
      const buttons = [...zone.querySelectorAll("button,a.entity-form__button")].filter(visible);
      for (const [i, button] of buttons.entries()) {
        const a = rect(button);
        if (a.height < minimumHeight - 1) issues.push(button.textContent + " est trop bas");
        if (!containsX(bounds, a) || !containsX(rect(root), a)) issues.push(button.textContent + " hors de sa zone");
        for (const other of buttons.slice(i + 1)) {
          const b = rect(other);
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > 1 && overlapY > 1) issues.push(button.textContent + " recouvre " + other.textContent);
          if (overlapY > 1 && overlapX > -4) issues.push(button.textContent + " manque d’espace");
          if (overlapY > 1 && Math.abs(a.top - b.top) > 2) issues.push(button.textContent + " est désaligné");
        }
      }
    }
    const bar = root.querySelector(".entity-form__command-bar");
    const body = root.querySelector(".entity-form__body");
    if (bar && body && visible(bar) && visible(body) && rect(bar).bottom > rect(body).top + 1) {
      issues.push("La navigation recouvre le formulaire");
    }
    return issues;
  });
  expect(problems).toEqual([]);
}

test("Base · galerie commune, modes et en-tête de section", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width:1440, height:1000 });
  await setup({page,context,baseURL},false);
  const {witnesses} = require("../../scripts/form-snapshots/comparator.config.cjs");
  const sheet = await record(page,"base","desordres",witnesses.desordres);
  const followup = sheet.locator("[data-section=suivi]");
  const direct = followup.locator(".compact-observation");
  await expect(direct).toBeVisible();
  await expect(followup.getByRole("group",{name:"Présentation du suivi"})).toHaveCount(0);
  await expect(direct.locator(".followup-date")).toBeVisible();
  const gallery = direct.locator(".base-followup__album");
  async function horizontal(figure) {
    await expect(figure).toBeVisible();
    const [photo, caption] = await Promise.all([
      figure.locator(".base-followup__thumbnail").boundingBox(),figure.locator("figcaption").boundingBox(),
    ]);
    const controls=await figure.locator("..").locator(".graphic-controls").boundingBox();
    expect(photo.x + photo.width).toBeLessThan(controls.x);
    expect(caption.y).toBeGreaterThanOrEqual(photo.y + photo.height);
    expect(Math.abs(photo.x - caption.x)).toBeLessThan(2);
  }
  await horizontal(gallery.locator("figure"));
  await direct.getByRole("button",{name:"Ouvrir l’observation"}).click();
  const photoSection = sheet.locator("[data-section=photos]");
  await horizontal(photoSection.locator("figure"));
  const [title, add] = await Promise.all([
    photoSection.getByRole("heading").boundingBox(),
    photoSection.getByRole("button",{name:"Ajouter une photographie"}).boundingBox(),
  ]);
  expect(add.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(title.y).toBeLessThan(add.y + add.height);
  expect(add.y).toBeLessThan(title.y + title.height);
  await sheet.getByRole("button",{name:"← Retour",exact:true}).click();
  await expect(direct).toBeVisible();
  await horizontal(gallery.locator("figure"));
});

for (const terrain of [false,true]) test(`${terrain ? "PWA" : "Carte"} · rattachements progressifs et validation technique`, async ({page,context,baseURL}) => {
  await page.setViewportSize(terrain ? {width:390,height:844} : {width:1440,height:1000});
  await setup({page,context,baseURL},terrain);
  const basin = await page.evaluate(async () => (await GemapiEditing.send(
    "/api/consultation/recherche?famille=ah_stockage&q=Bassin%20RC%20Pr%C3%A9%20des%20Saules")).items[0].id);
  const sheet = await record(page,"carte","ah_stockage",basin);
  await expect(sheet).toHaveAttribute("aria-busy","false",{timeout:30000});
  const longList = sheet.locator("[data-read-count]:has(> .read-list-remainder)").first();
  await expect(longList).toBeVisible();
  const folded = longList.locator(":scope > .read-list-remainder");
  const all = await longList.locator("[data-identity]").count();
  expect(all).toBeGreaterThan(5);
  await expect(folded.locator("summary")).toHaveText(all === 6
    ? "Voir 1 élément supplémentaire" : `Voir ${all - 5} éléments supplémentaires`);
  const labels = await page.evaluate(() => {
    const list = document.createElement("div");
    return Array.from({length: 7}, () => {
      EntityFormView.appendReadItem(list, document.createElement("div"));
      return list.querySelector("summary")?.textContent ?? null;
    });
  });
  expect(labels).toEqual([null, null, null, null, null,
    "Voir 1 élément supplémentaire", "Voir 2 éléments supplémentaires"]);
  await expect(longList.locator("[data-identity]:visible")).toHaveCount(5);
  await folded.locator("summary").click();
  await expect(longList.locator("[data-identity]:visible")).toHaveCount(all);
  await folded.locator("summary").click();
  const {witnesses} = require("../../scripts/form-snapshots/comparator.config.cjs");
  await record(page,"carte","cours_eau",witnesses.cours_eau);
  const technical = sheet.locator("[data-section=technical]");
  for (const theme of ["light", "dark"]) {
    await page.locator("html").evaluate((el,value)=>{el.dataset.theme=value},theme);
    if (terrain && theme==="dark") await page.setViewportSize({width:844,height:390});
    await layout(sheet);
    if (terrain) {
      const expand = sheet.getByRole("button",{name:"Agrandir la carte"});
      await expand.click();
      await expect(sheet.getByRole("button",{name:"Réduire la carte"})).toHaveAttribute("aria-expanded","true");
      await sheet.getByRole("button",{name:"Réduire la carte"}).click();
    }
  }
  await technical.locator("summary").click();
  const computed = technical.locator("[data-validation-field=valide]");
  await expect(computed).toContainText("Sens d’écoulement confirmé et tracé d’un seul tenant");
  await expect(computed.locator("dd")).toHaveText(/^(Oui|Non)$/);
});

async function shot(target, info, name) {
  name = name.replaceAll("_", "-");
  const page = target.page();
  if (!await page.locator("#qualification-visuelle").count()) {
    await page.addStyleTag({ content: `
      * { font-family: "DejaVu Sans", sans-serif !important; }
      .leaflet-container, .terrain-sheet__map-note, [data-pwa-connection] { visibility: hidden !important; }
    ` }).then(style => style.evaluate(el => { el.id = "qualification-visuelle"; }));
  }
  await page.evaluate(() => document.fonts.ready);
  await expect(target).toBeVisible();
  if (approved) {
    await expect(target).toHaveScreenshot(name + ".png", { ...screenshotOptions, maxDiffPixels: 30 });
  } else {
    info.annotations.push({ type: "référence en attente", description: name });
    await target.screenshot({ ...screenshotOptions, path: info.outputPath(name + ".png") });
  }
}

test("PWA · barre compacte en portrait et paysage", async ({ page, context, baseURL }, info) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await setup({ page, context, baseURL }, true);
  const header = page.locator(".app-header");
  const terrain = header.getByRole("button", { name: "Terrain", exact: true });
  const commands = ["toggle-create-menu", "open-field-terrain", "toggle-map-search", "network-status",
    "open-interface-settings", "session-account"];
  await expect(header.locator("#toggle-ai")).toBeHidden();
  await expect(header.locator("#toggle-header-more")).toHaveCount(0);
  await expect(header.locator("#network-status")).toHaveAttribute("data-network-status", "online");
  for (const [width, height] of [[320, 680], [844, 390]]) {
    await page.setViewportSize({ width, height });
    const boxes = [];
    for (const id of commands) {
      const command = header.locator("#" + id);
      await expect(command).toBeVisible();
      boxes.push(await command.boundingBox());
    }
    expect(boxes[0].x).toBeLessThan(12);
    const last = boxes.at(-1);
    expect(width - last.x - last.width).toBeLessThan(8);
    for (const [index, box] of boxes.entries()) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(Math.abs(box.y - boxes[0].y)).toBeLessThan(2);
      if (index) {
        const previous = boxes[index - 1];
        const gap = box.x - previous.x - previous.width;
        expect(gap).toBeGreaterThanOrEqual(-1);
        if (index !== 2) expect(gap).toBeLessThan(12);
      }
    }
    await shot(header, info, `pwa-navigation-${width}`);
  }
  await terrain.click();
  const dialog = page.locator("#offline-consultation-modal");
  await expect(dialog).toBeVisible();
  await expect(header.locator("#tools-menu-list")).toBeHidden();
  await page.locator("#close-offline-consultation-modal").click();
  await expect(terrain).toBeFocused();
});

for (const terrain of [false, true]) {
  const platform = terrain ? "pwa" : "carte";
  test(`${platform} · fiches et états de géométrie`, async ({ page, context, baseURL }, info) => {
    test.setTimeout(300000);
    await page.setViewportSize(terrain ? { width: 390, height: 844 } : { width: 1280, height: 900 });
    await setup({ page, context, baseURL }, terrain);
    for (const family of ["systemes", "ah"]) {
      for (const shape of [true, false]) {
        const id = await objectId(page, family, shape);
        const sheet = await record(page, "carte", family, id);
        await sheet.getByRole("button", { name: "Modifier", exact: true }).click();
        const editor = page.locator(mapEdit);
        await expect(editor.locator("[data-role=draw]")).toHaveText(shape ? "Redessiner" : "Dessiner");
        await layout(editor);
        await shot(editor, info, `${platform}-${family}-${shape ? "emprise" : "sans-emprise"}`);
      }
    }
    for (const family of ["digues", "desordres", "ouvrages_hydrauliques", "prestations"]) {
      const sheet = await record(page, "carte", family, await objectId(page, family));
      if (family !== "digues") {
        await layout(sheet);
        await shot(sheet, info, `${platform}-consultation-${family}`);
        continue;
      }
      if (!terrain) await expect(sheet.locator("[data-action-zone=operations]")).toContainText("Découpage de la digue");
      await layout(sheet);
      await shot(sheet, info, `${platform}-digue-repliee`);
      await sheet.getByText("+ Rattachement", { exact: true }).click();
      await shot(sheet, info, `${platform}-digue-depliee`);
      if (terrain) {
        await page.setViewportSize({ width: 844, height: 390 });
        await layout(sheet);
        await shot(sheet, info, "pwa-digue-consultation-paysage");
        await page.setViewportSize({ width: 390, height: 844 });
      }
      await sheet.getByRole("button", { name: "Modifier", exact: true }).click();
      const editor = page.locator(mapEdit);
      if (terrain) {
        const geometry = editor.locator("[data-section=geometry]");
        await expect(geometry.getByRole("button", { name: "Redessiner", exact: true })).toBeVisible();
        await shot(geometry, info, "pwa-digue-dessin");
      }
      for (const mode of ["X/Y", "Lat/Lon"]) {
        await editor.getByText(mode, { exact: true }).click();
        await expect(editor.getByRole("button", { name: "Confirmer les coordonnées" })).toBeVisible();
        await layout(editor);
        await shot(editor.locator("[data-section=geometry]"), info, `${platform}-digue-${mode.replace("/", "-").toLowerCase()}`);
      }
      if (terrain) {
        await page.setViewportSize({ width: 844, height: 390 });
        await layout(editor);
        await editor.getByText("Lat/Lon", { exact: true }).scrollIntoViewIfNeeded();
        await shot(editor, info, "pwa-digue-edition-paysage");
        await page.setViewportSize({ width: 390, height: 844 });
      }
    }
    await page.goto("/carte");
    if (terrain) await page.setViewportSize({ width: 844, height: 390 });
    await page.locator("#toggle-create-menu").click();
    const create = page.locator("[data-create-type=desordres]");
    const group = create.locator("xpath=ancestor::details[1]/summary");
    if (!await create.isVisible()) await group.click();
    await create.click();
    const editor = page.locator(mapEdit);
    await editor.locator("[name=date_debut]").fill("2026-12-28");
    await editor.locator("[name=famille_patrimoniale]").selectOption("digue_id");
    const picker = await openRelationPicker(editor.locator("[name=digue_id]"));
    await expect(picker.locator("option").nth(1)).toBeAttached();
    if (terrain) {
      await picker.getByLabel("Autour de ma position").check();
      await expect(picker.getByLabel("Rayon (km)")).toBeVisible();
      await expect(picker.locator("option").nth(1)).toHaveText(/m\b/);
    }
    await layout(editor);
    await shot(picker, info, `${platform}-creation-rattachement`);
    if (terrain) await shot(editor, info, "pwa-creation-paysage");
  });
}

test("Base · commandes de la digue et édition étendue", async ({ page, context, baseURL }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup({ page, context, baseURL }, false);
  const id = await objectId(page, "digues");
  const sheet = await record(page, "base", "digues", id);
  await expect(sheet.locator("[data-action-zone=operations]")).toContainText("Découpage de la digue");
  await layout(sheet);
  await sheet.locator(".graphic-more").click();
  await shot(sheet.locator("[data-action-zone=operations]"), info, "base-digue-operations");
  const contextual = sheet.locator("[data-section=create-children]");
  const trigger = contextual.locator("summary");
  await expect(trigger).toHaveText("+ Rattachement");
  const header = contextual.locator("..");
  const [section, compact] = await Promise.all([header.boundingBox(), trigger.boundingBox()]);
  expect(compact.width).toBeLessThan(section.width);
  expect(Math.abs(compact.x + compact.width - section.x - section.width)).toBeLessThan(2);
  const group = sheet.locator("[data-section=enfants] .entity-relation-group:has(.entity-relation-row)").first();
  await expect(group.locator(".entity-relation-row").first()).toHaveCSS("margin-inline-start", "12px");
  await shot(contextual, info, "base-digue-repliee");
  await contextual.locator("summary").click();
  await shot(contextual, info, "base-digue-depliee");
  await sheet.getByRole("button", { name: "Modifier", exact: true }).click();
  const edit = page.locator("#base-edit");
  await expect(edit.locator("[data-entity-form]")).toBeVisible();
  await layout(edit);
  await expect(edit.getByRole("link", { name: /Voir dans Base/ })).toHaveCount(0);
  await expect(edit.getByRole("button", { name: "Enregistrer", exact: true })).toBeInViewport({ ratio: 1 });
  await shot(edit, info, "base-digue-edition");
  await record(page, "base", "digues", id);
  await sheet.getByText("+ Rattachement", { exact: true }).click();
  await sheet.getByRole("button", { name: "Désordre", exact: true }).click();
  await expect(edit.locator("[data-entity-form]")).toBeVisible();
  await edit.locator("[name=date_debut]").fill("2026-12-28");
  await layout(edit);
  const footer = edit.locator("[data-action-zone=submit]");
  await expect(footer.getByRole("button", { name: "Enregistrer", exact: true })).toBeInViewport({ ratio: 1 });
  const type = edit.locator("[name=type_desordre_id]");
  await expect(type).toBeHidden();
  const picker = await openRelationPicker(type);
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await expect(picker.getByRole("button", { name: "Suite des choix" })).toBeVisible();
  await shot(picker, info, "base-type-desordre");
  await picker.locator("summary").click();
  await shot(edit, info, "base-digue-creation-contextuelle");
});

test("Carte et PWA · modales sous la barre", async ({ page, context, baseURL }, info) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await setup({ page, context, baseURL }, false);
  async function check(dialog) {
    await expect(dialog).toBeVisible();
    const [bar, box] = await Promise.all([page.locator(".app-header").boundingBox(), dialog.boundingBox()]);
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height + 4);
    expect(box.y + box.height).toBeLessThanOrEqual(386);
    const scroll = await dialog.evaluate(element => [element, ...element.querySelectorAll("*")].some(
      node => getComputedStyle(node).overflowY === "auto" && node.scrollHeight > node.clientHeight));
    expect(scroll).toBe(true);
  }
  const id = await objectId(page, "digues");
  const sheet = await record(page, "carte", "digues", id);
  const report = page.locator("#prestation-report");
  await sheet.locator(".graphic-more").click();
  await sheet.getByRole("button", { name: "Éditer un rapport", exact: true }).click();
  await expect.poll(() => context.pages().length).toBe(1);
  await expect(report.locator(`input[value="${id}"]`).first()).toBeChecked();
  await expect(report.locator("[data-report-count]")).toContainText(/désordre|prestation/);
  await check(report);
  await shot(report, info, "carte-modale-rapport");
  await report.getByRole("button", { name: "Fermer l’éditeur" }).click();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    navigator.storage.estimate = async () => ({ quota: 4 * 1024 ** 3, usage: 0 });
  });
  await page.goto("/carte");
  await page.getByRole("button", { name: "Terrain", exact: true }).click();
  const terrain = page.locator(".offline-consultation-dialog");
  await expect(terrain.locator("#field-selection input").first()).toBeAttached();
  await expect(terrain.locator("#offline-status")).not.toContainText("Chargement");
  await check(terrain);
  await shot(terrain, info, "pwa-modale-terrain");
  await page.locator("#close-offline-consultation-modal").click();
  await page.locator("#open-interface-settings").click();
  const settings = page.locator("#interface-settings");
  await check(settings);
  await shot(settings, info, "pwa-modale-parametres");
});


const matrix=require("../../demo/data/temoins_montagny.json");
for (const [host,width,height] of [["base",1440,1000],["carte",1440,1000],["portrait",390,844],["paysage",844,390]]) {
  test("B2 · chronologie, album et filiation · "+host,async({page,context,baseURL})=>{
    await page.setViewportSize({width,height});
    await setup({page,context,baseURL},["portrait","paysage"].includes(host));
    const witness=matrix.find(row=>row.situations.includes("historique-long"));
    const sheet=await record(page,host==="base"?"base":"carte",witness.famille,witness.id);
    const heading=sheet.locator(".graphic-heading");
    await expect(heading.locator(".graphic-title")).toHaveText(witness.designation);
    await expect(heading.locator(".followup-date")).toHaveCount(0);
    const section=sheet.locator("[data-section=suivi],[data-section=observations]").first();
    const rows=section.locator("[data-observation-id]:visible");
    await expect(rows).toHaveCount(5);
    const list=section.getByRole("button",{name:"Liste",exact:true});
    const photos=section.getByRole("button",{name:/^Photographies · [1-9]\d*$/});
    await expect(list).toHaveAttribute("aria-pressed","true",{timeout:25000});
    await section.locator(".read-list-remainder > summary").click();
    await expect(rows).toHaveCount(witness.attendus.directs.observations);
    for (const theme of ["light","dark"]) {
      await page.locator("html").evaluate((root,value)=>root.dataset.theme=value,theme);
      await layout(sheet);
      const measured=await rows.evaluateAll(items=>items.map(item=>{
        const line=item.querySelector(".followup-line");
        const top=key=>line.querySelector(key)?.getBoundingClientRect().top;
        return {width:line.clientWidth,overflow:line.scrollWidth-line.clientWidth,date:top(".followup-date"),
          name:top(".followup-name"),states:top(".followup-states"),
          fallback:line.querySelector(".followup-fallback")?.checkVisibility()};
      }));
      expect(measured.some(item=>item.name==null)).toBe(true);
      for (const item of measured) {
        expect(item.overflow).toBeLessThanOrEqual(1);
        if (item.width>305) expect(Math.abs(item.date-item.states)).toBeLessThan(6);
        else expect(item.states).toBeGreaterThan(item.date);
        if (item.name==null) expect(item.fallback).toBe(false);
        else expect(item.name-item.date>7).toBe(item.width<=500);
      }
    }

    await photos.click();
    await expect(rows).toHaveCount(0);
    const album=section.locator(".graphic-gallery:visible");
    await expect(photos).toHaveText("Photographies · 3");
    await expect(album.locator(".photo-filiation")).toContainText("10/02/2026");
    await expect(album.locator(".photo-filiation strong")).toHaveCount(0);
    await expect(album.locator(".graphic-caption")).not.toContainText("Prise de vue");
    await expect(album.locator(".graphic-caption")).toHaveCSS("text-align","center");
    await expect(album.locator(".graphic-thumb")).toHaveCount(3);
    const wide=await album.evaluate(el=>el.clientWidth>=570);
    const figure=await album.locator("figure").boundingBox(), nav=await album.locator(".graphic-controls").boundingBox();
    if (wide) expect(nav.x).toBeGreaterThan(figure.x+figure.width);
    else expect(nav.y).toBeGreaterThan(figure.y+figure.height);
    await album.locator(".graphic-thumb").last().click();
    await expect(page.locator("#photo-lightbox")).toBeHidden();
    await expect(album.locator(".graphic-thumb").last()).toHaveAttribute("aria-pressed","true");
    await expect(album.locator(".photo-filiation button")).toHaveText("10/01/2026 ↗");
    await expect(album.locator("[aria-live]")).toHaveText("3 / 3");
    await layout(sheet);
    await list.click();
    await expect(rows).toHaveCount(7);
    const unnamed=rows.filter({has:page.locator(".followup-fallback")}).first();
    await unnamed.locator("summary").click();
    await expect(unnamed.getByRole("button",{name:/Ouvrir l’observation|Fiche de l’observation/})).toBeVisible();
  });
}

test("Finitions desktop · rythme des en-têtes et ordre des commandes", async ({page,context,baseURL},info)=>{
  await page.setViewportSize({width:1320,height:850});
  await setup({page,context,baseURL},false);
  const id=await objectId(page,"observations");
  for (const host of ["carte","base"]) {
    const sheet=await record(page,host,"observations",id);
    const actions=await sheet.locator(".graphic-actions button:visible").allTextContents();
    expect(actions.map(text=>text.trim()).filter(text=>text!=="×")).toEqual([
      host==="base"?"Voir sur Carte":"Voir dans Base","Modifier",
      ...(actions.includes("⋮") ? ["⋮"] : []),
    ]);
    const gaps=await sheet.locator(".graphic-heading").evaluate(el=>{
      const boxes=[...el.children].filter(child=>child.getClientRects().length).map(child=>child.getBoundingClientRect());
      return boxes.slice(1).map((child,index)=>child.top-boxes[index].bottom);
    });
    expect(gaps.length).toBeGreaterThanOrEqual(1);
    for (const gap of gaps) expect(gap).toBeCloseTo(4);
    await expect(sheet.locator(".graphic-menu").getByRole("button",{name:/^Supprimer/,includeHidden:true})).toHaveCount(0);
    await layout(sheet);
    await sheet.locator(".graphic-heading").screenshot({path:info.outputPath(host+"-observation.png")});
  }

  const digue=await record(page,"base","digues","0b603afc-4782-5b91-a191-1e679fcce037");
  await expect(digue.locator(".graphic-more")).toBeVisible();
  const sizes=await Promise.all(["#data-entity-detail-map","#data-entity-detail-edit",
    ".graphic-more","#base-detail-close"].map(selector=>digue.locator(selector).boundingBox()));
  const [map,edit,more,close]=sizes;
  for (const button of [edit,more,close]) expect(button.height).toBeCloseTo(map.height);
  for (const icon of [more,close]) expect(icon.width).toBeCloseTo(icon.height);

  const longJob=require("../../scripts/form-snapshots/comparator.config.cjs").witnesses.prestations;
  for (const [family,recordId,withBadges] of [
    ["desordres","c3dcff2d-fd33-5cac-9f92-07656d9e9b7e",true],
    ["observations",id,false],
    ["prestations",longJob,true],
  ]) {
    const sheet=await record(page,"carte",family,recordId);
    await expect(sheet).toHaveAttribute("aria-busy","false",{timeout:35000});
    const header=sheet.locator(".entity-form__header");
    await expect(header.locator(".graphic-states")).toBeVisible({visible:withBadges});
    for (const width of [1320,940]) {
      await page.setViewportSize({width,height:850});
      const [kind,button,edge]=await Promise.all([header.locator(".entity-form__kind"),
        header.getByRole("button",{name:"Fermer",exact:true}),header].map(locator=>locator.boundingBox()));
      expect(button.y).toBeCloseTo(kind.y);
      expect(button.x+button.width).toBeCloseTo(edge.x+edge.width);
      expect(button.width).toBeCloseTo(button.height);
      expect(button.height).toBeCloseTo(close.height);
    }
  }
});

test("Finitions PWA · ajout aligné, retour tactile et filiation",async({page,context,baseURL},info)=>{
  await page.setViewportSize({width:844,height:390});
  await setup({page,context,baseURL},true);
  const {witnesses}=require("../../scripts/form-snapshots/comparator.config.cjs");
  const system=await record(page,"carte","systemes","162c4869-a992-4ae2-8d95-32388a74076d");
  await expect(system).toHaveAttribute("aria-busy","false",{timeout:35000});
  const header=system.locator("[data-section=enfants] > header");
  const add=header.getByRole("button",{name:/Digue/});
  await expect(add).toBeVisible();
  const centre=box=>box.y+box.height/2;
  const visualCentre=async control=>centre(await control.boundingBox());
  const alignment=await header.evaluate(el=>{
    const position=child=>{const box=child.getBoundingClientRect();return {width:box.width,centre:box.y+box.height/2};};
    return {width:el.clientWidth, title:position(el.querySelector("h2")),add:position(el.querySelector(".read-add"))};
  });
  expect(Math.abs(alignment.add.centre-alignment.title.centre),JSON.stringify(alignment)).toBeLessThan(2);
  expect((await add.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await header.screenshot({path:info.outputPath("paysage-patrimoine.png")});

  await page.setViewportSize({width:390,height:844});
  const association=system.locator("[data-section=prestations] .job-context").filter({hasText:"Rattachée à Boisement"}).first();
  await expect(association).toBeVisible();
  const spacing=await association.evaluate(context=>{
    const row=context.closest(".entity-relation-row");
    const box=element=>element.getBoundingClientRect();
    const prefix=document.createRange();
    prefix.selectNodeContents(context.firstElementChild.firstChild);
    const target=box(context.querySelector("button"));
    return {before:box(context).top-box(row.querySelector(".followup-link")).bottom,
      outside:box(row.nextElementSibling).top-box(row).bottom,
      sameLine:Math.abs(prefix.getBoundingClientRect().top-target.top)};
  });
  expect(spacing.before).toBeLessThan(spacing.outside);
  expect(spacing.sameLine).toBeLessThan(4);

  const digueArchive=await record(page,"carte","digues","0b603afc-4782-5b91-a191-1e679fcce037");
  const archived=digueArchive.locator("[data-section=desordres] .read-links > [data-identity]");
  await expect(archived).toHaveCount(5,{timeout:25000});
  for (const size of [{width:390,height:844},{width:844,height:390}]) {
    await page.setViewportSize(size);
    const rows=await archived.evaluateAll(entries=>entries.map(entry=>{
      const box=entry.getBoundingClientRect();
      return {top:box.top,bottom:box.bottom,target:entry.querySelector(".followup-link").getBoundingClientRect().height};
    }));
    for (const [index,row] of rows.entries()) {
      expect(row.target).toBeGreaterThanOrEqual(44);
      if (index>0) expect(row.top-rows[index-1].bottom).toBeGreaterThanOrEqual(8);
    }
  }

  await page.setViewportSize({width:390,height:844});
  const digue=await page.evaluate(async()=>{
    const {items}=await GemapiEditing.send("/api/consultation/recherche?famille=digues&q=Digue%20des%20Pr%C3%A9s");
    return items.find(item=>item.libelle==="Digue des Prés — section aval").id;
  });
  const sheet=await record(page,"carte","digues",digue);
  const bar=sheet.locator(".terrain-sheet__bar");
  const back=bar.getByRole("button",{name:"Retour",exact:true});
  const backBox=await back.boundingBox();
  expect(Math.min(backBox.width,backBox.height)).toBeGreaterThanOrEqual(44);
  expect(Math.abs(await visualCentre(bar.locator("h2"))-await visualCentre(back.locator("svg")))).toBeLessThan(2);
  const disorder=sheet.locator("[data-section=desordres]");
  const photos=disorder.getByRole("button",{name:/^Photographies · /});
  await expect(photos).toBeVisible();
  const command=disorder.locator("header button.read-add");
  await expect(command).toBeEnabled();
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:710});
    const [last, bounds, toggle]=await Promise.all([command.boundingBox(),disorder.locator("header").boundingBox(),photos.boundingBox()]);
    expect(Math.abs(last.x+last.width-bounds.x-bounds.width)).toBeLessThan(2);
    expect(last.height).toBeGreaterThanOrEqual(44);
    if (width===320) expect(last.y).toBeGreaterThan(toggle.y);
  }
  await photos.click();
  const album=disorder.locator(".graphic-gallery");
  const observation=album.locator('[data-photo-relation^="observations:"]');
  await expect(observation).toBeVisible();
  for (const theme of ["light","dark"]) {
    await page.locator("html").evaluate((root,value)=>root.dataset.theme=value,theme);
    const sizes=await observation.evaluate(el=>{
      const marker=getComputedStyle(el,"::before");
      const row=el.getBoundingClientRect();
      const label=el.querySelector("strong").getBoundingClientRect();
      const position=row.top+parseFloat(marker.top)+parseFloat(marker.height);
      return {offset:position-label.top,firstLine:parseFloat(getComputedStyle(el).lineHeight),
        linkHeight:el.querySelector("button").getBoundingClientRect().height,
        alignment:getComputedStyle(el.querySelector("button")).verticalAlign};
    });
    expect(sizes.offset).toBeGreaterThanOrEqual(0);
    expect(sizes.offset).toBeLessThanOrEqual(sizes.firstLine);
    expect(sizes.linkHeight).toBeLessThan(44);
    expect(sizes.alignment).toBe("baseline");
    expect((await album.getByRole("button",{name:"Photo suivante"}).boundingBox()).height).toBeGreaterThanOrEqual(44);
    await layout(sheet);
    await observation.locator("..").screenshot({path:info.outputPath("portrait-filiation-"+theme+".png")});
    await album.getByRole("button",{name:"Photo suivante"}).click();
    await album.getByRole("button",{name:"Photo précédente"}).click();
  }
  await disorder.getByRole("button",{name:"Liste",exact:true}).click();
  await expect(album).toBeHidden();
  await back.click();
  await expect(sheet).toBeHidden();
  await record(page,"carte","prestations",witnesses.prestations);
  const identity=sheet.locator(".graphic-heading");
  const title=identity.locator(".graphic-title");
  expect(await title.evaluate(el=>el.offsetHeight/parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(1.5);
  await layout(sheet);
  await identity.screenshot({path:info.outputPath("portrait-prestation.png")});
});
