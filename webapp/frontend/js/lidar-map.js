/* LiDAR thematic layer. Visible patrimoine, scoped L2c transport, local numeric blocks. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LidarMap = api;
})(globalThis, function () {
  "use strict";
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const GRID = "epsg2154-050cm-512-v1";
  const MAX_BLOCKS = 128, MAX_MEMORY_BYTES = 24 * 1024 * 1024;
  // Bounding boxes only preselect candidates. L2c remains the authority for
  // exact masks, contributors and read permissions; no spatial parent is inferred.
  function visibleEnsembles(source, bbox, bufferM = 25) {
    if (Array.isArray(source)) {
      return source.filter(row => row.bbox[0] - bufferM <= bbox[2] && row.bbox[2] + bufferM >= bbox[0] &&
        row.bbox[1] - bufferM <= bbox[3] && row.bbox[3] + bufferM >= bbox[1]).map(({type, id}) => ({type, id}));
    }
    const {hierarchy, geometries} = source;
    if (!Array.isArray(hierarchy?.systemes) || geometries?.version !== 1 ||
        geometries.crs?.srid !== 2154 || !Array.isArray(geometries.troncons) ||
        !Array.isArray(geometries.zones_stockage)) {
      throw new Error("Emprises patrimoniales LiDAR indisponibles.");
    }
    const digues = new Map();
    for (const systeme of hierarchy.systemes) {
      for (const digue of systeme.digues || []) {
        if (digues.has(digue.id) && digues.get(digue.id) !== systeme.id) {
          throw new Error("Parent patrimonial ambigu.");
        }
        digues.set(digue.id, systeme.id);
      }
    }
    const selected = new Map();
    function add(type, id) {
      if (!UUID.test(id || "")) throw new Error("Identité patrimoniale LiDAR invalide.");
      selected.set(`${type}:${id.toLowerCase()}`, { type, id: id.toLowerCase() });
    }
    for (const row of [...geometries.troncons, ...geometries.zones_stockage]) {
      const box = row.bbox;
      if (!box) continue; // No usable extent: never invent a geometry.
      if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) ||
          box[0] > box[2] || box[1] > box[3]) throw new Error("Emprise patrimoniale invalide.");
      // Include the authoritative installation buffer in
      // the viewport prefilter so objects just outside the view are not lost.
      if (box[0] - bufferM > bbox[2] || box[2] + bufferM < bbox[0] ||
          box[1] - bufferM > bbox[3] || box[3] + bufferM < bbox[1]) continue;
      if (row.digue_id) add("SE", digues.get(row.digue_id));
      if (row.amenagement_hydraulique_id) add("AH", row.amenagement_hydraulique_id);
    }
    if (selected.size > 1024) throw new Error("Trop d’ensembles pour une demande LiDAR bornée.");
    return [...selected.values()].sort((a, b) =>
      a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  }
  let libraryLoad;
  async function loadLibraries() {
    if (!globalThis.GeoTIFF) {
      libraryLoad ||= new Promise((resolve,reject) => {
        const script = document.createElement("script");
        script.src = "/static/vendor/geotiff/geotiff.js";
        script.onload = resolve;
        script.onerror = () => { script.remove(); libraryLoad = null; reject(new Error("Bibliothèque LiDAR indisponible.")); };
        document.head.append(script);
      });
      await libraryLoad;
    }
    return {proj4:globalThis.proj4, geotiff:globalThis.GeoTIFF};
  }
  function post(runtime, resource, body, signal) {
    return runtime.fetch(`/api/lidar/blocks/v1/${resource}`, {method:"POST",cache:"no-store",signal,
      headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  }
  async function fetchBlock(runtime, body, block, core, geotiff, signal) {
    const response = await post(runtime,"read",{...body,bloc:{id:block.id,ix:block.ix,iy:block.iy}},signal);
    if (response.status===204 && response.headers.get("X-Lidar-Status")==="NO_COVERAGE")
      return {status:"NO_COVERAGE",bytes:null};
    const status = response.headers.get("X-Lidar-Status");
    if (!response.ok || response.headers.get("Content-Type")?.split(";")[0]!=="image/geotiff" || !["DATA","NO_DATA"].includes(status))
      throw Object.assign(new Error(`Bloc LiDAR : HTTP ${response.status}`),{status:response.status});
    const bytes = await response.arrayBuffer();
    const decoded = await core.decodeBlock(bytes,block,geotiff);
    return {status,bytes,decoded,cache:response.headers.get("X-Cache")};
  }
  const overlap = (a,b) => a[0]<b[2] && a[1]<b[3] && a[2]>b[0] && a[3]>b[1];
  // Plans natifs, avec subdivision alignée sur la grille si les limites
  // existantes contraignent le serveur à proposer une vue moins fine.
  async function estimateMission({runtime,ensembles,extents,policy,store,core,assertCurrent=()=>{}}) {
    const plans = [], blocks = new Map(), diagnostics = new Map();
    const contextKey = runtime.context.key;
    const bounds = new Map(extents.map(row=>[`${row.type}:${row.id}`,row.bbox]));
    const size = core.SIDE;
    const padded = box => box.map((v,i)=>(i<2?Math.floor((v-policy.buffer_m)/size):Math.ceil((v+policy.buffer_m)/size))*size);
    const selection = ensembles.map(row=>({...row,box:bounds.get(`${row.type}:${row.id}`)}));
    if (policy.contract_version!==1 || !Number.isSafeInteger(policy.policy_version) || policy.policy_version<1 ||
        !Number.isSafeInteger(policy.buffer_m) || policy.buffer_m<5 || policy.buffer_m>100) throw new Error("Politique LiDAR invalide.");
    let requests = 0, bytes = 0, metadata = 0, generation;
    async function partition(selected, bbox) {
      assertCurrent();
      if (++requests>512) throw new Error("Périmètre LiDAR exceptionnellement étendu. Réduisez la sélection.");
      const body = {ensembles:selected.map(({type,id})=>({type,id})),vue:{crs:"EPSG:2154",bbox,level:0},policy_version:policy.policy_version};
      const response = await post(runtime,"plan",body);
      if (!response.ok) throw new Error(`Planification LiDAR : HTTP ${response.status}`);
      const plan = await response.json();
      assertCurrent();
      core.validatePlan(plan);
      if (typeof plan.generation!=="string" || generation!==undefined && generation!==plan.generation)
        throw new Error("Génération LiDAR modifiée. Recalculez le bilan.");
      generation=plan.generation;
      if (plan.policy_version!==policy.policy_version || plan.buffer_m!==policy.buffer_m)
        throw new Error("Politique LiDAR modifiée. Recalculez le bilan.");
      if (plan.level!==0 || plan.resolution_m!==0.5) {
        const axis = bbox[2]-bbox[0]>=bbox[3]-bbox[1]?0:1;
        let midpoint = Math.floor((bbox[axis]+bbox[axis+2])/(2*size))*size;
        if (midpoint<=bbox[axis] || midpoint>=bbox[axis+2]) midpoint=Math.floor(bbox[axis]+bbox[axis+2])/2;
        if (midpoint<=bbox[axis] || midpoint>=bbox[axis+2])
          throw new Error("Les limites de planification empêchent la préparation native à 50 cm de cette zone.");
        const left=[...bbox],right=[...bbox]; left[axis+2]=right[axis]=midpoint;
        for (const part of [left,right]) {
          const relevant=selected.filter(row=>!row.box || overlap(padded(row.box),part));
          if (relevant.length) await partition(relevant,part);
        }
        return;
      }
      for (const row of plan.ensembles || []) diagnostics.set(`${row.type}:${row.id}`,row.status);
      plans.push({body,plan});
      metadata += new TextEncoder().encode(JSON.stringify(plan)).byteLength;
      for (const block of plan.blocks) if (!blocks.has(block.id)) {
        blocks.set(block.id,{block,body});
        bytes += core.blockGeometry(block).width*core.blockGeometry(block).height*4;
      }
      if (metadata>store.maxBytes) throw new Error("Inventaire LiDAR exceptionnellement volumineux. Réduisez la sélection.");
    }
    // Une demande regroupe les ensembles qui se recouvrent. Les groupes
    // bornent aussi les tailles de masques transmises au renderer.
    for (let offset=0;offset<selection.length;offset+=32) {
      const batch=selection.slice(offset,offset+32);
      const boxes=batch.filter(row=>row.box).map(row=>padded(row.box));
      const bbox=boxes.length?[Math.min(...boxes.map(b=>b[0])),Math.min(...boxes.map(b=>b[1])),
        Math.max(...boxes.map(b=>b[2])),Math.max(...boxes.map(b=>b[3]))]:[0,0,size,size];
      await partition(batch,bbox);
    }
    let cached=0, remaining=0, available=0, noCoverage=0, noData=0;
    for (const {block} of blocks.values()) {
      assertCurrent();
      const local=await store.getBlock(contextKey,block);
      if (local) {
        cached += local.bytes?.byteLength || 0;
        available++;
        if (local.status==="NO_COVERAGE") noCoverage++;
        if (local.status==="NO_DATA") noData++;
      } else {
        const {width,height}=core.blockGeometry(block);
        remaining += Math.ceil(width*height*4*1.1)+2048;
      }
    }
    const mission = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify({ensembles,plans:plans.map(({body,plan})=>[body,plan.generation,plan.blocks.map(b=>b.id),plan.mask])})))),b=>b.toString(16).padStart(2,"0")).join("");
    const used=await store.usage(contextKey);
    return {mission,plans,blocks,bytes,metadata,cached,remaining,available,noCoverage,noData,
      empty:[...diagnostics.values()].filter(status=>status==="EMPTY").length,
      anomalies:[...diagnostics.values()].filter(status=>status==="ANOMALY").length,
      fits:used+remaining<=store.maxBytes};
  }
  async function downloadMission({runtime,mission,store,core,assertCurrent=()=>{},onProgress=()=>{}}) {
    const {geotiff}=await loadLibraries();
    const contextKey=runtime.context.key;
    // Conserver l’inventaire intégral même si un téléchargement s’interrompt.
    for (const {body,plan} of mission.plans) {
      assertCurrent();
      await store.putPlan(contextKey,body.ensembles,body.vue.bbox,plan,mission.mission);
    }
    const counts={total:mission.blocks.size,done:0,noCoverage:0,noData:0,failed:0};
    for (const {body,block} of mission.blocks.values()) {
      assertCurrent();
      try {
        const existing=await store.getBlock(contextKey,block);
        const value=existing || await fetchBlock(runtime,body,block,core,geotiff);
        assertCurrent();
        await store.putBlock(contextKey,block,value.bytes,value.status,true);
        counts.done++;
        if (value.status==="NO_COVERAGE") counts.noCoverage++;
        if (value.status==="NO_DATA") counts.noData++;
      } catch(error) {
        assertCurrent();
        if ([401,403].includes(error.status)) throw error;
        counts.failed++;
      }
      onProgress({...counts});
    }
    // Vérifier l’inventaire après les acquisitions. Un changement du masque
    // peut ajouter des blocs sans rendre les anciens identifiants invalides.
    for (const {body,plan} of mission.plans) {
      assertCurrent();
      const response=await post(runtime,"plan",body);
      if (!response.ok) throw new Error("Couverture LiDAR à vérifier. Les blocs reçus sont conservés.");
      const fresh=await response.json();
      core.validatePlan(fresh);
      if (fresh.generation!==plan.generation || fresh.policy_version!==plan.policy_version || fresh.level!==0 ||
          JSON.stringify(fresh.blocks)!==JSON.stringify(plan.blocks) || JSON.stringify(fresh.mask)!==JSON.stringify(plan.mask))
        throw Object.assign(new Error("Le périmètre LiDAR a changé pendant le téléchargement. Recalculez le bilan."),{stale:true});
    }
    return counts;
  }
  function create({ map, L, proj4, geotiff, core, canvas, runtime, getPatrimoine, loadLibraries,
    offline = globalThis.OfflineRuntime, storage = globalThis.OfflineBasemapStore, getMission = () => null,
    documentObject = document, navigatorObject = navigator, onMetrics = () => {} }) {
    if (!map || !runtime?.context || !runtime.can("business.read") || !L || ((!proj4 || !geotiff) && !loadLibraries) ||
        !core || !canvas || (storage && !storage.createLidarStore) || typeof getPatrimoine !== "function") {
      throw new Error("Contexte cartographique LiDAR indisponible.");
    }
    const $ = id => documentObject.getElementById(id);
    const widget = $("lidar-legend-item"), toggle = $("lidar-toggle"), controls = $("lidar-legend-controls");
    const status = $("lidar-status"), rangeOutput = $("lidar-range");
    if (!widget || !toggle || !controls) throw new Error("Légende LiDAR absente.");
    const store = storage?.createLidarStore({ core });
    const contextKey = runtime.context.key;
    let patrimoine = null;
    const state = { enabled: false, selection: [], memory: new Map(), current: new Map(),
      sampled: null, generation: 0, controller: null, timer: null, overlay: null,
      networkBytes: 0, lastPlan: null, disposed: false,
      metrics: { planned: 0, loaded: 0, pending: 0, planMs: 0, readMs: 0,
        decodeMs: 0, sampleMs: 0, colorMs: 0, totalMs: 0, networkBytes: 0,
        memoryBytes: 0, cache: { MEMORY: 0, LOCAL: 0, HIT: 0, WAIT: 0, MISS: 0 } } };
    function emit() {
      state.metrics.networkBytes = state.networkBytes;
      state.metrics.memoryBytes = [...state.memory.values()].reduce((sum, row) => sum + row.bytes, 0)
        + (state.sampled?.samples.byteLength || 0);
      onMetrics({ ...state.metrics, cache: { ...state.metrics.cache } });
    }
    function say(message, error = false) {
      status.textContent = message;
      status.classList.toggle("error", error);
    }
    function knownOffline() {
      return navigatorObject.onLine === false || offline?.isOffline?.() === true;
    }
    function current(token) {
      if (state.disposed || !state.enabled || token !== state.generation ||
          state.controller?.signal.aborted || !runtime.isActive()) {
        throw new DOMException("Vue obsolète", "AbortError");
      }
    }
    function cancel() {
      state.generation++;
      clearTimeout(state.timer);
      state.controller?.abort(); state.controller = null;
    }
    function clear() { state.overlay?.clear(); state.sampled = null; state.range = null; state.current.clear(); rangeOutput.textContent = "Aucune altitude"; emit(); }
    function trim(needed) {
      for (const key of state.memory.keys()) {
        if (memoryBytes() <= MAX_MEMORY_BYTES && state.memory.size <= MAX_BLOCKS) break;
        if (!needed.has(key)) state.memory.delete(key);
      }
      while (memoryBytes() > MAX_MEMORY_BYTES || state.memory.size > MAX_BLOCKS) state.memory.delete(state.memory.keys().next().value);
    }
    function memoryBytes() { return [...state.memory.values()].reduce((sum, block) => sum + block.bytes, 0); }
    function recolor() {
      if (!state.sampled || !state.overlay) return;
      const start = performance.now();
      const chosen = canvas.paint(state.overlay, core, state.sampled);
      state.range = chosen;
      rangeOutput.textContent = chosen ? `${chosen.min.toFixed(2)} – ${chosen.max.toFixed(2)} m` :
        "Aucune altitude valide";
      state.metrics.colorMs = performance.now() - start;
      emit();
    }
    const request = (resource,body,signal) => post(runtime,resource,body,signal);
    async function planView(body, token, signal) {
      if (knownOffline()) {
        const local = await store?.findPlan(contextKey, null, body.vue.bbox, body.vue.level);
        current(token);
        if (!local) return null;
        state.selection = local.ensembles.map(({ type, id }) => ({ type, id }));
        return { ...local, blocks: local.blocks.filter(block =>
          block.bbox[0] < body.vue.bbox[2] && block.bbox[2] > body.vue.bbox[0] &&
          block.bbox[1] < body.vue.bbox[3] && block.bbox[3] > body.vue.bbox[1]) };
      }
      const response = await request("plan", body, signal);
      if (!response.ok) throw new Error(`Planification LiDAR : HTTP ${response.status}`);
      const text = await response.text();
      state.networkBytes += new TextEncoder().encode(text).byteLength;
      const plan = JSON.parse(text);
      current(token);
      core.validatePlan(plan);
      if (plan.policy_version !== body.policy_version || !Number.isSafeInteger(plan.buffer_m) || plan.buffer_m < 5 || plan.buffer_m > 100)
        throw new Error('Révision du plan LiDAR incompatible.');
      try { await store?.putPlan(contextKey, state.selection, body.vue.bbox, plan); }
      catch (error) { say(`Plan local non conservé : ${error.message}`, true); }
      return plan;
    }
    async function readBlock(block, body, token, signal) {
      let local = null;
      try { local = await store?.getBlock(contextKey, block); }
      catch (error) { say(`Stockage local indisponible : ${error.message}`, true); }
      current(token);
      if (local) {
        if (local.status === "NO_COVERAGE") return { status: "NO_COVERAGE" };
        try {
          const decoded = await core.decodeBlock(local.bytes, block, geotiff);
          current(token);
          state.metrics.cache.LOCAL++;
          return { status: local.status, decoded };
        } catch (_) {
          await store?.dropBlock(contextKey, block);
          if (knownOffline()) return { status: "MISSING" };
        }
      }
      if (knownOffline()) return { status: "MISSING" };
      const start = performance.now();
      const value = await fetchBlock(runtime,body,block,core,geotiff,signal);
      state.metrics.decodeMs += performance.now()-start;
      state.networkBytes += value.bytes?.byteLength || 0;
      current(token);
      try { await store?.putBlock(contextKey,block,value.bytes,value.status); }
      catch (error) { say(`Bloc affiché mais non conservé localement : ${error.message}`, true); }
      if (Object.hasOwn(state.metrics.cache,value.cache)) state.metrics.cache[value.cache]++;
      return value;
    }
    async function loadPrepared(body,token,mission) {
      if (mission.stale) { say("Patrimoine modifié depuis la préparation LiDAR. Repréparez le relief en ligne.",true); return; }
      const {plans,complete}=await store.preparedPlans(contextKey,mission,body.vue.bbox);
      current(token);
      if (!plans.length) {
        say(!complete || mission.anomalies || !mission.verified ? "Préparation LiDAR incomplète dans cette vue." :
          mission.expected===0 ? "Aucun masque de relief contributif dans le dossier." : "Aucun bloc LiDAR préparé dans cette vue.",!complete || Boolean(mission.anomalies) || !mission.verified);
        return;
      }
      // Une couche de rendu par lot, avec fusion des pixels numériques valides.
      // La résolution des fichiers reste native, même à faible zoom.
      let merged=null, missing=0, noCoverage=0, noData=0;
      const seen=new Set(), loaded=new Set();
      for (const plan of plans) {
        const localBlocks=new Map();
        for (const block of plan.blocks.filter(block=>overlap(block.bbox,body.vue.bbox))) {
          current(token);
          const first=!seen.has(block.id); seen.add(block.id);
          try {
            const value=await store.getBlock(contextKey,block);
            current(token);
            if (!value) { if(first) missing++; continue; }
            if (value.status==="NO_COVERAGE") { if(first) noCoverage++; continue; }
            if (value.status==="NO_DATA" && first) noData++;
            const decoded=await core.decodeBlock(value.bytes,block,geotiff);
            const key=core.key(block.ix,block.iy);
            if (!localBlocks.has(key)) localBlocks.set(key,[]);
            localBlocks.get(key).push(decoded); loaded.add(block.id);
          } catch(error) { if(error.name==="AbortError") throw error; if(first) missing++; }
        }
        if (!localBlocks.size) continue;
        const sampled=await canvas.sampleView({map,proj4,core,blocks:localBlocks,mask:plan.mask,assertCurrent:()=>current(token)});
        if (!merged) merged=sampled;
        else for(let i=0;i<sampled.samples.length;i++) if(Number.isFinite(sampled.samples[i])) merged.samples[i]=sampled.samples[i];
      }
      current(token);
      if (!seen.size) { say("Aucun relief contributif dans cette vue."); return; }
      if (merged) { state.overlay.reset(); state.sampled=merged; recolor(); }
      say(`${loaded.size}/${seen.size} bloc(s) LiDAR locaux · ${noCoverage} sans couverture · ${noData} sans altitude${missing?` · ${missing} manquant(s)`:""}${!complete || mission.anomalies || !mission.verified?" · préparation incomplète ou à vérifier":""}.`,Boolean(missing || !complete || mission.anomalies || !mission.verified));
    }
    async function load() {
      cancel();
      if (!state.enabled) return;
      clear();
      state.selection = [];
      if (knownOffline() && !store) { say("Le relief nécessite une connexion active."); return; }
      const token = state.generation, controller = new AbortController();
      state.controller = controller;
      const started = performance.now();
      try {
        const body = { ensembles: [],
          vue: { crs: "EPSG:2154", bbox: canvas.projectedBounds(map, proj4) } };
        body.vue.level = canvas.viewLevel(map, body.vue.bbox);
        const mission=getMission();
        if (knownOffline() && mission && store) { await loadPrepared(body,token,mission); return; }
        if (!knownOffline()) {
          say("Lecture des emprises patrimoniales…");
          const source = patrimoine || await getPatrimoine({ signal: controller.signal });
          current(token);
          patrimoine = source;
          const policyResponse = await runtime.fetch('/api/lidar/policy', { cache: 'no-store', signal: controller.signal });
          if (!policyResponse.ok) throw new Error('Réglage du buffer LiDAR indisponible.');
          const policy = await policyResponse.json();
          current(token);
          if (policy.contract_version !== 1 || !Number.isSafeInteger(policy.policy_version) || policy.policy_version < 1 || !Number.isSafeInteger(policy.buffer_m) || policy.buffer_m < 5 || policy.buffer_m > 100)
            throw new Error('Buffer LiDAR invalide.');
          body.policy_version = policy.policy_version;
          state.selection = visibleEnsembles(source, body.vue.bbox, policy.buffer_m);
          if (!state.selection.length) { say("Aucun SE/AH dans cette fenêtre cartographique."); return; }
          body.ensembles = state.selection;
        }
        say(knownOffline() ? "Lecture des blocs locaux…" : "Chargement du relief LiDAR…");
        const planStart = performance.now();
        const plan = await planView(body, token, controller.signal);
        current(token);
        state.metrics.planMs = performance.now() - planStart;
        if (!plan) { say("Données LiDAR non disponibles hors connexion pour cette zone."); return; }
        core.validatePlan(plan);
        body.ensembles = state.selection;
        state.lastPlan = plan;
        body.policy_version = plan.policy_version;
        state.metrics.planned = plan.blocks.length;
        state.metrics.loaded = 0;
        state.metrics.pending = plan.blocks.length;
        state.metrics.decodeMs = 0;
        state.metrics.cache = { MEMORY: 0, LOCAL: 0, HIT: 0, WAIT: 0, MISS: 0 };
        const anomaly = plan.ensembles?.filter(row => row.status === "ANOMALY") || [];
        if (!plan.blocks.length) {
          say(anomaly.length ? `${anomaly.length} ensemble(s) en anomalie ; aucun bloc acquis.` :
            plan.ensembles?.every(row => row.status === "EMPTY") ?
              "Aucun relief contributif pour la sélection." : "Aucun bloc LiDAR dans cette vue.",
          Boolean(anomaly.length));
          emit(); return;
        }
        const needed = new Set(plan.blocks.map(block => block.id));
        const readStart = performance.now();
        let cursor = 0, missing = 0, noCoverage = 0, noData = 0, failures = 0;
        const worker = async () => {
          while (cursor < plan.blocks.length) {
            current(token);
            const block = plan.blocks[cursor++];
            try {
              let decoded = state.memory.get(block.id);
              let blockStatus = "DATA";
              if (decoded) {
                state.memory.delete(block.id); state.memory.set(block.id, decoded);
                state.metrics.cache.MEMORY++;
                blockStatus = decoded.lidarStatus || "DATA";
              } else {
                const result = await readBlock(block, body, token, controller.signal);
                blockStatus = result.status;
                decoded = result.decoded;
              }
              current(token);
              if (blockStatus === "MISSING") missing++;
              else if (blockStatus === "NO_COVERAGE") noCoverage++;
              else if (decoded) {
                if (blockStatus === "NO_DATA") noData++;
                decoded.lidarStatus = blockStatus;
                state.memory.set(block.id, decoded);
                trim(needed);
                const key = core.key(block.ix, block.iy);
                if (!state.current.has(key)) state.current.set(key, []);
                state.current.get(key).push(decoded);
                state.metrics.loaded++;
              }
            } catch (error) {
              if (error.name === "AbortError") throw error;
              failures++;
            }
            state.metrics.pending--;
            emit();
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, plan.blocks.length) }, worker));
        current(token);
        state.metrics.readMs = performance.now() - readStart;
        if (state.current.size) {
          state.overlay.reset();
          const sampleStart = performance.now();
          state.sampled = await canvas.sampleView({ map, proj4, core,
            blocks: state.current, mask: plan.mask, assertCurrent: () => current(token) });
          state.metrics.sampleMs = performance.now() - sampleStart;
          recolor();
        }
        current(token);
        state.metrics.totalMs = performance.now() - started;
        const completeness = !store ? {ready: true} : await store.inspectPlan(contextKey, plan)
          .catch(() => ({ ready: false }));
        const partial = missing || failures || !completeness.ready || plan.partialView;
        say(partial ? `${failures ? "Erreur de chargement ; " : ""}${state.metrics.loaded}/${plan.blocks.length} bloc(s) affiché(s) ; cache local incomplet${
          knownOffline() ? " hors connexion" : ""}.` :
          noCoverage === plan.blocks.length ? "Absence de couverture IGN dans cette vue." :
            noData === plan.blocks.length || !state.range ? "Blocs reçus, sans altitude utile dans cette vue." :
            anomaly.length ? `Relief affiché ; ${anomaly.length} ensemble(s) en anomalie.` :
              `${state.metrics.loaded} bloc(s) LiDAR affiché(s) ; affichage terminé.`,
        Boolean(failures || anomaly.length));
        emit();
      } catch (error) {
        if (error.name !== "AbortError") say(error.message, true);
      }
    }
    function schedule() {
      cancel();
      clear();
      if (state.enabled) {
        say("Chargement du relief LiDAR…");
        state.timer = setTimeout(load, 220);
      }
    }
    function invalidatePatrimoine() {
      patrimoine = null;
      schedule();
    }
    function deactivate() {
      cancel();
      state.enabled = false;
      state.overlay?.remove(); state.overlay = null;
      state.memory.clear(); clear();
      say("Relief désactivé.");
    }
    async function activate() {
      try {
        if (!proj4 || !geotiff) ({proj4, geotiff} = await loadLibraries());
        if (state.disposed || !toggle.checked || state.enabled) return;
        canvas.defineProjection(proj4);
      } catch (error) {
        if (!state.disposed && toggle.checked) {
          toggle.checked = false; controls.hidden = false; say(error.message, true);
        }
        return;
      }
      state.enabled = true;
      state.overlay = canvas.createOverlay(map, L);
      state.overlay.canvas.style.opacity = String(Number($("lidar-opacity").value) / 100);
      controls.hidden = false;
      invalidatePatrimoine();
    }
    const listeners = new AbortController();
    toggle.addEventListener("change", () => {
      if (toggle.checked) activate(); else { controls.hidden = true; deactivate(); }
    }, {signal: listeners.signal});
    $("lidar-opacity").addEventListener("input", () => {
      const value = Number($("lidar-opacity").value);
      $("lidar-opacity-label").value = `${value} %`;
      if (state.overlay) state.overlay.canvas.style.opacity = String(value / 100);
    }, {signal: listeners.signal});
    map.on("movestart zoomstart", cancel);
    map.on("moveend zoomend resize", schedule);
    const onNetwork = () => { if (state.enabled) invalidatePatrimoine(); };
    globalThis.addEventListener("gemapi-dev:network-state", onNetwork);
    globalThis.addEventListener("online", onNetwork);
    globalThis.addEventListener("offline", onNetwork);
    function dispose() {
      if (state.disposed) return;
      listeners.abort();
      toggle.checked = false; controls.hidden = true; widget.hidden = true;
      deactivate(); state.disposed = true;
      map.off("movestart zoomstart", cancel);
      map.off("moveend zoomend resize", schedule);
      globalThis.removeEventListener("gemapi-dev:network-state", onNetwork);
      globalThis.removeEventListener("online", onNetwork);
      globalThis.removeEventListener("offline", onNetwork);
    }
    globalThis.addEventListener("gemapi-dev:context-closed", dispose, { once: true, signal: listeners.signal });
    globalThis.addEventListener("pagehide", dispose, { once: true, signal: listeners.signal });
    widget.hidden = false;
    return { state, invalidatePatrimoine, schedule, dispose };
  }
  return { create, visibleEnsembles, loadLibraries, estimateMission, downloadMission, GRID, MAX_BLOCKS };
});
