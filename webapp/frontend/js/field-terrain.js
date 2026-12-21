/* Carte conserve son éditeur. Seules les lectures et la destination durable des saisies changent. */
(() => {
  "use strict";
  const api = GemapiEditing, ops = FieldOperations, $ = s => document.querySelector(s);
  const marker = "gemapi:projection-active";
  const modal = $("#offline-consultation-modal"), state = $("#field-state"), status = $("#offline-status");
  const selection = $("#field-selection"), limit = $("#field-limit"), estimate = $("#estimate-offline");
  const download = $("#prepare-offline"), summary = $("#field-estimate"), retry = $("[data-synchronize-now]");
  const bytes = n => n == null ? "inconnu" : new Intl.NumberFormat("fr-FR").format(n) + " octets";
  const notify = new BroadcastChannel("gemapi-projection");
  let session, current, repaint, selected, resume, plan, timer, incomplete = "", busy = false;
  let disconnected = false, queued = false, writing;
  const unreachable = error => error instanceof TypeError ||
    ([502,503,504].includes(error.status) && !error.message.startsWith("Capacité"));
  const live = s => !!s && session === s;
  const online = s => live(s) && !disconnected && !!s.context && s.context === api.context();
  function remember(s) {
    try {
      if (s) localStorage.setItem(marker,JSON.stringify({identity:s.identity,login:s.login}));
      else localStorage.removeItem(marker);
    } catch { status.textContent = "Le navigateur ne permet pas de mémoriser le périmètre."; }
  }
  function reset() {
    clearTimeout(timer);
    session?.store.close();
    session = current = plan = null;
    busy = queued = disconnected = false;
    incomplete = "";
    writing = null;
    close();
    selection.replaceChildren();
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
        schedule();
      } else if (live(s)) remember(null);
      render();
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
      const store = await FieldProjection.open(saved.identity);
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
      repaint?.();
    }
    render();
    return true;
  }
  function restored() {
    if (!disconnected || !session?.context || api.context() !== session.context) return;
    disconnected = false;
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
    state.textContent = [mode,draft,busy && "Synchronisation en cours",pending && pending+" en attente",
      conflict && conflict+" conflit(s)",failed && failed+" refus",incomplete && "Actualisation incomplète"].filter(Boolean).join(" · ");
    $("#field-storage").textContent = current ? "Dernière actualisation le " +
      new Date(current.pointer.date).toLocaleString("fr-FR")+" · "+current.pointer.manifest.estimation.fiches+" fiches" : "Aucun périmètre préparé.";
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
    estimate.disabled = !online(session) || busy;
    download.disabled = !plan || !online(session) || busy;
  }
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
        const previous = current.pointer;
        const read = request(s);
        const info = await read({choix:previous.choix});
        if (!online(s)) return;
        if (info.empreinte !== previous.manifest.empreinte || manual) {
          const next = await s.store.estimate(previous.choix,previous.photoLimit,read,() => online(s));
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
    plan = null;
    download.disabled = true;
    summary.textContent = "";
  }
  function close() {
    modal.hidden = true;
    $("#field-code").value = "";
    $("#field-legacy").open = false;
    for (const a of $("#field-archive").querySelectorAll("a")) URL.revokeObjectURL(a.href);
    $("#field-archive").replaceChildren();
  }
  async function show(s) {
    modal.hidden = false;
    invalidate();
    render();
    $("#field-legacy").hidden = await SessionLogin.hasLocalFolder() === false;
    if (!live(s) || !online(s)) return;
    status.textContent = "Chargement du patrimoine…";
    const tree = await api.send("/api/systemes-endiguement");
    // L’arbre en ligne se limite aux rivières déjà référencées.
    tree.cours_eau = [];
    let offset = 0;
    while (online(s) && offset !== null) {
      const page = await api.send("/api/consultation/recherche?famille=cours_eau&limite=100&offset="+offset);
      tree.cours_eau.push(...page.items);
      offset = page.suite;
    }
    if (!online(s)) return;
    selection.replaceChildren();
    const previous = current?.pointer.choix || [];
    const focus = selected?.();
    limit.value = current?.pointer.photoLimit ?? 0;
    for (const [family,slot] of Object.entries({systemes:"systemes",ah:"amenagements_hydrauliques",
      cours_eau:"cours_eau",milieux_naturels:"milieux_naturels",digues:"digues",ah_sections:"sections",
      ah_stockage:"zones_stockage",ah_ouvrage:"ouvrages"})) {
      const items = tree[slot] || (family==="digues" ? tree.systemes : tree.amenagements_hydrauliques)
        .flatMap(row => row[slot] || []);
      if (!items.length) continue;
      const group = document.createElement("details"), heading = document.createElement("summary");
      heading.textContent = s.catalogue.find(item => item.famille===family).titre+" ("+items.length+")";
      group.append(heading);
      for (const item of items) {
        const label = document.createElement("label"), input = document.createElement("input");
        input.type = "checkbox"; input.name = family; input.value = item.id;
        input.checked = (previous.length ? previous : [focus]).some(x => x?.famille===family && x.id===item.id);
        if (input.checked) group.open = true;
        label.append(input,item.libelle || item.designation || item.nom || item.id.slice(0,8));
        group.append(label);
      }
      selection.append(group);
    }
    status.textContent = "";
  }
  state.onclick = run(show);
  selection.onchange = limit.oninput = invalidate;
  $("#close-offline-consultation-modal").onclick = close;
  retry.onclick = () => synchronize(session,true);
  estimate.onclick = run(async s => {
    invalidate();
    if (!limit.reportValidity()) return;
    const choice = [...selection.querySelectorAll("input:checked")].map(el => ({famille:el.name,id:el.value}));
    if (choice.length > 128) throw new Error("Sélectionnez au maximum 128 branches simultanées.");
    if (!choice.length) throw new Error("Sélectionnez un ou plusieurs patrimoines.");
    status.textContent = "Estimation…";
    const token = selectionEpoch;
    const next = await s.store.estimate(choice,limit.valueAsNumber,request(s),() => online(s));
    if (token !== selectionEpoch || !online(s)) return;
    plan = next;
    const e = next.manifest.estimation;
    summary.textContent = [e.fiches+" fiches · "+bytes(e.octets_donnees), e.photos+" photos · "+bytes(e.octets_photos),
      "Total estimé · "+bytes(e.octets_total), "Déjà téléchargé · "+bytes(next.cached),
      "Espace disponible · "+bytes(next.available)].join("\n");
    status.textContent = "";
    render();
  });
  let selectionEpoch = 0;
  modal.addEventListener("input",() => selectionEpoch++);
  download.onclick = run(async s => {
    if (!online(s) || busy || !plan) return;
    const next = plan;
    busy = true;
    invalidate();
    render();
    try {
      if (next.available != null && next.available < next.manifest.estimation.octets_total-next.cached)
        throw new Error("Espace disponible insuffisant.");
      await s.store.prepare(next,request(s),workflow(s,false));
      await reload(s);
      if (!online(s)) return;
      remember(s);
      notify.postMessage(s.identity.proprietaire);
      status.textContent = "Préparation terminée.";
      incomplete = "";
    } finally {
      if (live(s)) {
        busy = false;
        render();
        if (queued) { queued = false; schedule(); }
      }
    }
  });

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
  addEventListener("gemapi:field-forget",() => remember(null));
  document.addEventListener("visibilitychange",() => { if (!document.hidden) schedule(); });
  window.FieldTerrain = {
    mount(map,selection,refresh,open) { selected=selection; repaint=refresh; resume=open; },
    show:run(show), editor, offline, restored, connect, localRead,
    get scopeOwner() { return session?.identity?.proprietaire; },
    get local() { return disconnected && !!current; },
    get prepared() { return !!current; },
    pending(url) {
      if (!current) return false;
      const path = new URL(url,location.origin).pathname;
      return current.operations.some(op => !["confirmee","remplacee"].includes(op.status) &&
        (path.endsWith("/"+op.id) || path.includes("/"+op.id+"/")));
    },
  };
})();
