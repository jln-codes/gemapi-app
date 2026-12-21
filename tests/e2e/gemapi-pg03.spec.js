const {test,expect} = require("@playwright/test");
const {enterSession,expectLoginOnly} = require("./fixtures/session-login");
const {closeTestSession} = require("./fixtures/close-test-session");
test.skip(!process.env.GEMAPI_TEST_PASSWORD,"PostgreSQL jetable requis.");
test.use({trace:"off",timezoneId:"America/Los_Angeles"});
test.afterEach(closeTestSession);
test.beforeEach(async ({page})=>{ page.setDefaultTimeout(25000); });
const id = n => "00000000-0000-4000-8000-000000000"+n;
const action = (host,name) => host.getByRole("button",{name,exact:true});
const shot = (page,name) => page.screenshot({path:(process.env.GEMAPI_PG_CAPTURES || "audits/GEMAPI-PG-920")+"/"+name+".png"});
async function login(page,user="gestion") {
  page.on("pageerror",e=>console.error(e.message));
  await page.route("**/*",route=>new URL(route.request().url()).origin === process.env.GEMAPI_E2E_URL
    ? route.continue() : route.abort());
  await page.goto("/");
  await enterSession(page,user);
}
const read = (page,key,n) => page.evaluate(async ([f,i])=>(await GemapiEditing.loadForm(f,i)).objet,[key,id(n)]);
const detail = (page,key,n,screen="base") => page.goto("/"+screen+"?entity="+key+"&id="+id(n));

test("Composition mixte, filtre, pagination et perte de la réponse après COMMIT",async ({page})=>{
  test.setTimeout(180000);
  await login(page,"prestataire");
  await detail(page,"prestations",970);
  await page.locator("#data-entity-detail-edit").click();
  const form = page.locator(".base-detail-editor");
  const mode = form.getByLabel("Origine de l’emprise");
  await mode.selectOption({label:"Objets associés"});
  const components = form.locator("details").filter({hasText:"Ajouter · Composants"});
  await components.locator("summary").click();
  await components.locator("select").selectOption("reseaux_equipements");
  await components.getByRole("button").filter({hasText:"Digue PG03"}).first().click({timeout:15000});
  const disorders = form.locator("details").filter({hasText:"Ajouter · Désordres"});
  await disorders.locator("summary").click();
  await expect(disorders.getByLabel("Filtrer par date")).toBeChecked();
  await disorders.getByLabel("Filtrer par date").uncheck();
  await disorders.getByLabel("Recherche").fill("Témoin PG03");
  await action(disorders,"Suivants").click();
  await disorders.getByRole("button").filter({hasText:"Témoin PG03 65"}).click();
  await disorders.getByLabel("Recherche").fill("aucun résultat");
  await expect(disorders).toContainText("Aucun candidat");
  await expect(form.getByLabel("Rôle")).toHaveCount(2);
  await shot(page,"composition");
  const ids = [];
  await page.route("**/api/prestations/"+id(970),async route=>{
    if (route.request().method()!=="PUT") return route.continue();
    ids.push(route.request().headers()["operation-id"]);
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    if (ids.length===1) return route.abort("failed");
    await route.fulfill({response});
  });
  await action(form,"Enregistrer").click();
  const dialog = page.locator(".business-dialog");
  await expect(dialog).toContainText("2 contribution",{timeout:15000});
  await shot(page,"capture-mixte");
  await action(dialog,"Confirmer").click();
  await expect(form).toHaveCount(0,{timeout:20000});
  expect(ids).toEqual([expect.any(String),ids[0]]);
  const saved = await read(page,"prestations",970);
  expect(saved.geometry_effective.type).toBe("GeometryCollection");
  expect(saved.mesures.nombre_points).toBe(1);
  expect(saved.mesures.surface_m2).toBeNull();
  await detail(page,"prestations",970,"carte");
  await expect(page.locator("#map-read-detail")).toContainText("Composants associés",{timeout:20000});
  await expect(page.locator("#map-read-detail")).toContainText("Désordres associés");
  await page.locator("#toggle-map-legend").click();
  await page.locator('[data-map-layer="prestations"]').check();
  await page.locator("#toggle-map-legend").click();
  await action(page.locator("#map-read-detail"),"Localiser").click();
  await expect(page.locator(".leaflet-gemapi-selection-pane path")).toHaveCount(2,{timeout:20000});
  await shot(page,"fiche-mixte");
  await detail(page,"prestations",970);
  await page.locator("#data-entity-detail-edit").click();
  await mode.selectOption({label:"Patrimoine de rattachement"});
  for (const role of await form.getByLabel("Rôle").all()) await role.selectOption("info");
  await action(form,"Enregistrer").click();
  await expect(dialog).toContainText("Patrimoine de rattachement",{timeout:15000});
  await action(dialog,"Confirmer").click();
  await expect(form).toHaveCount(0,{timeout:15000});
  const revised = await read(page,"prestations",970);
  expect(revised.associations.liens.map(l=>l.id)).toEqual(saved.associations.liens.map(l=>l.id));
  expect(revised.associations.liens.every(l=>!l.contribue_emprise)).toBe(true);
  expect(revised.mode_geometrique).toBe("PARENT");
});

test("Reclassement individuel, refus d’urgence et choix explicite sur écran étroit",async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page);
  for (const n of [912,911]) {
    await detail(page,"desordres",n,"carte");
    await action(page.locator("#map-read-detail"),"Reclasser").click({timeout:20000});
    const dialog = page.locator(".business-dialog");
    const family = dialog.getByLabel("Famille cible");
    await expect(family).toHaveValue("");
    await family.selectOption("reseaux_equipements");
    if (n===912) {
      await expect(dialog).toContainText("niveau d’urgence");
      await expect(action(dialog,"Prévisualiser")).toBeDisabled();
      await action(dialog,"Annuler").click();
      continue;
    }
    await expect(dialog.getByRole("checkbox")).toBeAttached({timeout:15000});
    await expect(dialog).toContainText("Rattachement imposé");
    for (const input of (await dialog.locator("select").all()).slice(1)) {
      await input.focus();
      await expect(input.locator("option").nth(1)).toBeAttached();
      await input.selectOption({index:1});
    }
    await dialog.getByLabel("Début du suivi patrimonial").fill("2027-01-02");
    await expect(dialog).toContainText("Début du désordre");
    await dialog.getByRole("checkbox").check();
    await shot(page,"reclassement-mobile");
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy();
    await action(dialog,"Prévisualiser").click();
    await action(dialog,"Confirmer le reclassement").click({timeout:12000});
    await expect(dialog).toHaveCount(0);
    const target = await read(page,"reseaux_equipements",n);
    expect(target.champs.valid).toBe(false);
    expect(target.champs.date_debut).toBe("2027-01-02");
    expect(target.champs.date_fin).toBeNull();
    await expect(page.locator("#map-read-detail")).toContainText("Témoin PG03 11");
  }
});

test("Découpage continu, validation terrain et déconnexion",async ({page})=>{
  test.setTimeout(180000);
  await login(page);
  await detail(page,"digues",910);
  for (const start of [0,5]) {
    await action(page,"Découpage de la digue").first().click({timeout:15000});
    const dialog = page.locator(".business-dialog").first();
    const begin = dialog.getByLabel("Début (m)");
    if (start) await begin.fill(String(start));
    else {
      await expect(begin).toHaveValue("0");
      await expect(begin).not.toBeEditable();
    }
    await dialog.getByLabel("Désignation").fill("Division "+start);
    await action(dialog,"Prévisualiser").click();
    await action(page,"Confirmer").click({timeout:12000});
    await expect(dialog).toHaveCount(0);
    await detail(page,"digues",910);
  }
  await expect(action(page,"Découpage de la digue").first()).toBeVisible({timeout:20000});
  expect((await read(page,"digues",910)).decoupage.troncons[0].fin_m).toBe(5);
  await action(page,"Découpage de la digue").first().click();
  await expect(action(page,"Retirer le découpage")).toBeVisible();
  await shot(page,"decoupage");
  page.once("dialog",d=>d.accept());
  await action(page,"Retirer le découpage").click();
  await expect(page.locator(".business-dialog")).toHaveCount(0,{timeout:15000});
  expect((await read(page,"digues",910)).decoupage.troncons).toEqual([]);
  await page.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = query => query === "(display-mode: standalone)"
      ? {matches:true,addEventListener(){},removeEventListener(){}} : media(query);
  });
  await page.goto("/carte");
  await page.clock.setFixedTime("2026-12-20T07:59:59Z");
  await page.locator("#toggle-create-menu").click();
  await page.locator('details:has([data-create-type="systemes"]) > summary').click();
  await page.locator('[data-create-type="systemes"]').click();
  const form = page.locator("#terrain-edition");
  await form.locator("[name=designation]").fill("Création terrain");
  const start = form.locator('[name="date_debut"]');
  await expect(start).toHaveValue("2026-12-19");
  await expect(form.locator("[name=date_fin]")).toHaveValue("");
  await start.fill("");
  expect(await start.evaluate(input=>input.validity.valueMissing)).toBe(true);
  await page.clock.setFixedTime("2026-12-20T08:00:01Z");
  await expect(start).toHaveValue("");
  await start.fill("2024-01-01");
  const panel = page.locator("#editor-panel");
  await expect(panel.getByRole("combobox",{name:"Saisie",exact:true})).toHaveCount(0);
  const validation = form.locator("[name=valid]");
  await expect(validation).toHaveValue("false");
  await expect(validation).toBeDisabled();
  const result = page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/systemes-endiguement"));
  await action(panel,"Enregistrer").click();
  const created = await (await result).json();
  expect(created.champs.valid).toBe(false);
  expect(created.champs.date_debut).toBe("2024-01-01");
  await expect(form).toHaveCount(0);
  await page.locator("#network-status + #session-account").click();
  await expect(page).toHaveURL(/\/$/,{timeout:20000});
  await expectLoginOnly(page);
});

test("Transfert d’un réseau et détection d’une révision périmée",async ({page})=>{
  await login(page);
  await detail(page,"digues",910,"carte");
  await expect(page.locator("#map-read-detail")).toContainText("Digue PG03",{timeout:20000});
  const network = await page.evaluate(async digue=>{
    const api = GemapiEditing;
    const candidate = (await api.send("/api/edition/prestations/candidats/reseaux_equipements?principal=digue_id&id="+digue)).items[0];
    const {nature_id,service_id,implantation_id} = (await api.loadForm("reseaux_equipements",candidate.id)).objet.champs;
    return api.mutation("reseaux_equipements",null,{nature_id,service_id,implantation_id,digue_id:digue,date_debut:"2024-01-01",
      geometry:{type:"Point",coordinates:[4.8,45.6]}},{creation_id:crypto.randomUUID()});
  },id(910));
  expect(network.champs.designation).toBeTruthy();
  expect(network.champs.valid).toBe(true);
  await page.goto("/base?entity=reseaux_equipements&id="+network.id);
  await action(page,"Transférer").click();
  const dialog = page.locator(".heritage-transfer");
  const input = dialog.locator("[name=digue_id]");
  await input.focus();
  await expect(input.locator("option").nth(2)).toBeAttached({timeout:10000});
  await input.selectOption({index:1});
  if (await input.inputValue()===id(910)) await input.selectOption({index:2});
  const target = await input.inputValue();
  await dialog.locator("[data-confirm]").click();
  await action(page.locator(".business-dialog"),"Confirmer").click();
  await expect(dialog).toHaveCount(0,{timeout:15000});
  const moved = await page.evaluate(async i=>(await GemapiEditing.loadForm("reseaux_equipements",i)).objet,network.id);
  expect(moved.champs.digue_id).toBe(target);
  expect(moved.champs.geometry).toEqual(network.champs.geometry);
  expect(moved.champs.designation).toBe(network.champs.designation);
  await page.locator("#data-entity-detail-edit").click();
  const form = page.locator(".base-detail-editor");
  for (const name of ["nature_id","service_id","implantation_id"])
    await expect(form.locator("[name="+name+"]")).toHaveValue(moved.champs[name]);
  await form.locator("[name=commentaire]").fill("Brouillon concurrent");
  await page.evaluate(old=>GemapiEditing.mutation("reseaux_equipements",old,{commentaire:"Version confirmée"}),moved);
  const answer = page.waitForResponse(r=>r.request().method()==="PUT" && r.url().endsWith("/"+network.id));
  await action(form,"Enregistrer").click();
  expect((await answer).status()).toBe(409);
  await expect(form.locator("[name=commentaire]")).toHaveValue("Brouillon concurrent");
});

test("Catégories de désordres et type Indéfini dans Base",async ({page})=>{
  await login(page);
  await detail(page,"desordres",913);
  await page.locator("#data-entity-detail-edit").click();
  const form = page.locator(".base-detail-editor");
  const category = form.locator("[name=categorie_desordre_id]");
  const type = form.locator("[name=type_desordre_id]");
  expect(await category.evaluate(el=>Boolean(el.compareDocumentPosition(el.form.querySelector("[name=type_desordre_id]")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await category.focus();
  await expect(category.locator("option").nth(2)).toBeAttached({timeout:15000});
  const group = await category.locator("option").evaluateAll(rows=>rows.find(o=>o.value && !o.selected).value);
  const loaded = page.waitForResponse(r=>r.url().includes("/options/type_desordre_id?") &&
    new URL(r.url()).searchParams.get("categorie")===group);
  await category.selectOption(group);
  const {items} = await (await loaded).json();
  expect(items.some(t=>t.id==="RefTypeDesordre:99")).toBeTruthy();
  expect(items.every(t=>t.categorie_id===group || t.id==="RefTypeDesordre:99")).toBeTruthy();
  await type.selectOption("RefTypeDesordre:99");
  await action(form,"Enregistrer").click();
  await expect(form).toHaveCount(0,{timeout:15000});
  const fields = (await read(page,"desordres",913)).champs;
  expect(fields.categorie_desordre_id).toBe(group);
  expect(fields.type_desordre_id).toBe("RefTypeDesordre:99");
});

test("907 · observation localisée et retrait explicite",async ({page})=>{
  test.setTimeout(120000);
  await login(page);
  await page.locator("#toggle-create-menu").click();
  const entry = page.locator('[data-create-type="observations"]');
  await entry.evaluate(button => button.closest("details").open = true);
  await entry.click();
  const form = page.locator("#terrain-edition");
  await form.locator("[name=designation]").fill("Observation 920");
  await form.locator("[name=date_observation]").fill("2027-01-01");
  const family = form.locator("[name=famille_patrimoniale]");
  await family.selectOption("digue_id");
  const parent=form.locator("[name=digue_id]");
  const search = form.locator(".entity-form__field:has([name=digue_id]) input[type=search]");
  await search.fill("Digue");
  await search.press("Enter");
  await expect(form.locator("[name=designation]")).toHaveValue("Observation 920");
  await parent.focus();
  await expect(parent.locator("option").nth(1)).toBeAttached({timeout:20000});
  await parent.selectOption({index:1});
  await form.locator('input[type=radio][value=lonlat]').check();
  await form.locator('[name=coordinate_start_1]').fill("4.8");
  await form.locator('[name=coordinate_start_2]').fill("45.6");
  await action(form,"Confirmer les coordonnées").click();
  const erase = action(page.locator("#editor-panel"),"Effacer la géométrie propre");
  await expect(erase).toBeVisible();
  await expect(erase).toBeEnabled();
  const response=page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/observations"));
  await action(form,"Enregistrer").click();
  const result=await response;
  expect(result.status()).toBe(201);
  const object=await result.json();
  expect(object.champs.geometry.type).toBe("Point");
  await page.goto("/base?entity=observations&id="+object.id);
  await page.locator("#data-entity-detail-edit").click();
  const base=page.locator(".base-detail-editor");
  await base.getByLabel("Retirer la géométrie propre").check();
  const update=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().endsWith("/api/observations/"+object.id));
  await action(base,"Enregistrer").click();
  expect((await (await update).json()).champs.geometry).toBeNull();
  const after=await page.evaluate(async uid=>GemapiEditing.send("/api/observations/"+uid),object.id);
  expect(after.origine).toBe("rattachement");
  expect(after.geometry_propre).toBeNull();
});


test("907 · date civile de création dans Base et conservation à l’édition",async ({page})=>{
  await login(page);
  await page.clock.setFixedTime("2026-12-20T07:59:59Z");
  await detail(page,"digues",910);
  await action(page,"Ajouter une observation").click();
  const form = page.locator(".base-detail-editor");
  const day = form.locator("[name=date_observation]");
  await expect(day).toHaveValue("2026-12-19");
  await day.fill("");
  expect(await day.evaluate(input=>input.validity.valueMissing)).toBe(true);
  await page.clock.setFixedTime("2026-12-20T08:00:01Z");
  await expect(day).toHaveValue("");
  await day.fill("2026-12-18");
  await form.locator("[name=designation]").fill("Date civile Base");
  const response = page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/observations"));
  await action(form,"Enregistrer").click();
  const saved = await response;
  expect(saved.status()).toBe(201);
  const observation = await saved.json();
  expect(observation.champs.date_observation).toBe("2026-12-18");
  await page.goto("/base?entity=observations&id="+observation.id);
  await page.locator("#data-entity-detail-edit").click();
  await expect(day).toHaveValue("2026-12-18");
});

test("PARCOURS-01 · création depuis Base, suivi et annulation",async ({page})=>{
  test.setTimeout(180000);
  await login(page);
  await detail(page,"digues",910);
  const pane = page.locator("#data-entity-detail");
  const group = pane.locator("details").filter({has:page.getByText("Ajouter à cette fiche",{exact:true})});
  await group.locator("summary").click();
  await group.getByRole("button",{name:"Créer · Désordres",exact:true}).click();
  const form = pane.locator(".entity-form[data-presentation=extended]");
  await expect(form.locator('[name=designation]')).toBeVisible();
  await expect(form.locator('[name=valid]')).toHaveValue("true");
  await expect(form.getByRole("combobox",{name:"Saisie",exact:true})).toHaveCount(0);
  await form.locator('[name=designation]').fill("Constat parcours Base");
  await form.getByLabel("Ajouter une première observation après enregistrement").check();
  const receipts = [];
  await page.route("**/api/desordres",async route=>{
    if (route.request().method()!=="POST") return route.continue();
    receipts.push(route.request().headers()["operation-id"]);
    const response = await route.fetch();
    if (receipts.length===1 && response.ok()) return route.abort("failed");
    await route.fulfill({response});
  });
  const created = page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/desordres"));
  await action(form,"Enregistrer").click();
  const disorder = await (await created).json();
  expect(disorder.champs).toMatchObject({digue_id:id(910),geometry:null,valid:true});
  expect(receipts).toEqual([expect.any(String),receipts[0]]);
  await expect(form.locator('[name=date_observation]')).toBeVisible({timeout:30000});
  await form.locator('[name=designation]').fill("Constat initial Base");
  await form.getByRole("button",{name:"Ajouter une photographie",exact:true}).click();
  await form.locator('.photo-editor [data-photo-field=designation]').fill("Original Base");
  await form.locator('.photo-editor input[type=file]').setInputFiles("demo/photos/photo_1x1.jpg");
  const observation = page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/observations"));
  const upload = page.waitForResponse(r=>r.request().method()==="PUT" && r.url().endsWith("/medias/original"));
  await action(form,"Enregistrer").click();
  const child = await (await observation).json();
  expect(child.champs).toMatchObject({desordre_id:disorder.id,valid:true,geometry:null});
  expect((await upload).ok()).toBe(true);
  await expect(form).toHaveCount(0,{timeout:30000});
  await expect(pane.locator("#data-entity-detail-read")).toBeVisible();
  const state = await page.evaluate(async child=>(await GemapiEditing.loadForm("observations",child)).objet,child.id);
  expect(state.photos).toHaveLength(1);
  expect(state.photos[0].reference_fichier).toBe(true);
  await pane.getByRole("button",{name:"Ajouter une observation",exact:true}).click();
  await expect(form.locator('[name=date_observation]')).toBeVisible({timeout:30000});
  await action(form,"Annuler").click();
  await expect(pane.locator("#data-entity-detail-read")).toBeVisible();
});

test("PARCOURS-01 · composant et désordre propre depuis Carte",async ({page})=>{
  test.setTimeout(180000);
  await login(page);
  await detail(page,"digues",910);
  await page.locator("#open-interface-settings").click();
  await page.locator("#interface-theme").selectOption("dark");
  await page.locator("#open-interface-in-new-tab").uncheck();
  await page.locator("#interface-settings .app-modal-close").click();
  const baseGroup=page.locator("#data-entity-detail details").filter({has:page.getByText("Ajouter à cette fiche",{exact:true})});
  await baseGroup.locator("summary").click();
  await baseGroup.getByRole("button",{name:"Créer · Équipements de mesure sur Carte",exact:true}).click();
  await page.waitForURL(url=>url.pathname==="/carte");
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  const form=page.locator("#terrain-edition");
  async function createChild(name) {
    const group=page.locator("#map-read-detail details").filter({has:page.getByText("Ajouter à cette fiche",{exact:true})});
    await group.locator("summary").click();
    await group.getByRole("button",{name,exact:true}).click();
    await expect(form.locator('[name=designation]')).toBeVisible({timeout:30000});
  }
  async function drawPoint() {
    await form.locator('input[type=radio][value=lonlat]').check();
    await form.locator('[name=coordinate_start_1]').fill("4.8");
    await form.locator('[name=coordinate_start_2]').fill("45.6");
    await action(form,"Confirmer les coordonnées").click();
  }
  await expect(form.locator('[name=designation]')).toBeVisible({timeout:30000});
  await form.locator('[name=designation]').fill("Équipement parcours");
  const type=form.locator('[name=type_id]');
  await type.focus();
  await expect(type.locator('option').nth(1)).toBeAttached({timeout:20000});
  await type.selectOption({index:1});
  await drawPoint();
  await form.getByLabel("Ajouter une première observation après enregistrement").check();
  const equipment=page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/equipements-mesure"));
  await action(form,"Enregistrer").click();
  const item=await (await equipment).json();
  expect(item.champs.geometry.type).toBe("Point");
  await expect(form).toHaveAttribute("data-family","observations",{timeout:30000});
  await action(form,"Annuler").click();
  await expect(page.locator("#map-read-detail")).toContainText("Équipement parcours",{timeout:30000});
  await detail(page,"digues",910,"carte");
  await createChild("Créer · Désordres");
  await form.locator('[name=designation]').fill("Constat dessin propre");
  await drawPoint();
  await form.getByLabel("Ajouter une première observation après enregistrement").check();
  const disorder=page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/desordres"));
  await action(form,"Enregistrer").click();
  const created=await (await disorder).json();
  expect(created.champs.geometry.type).toBe("Point");
  await expect(form).toHaveAttribute("data-family","observations",{timeout:30000});
  await form.locator('[name=designation]').fill("Constat propre observé");
  await action(form,"Enregistrer").click();
  await expect(page.locator("#map-read-detail")).toContainText("Constat dessin propre",{timeout:30000});
});
