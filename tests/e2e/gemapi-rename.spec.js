const {test, expect} = require("@playwright/test");

const scripts = ["local-projection", "field-vault", "offline-basemap-store",
  "pwa-settings", "heritage-selection-sync", "pwa-geometry-drafts"];
const id = "00000000-0000-4000-8000-000000000100";
async function load(page) {
  await page.route("**/recette-stockage", route => route.fulfill({contentType:"text/html", body:"<!doctype html>"}));
  await page.goto("/recette-stockage");
  for (const script of scripts) await page.addScriptTag({url:"/static/js/"+script+".js"});
}

test("profil neuf puis réouverture des stockages GEMAPI sur la même origine", async ({page}) => {
  await load(page);
  const {code, databases} = await page.evaluate(async id => {
    localStorage.setItem("gemapi-dev:heritage-selection-sync-enabled","false");
    const selection = {excluded:{digues:[id]}};
    HeritageSelectionSync.bindScope(null,"recette",{applySelection(){},getSelection:()=>selection}).publish(selection);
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
    const runtime = {context: {key: id}, isActive: () => true, key: name => name + ":" + id};
    const drafts = PwaGeometryDrafts.createStore({indexedDB, runtime});
    await drafts.write("desordres:create:new", {schemaVersion:2, key:"desordres:create:new",
      trackId:id, revision:1, phase:"paused", contextKey:id, territoryKey:"recette", type:"LineString",
      geometryRevision:0, baselineGeometry:null, points:[{longitude:2,latitude:46,timestamp:123,accuracy:4}]});
    return {code, databases: (await indexedDB.databases()).map(item => item.name).sort()};
  },id);
  await load(page);
  const result = await page.evaluate(async ({code,id}) => {
    const vault = await FieldVault.open(code);
    const dossier = await vault.read();
    const file = await vault.file({ref:id,nom:"photo.jpg",type:"image/jpeg"});
    await vault.close();
    const store = OfflineBasemapStore.createStore();
    await store.recover("recette");
    const tile = await store.resolve(id,"recette","0/0/0");
    const runtime = {context: {key: id}, isActive: () => true, key: name => name + ":" + id};
    const draft = await PwaGeometryDrafts.createStore({indexedDB, runtime}).read("desordres:create:new");
    if (!PwaGeometryDrafts.validDraft(draft,{contextKey:id,resource:"desordres",mode:"create"}))
      throw new Error("Brouillon GPS illisible");
    const current = PwaGeometryDrafts.createStore({indexedDB, runtime});
    const other = PwaGeometryDrafts.createStore({indexedDB, runtime:{...runtime,key:name=>name+":other"}});
    if (await other.read(draft.key)) throw new Error("Brouillon visible hors contexte");
    await current.write(draft.key,{...draft, revision:2});
    const stale = await current.remove(draft.key,id,1).catch(error=>error.code);
    if (stale!=="GPS_DRAFT_CONFLICT" || (await current.read(draft.key)).revision!==2)
      throw new Error("Révision GPS écrasée");
    await current.remove(draft.key,id,2);
    if (await current.read(draft.key)) throw new Error("Abandon GPS impossible");
    return {intentions:dossier.intentions, photo:await file.text(), tile:[...new Uint8Array(await tile.arrayBuffer())], draft,
      distance:PwaMapSettings.loadSettings().tracking.distanceMeters, selection:JSON.parse(sessionStorage.getItem("gemapi:patrimoine:perimetre")).selection,
      databases:(await indexedDB.databases()).map(item=>item.name).sort()};
  }, {id,code});
  expect(result.intentions).toEqual(["observation à transmettre"]);
  expect(result.photo).toBe("original fictif");
  expect(result.tile.slice(0,8)).toEqual([137,80,78,71,13,10,26,10]);
  expect(result.distance).toBe(17);
  expect(result.selection).toEqual({excluded:{digues:[id]}});
  expect(result.databases).toEqual([...databases,"gemapi-dev-gps-drafts:other"].sort());
  expect(result.databases).toContain("gemapi-dev-basemap-packages");
  expect(result.draft).toMatchObject({trackId:id, revision:1, points:[{timestamp:123}]});
});

for (const enumeration of [true,false]) {
  test("stockages historiques isolés, énumération " + (enumeration ? "disponible" : "absente"), async ({page}) => {
    await load(page);
    const result = await page.evaluate(async ({id,enumeration}) => {
      const inventory = indexedDB.databases.bind(indexedDB);
      if (!enumeration) Object.defineProperty(indexedDB,"databases",{value:undefined});
      const names = ["digues-app-field-projection","digues-app-basemap-packages","digues-app-gps-drafts:"+id];
      const key = "desordres:create:new";
      const legacy = {schemaVersion:1,phase:"preview",trackId:id,revision:1,points:[{longitude:3}]};
      function seed(name, store = "witness") {
        return new Promise((resolve,reject) => {
          const request = indexedDB.open(name,1);
          request.onupgradeneeded = () => request.result.createObjectStore(store).put(legacy,key);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      }
      const old = await Promise.all(names.map(name => seed(name)));
      const cache = await caches.open("digues-basemap-package-"+id);
      await cache.put("/tile", new Response("original"));
      localStorage.setItem("digues-app:heritage-selection-sync-enabled","false");
      const store = LocalProjection.createStore();
      await store.open();
      await store.close();
      await OfflineBasemapStore.createStore().recover("recette");
      const runtime = {context:{key:id},isActive:()=>true,key:name=>name+":"+id};
      const gps = PwaGeometryDrafts.createStore({indexedDB,runtime});
      const fresh = await gps.read(key);
      const db = await seed("gemapi-dev-gps-drafts:other","tracks");
      db.close();
      const mixed = PwaGeometryDrafts.createStore({indexedDB,runtime:{...runtime,key:name=>name+":other"}});
      const blocked = await Promise.allSettled([mixed.remove(key,id,1),mixed.write(key,{...legacy,schemaVersion:2,phase:"paused",baselineGeometry:null,revision:2})]);
      const retained = await Promise.all(old.map(db => new Promise(resolve => {
        const read = db.transaction("witness").objectStore("witness").get(key);
        read.onsuccess = () => { resolve(read.result); db.close(); };
      })));
      return {untouched:retained.every(row=>JSON.stringify(row)===JSON.stringify(legacy)),
        oldTile:await (await caches.match("/tile")).text(), names:(await inventory()).map(row=>row.name),
        preference:localStorage.getItem("gemapi-dev:heritage-selection-sync-enabled"), fresh:fresh===undefined,
        blocked:blocked.map(row=>row.reason?.code), incompatible:await mixed.read(key)};
    },{id,enumeration});
    expect(result.names).toEqual(expect.arrayContaining(["gemapi-dev-field-projection",
      "gemapi-dev-basemap-packages","gemapi-dev-gps-drafts:"+id]));
    expect(result).toMatchObject({untouched:true, oldTile:"original", preference:null, fresh:true,
      blocked:["GPS_DRAFT_CONFLICT","GPS_DRAFT_CONFLICT"], incompatible:{schemaVersion:1,phase:"preview",revision:1}});
  });
}

test("le cache v1 incompatible reste à sa version avec ses données", async ({page}) => {
  await load(page);
  const result = await page.evaluate(async () => {
    const open = () => new Promise((resolve,reject) => {
      const request = indexedDB.open(OfflineBasemapStore.DB_NAME);
      request.onupgradeneeded = () => request.result.createObjectStore("packages").put("témoin","a");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    (await open()).close();
    let message;
    try { await OfflineBasemapStore.createStore().recover("recette"); }
    catch (error) { message = error.message; }
    const db = await open();
    const value = await new Promise(resolve => {
      const read = db.transaction("packages").objectStore("packages").get("a");
      read.onsuccess = () => resolve(read.result);
    });
    db.close();
    return {version:db.version,message,value};
  });
  expect(result).toEqual({version:1,message:expect.stringMatching(/incompatible/),value:"témoin"});
});
