const {test, expect} = require("@playwright/test");
const {existsSync} = require("node:fs");
const path = require("node:path");

test("mise à jour sur la même origine avec coffre, photo, intention, préférences, tuile et brouillon GPS", async ({page}) => {
  const previous = process.env.GEMAPI_TEST_PREVIOUS_FRONTEND;
  test.skip(!previous, "Indiquer le frontend de la version de départ pour la recette inter-version.");
  const scripts = ["local-projection.js", "field-vault.js", "offline-basemap-store.js",
    "pwa-settings.js", "heritage-selection-sync.js", "pwa-geometry-drafts.js"];
  const previousStorageNames = path.join(previous, "js", "storage-names.js");
  const hasPreviousStorageNames = existsSync(previousStorageNames);
  const hasPreviousGpsDrafts = existsSync(path.join(previous, "js", "pwa-geometry-drafts.js"));
  await page.route("**/recette-renommage", route => route.fulfill({contentType:"text/html",body:"<!doctype html><title>Recette locale</title>"}));
  await page.goto("/recette-renommage");
  if (hasPreviousStorageNames) await page.addScriptTag({path: previousStorageNames});
  for (const script of scripts) {
    if (script !== "pwa-geometry-drafts.js" || hasPreviousGpsDrafts)
      await page.addScriptTag({path: path.join(previous, "js", script)});
  }
  const id = "00000000-0000-4000-8000-000000000100";
  const {code, databases} = await page.evaluate(async id => {
    HeritageSelectionSync.writePreference(false);
    PwaMapSettings.saveSettings({tracking:{distanceMeters:17}});
    const code = FieldVault.newCode();
    const vault = await FieldVault.open(code,{format:1,intentions:[]});
    await vault.update(data => data.intentions.push("observation à transmettre"),
      [{id,blob:new Blob(["original fictif"],{type:"image/jpeg"})}]);
    await vault.close();
    const store = OfflineBasemapStore.createStore({uuid: () => id});
    await store.create({contextKey:"recette", basemapId:"ign", territoryId:id,
      bounds:[2,45,3,46], zoomMin:0, zoomMax:0, generation:"gener001",
      sourceTemplate:"/basemap/ign/{z}/{x}/{y}.png", format:"png", expectedKeys:["0/0/0"]});
    const bytes = new Uint8Array(24);
    bytes.set([137,80,78,71,13,10,26,10]);
    await store.putTile(id,"recette","0/0/0",new Response(bytes,{headers:{"content-type":"image/png"}}));
    await store.inspect(id,"recette",{activate:true});
    if (globalThis.PwaGeometryDrafts) {
      const runtime = {context: {key: id}, isActive: () => true, key: name => name + ":" + id};
      const drafts = PwaGeometryDrafts.createStore({indexedDB, runtime});
      await drafts.write("observation:create:new", {trackId: id, revision: 1});
    }
    return {code, databases: (await indexedDB.databases()).map(item => item.name).sort()};
  },id);
  await page.reload();
  for (const script of ["storage-names.js", ...scripts])
    await page.addScriptTag({url:"/static/js/"+script});
  const result = await page.evaluate(async ({code,id,hasPreviousGpsDrafts}) => {
    const vault = await FieldVault.open(code);
    const dossier = await vault.read();
    const file = await vault.file({ref:id,nom:"photo.jpg",type:"image/jpeg"});
    await vault.close();
    const store = OfflineBasemapStore.createStore();
    await store.recover("recette");
    const tile = await store.resolve(id,"recette","0/0/0");
    const runtime = {context: {key: id}, isActive: () => true, key: name => name + ":" + id};
    const draft = hasPreviousGpsDrafts
      ? await PwaGeometryDrafts.createStore({indexedDB, runtime}).read("observation:create:new") : null;
    return {intentions:dossier.intentions, photo:await file.text(), tile:[...new Uint8Array(await tile.arrayBuffer())], draft,
      distance:PwaMapSettings.loadSettings().tracking.distanceMeters, selection:HeritageSelectionSync.readPreference(),
      databases:(await indexedDB.databases()).map(item=>item.name).sort()};
  }, {id,code,hasPreviousGpsDrafts});
  expect(result.intentions).toEqual(["observation à transmettre"]);
  expect(result.photo).toBe("original fictif");
  expect(result.tile.slice(0,8)).toEqual([137,80,78,71,13,10,26,10]);
  expect(result.distance).toBe(17);
  expect(result.selection).toBe(false);
  expect(result.databases).toEqual(databases);
  expect(result.databases).toContain(hasPreviousStorageNames ? "gemapi-dev-basemap-packages" : "digues-app-basemap-packages");
  if (hasPreviousGpsDrafts) expect(result.draft).toEqual({trackId: id, revision: 1});
});
