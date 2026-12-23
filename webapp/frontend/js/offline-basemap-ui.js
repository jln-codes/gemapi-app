(function (root, factory) {
  const store = root.OfflineBasemapStore || (typeof module === "object" && module.exports
    ? require("./offline-basemap-store.js") : null);
  const download = root.OfflineBasemapDownload || (typeof module === "object" && module.exports
    ? require("./offline-basemap-download.js") : null);
  const api = factory(root, store, download);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.OfflineBasemapUi = api;
})(typeof window !== "undefined" ? window : globalThis, function (root, storage, download) {
  "use strict";
  const TERRITORY = "00000000-0000-4000-8000-000000000002";
  const authorized = entry => entry.offline?.status === "available" && entry.offline.retention === "authorized";

  function ancestors(coords, minZoom) {
    const rows = [];
    for (let z = coords.z; z >= minZoom; z--) {
      const factor = 2 ** (coords.z-z);
      rows.push({key: z+"/"+Math.floor(coords.x/factor)+"/"+Math.floor(coords.y/factor),
        factor, x:coords.x % factor,y:coords.y % factor});
    }
    return rows;
  }

  function create({runtime = root, basemapApi = runtime.Basemap, store = storage.createStore(),
    contextKey = () => runtime.FieldTerrain?.scopeOwner, online = () => !runtime.FieldTerrain?.local && runtime.navigator.onLine,
    onProgress = () => {}} = {}) {
    let owner = null, active = null, paused = false, downloaded = 0, total = 0;
    const assertCurrent = key => {
      if (!key || key !== contextKey() || !online() || paused)
        throw new Error("Préparation des fonds interrompue ; tuiles conservées.");
    };
    const manager = download.createManager({store,origin:runtime.location.origin,
      cryptoObject:runtime.crypto, storageManager:runtime.navigator.storage,
      fetchImpl:async (...args) => {
        assertCurrent(owner);
        const response = await runtime.fetch(...args);
        assertCurrent(owner);
        return response;
      },onProgress:row => onProgress({...row,done:downloaded+row.verifiedCount,total})});
    runtime.navigator.serviceWorker?.addEventListener("message", event => {
      if (event.data?.type === "GEMAPI_BASEMAP_CONTEXT" && event.ports?.[0])
        event.ports[0].postMessage({contextKey:contextKey() || null});
    });
    async function saveCatalogue(payload) {
      const key = contextKey();
      if (!key) return;
      await runtime.navigator.locks.request("gemapi-basemap-catalogue:"+key,async()=>{
        const previous = await store.getCatalogue(key);
        if (key===contextKey()) await store.saveCatalogue(key,{...payload,
          offline_generations:previous?.offline_generations || {}, pending_mission:previous?.pending_mission || null});
      });
    }
    async function catalogue() {
      const response = await runtime.fetch("/api/basemaps",{cache:"no-store"});
      if (!response.ok) throw new Error("Catalogue des fonds indisponible.");
      const payload = await response.json();
      await saveCatalogue(payload);
      return payload;
    }
    async function getState() {
      const key = contextKey();
      if (!key) return null;
      const saved = await store.getCatalogue(key);
      if (!saved || key!==contextKey()) return null;
      const packages = {};
      for (const entry of saved.basemaps.filter(authorized)) {
        const generation = saved.offline_generations?.[entry.id];
        if (!generation) continue;
        const tiles = await store.inventory(key,entry.id,generation);
        if (!tiles.size) continue;
        packages[entry.id] = {url:"/__offline-basemaps/"+tiles.values().next().value.id+"/{z}/{x}/{y}",
          tiles, generation, partial:true, options:{minZoom:entry.zoom.native_min,
            maxNativeZoom:entry.zoom.native_max,maxZoom:entry.zoom.display_max}};
      }
      return key===contextKey()?{catalogue:saved,packages}:null;
    }
    async function estimate(ids, coverage, assertEstimate) {
      const key = contextKey(), payload = await catalogue(), plans = [];
      for (const id of ids) {
        assertEstimate();
        const entry = payload.basemaps.find(e=>e.id===id && authorized(e));
        if (!entry) throw new Error("Fond non autorisé.");
        const descriptor = await basemapApi.loadStrict(entry.delivery.url);
        const generation = await download.generationFor(download.sourceTemplate(descriptor,entry,runtime.location.origin),runtime.crypto);
        const plan = download.progressivePlan(coverage,entry);
        const present = await store.inventory(key,id,generation,new Set(plan.keys),true);
        assertEstimate();
        const remaining = plan.count-present.size;
        const estimate = await download.estimateStorage({count:remaining},entry.tile_format,runtime.navigator.storage);
        plans.push({entry,descriptor,generation,plan,present,remaining,estimate});
      }
      return {plans, key, remaining:plans.reduce((n,p)=>n+p.estimate.estimatedBytes,0),
        cached:plans.reduce((n,p)=>n+[...p.present.values()].reduce((sum,t)=>sum+t.size,0),0),
        reserve:Math.max(0,...plans.map(p=>p.estimate.safetyReserve))};
    }
    async function pending() {
      const key=contextKey();
      const saved=key && await store.getCatalogue(key);
      return key===contextKey()?saved?.pending_mission:null;
    }
    async function prepare(mission, pendingMission) {
      owner = mission.key; paused = false; downloaded=0;
      total=mission.plans.reduce((sum,row)=>sum+row.remaining,0);
      assertCurrent(owner);
      await runtime.navigator.locks.request("gemapi-basemap-catalogue:"+owner,async()=>{
        const saved=await store.getCatalogue(owner);
        assertCurrent(owner);
        await store.saveCatalogue(owner,{...saved,pending_mission:pendingMission});
      });
      await manager.requestPersistence().catch(()=>false);
      const generations = {};
      for (const row of mission.plans) {
        assertCurrent(owner);
        const {entry,descriptor,generation,plan} = row;
        const present = await store.inventory(owner,entry.id,generation,new Set(plan.keys),true);
        const missing = plan.keys.filter(key=>!present.has(key));
        for (let start=0;start<missing.length;start+=download.MAX_DOWNLOAD_TILES) {
          assertCurrent(owner);
          const {manifest} = await manager.prepare({entry,descriptor,contextKey:owner,territoryId:TERRITORY,
            bounds:plan.bounds,zoomMin:plan.zoomMin,zoomMax:plan.zoomMax,
            plannedKeys:missing.slice(start,start+download.MAX_DOWNLOAD_TILES)});
          active = manifest.id;
          assertCurrent(owner);
          const done = await manager.run(active,owner);
          active = null;
          downloaded+=done.verifiedCount;
          if (done.state!=="ready") throw new Error("Fonds interrompus ; relancer l’estimation pour reprendre.");
        }
        assertCurrent(owner);
        const checked = await store.inventory(owner,entry.id,generation,new Set(plan.keys),true);
        if (checked.size!==plan.count) throw new Error("Couverture locale incomplète ; relancer l’estimation.");
        generations[entry.id] = generation;
      }
      assertCurrent(owner);
      return {key:owner,generations};
    }
    async function activate(prepared) {
      assertCurrent(prepared.key);
      await runtime.navigator.locks.request("gemapi-basemap-catalogue:"+prepared.key,async()=>{
        const saved = await store.getCatalogue(prepared.key);
        assertCurrent(prepared.key);
        await store.saveCatalogue(prepared.key,{...saved,offline_generations:{...saved.offline_generations,...prepared.generations},pending_mission:null});
      });
      runtime.dispatchEvent(new Event("gemapi:field-basemaps"));
    }
    async function pause() {
      paused = true;
      if (active && owner) await manager.pause(active,owner);
    }
    return {getState,saveCatalogue,catalogue,estimate,prepare,activate,pause,pending};
  }
  return {create,ancestors,authorized,geometryBounds:download?.geometryBounds};
});
