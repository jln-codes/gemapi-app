const {test, expect} = require("@playwright/test");
const path = require("node:path");

test.use({serviceWorkers:"block"});
test("projection IndexedDB atomique et réutilisation des originaux estimés", async ({page}) => {
  await page.goto("/api/config");
  await page.addScriptTag({path:path.resolve("webapp/frontend/js/field-projection.js")});
  const result = await page.evaluate(async () => {
    const identity = {
      proprietaire: "a".repeat(64), modele:"b".repeat(32), version_modele:911, srid:2154,
      instance:crypto.randomUUID(), generation:crypto.randomUUID(),
    };
    const owners = [identity, {...identity, proprietaire:"c".repeat(64)}];
    const stores = await Promise.all(owners.map(value => FieldProjection.open(value)));
    const photoId = "00000000-0000-0000-0000-000000000001";
    const damId = "00000000-0000-0000-0000-000000000002";
    const choice = [{famille:"digues", id:damId}];
    const photograph = { id: photoId, version: "p1", octets: 3 };
    let revision = "d".repeat(64);
    let interruption = false;
    let changed = false;
    let downloads = 0;
    async function request(body) {
      if (body.champ) {
        return {empreinte:revision, items:[{id:"RefUrgence:99", label:"Indéfini", revision}], suite:null};
      }
      if (body.famille) {
        if (body.famille === "photos" && interruption) throw new TypeError("Socket interrompu");
        const id = body.famille === "digues" ? damId : photoId;
        return {empreinte:revision, items:[{id, revision, champs:{designation:"Témoin"}}], suite:null};
      }
      const limit = body.photos_par_album || 0;
      return {
        empreinte:revision, identite:identity, effectifs:{digues:1, photos:1},
        formulaires:{observations:{champs:[{name:"urgence_id", reference:"urgences"}]}},
        estimation:{fiches:2, photos:limit, octets_donnees:200, octets_photos:limit*3, octets_total:200+limit*3,
                    originaux:limit ? [photograph] : []},
      };
    }
    const isCurrent = () => !changed;
    const readOriginal = async plan => { downloads++; return {version:plan.version, blob:new Blob(["jpg"])}; };
    const workflow = {isCurrent, readOriginal};
    const store = stores[0];
    const first = await store.estimate(choice, 1, request, isCurrent);
    const beforeConfirm = await store.readActive();
    await store.prepare(first, request, workflow);
    const active = await store.readActive();

    revision = "e".repeat(64);
    interruption = true;
    const update = await store.estimate(choice, 1, request, isCurrent);
    let rejected = false;
    try { await store.prepare(update, request, workflow); }
    catch (error) { rejected = error instanceof TypeError; }
    const afterFailure = await store.readActive();
    interruption = false;
    await store.prepare(update, request, workflow);
    const afterResume = await store.get("digues", damId);
    const cachedPhoto = await store.original(photoId);
    const [option] = await store.references("urgences");

    changed = true;
    let oldAccountRejected = false;
    try { await store.prepare(update, request, workflow); }
    catch { oldAccountRejected = true; }
    const otherOwner = await stores[1].get("digues", damId);
    await store.update(()=>{},[{id:"capture-témoin",blob:new Blob(["original"])}]);
    await store.draft("brouillon-témoin",{draftId:"brouillon-témoin",uploads:{original:{ref:"capture-témoin"}}});
    const oldIdentity = {...identity,version_modele:910};
    const oldPointer = await store.readActive();
    stores.forEach(item => item.close());
    // Simuler le dossier déjà écrit par le socle précédent, sans conversion.
    const db = await new Promise((resolve,reject)=>{
      const request = indexedDB.open("gemapi-field-projection-905",2);
      request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error);
    });
    const tx = db.transaction("active","readwrite");
    tx.objectStore("active").put({...oldPointer,manifest:{...oldPointer.manifest,identite:oldIdentity}},identity.proprietaire);
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
    db.close();
    let obsoleteRejected = false;
    try { await FieldProjection.open(oldIdentity); } catch { obsoleteRejected = true; }
    const archive = await FieldProjection.open(oldIdentity,{recovery:true});
    const oldDraft = (await archive.read()).drafts["brouillon-témoin"];
    let obsoleteWriteRejected = false;
    try { await archive.update(()=>{}); } catch { obsoleteWriteRejected = true; }
    const oldOriginal = await (await archive.file(oldDraft.uploads.original)).text();
    archive.close();
    return { beforeConfirm, rejected, preserved:active.generation === afterFailure.generation,
      revised:afterResume.revision, photo:await cachedPhoto.blob.text(), downloads, cached:update.cached,
      oldAccountRejected, otherOwner:otherOwner ?? null, option:option.id, obsoleteRejected, obsoleteWriteRejected, oldOriginal };
  });
  expect(result).toEqual({beforeConfirm:null, rejected:true, preserved:true,
    revised:"e".repeat(64), photo:"jpg", downloads:1, cached:3,
    oldAccountRejected:true, otherOwner:null, option:"RefUrgence:99", obsoleteRejected:true, obsoleteWriteRejected:true, oldOriginal:"original"});
});

test("estimation et préparation réellement servies par PostgreSQL 907", async ({page,context,baseURL}) => {
  test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL éphémère requis.");
  test.setTimeout(180000);
  const headers = {Origin:baseURL,"X-Gemapi-CSRF":"1"};
  const logged = await context.request.post("/api/auth/login", {
    headers,data:{login:"lecteur",password:process.env.GEMAPI_TEST_PASSWORD},
  });
  expect(logged.status()).toBe(200);
  headers["X-Gemapi-Context"] = (await logged.json()).context;
  try {
    await page.goto("/api/config");
    await page.addScriptTag({path:path.resolve("webapp/frontend/js/field-projection.js")});
    const result = await page.evaluate(async (context) => {
      const sessionHeaders = {"X-Gemapi-Context":context};
      async function send(url, body) {
        const response = await fetch(url, {
          method:body ? "POST" : "GET",
          headers:body ? {...sessionHeaders,"X-Gemapi-CSRF":"1","Content-Type":"application/json"} : sessionHeaders,
          body:body ? JSON.stringify(body) : undefined,
        });
        if (!response.ok) throw new Error(url + " " + response.status);
        return response.json();
      }
      const choice = (await send("/api/digues")).features.map(feature => ({
        famille:"digues", id:feature.properties.id || feature.id,
      }));
      const projection = await FieldProjection.open(await send("/api/terrain/identite"));
      const isCurrent = () => true;
      const request = body => send("/api/terrain/perimetre", body);
      try {
        const started = performance.now();
        const plan = await projection.estimate(choice, 1, request, isCurrent);
        const estimateMs = Math.round(performance.now()-started);
        const plan0 = await projection.estimate(choice, 0, request, isCurrent);
        const downloadStarted = performance.now();
        let downloaded = 0;
        await projection.prepare(plan, request, {isCurrent, readOriginal:async ({id}) => {
          const response = await fetch("/api/photos/" + id + "/content", {headers:sessionHeaders});
          if (!response.ok) throw new Error("Original indisponible");
          downloaded++;
          return {version:response.headers.get("ETag"),blob:await response.blob()};
        }});
        const retained = (await projection.readActive()).manifest.estimation;
        return {found:!!(await projection.get("digues",choice[0].id)),
          count:retained.fiches, allMetadata:retained.fiches === plan0.manifest.estimation.fiches,
          downloaded, photos:retained.photos, bytes:retained.octets_total,
          options:(await projection.references("urgences")).length, estimateMs,
          preparationMs:Math.round(performance.now()-downloadStarted)};
      } finally { projection.close(); }
    }, headers["X-Gemapi-Context"]);
    expect(result.found).toBe(true);
    expect(result.count).toBeGreaterThan(100);
    expect(result.allMetadata).toBe(true);
    expect(result.downloaded).toBe(result.photos);
    expect(result.photos).toBeGreaterThan(0);
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.options).toBeGreaterThan(0);
    console.log("Projection REC-12", result);
  } finally {
    await context.request.post("/api/auth/logout", {headers});
  }
});

test.describe('GEMAPI-TERRAIN-01',()=>{
  test.skip(!process.env.GEMAPI_TEST_PASSWORD,'PostgreSQL jetable requis.');
  test.use({serviceWorkers:'allow'});
  test.beforeEach(async({page,context,baseURL})=>{
    await context.route('**/*',route=>new URL(route.request().url()).origin===baseURL ? route.continue():route.abort());
    await page.goto('/');
    await require('./fixtures/session-login').enterSession(page,'gestion');
    await expect(page.locator('#toggle-create-menu')).toBeEnabled({timeout:45000});
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  });
  test.afterEach(async({context,baseURL})=>{await context.setOffline(false);await require('./fixtures/close-test-session').closeTestSession({context,baseURL});});
  test('Nouvelle campagne sans historique, réintégration et conservation des brouillons',async({page,context},info)=>{
    test.setTimeout(360000);
    const {panel}=require('./fixtures/prepare-field');
    await panel(page);
    await expect(page.locator('#field-all')).toBeChecked();
    await expect(page.locator('#field-history')).toBeChecked();
    await expect(page.locator('#field-lidar')).not.toBeChecked();
    await expect(page.locator('#field-selection input[name=digues]')).toHaveCount(0);
    await page.locator('#estimate-offline').click();
    await expect(page.locator('#field-estimate')).toContainText('Total estimé',{timeout:60000});
    await page.locator('#prepare-offline').click();
    await expect(page.locator('#offline-status')).toContainText('Préparation terminée',{timeout:150000});
    const before=await page.evaluate(async()=>{
      const {identity}=JSON.parse(localStorage.getItem('gemapi:projection-active'));
      const store=await FieldProjection.open(identity);
      try {
        const data=await store.read();
        const observation=Object.values(data.records).find(row=>row.family==='observations');
        const digue=Object.values(data.records).find(row=>row.family==='digues');
        const prest=Object.values(data.records).find(row=>row.family==='prestations');
        const counts=Object.fromEntries(Object.keys(data.pointer.manifest.effectifs).map(f=>[f,Object.values(data.records).filter(row=>row.family===f).length]));
        if (!observation || !prest) throw new Error(JSON.stringify({counts,expected:data.pointer.manifest.effectifs,observation:!!observation,prest:!!prest}));
        const draftId=crypto.randomUUID();
        await store.draft(draftId,{draftId,key:'observations',id:observation.state.id,state:observation.state,
          values:{designation:['Brouillon préservé']},uploads:{original:new Blob(['original non rapproché'])}});
        return {draftId,observation:observation.state,digue:digue.state.id,
          prest:prest.state.champs,counts:data.pointer.manifest.effectifs,projected:counts};
      } finally {store.close();}
    });
    expect(before.counts.observations).toBeGreaterThan(0);
    expect(before.projected).toEqual(before.counts);
    await page.locator('#field-history').uncheck();
    await expect(page.locator('#field-limit')).toBeHidden();
    await page.evaluate(()=>{window.realStorageEstimate=navigator.storage.estimate.bind(navigator.storage);navigator.storage.estimate=async()=>({quota:1,usage:0});});
    await page.locator('#estimate-offline').click();
    await expect(page.locator('#field-estimate')).toContainText('Espace disponible insuffisant',{timeout:60000});
    await expect(page.locator('#prepare-offline')).toBeDisabled();
    await page.evaluate(()=>{navigator.storage.estimate=window.realStorageEstimate;});
    await page.locator('#estimate-offline').click();
    await expect(page.locator('#field-estimate')).toContainText('Total estimé',{timeout:60000});
    await page.screenshot({path:info.outputPath('campagne-sans-historique.png')});
    await page.locator('#prepare-offline').click();
    await expect(page.locator('#offline-status')).toContainText('Préparation terminée',{timeout:150000});
    await page.locator('#close-offline-consultation-modal').click();
    await context.setOffline(true);
    await expect(page.locator('#field-state')).toContainText('Hors connexion');
    const result=await page.evaluate(async before=>{
      const {identity}=JSON.parse(localStorage.getItem('gemapi:projection-active'));
      const store=await FieldProjection.open(identity), data=await store.read();
      const draft=data.drafts[before.draftId];
      const editor=FieldTerrain.editor;
      const d=await editor.mutation('desordres',null,{designation:'Nouvelle campagne désordre',digue_id:before.digue,
        date_debut:'2026-12-20'},{creation_id:crypto.randomUUID()});
      const o=await editor.mutation('observations',null,{designation:'Nouvelle campagne observation',desordre_id:d.id,
        date_observation:'2026-12-22',urgence_id:'RefUrgence:99'},{creation_id:crypto.randomUUID()});
      const p=await editor.mutation('prestations',null,{designation:'Nouvelle campagne prestation',digue_id:before.digue,
        type_prestation_id:before.prest.type_prestation_id,prestataire_id:before.prest.prestataire_id,
        technicien_id:before.prest.technicien_id,statut_id:before.prest.statut_id,date_debut:'2026-12-22',date_fin:'2026-12-22'},{creation_id:crypto.randomUUID(),heriter_parent:true});
      store.close();
      return {counts:data.pointer.manifest.effectifs,original:await draft.uploads.original.text(),
        retained:data.records['observations/'+before.observation.id].state.revision,ids:[d.id,o.id,p.id]};
    },before);
    for (const family of ['desordres','observations','prestations','photos']) expect(result.counts[family]).toBe(0);
    expect(result.counts.cours_eau).toBe(before.counts.cours_eau);
    expect(result.original).toBe('original non rapproché');
    expect(result.retained).toBe(before.observation.revision);
    await context.setOffline(false);
    await expect(page.locator('[data-count=synced]')).toHaveText('3',{timeout:90000});
    const checked=await page.evaluate(async({before,result})=>{
      const read=async(f,id)=>(await GemapiEditing.loadForm(f,id)).objet;
      return {historic:(await read('observations',before.observation.id)).revision,
        created:await Promise.all(['desordres','observations','prestations'].map((f,i)=>read(f,result.ids[i])))};
    },{before,result});
    try {
      expect(checked.historic).toBe(before.observation.revision);
      expect(checked.created.map(s=>s.id)).toEqual(result.ids);
      expect(checked.created[1].champs.desordre_id).toBe(result.ids[0]);
    } finally {
      // Le banc Chromium partage sa base jetable entre les fichiers de tests.
      // Retirer seulement les trois témoins créés par ce scénario.
      await page.evaluate(async ids=>{
        for (const [family,id] of [['observations',ids[1]],['desordres',ids[0]],['prestations',ids[2]]]) {
          const {objet}=await GemapiEditing.loadForm(family,id);
          const removed=await GemapiEditing.sendWithReceipt("/api/edition/"+family+"/"+id,{
            method:"DELETE",headers:{"If-Match":'"'+objet.revision+'"'}});
          if (!removed.supprime) throw new Error("Témoin non supprimé : "+family);
        }
      },result.ids);
    }
  });

  test('Relief préparé à 50 cm, reprise des blocs et consultation hors connexion',async({page,context,baseURL},info)=>{
    test.setTimeout(360000);
    const {createLidarDistribution}=await import('../../services/plan-ign-raster/lidar-distribution.mjs');
    const {loadCacheProducts}=await import('../../services/plan-ign-raster/cache-products.mjs');
    const {syntheticLidarGeoTiff}=await import('../../services/plan-ign-raster/lidar-fixture.mjs');
    const catalogue=await loadCacheProducts(require('node:url').pathToFileURL(path.resolve('webapp/backend/gemapi_webapp/cartographic_caches.json')));
    const distribution=createLidarDistribution({getBlock(){throw new Error('Aucun appel IGN');}},catalogue.products.get('ign-lidar-hd-mnt'));
    const extents=await page.evaluate(()=>GemapiEditing.send('/api/lidar/emprises'));
    const policy=await page.evaluate(()=>GemapiEditing.send('/api/lidar/policy'));
    const area = row=>(row.bbox[2]-row.bbox[0])*(row.bbox[3]-row.bbox[1]);
    const root=extents.filter(row=>row.type==='SE').sort((a,b)=>area(a)-area(b))[0];
    const blocks=new Map(),reads=new Map();let rejectOnce=true,missingId,noCoverageId;
    const masks=new Map();
    await context.route('**/api/lidar/blocks/v1/plan',async route=>{
      const body=route.request().postDataJSON();
      const selection=JSON.stringify(body.ensembles);
      if (!masks.has(selection)) {
        const headers=route.request().headers();
        const response=await context.request.post('/api/lidar/masks/v1',{headers:{Origin:baseURL,'X-Gemapi-Context':headers['x-gemapi-context'],'X-Gemapi-CSRF':'1'},data:{ensembles:body.ensembles}});
        expect(response.ok()).toBe(true);
        masks.set(selection,await response.json());
      }
      const plan=distribution.plan({masks:masks.get(selection),view:body.vue});
      for (const block of plan.blocks) blocks.set(block.id,block);
      await route.fulfill({json:{...plan,policy_version:policy.policy_version,buffer_m:policy.buffer_m,ensembles:masks.get(selection).masks.map(({type,id,status})=>({type,id,status}))}});
    });
    await context.route('**/api/lidar/blocks/v1/read',async route=>{
      const {bloc}=route.request().postDataJSON();
      const block=blocks.get(bloc.id);expect(block.level).toBe(0);
      reads.set(bloc.id,(reads.get(bloc.id)||0)+1);
      if (!noCoverageId) noCoverageId=bloc.id;
      if (bloc.id===noCoverageId) return route.fulfill({status:204,headers:{'X-Lidar-Status':'NO_COVERAGE'}});
      if (rejectOnce) {rejectOnce=false;missingId=bloc.id;return route.fulfill({status:503,body:'indisponible'});}
      await route.fulfill({body:syntheticLidarGeoTiff(block,{value:42}),contentType:'image/geotiff',headers:{'X-Lidar-Status':'DATA'}});
    });
    await page.setViewportSize({width:390,height:844});
    await page.locator('#open-interface-settings').click();
    await page.locator('#interface-theme').selectOption('dark');
    await page.locator('#interface-settings .app-modal-close').click();
    await require('./fixtures/prepare-field').panel(page);
    await page.locator('#field-select').check();
    await page.locator('#field-selection input').evaluateAll((choices,id)=>{
      for(const row of choices) row.checked=row.name==='systemes' && row.value===id;
      choices[0].dispatchEvent(new Event('change',{bubbles:true}));
    },root.id);
    await page.locator('#field-history').uncheck();
    await page.locator('#field-lidar').check();
    await page.locator('#estimate-offline').click();
    await expect(page.locator('#field-estimate')).toContainText('LiDAR 50 cm',{timeout:90000});
    await page.screenshot({path:info.outputPath('bilan-lidar-mobile.png')});
    await page.locator('#prepare-offline').click();
    await expect(page.locator('#offline-status')).toContainText('LiDAR incomplet',{timeout:150000});
    expect(missingId).toBeTruthy();
    const downloaded=reads.size;
    await page.locator('#estimate-offline').click();
    await expect(page.locator('#field-estimate')).toContainText(`${downloaded-1} blocs déjà locaux`,{timeout:90000});
    await page.locator('#prepare-offline').click();
    await expect(page.locator('#offline-status')).toContainText('Préparation terminée',{timeout:150000});
    expect(reads.get(missingId)).toBe(2);
    expect([...reads.entries()].filter(([id,count])=>id!==missingId && count!==1)).toEqual([]);
    await page.locator('#close-offline-consultation-modal').click();
    await context.addInitScript(() => {
      Object.defineProperty(window, 'L', {configurable:true,set(leaflet) {
        Object.defineProperty(window,'L',{value:leaflet,writable:true,configurable:true});
        const createMap=leaflet.map;
        leaflet.map=(...args)=>window.qualificationMap=createMap(...args);
      }});
    });
    await page.goto('/carte?entity=systemes&id='+root.id);
    await expect(page.locator('#map-read-detail')).toBeVisible({timeout:45000});
    await expect(page.locator('#map-read-detail').getByRole('button',{name:/^Localiser/})).toHaveCount(0);
    // La fermeture de la fiche annule les requêtes de localisation en cours.
    // Attendre un cadrage effectif, pas seulement la présence du SE dans la vue nationale.
    await expect.poll(()=>page.evaluate(bbox=>{
      LidarCanvas.defineProjection(proj4);
      const bounds=LidarCanvas.projectedBounds(window.qualificationMap,proj4);
      const span=Math.max(bbox[2]-bbox[0],bbox[3]-bbox[1]);
      return bounds[0]<=bbox[0] && bounds[1]<=bbox[1] && bounds[2]>=bbox[2] && bounds[3]>=bbox[3] &&
        Math.max(bounds[2]-bounds[0],bounds[3]-bounds[1])<10*span;
    },root.bbox),{timeout:30000}).toBe(true);
    await page.locator('#map-read-detail [data-role=close]').click();
    await expect(page.locator('#field-state')).toBeVisible({timeout:45000});
    await context.setOffline(true);
    await expect(page.locator('#field-state')).toContainText('Hors connexion',{timeout:45000});
    await page.locator('#toggle-map-legend').click();
    await page.locator('#lidar-toggle').check();
    await expect(page.locator('#lidar-status')).toContainText('bloc(s) LiDAR locaux',{timeout:90000});
    console.log('Relief préparé :',await page.locator('#lidar-status').innerText(),await page.evaluate(()=>({bounds:LidarCanvas.projectedBounds(window.qualificationMap,proj4),zoom:window.qualificationMap.getZoom()})));
    await expect(page.locator('#legend-territories #lidar-range')).toContainText('42.00');
    await page.getByRole('slider',{name:'Opacité du LiDAR'}).fill('54');
    await expect(page.locator('#lidar-opacity-label')).toHaveText('54 %');
    await page.locator('#lidar-range').scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('lidar-local-mobile.png')});
    await page.locator('#toggle-map-legend').click();
    await page.locator('.leaflet-control-zoom-in').click();
    await expect(page.locator('#lidar-status')).toContainText('bloc(s) LiDAR locaux',{timeout:90000});
    expect(reads.size).toBe(downloaded);
  });
});
