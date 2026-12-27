/* Carte conserve son éditeur. Seules les lectures et la destination durable des saisies changent. */
(() => {
  "use strict";
  const api = GemapiEditing, ops = FieldOperations, $ = s => document.querySelector(s);
  const marker = "gemapi:projection-active", obsoleteMarker = "gemapi:projection-antérieures";
  const modal = $("#offline-consultation-modal"), state = $("#field-state"), status = $("#offline-status");
  const selection = $("#field-selection"), limit = $("#field-limit"), estimate = $("#estimate-offline");
  const all = $("#field-all"), specific = $("#field-select"), history = $("#field-history"), relief = $("#field-lidar");
  const fonds = $("#field-fonds"), fondsChoices = $("#field-fonds-choices"), pauseFonds = $("#pause-field-fonds");
  const download = $("#prepare-offline"), summary = $("#field-estimate"), retry = $("[data-synchronize-now]");
  const bytes = n => {
    if (n == null) return "inconnu";
    const [value,unit] = n >= 1e6 ? [n/1e6,"Mo"] : n >= 1000 ? [n/1000,"ko"] : [n,"octets"];
    return new Intl.NumberFormat("fr-FR",{maximumFractionDigits:2}).format(value)+" "+unit;
  };
  const notify = new BroadcastChannel("gemapi-projection");
  let session, current, repaint, selected, resume, plan, timer, incomplete = "", busy = false;
  let disconnected = false, queued = false, writing, returnFocus, basemapNotice="";
  let opening=0, loading=false, fondsAvailable=false;
  const unreachable = error => error instanceof TypeError ||
    ([502,503,504].includes(error.status) && !error.message.startsWith("Capacité"));
  const live = s => !!s && session === s;
  const online = s => live(s) && !disconnected && !!s.context && s.context === api.context();
  function obsoleteDossiers() {
    try { const values = JSON.parse(localStorage.getItem(obsoleteMarker)); return Array.isArray(values) ? values : []; }
    catch (_) { return []; }
  }
  function remember(s) {
    try {
      const previous = JSON.parse(localStorage.getItem(marker));
      if (previous?.identity && !ops.compatible({identite:previous.identity}) &&
          previous.identity.proprietaire !== s?.identity.proprietaire) {
        const archives = obsoleteDossiers().filter(row=>row.identity.proprietaire!==previous.identity.proprietaire);
        localStorage.setItem(obsoleteMarker,JSON.stringify([...archives,previous]));
      }
      if (s) localStorage.setItem(marker,JSON.stringify({identity:s.identity,login:s.login}));
      else localStorage.removeItem(marker);
    } catch { status.textContent = "Le navigateur ne permet pas de mémoriser le périmètre."; }
  }
  function reset() {
    clearTimeout(timer);
    session?.store.close();
    void window.FieldBasemaps?.pause().catch(()=>{});
    session = current = plan = null;
    dispatchEvent(new Event("gemapi:field-relief"));
    busy = queued = disconnected = false;
    incomplete = "";
    writing = null;
    close();
    selection.replaceChildren();
    fonds.checked=false;fondsAvailable=false;
    fondsChoices.querySelectorAll("label").forEach(el=>el.remove());
    $("#field-fonds-local").textContent="";
    summary.textContent = status.textContent = "";
    render();
  }
  async function reload(s) {
    const data = await s.store.read();
    if (!live(s)) return;
    current = data;
    s.map = FieldMap.create(data,s.store);
    s.editor = ops.adapter(s.store, () => data);
    render();
    dispatchEvent(new Event("gemapi:field-relief"));
  }
  async function checkReliefPolicy(s) {
    const mission = current?.pointer.lidarMission;
    if (!online(s) || !mission || mission.stale) return;
    const policy = await api.send("/api/lidar/policy");
    if (online(s) && (mission.policyVersion !== policy.policy_version || mission.bufferM !== policy.buffer_m)) {
      await s.store.updateLidarMission(mission.key,{stale:true});
      await reload(s);
    }
  }
  async function connect(account, catalogue) {
    const context = account.context;
    const valid = () => api.context() === context;
    try {
      const identity = await api.send("/api/terrain/identite");
      if (!valid()) return;
      const store = await FieldProjection.open(identity);
      if (!valid()) return store.close();
      const s = session = {store,identity,context,catalogue,login:account.login};
      if (await store.readActive() && live(s)) {
        await reload(s);
        if (!live(s)) return;
        remember(s);
        await checkReliefPolicy(s).catch(()=>{});
        schedule();
      } else if (live(s)) remember(null);
      render();
      dispatchEvent(new Event("gemapi:field-relief"));
      if (live(s) && !modal.hidden) await show(s);
    } catch (error) {
      if (valid()) status.textContent = error.message;
    }
  }
  async function offline() {
    if (!session) {
      let saved;
      try { saved = JSON.parse(localStorage.getItem(marker)); } catch {}
      if (!saved) return false;
      const store = await FieldProjection.open(saved.identity,{recovery:!ops.compatible({identite:saved.identity})});
      if (session || api.context() || localStorage.getItem(marker) !== JSON.stringify(saved)) {
        store.close();
        return false;
      }
      const s = session = {...saved,store};
      disconnected = true;
      await reload(s);
      if (!live(s)) return false;
      s.catalogue = current.pointer.catalogue;
      dispatchEvent(new CustomEvent("gemapi:local-map",{detail:{login:s.login,local:true}}));
    }
    if (!current) return false;
    if (!disconnected) {
      disconnected = true;
      dispatchEvent(new Event("gemapi:field-relief"));
      repaint?.();
    }
    render();
    return true;
  }
  function restored() {
    if (!disconnected || !session?.context || api.context() !== session.context) return;
    disconnected = false;
    dispatchEvent(new Event("gemapi:field-relief"));
    render();
    schedule();
    repaint?.();
  }
  function render() {
    const operations = (current?.operations || []).filter(op=>op.status!=="remplacee");
    const count = status => operations.filter(op => op.status === status).length;
    const conflict = operations.filter(op => op.status==="refusee" && op.http===409).length;
    const failed = count("refusee")-conflict, pending = count("attente")+count("a_verifier");
    const counts = {pending, syncing:count("envoi"), synced:count("confirmee"), conflict, failed};
    for (const [key,value] of Object.entries(counts)) $('[data-count="'+key+'"]').textContent = value;
    const mode = disconnected ? (navigator.onLine ? "Serveur indisponible" : "Hors connexion") : "En ligne";
    state.hidden = !current;
    state.toggleAttribute("data-alert",Boolean(failed || conflict || incomplete));
    const draft = writing ? "Sauvegarde du brouillon…" : Object.keys(current?.drafts || {}).length && "Brouillon conservé";
    state.textContent = [mode,disconnected && basemapNotice,current && !ops.compatible(current) && "Modèle antérieur · consultation uniquement",draft,busy && "Synchronisation en cours",pending && pending+" en attente",
      conflict && conflict+" conflit(s)",failed && failed+" refus",incomplete && "Actualisation incomplète"].filter(Boolean).join(" · ");
    $("#field-storage").textContent = current ? "Dernière actualisation le " +
      new Date(current.pointer.date).toLocaleString("fr-FR")+" · "+current.pointer.manifest.estimation.fiches+" fiches"+(current.pointer.lidarMission?.stale?" · relief LiDAR à actualiser":
        current.pointer.lidarMission?` · LiDAR ${current.pointer.lidarMission.done ?? 0}/${current.pointer.lidarMission.total} blocs${current.pointer.lidarMission.verified?"":" à vérifier"}`:"") : "Aucun périmètre préparé.";
    $("[data-summary-message]").textContent = incomplete;
    const list = $("[data-intentions]");
    list.replaceChildren();
    for (const op of operations.filter(o => o.status!=="confirmee")) {
      const row = document.createElement("details"), title = document.createElement("summary");
      title.textContent = current.forms[op.family]?.titre+" · "+(op.message || "En attente de confirmation");
      const content = document.createElement("pre");
      content.textContent = JSON.stringify({champs:op.champs, ...op.extra},null,2);
      row.append(title,content);
      if (!disconnected && op.status==="refusee") row.append(api.compareLink(op.family,op.id));
      if (!disconnected && op.family === "observations" && op.status === "refusee" && [404,409,422].includes(op.http))
        row.append(api.button("Vérifier un reclassement",run(async s=>{
          const changed = await ops.reconcileObservation(s.store,op.op,api,target=>confirm(
            "Rattacher la saisie à "+(target.designation || target.id)+" ("+(current.forms[target.famille]?.titre || target.famille)+") après reclassement ?"));
          if (changed) { await reload(s); schedule(50); }
        })));
      list.append(row);
    }
    for (const draft of Object.values(current?.drafts || {}))
      list.append(api.button("Reprendre le brouillon · "+current.forms[draft.key].titre,run(async () => {
        close();
        await resume(draft);
      })));
    retry.disabled = !current || !online(session) || busy;
    all.disabled=specific.disabled=history.disabled=relief.disabled=loading;
    fonds.disabled=loading || !fondsAvailable;
    limit.disabled=loading || !history.checked;
    for (const input of fondsChoices.querySelectorAll("input")) input.disabled=loading;
    for (const input of selection.querySelectorAll("input")) input.disabled=loading || !history.checked && Boolean(input.closest("[data-history-only]"));
    estimate.disabled = loading || !online(session) || busy;
    download.disabled = loading || !plan || !online(session) || busy || plan.relief?.fits===false ||
      (plan.available!=null && plan.required!=null && plan.available<plan.required);
  }
  addEventListener("gemapi:field-basemap-status",event=>{
    if (basemapNotice===event.detail) return;
    basemapNotice=event.detail;
    if (current) render();
  });
  function run(action) {
    return async () => {
      const s = session;
      try { await action(s); }
      catch (error) {
        if (s === session) status.textContent = error.name === "QuotaExceededError"
          ? "Stockage insuffisant. La préparation précédente est conservée." : error.message;
      }
    };
  }
  function request(s) {
    return async json => {
      if (!online(s)) throw new Error("Connexion nécessaire.");
      for (const delay of [0,300,900]) {
        if (delay) await new Promise(resolve => setTimeout(resolve,delay));
        if (!online(s)) throw new Error("Session modifiée.");
        try { return await api.send("/api/terrain/perimetre",{method:"POST",json}); }
        catch (e) { if (delay===900 || e.status!==503 || !e.message.startsWith("Capacité")) throw e; }
      }
    };
  }
  function workflow(s, incremental) {
    return {incremental, catalogue:s.catalogue, isCurrent:() => online(s),
      onProgress:({saved,total}) => {
        if (live(s) && !incremental) status.textContent = saved+" / "+total+" fiches";
      },
      async readOriginal({id}) {
        const response = await fetch("/api/photos/"+id+"/content",{cache:"no-store",
          headers:{"X-Gemapi-Context":s.context}});
        if (!response.ok) throw new Error("Original indisponible. Préparation interrompue.");
        return {version:response.headers.get("ETag"),blob:await response.blob()};
      },
    };
  }
  function schedule(wait=400) {
    if (!online(session)) return;
    if (busy) { queued = true; return; }
    if (!current) return;
    clearTimeout(timer);
    timer = setTimeout(() => synchronize(session),wait);
  }
  async function synchronize(s, manual=false) {
    if (!online(s) || busy || !current) return;
    busy = true;
    render();
    try {
      await navigator.locks.request("gemapi-projection:"+s.identity.proprietaire, async () => {
        if (!online(s)) return;
        await reload(s);
        if (!online(s)) return;
        if (manual) await s.store.update(d => {
          for (const op of d.operations)
            if (op.status==="refusee" && [401,403].includes(op.http)) op.status = "attente";
        });
        if (current.operations.some(op => !["confirmee","remplacee"].includes(op.status))) {
          await ops.synchronize(s.store);
          if (!online(s)) return;
          await reload(s);
          if (online(s)) notify.postMessage(s.identity.proprietaire);
        }
        if (!online(s)) return;
        await checkReliefPolicy(s).catch(()=>{});
        if (!online(s)) return;
        const previous = current.pointer;
        const read = request(s);
        const info = await read({choix:previous.choix,...previous.scope});
        if (!online(s)) return;
        if (info.empreinte !== previous.manifest.empreinte || manual) {
          const next = await s.store.estimate(previous.choix,previous.photoLimit,read,() => online(s),previous.scope);
          await s.store.prepare(next,read,workflow(s,true));
          await reload(s);
          if (!online(s)) return;
          notify.postMessage(s.identity.proprietaire);
          repaint?.();
        }
        incomplete = "";
      });
    } catch (error) {
      if (!live(s)) return;
      incomplete = error.message;
      if (unreachable(error)) dispatchEvent(new Event("gemapi:network-failure"));
      else if (error.name !== "QuotaExceededError" && ([409,503].includes(error.status) || !error.status))
        queued = true;
      await reload(s).catch(() => {});
    } finally {
      if (live(s)) {
        busy = false;
        render();
        if (queued) { queued=false; schedule(incomplete ? 5000 : 500); }
      }
    }
  }
  function invalidate() {
    selectionEpoch++;
    plan = null;
    download.disabled = true;
    summary.textContent = "";
  }
  function close() {
    ++opening;loading=false;
    const restore = !modal.hidden && modal.contains(document.activeElement);
    modal.hidden = true;
    $("#field-code").value = "";
    $("#field-legacy").open = false;
    for (const area of [$("#field-archive"),$("#field-obsolete-archive")]) {
      for (const a of area.querySelectorAll("a")) URL.revokeObjectURL(a.href);
      area.replaceChildren();
    }
    $("#field-obsolete-projection").open = false;
    if (restore) returnFocus?.focus();
    returnFocus = null;
  }
  function showObsolete(s) {
    const panel = $("#field-obsolete-projection"), choices = $("#field-obsolete-choices");
    const candidates = obsoleteDossiers().filter(row=>row?.login===s?.login && row.identity?.instance===s?.identity.instance);
    if (s && !ops.compatible({identite:s.identity})) candidates.push({identity:s.identity,login:s.login});
    panel.hidden = !candidates.length;
    choices.replaceChildren();
    for (const row of candidates) choices.append(api.button(`Récupérer le dossier ${row.identity.version_modele}`,run(async currentSession=>{
      const store = await FieldProjection.open(row.identity,{recovery:true});
      try {
        const data = await store.read();
        const archive = $("#field-obsolete-archive");
        const refs = new Map(), originals = new Map(), assets = [];
        const include = (meta,name) => {
          if (meta instanceof Blob) {
            const id = name + "-" + (meta.name || "original");
            originals.set(meta,id); assets.push({id,blob:meta,direct:true});
          } else if (meta?.ref) refs.set(meta.ref,meta);
        };
        for (const op of data.operations) include(op.media,op.op);
        for (const [id,draft] of Object.entries(data.drafts)) {
          for (const [slot,meta] of Object.entries(draft.uploads || {})) include(meta,id+"-"+slot);
          include(draft.file,id+"-fichier");
        }
        for (const [id,record] of Object.entries(data.records)) for (const [slot,meta] of Object.entries(record.medias || {})) include(meta,id.replace("/","-")+"-"+slot);
        for (const [id,meta] of refs) {
          try { assets.push({id,blob:await store.file(meta)}); }
          catch (_) { assets.push({id}); }
        }
        if (session!==currentSession || modal.hidden) return;
        for (const a of archive.querySelectorAll("a")) URL.revokeObjectURL(a.href);
        archive.replaceChildren();
        const link = (blob,name) => {
          const a = document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name;
          a.textContent="Récupérer "+name; archive.append(a);
        };
        link(new Blob([JSON.stringify(data,(_,value)=>value instanceof Map ? [...value] : value instanceof Blob ?
          {original:originals.get(value),octets:value.size,type:value.type} : value)],{type:"application/json"}),`dossier-${row.identity.version_modele}.json`);
        for (const {id,blob,direct} of assets) if (blob) link(blob,direct ? id : id+"-"+(blob.name || "original"));
        else archive.append(document.createTextNode(`Original ${id} indisponible. `));
        status.textContent = "Dossier antérieur : récupération manuelle, sans réintégration automatique.";
      } finally { store.close(); }
    })));
  }
  async function show(s) {
    const epoch=++opening;
    const valid=()=>live(s) && epoch===opening && !modal.hidden;
    loading=true;
    modal.hidden = false;
    status.textContent="Chargement du dossier…";
    invalidate();
    render();
    showObsolete(s);
    try {
      const localFunds=await window.FieldBasemaps?.getState().catch(()=>null);
      if (!valid()) return;
      $("#field-fonds-local").textContent=localFunds?Object.entries(localFunds.packages).map(([id,p])=>
        (localFunds.catalogue.basemaps.find(e=>e.id===id)?.name || id)+" · "+p.tiles.size+" tuiles locales").join(" / "):"";
      $("#field-legacy").hidden = await SessionLogin.hasLocalFolder() === false;
      if (!valid() || !online(s)) return;
      status.textContent = "Chargement du patrimoine…";
      const tree = await api.send("/api/systemes-endiguement");
      if (!valid() || !online(s)) return;
      selection.replaceChildren();
      const pendingFonds=await window.FieldBasemaps?.pending().catch(()=>null);
      if (!valid() || !online(s)) return;
      const previous = pendingFonds || current?.pointer;
      const choices = previous?.choix || [];
      const focus = selected?.();
      all.checked = previous ? previous.scope?.tout === true : true;
      specific.checked = !all.checked;
      history.checked = previous?.scope?.historique !== false;
      relief.checked = Boolean(previous?.lidarMission || pendingFonds?.relief);
      limit.value = previous?.photoLimit ?? 0;
      function contains(item,id) {
        return item.id === id || Object.values(item).some(value => Array.isArray(value) && value.some(child => child && typeof child==="object" && contains(child,id)));
      }
      for (const [family,slot] of Object.entries({systemes:"systemes",ah:"amenagements_hydrauliques",
        milieux_naturels:"milieux_naturels",cours_eau:"cours_eau"})) {
        const items=(tree[slot] || []).filter(item=>family!=="cours_eau" || item.prestations_directes);
        if (!items.length) continue;
        const group = document.createElement("details"), heading = document.createElement("summary");
        heading.textContent = (family==="cours_eau"?"Cours d’eau suivis":s.catalogue.find(item=>item.famille===family).titre)+" ("+items.length+")";
        group.append(heading);
        if (family==="cours_eau") group.dataset.historyOnly="";
        for (const item of items) {
          const label=document.createElement("label"),input=document.createElement("input");
          input.type="checkbox"; input.name=family; input.value=item.id;
          input.checked=(choices.length?choices:[focus]).some(x=>x?.id && contains(item,x.id));
          if (input.checked) group.open=true;
          label.append(input,item.libelle || item.designation || item.nom || item.id.slice(0,8));
          group.append(label);
        }
        selection.append(group);
      }
      const previousFonds = pendingFonds?.ids || [...fondsChoices.querySelectorAll("input:checked")].map(el=>el.value);
      const enabled = Boolean(pendingFonds) || fonds.checked;
      fondsChoices.querySelectorAll("label").forEach(el=>el.remove());
      try {
        const catalogue = await window.FieldBasemaps.catalogue();
        if (!valid() || !online(s)) return;
        for (const entry of catalogue.basemaps.filter(OfflineBasemapUi.authorized)) {
          const label=document.createElement("label"), input=document.createElement("input");
          input.type="checkbox"; input.value=entry.id;
          input.checked=previousFonds.length?previousFonds.includes(entry.id):entry.id===(window.activeFieldBasemap() || catalogue.default_basemap_id);
          label.append(input,entry.name); fondsChoices.append(label);
        }
        fondsAvailable=Boolean(fondsChoices.querySelector("input"));
        fonds.checked=enabled && fondsAvailable;
      } catch {
        if (!valid()) return;
        fondsAvailable=false; fonds.checked=false;
      }
      reflectOptions();
      status.textContent = pendingFonds?"Préparation des fonds interrompue. Refaire le bilan pour reprendre.":"";
    } finally {
      if(epoch===opening) {
        loading=false;
        if(live(s)) render();
      }
    }
  }
  function openField(trigger = document.activeElement) {
    if (modal.hidden) returnFocus = trigger;
    const opened = run(show)();
    $("#close-offline-consultation-modal").focus();
    return opened;
  }
  state.onclick = () => openField(state);
  modal.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  function reflectOptions() {
    selection.hidden=all.checked;
    fondsChoices.hidden=!fonds.checked;
    $("#field-photo-history").hidden=!history.checked;
    limit.disabled=!history.checked;
    for (const group of selection.querySelectorAll("[data-history-only]")) {
      group.hidden=!history.checked;
      for (const input of group.querySelectorAll("input")) input.disabled=!history.checked;
    }
  }
  selection.onchange = limit.oninput = relief.onchange = fondsChoices.onchange = invalidate;
  fonds.onchange = () => { reflectOptions(); invalidate(); };
  pauseFonds.onclick = () => { void window.FieldBasemaps?.pause(); };
  all.onchange = specific.onchange = history.onchange = () => {reflectOptions();invalidate();};
  $("#close-offline-consultation-modal").onclick = close;
  retry.onclick = () => synchronize(session,true);
  estimate.onclick = run(async s => {
    invalidate();
    if (history.checked && !limit.reportValidity()) return;
    const scope={tout:all.checked,historique:history.checked};
    const choice=scope.tout?[]:[...selection.querySelectorAll("input:checked:not(:disabled)")].map(el=>({famille:el.name,id:el.value}));
    if (choice.length>128) throw new Error("Sélectionnez au maximum 128 branches simultanées.");
    if (!scope.tout && (!choice.length || !scope.historique && choice.every(row=>row.famille==="cours_eau")))
      throw new Error("Sélectionnez un ou plusieurs patrimoines.");
    status.textContent="Estimation…";
    const token=selectionEpoch;
    const liveEstimate=()=>online(s) && token===selectionEpoch;
    const assertCurrent=()=>{if(!liveEstimate()) throw new Error("Sélection ou session modifiée.");};
    const ids=fonds.checked?[...fondsChoices.querySelectorAll("input:checked")].map(el=>el.value):[];
    if (fonds.checked && !ids.length) throw new Error("Choisissez au moins un fond.");
    const next=await s.store.estimate(choice,history.checked?limit.valueAsNumber:0,request(s),liveEstimate,scope,ids.length>0);
    if (ids.length) {
      status.textContent="Calcul de la couverture cartographique…";
      next.fonds=await window.FieldBasemaps.estimate(ids,next.manifest.couverture_fonds,assertCurrent);
    }
    if (!liveEstimate()) return;
    if (relief.checked) {
      status.textContent="Planification du relief LiDAR à 50 cm…";
      const [extents,policy]=await Promise.all([api.send("/api/lidar/emprises"),api.send("/api/lidar/policy")]);
      assertCurrent();
      next.relief=await LidarMap.estimateMission({runtime:lidarRuntime(s),ensembles:next.manifest.ensembles_lidar,
        extents,policy,store:OfflineBasemapStore.createLidarStore(),core:LidarPrototypeCore,assertCurrent});
      next.lidarKey={key:next.relief.mission,policyVersion:policy.policy_version,bufferM:policy.buffer_m,expected:next.relief.plans.length,total:next.relief.blocks.size,anomalies:next.relief.anomalies,verified:false};
    }
    if (!liveEstimate()) return;
    plan=next;
    const e=next.manifest.estimation, l=next.relief;
    // La génération précédente reste présente jusqu’à activation. Ajouter une
    // marge indicative pour les index, le journal et les métadonnées locales.
    const f=next.fonds, remaining=e.octets_total-next.cached+(l?.remaining || 0)+(l?.metadata || 0)+(f?.remaining || 0);
    next.required=Math.ceil((e.octets_total+(l?.remaining || 0)+(l?.metadata || 0)+(f?.remaining || 0))*1.2)+(f?.reserve || 0);
    summary.textContent=[e.fiches+" fiches · "+bytes(e.octets_donnees), e.photos+" photos · "+bytes(e.octets_photos),
      l?`LiDAR 50 cm · ${l.blocks.size} blocs · ${bytes(l.bytes)} de valeurs Float32`:"LiDAR non demandé",
      l?`${l.available} blocs déjà locaux · ${l.noCoverage} sans couverture · ${l.empty} ensembles sans emprise déclarée · ${l.anomalies} anomalies`:null,
      ...(f?f.plans.map(row=>row.entry.name+" · "+row.plan.count+" tuiles · "+row.present.size+" déjà locales · "+bytes(row.estimate.estimatedBytes)+" estimés à télécharger"):["Fonds non demandés"]),
      f && next.manifest.couverture_fonds.sans_emprise.length?"Précision maximale non préparée pour : "+next.manifest.couverture_fonds.sans_emprise.map(row=>row.designation).join(", "):null,
      "Total estimé · "+bytes(e.octets_total+(l?.cached || 0)+(l?.remaining || 0)+(l?.metadata || 0)+(f?.cached || 0)+(f?.remaining || 0)),
      "Fiches déjà présentes · "+Object.entries(next.manifest.effectifs).reduce((sum,[family,count])=>
        sum+(current?.pointer.manifest.marques?.[family]===next.manifest.marques?.[family]?count:0),0)+" (révisions à contrôler)",
      "Photos, blocs et tuiles déjà téléchargés · "+bytes(next.cached+(l?.cached || 0)+(f?.cached || 0)),"Reste estimé maximal · "+bytes(remaining),
      f?"Réserve de sécurité cartographique · "+bytes(f.reserve):null,
      "Besoin de stockage estimé (génération, marge 20 % et réserve) · "+bytes(next.required),"Espace disponible · "+bytes(next.available),
      l && !l.fits?"Périmètre LiDAR volumineux : budget du cache insuffisant. Réduisez la sélection.":null,
      next.available!=null && next.available<next.required?"Espace disponible insuffisant.":null].filter(Boolean).join("\n");
    status.textContent = "";
    render();
  });
  let selectionEpoch = 0;
  modal.addEventListener("input",() => selectionEpoch++);
  download.onclick = run(async s => {
    if (!online(s) || busy || !plan) return;
    const next = plan;
    let progress;
    busy = true;
    invalidate();
    render();
    try {
      if (next.available != null && next.available < next.required)
        throw new Error("Espace disponible insuffisant.");
      if (next.relief?.fits===false) throw new Error("Budget local LiDAR insuffisant.");
      await navigator.locks.request("gemapi-projection:"+s.identity.proprietaire,async()=>{
        let preparedFonds;
        if (next.fonds) {
          const check=await request(s)({choix:next.choice,...next.scope,photos_par_album:next.photoLimit,fonds:true});
          if (JSON.stringify(check.couverture_fonds)!==JSON.stringify(next.manifest.couverture_fonds))
            throw new Error("Couverture modifiée ; refaire le bilan.");
          pauseFonds.hidden=false;
          preparedFonds=await window.FieldBasemaps.prepare(next.fonds,{choix:next.choice,scope:next.scope,photoLimit:next.photoLimit,relief:Boolean(next.relief),ids:next.fonds.plans.map(row=>row.entry.id)});
          pauseFonds.hidden=true;
        }
        await s.store.prepare(next,request(s),workflow(s,false));
        if (preparedFonds) await window.FieldBasemaps.activate(preparedFonds);
        await reload(s);
        if (!online(s)) return;
        remember(s);
        notify.postMessage(s.identity.proprietaire);
        incomplete = "";
        if (next.relief) {
          status.textContent="Patrimoine préparé. Téléchargement LiDAR…";
          const localRelief=OfflineBasemapStore.createLidarStore();
          const counts=await LidarMap.downloadMission({runtime:lidarRuntime(s),mission:next.relief,
            store:localRelief,core:LidarPrototypeCore,
            assertCurrent:()=>{if(!online(s)) throw new Error("Connexion interrompue. Blocs précédents conservés.");},
            onProgress:row=>{progress=row;if(live(s)) status.textContent=`LiDAR · ${row.done}/${row.total} blocs · ${row.noCoverage} sans couverture · ${row.failed} échecs`;}});
          if (!live(s)) return;
          await s.store.updateLidarMission(next.lidarKey.key,{...counts,verified:true});
          if (!counts.failed && !next.relief.anomalies) await localRelief.finishMission(s.identity.proprietaire,next.lidarKey.key);
          await reload(s);
          status.textContent=counts.failed || next.relief.anomalies
            ? `Patrimoine préparé. LiDAR incomplet : ${counts.failed} bloc(s) en échec, ${next.relief.anomalies} ensemble(s) en anomalie. Refaire le bilan pour reprendre.`
            : `Préparation terminée. LiDAR : ${counts.done-counts.noCoverage-counts.noData} blocs de données, ${counts.noCoverage} sans couverture, ${counts.noData} sans altitude, ${next.relief.empty} ensembles sans emprise déclarée.`;
          dispatchEvent(new Event("gemapi:field-relief"));
        } else status.textContent="Préparation terminée.";
      });
    } catch (error) {
      if (live(s) && next.relief && current?.pointer.lidarMission?.key===next.lidarKey.key) {
        await s.store.updateLidarMission(next.lidarKey.key,{...progress,...(error.stale && {stale:true}),verified:false});
        await reload(s);
      }
      throw error;
    } finally {
      pauseFonds.hidden=true;
      if (live(s)) {
        busy = false;
        render();
        if (queued) { queued = false; schedule(); }
      }
    }
  });

  function lidarRuntime(s=session) {
    if (!s) return null;
    return {context:{key:s.identity.proprietaire}, isActive:()=>live(s),can:action=>action==="business.read",
      async fetch(url,options={}) {
        if (!online(s)) throw new DOMException("Session LiDAR indisponible","AbortError");
        const response=await fetch(url,{...options,cache:"no-store",credentials:"same-origin",
          headers:{...options.headers,"X-Gemapi-Context":s.context,"X-Gemapi-CSRF":"1"}});
        if (!online(s) || options.signal?.aborted) throw new DOMException("Session LiDAR terminée","AbortError");
        if (response.status===401) dispatchEvent(new Event("gemapi:access-lost"));
        return response;
      }};
  }
  function localRead(url,body) {
    if (!session?.map) throw new Error("Donnée non préparée pour le hors ligne.");
    return session.map.read(url,body);
  }
  async function send(url,options) {
    const read = () => url.includes("/options/") || url.includes("/candidats/") ? session.editor.send(url) : localRead(url);
    if (disconnected) {
      if (options?.method) throw new Error("Cette opération nécessite une connexion.");
      return read();
    }
    try { return await api.send(url,options); }
    catch (error) {
      if (!unreachable(error) || !current || options?.method) throw error;
      dispatchEvent(new Event("gemapi:network-failure"));
      return read();
    }
  }
  function durable(family,id) {
    return !!current?.forms[family] && (!id || !!current.records[family+"/"+id]);
  }
  async function save(method, family, old, ...args) {
    if (!durable(family,old?.id)) {
      if (disconnected) throw new Error("Cette fiche n’a pas été préparée.");
      return api[method](family,old,...args);
    }
    const s = session;
    // Une sélection en ligne peut désigner un parent hors périmètre. Lire sa
    // révision sans étendre les branches préparées ni conserver le parent.
    const extraParents = new Map();
    if (online(s) && method !== "upload" && method !== "remove") {
      const fields = args[0];
      for (const {name,reference} of current.forms[family].champs) {
        const id = fields[name];
        if (!id || !current.forms[reference] || current.records[reference+"/"+id]) continue;
        const {objet} = await api.loadForm(reference,id);
        if (!online(s)) throw new Error("Session modifiée pendant la vérification du parent.");
        extraParents.set(reference+"/"+id,{family:reference,state:objet,medias:{}});
      }
    }
    const writer = extraParents.size ? ops.adapter({
      update:(apply,...rest) => s.store.update(data => {
        for (const [key,row] of extraParents) data.records[key] ||= row;
        return apply(data);
      },...rest),
    },() => current) : s.editor;
    const value = await writer[method](family,old,...args);
    await reload(s);
    if (live(s)) {
      notify.postMessage(s.identity.proprietaire);
      schedule(50);
    }
    return value;
  }
  const editor = {
    ...api, send, durable,
    get saisie() { return AppHeader.isStandalone(window) ? "terrain" : "bureau"; },
    terrainCandidates:url=>session.editor.send(url),
    get local() { return disconnected; },
    get capabilities() { return disconnected && current ? session.editor.capabilities : api.capabilities; },
    owner:() => current?.identite.proprietaire || api.owner(),
    canEdit(key,fields) {
      if (!disconnected) return api.canEdit(key,fields);
      const rights = editor.capabilities.get(key);
      return rights?.edition && (key!=="photos" || api.allowedPhoto(rights,fields.prestation_id ? "prestations":"observations","UPDATE"));
    },
    attachOptions:(input,url,live,error,_read,options) => api.attachOptions(input,url,live,error,send,options),
    async loadForm(key,id) {
      if (!disconnected && !current?.records[key+"/"+id]?.state.revision.startsWith("local:")) {
        try { return await api.loadForm(key,id); }
        catch (error) {
          if (!unreachable(error) || !current) throw error;
          dispatchEvent(new Event("gemapi:network-failure"));
        }
      }
      return session.editor.loadForm(key,id);
    },
    mutation:(...args) => save("mutation",...args),
    remove:(...args) => save("remove",...args),
    savePhoto:(...args) => save("savePhoto",...args),
    saveBundle:(...args) => save("saveBundle",...args),
    upload:(...args) => save("upload",...args),
    preserve(owner,surface,draft) {
      if (!current) return api.preserve(owner,surface,draft);
      if (owner !== current.identite.proprietaire) return;
      const s = session;
      current.drafts[draft.draftId] = draft;
      writing = draft;
      render();
      s.store.draft(draft.draftId,draft).then(() => {
        if (live(s) && writing === draft) {
          writing = null;
          render();
        }
      }).catch(() => {
        if (live(s)) {
          writing = null;
          delete current.drafts[draft.draftId];
          incomplete = "Brouillon non sauvegardé. Gardez cette fenêtre ouverte.";
          render();
        }
      });
    },
    recover(owner,surface) {
      return (current && Object.values(current.drafts).find(d => !d.uncertain)) || api.recover(owner,surface);
    },
    forget(owner,surface,draft) {
      if (!current) return api.forget(owner,surface,draft);
      if (owner !== current.identite.proprietaire) return;
      delete current.drafts[draft.draftId];
      session.store.draft(draft.draftId).catch(() => {});
      render();
    },
  };
  // Transition en lecture seule. La reprise garde les identifiants et les dépendances.
  $("#field-unlock").onclick = run(async s => {
    const vault = await FieldVault.open($("#field-code").value);
    $("#field-code").value = "";
    try {
      const data = await vault.read();
      const assets = [], archive = $("#field-archive");
      const refs = new Map();
      for (const op of data.operations) if (op.media) refs.set(op.media.ref,op.media);
      for (const draft of Object.values(data.drafts))
        for (const meta of Object.values(draft.uploads || {})) refs.set(meta.ref,meta);
      for (const row of Object.values(data.records))
        for (const meta of Object.values(row.medias || {})) refs.set(meta.ref,meta);
      for (const [id,meta] of refs) assets.push({id,blob:await vault.file(meta)});
      if (session !== s || modal.hidden) return;
      function link(blob,name) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.textContent = "Récupérer "+name;
        archive.append(a);
      }
      archive.replaceChildren();
      link(new Blob([JSON.stringify(data)],{type:"application/json"}),"dossier-historique.json");
      for (const {id,blob} of assets) link(blob,id+"-"+blob.name);
      if (!ops.compatible(data)) throw new Error("Modèle antérieur, rapprochement manuel uniquement.");
      if (!current || !online(s)) throw new Error("Préparez le patrimoine avec le compte d’origine pour reprendre les intentions.");
      ops.checkOwner(s.identity,data.identite);
      archive.append(api.button("Récupérer les saisies compatibles",run(async () => {
        if (!online(s)) throw new Error("Reconnectez le compte d’origine.");
        ops.checkOwner(data.identite,await api.send("/api/terrain/identite"));
        await s.store.update(d => {
          const known = new Set(d.operations.map(op => op.op));
          const pending = new Set(d.operations.filter(op => !["confirmee","remplacee"].includes(op.status)).flatMap(op => [op.entity,...(op.membres || [])]));
          for (const op of data.operations) {
            if (known.has(op.op)) continue;
            if (!["confirmee","remplacee"].includes(op.status)) {
              for (const key of [op.entity,...(op.membres || [])]) {
                if (pending.has(key) || !op.recu || !data.records[key])
                  throw new Error("Une intention nécessite un rapprochement manuel. Utilisez l’archive.");
                d.records[key] = data.records[key];
              }
            }
            d.operations.push(op);
          }
          for (const [id,draft] of Object.entries(data.drafts)) {
            const uploads = Object.fromEntries(Object.entries(draft.uploads || {}).map(([slot,meta]) =>
              [slot, assets.find(a => a.id===meta.ref).blob]));
            d.drafts[id] ||= {...draft,draftId:id,initial:new Map(draft.initial),uploads};
          }
        },assets);
        await reload(s);
        status.textContent = "Saisies récupérées. Le dossier d’origine est conservé.";
        schedule();
      })));
    } finally { vault.close(); }
  });
  notify.onmessage = async ({data}) => {
    const s = session;
    if (s?.identity.proprietaire !== data) return;
    await reload(s);
    if (live(s)) repaint?.();
  };
  addEventListener("gemapi:session",reset);
  addEventListener("gemapi:modifications",event => {
    if (event.detail.context === session?.context) schedule();
  });
  addEventListener("gemapi:patrimoine-lidar", async () => {
    const s = session, mission = current?.pointer.lidarMission;
    if (!s?.store || !mission || mission.stale) return;
    mission.stale = true;
    try { await s.store.updateLidarMission(mission.key,{stale:true}); }
    catch (error) { if (live(s)) status.textContent = error.message; }
    if (live(s)) render();
  });
  addEventListener("gemapi:field-forget",() => remember(null));
  document.addEventListener("visibilitychange",() => { if (!document.hidden) schedule(); });
  window.FieldTerrain = {
    mount(map,selection,refresh,open) { selected=selection; repaint=refresh; resume=open; },
    show:openField, editor, offline, restored, connect, localRead, lidarRuntime,
    get lidarMission() { return current?.pointer.lidarMission; },
    get scopeOwner() { return session && (online(session) || disconnected && current) ? session.identity.proprietaire : null; },
    get local() { return disconnected && !!current; },
    get prepared() { return !!current; },
    pending(url) {
      if (!current) return false;
      const path = new URL(url,location.origin).pathname;
      const disorder = path.match(/^\/api\/consultation\/desordres\/([0-9a-f-]+)(?:\/relations)?$/i)?.[1];
      return current.operations.some(op => {
        if (["confirmee","remplacee"].includes(op.status)) return false;
        if (path.endsWith("/"+op.id) || path.includes("/"+op.id+"/")) return true;
        if (!disorder) return false;
        return [op.entity,...(op.membres || [])].some(entity => entity.startsWith("observations/") &&
          (current.records[entity]?.state.champs.desordre_id === disorder ||
           entity === op.entity && op.initial?.desordre_id === disorder));
      });
    },
  };
})();
