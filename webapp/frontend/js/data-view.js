/* Consultation Base : constructeur, navigation centrale, patrimoine et fiches desktop. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const main = $("main"), workspace = $("#app-workspace");
  const statistics = $("#data-statistics-view"), detailPanel = $("#data-entity-detail");
  const statsButton = $("#show-statistics"), viewsButton = $("#toggle-views");
  const toolsButton = $("#toggle-tools-menu"), toolsMenu = $("#tools-menu-list");
  const status = $("#status"), selectionSync = $("#sync-heritage-selection");
  const privateControls = [$("#show-statistics"),$("#toggle-views"),$("#toggle-tools-menu"),$("#toggle-heritage"),$("#toggle-help"),$("#url-content-mode")];
  const definitions = Object.create(null);
  let publishScope, account, preferenceKey, central = "statistics", scope, selected, remoteSelection, focusedRow;
  const {request,json} = BaseAccess;
  const followup = BaseFollowup.create({request,json});
  const prefs = {
    load() { try { return JSON.parse(localStorage.getItem(preferenceKey) || "null"); } catch { return null; } },
    save(p) { try { if (preferenceKey) localStorage.setItem(preferenceKey,JSON.stringify(p)); } catch {} },
  };
  const exports = [DataGeoPackage.createController({button:$("#data-view-export-gpkg"),status:$("#data-view-export-status"),fetchImpl:request}),
    DataGeoPackage.createCsvController({button:$("#data-view-export-csv"),status:$("#data-view-export-status"),fetchImpl:request})];
  const builder = DataViewBuilder.createController({
    fetchJson:json, preference:prefs, onDatasetChange:data => exports.forEach(e => e.setDataset(data)),
    onOpenEntity:(key,id,_entities,row) => { focusedRow = row || id; void detail.open(key,id); },
  });
  const canonical = k => ({amenagements_hydrauliques:"ah",zones_stockage:"ah_stockage"})[k] || k;
  const geo = {aucune:"Sans localisation", propre:"Géométrie propre", calculée:"Tracé calculé sur la digue", rattachement:"Géométrie du rattachement"};
  function objectUrl(key,id) { return EntityNavigation.mapUrl(key,id); }
  function locate(key,id) {
    const url = objectUrl(key,id);
    if ($("#open-interface-in-new-tab").checked) window.open(url,"gemapi-carte")?.focus();
    else {
      history.replaceState({...history.state,baseReturn:{context:account.context,key:selected?.key,id:selected?.id,row:focusedRow,view:builder.snapshot()}}, "");
      location.assign(url);
    }
    return true;
  }
  async function read(key,id) {
    const def = definitions[key];
    const data = await json(def.fiche + encodeURIComponent(id));
    const links = await json(`/api/consultation/${key}/${id}/relations`);
    const values = {...data.champs, id, localisation:key === "prestations" && data.origine === "rattachement" ? "Géométrie capturée du rattachement" : geo[data.origine]};
    const fields = [];
    const captions = {cree_le:"Créé le",date_modification:"Dernière modification",modifie_par:"Modifié par",
      localisation:"Localisation",id:"Identifiant",urgence_recente:"Urgence récente",origine_mesures:"Origine des mesures"};
    for (const [name,value] of Object.entries(values)) {
      const validation = EntityFormView.validationLabel(name,key);
      if ((!validation && value == null) || value === "" || /^photo_[12]_presente$/.test(name) || ["id_cible", "famille_cible"].includes(name) ||
          (value === data.libelle && ["designation","intitule","nom","libelle","digue_nom"].includes(name)) ||
          (name === "dernier_niveau_urgence_id" && values.urgence_recente) ||
          (name === "derniere_observation_id" && def.observationParent) ||
          (name.endsWith("_id") && links.items.some(link => link.id === value)) ||
          (name.endsWith("_id") && values[name.slice(0,-3)] != null)) continue;
      const section = validation || ["version","cree_le","modifie_par","date_modification","id"].includes(name) ? "technical"
        : name === "localisation" ? "geometry" : ["designation","intitule","nom","libelle"].includes(name)
        ? "identification" : "characteristics";
      fields.push({key:name,section,label:validation || BaseDetailView.fieldLabel(name,captions[name] || def.labels?.[name]),
        format:validation || typeof value === "boolean" ? "boolean" : DisplayDate.isField(name) ? "date" :
          typeof value === "number" ? "number" : "text", reference:name.endsWith("_id")});
    }
    return {resource:key,id, definition:def,payload:data,values,fields,links,relations:{},errors:[],
      title:data.libelle,subtitle:def.group || "Consultation",map:data.localisable};
  }
  function extensions(view,item,navigate,isCurrent,createRelated) {
    const {resource:key,id} = item;
    EntityGeometryDraft.mountReadDetail(view.slots.get("geometry") || view.extensions,item.payload,isCurrent);
    followup.open({view,item,navigate,isCurrent,createRelated,
      canCreate:key => Boolean(GemapiEditing.capabilities.get(key)?.creation)});
    function append(page) {
      for (const row of page.items) {
        if ((item.definition.observationParent && row.famille === "observations" && row.liens.includes("Enfant direct")) ||
            (key === "observations" && row.famille === "photos")) continue;
        const child = row.liens.includes("Enfant direct");
        const block = view.slot(row.liens.join("-"),row.liens.join(" · "),{parent:child ? view.children : view.extensions});
        const entry = view.node("div","base-relation");
        entry.append(view.button(definitions[row.famille].label+" · "+row.libelle,() => navigate(row.famille,row.id)));
        if (!item.map && (row.liens.includes("Parent direct") || row.liens.includes("Association explicite"))) {
          const focus = view.button("Localiser le rattachement",() => {
            if (!detail.getState().editing) locate(row.famille,row.id);
          });
          focus.classList.add("base-relation__locate");
          entry.append(focus);
        }
        block.append(entry);
      }
      if (page.suite != null) {
        const button = view.button("Afficher la suite",async () => {
          button.disabled = true;
          try {
            const next = await json(`/api/consultation/${key}/${id}/relations?offset=${page.suite}`);
            if (isCurrent()) { button.remove(); append(next); }
          } catch (e) {
            if (isCurrent()) {
              if (!detail.getState().creatingChild) view.error.textContent=e.message;
              button.disabled=false;
            }
          }
        });
        (item.definition.hasChildren ? view.children : view.extensions).append(button);
      }
      if (item.definition.hasChildren && !view.children.childElementCount)
        view.children.append(view.node("p","base-followup__status","Aucun objet enfant rattaché."));
    }
    append(item.links);
    if (key === "digues") {
      const block = view.slot("bilan", "Prestations et Tronçons virtuels");
      const load = view.button("Calculer le bilan", async () => {
        load.disabled = true;
        try {
          const balance = await json("/api/base/digues/" + id + "/bilan-troncons-virtuels");
          if (!isCurrent()) return;
          const number = value => Number(value).toLocaleString("fr-FR", {maximumFractionDigits: 3});
          const quantities = Object.entries(balance.quantites).map(([unit, val]) => val + " " + unit);
          block.append(view.node("p", "", [
            balance.count + " fiches", balance.parties + " parties", balance.points + " points",
            number(balance.longueur) + " m", number(balance.surface) + " m²", ...quantities,
          ].join(" · ")));
          for (const section of balance.secteurs) {
            block.append(view.node("p", "", number(section.debut) + " – " + number(section.fin) +
              " m · " + section.count + " fiches · " + number(section.longueur) + " m d’intersection · " +
              section.points + " points"));
          }
          load.remove();
        } catch (error) {
          if (isCurrent()) { view.error.textContent = error.message; load.disabled = false; }
        }
      });
      block.append(load);
    }
    if (key === "desordres") {
      const block = view.slot("reports","Documents"), button = view.button("Fiche PDF",() => {});
      const status = view.node("p","base-detail__editor-status"); status.setAttribute("role","status");
      block.append(button,status);
      DisorderReports.createDisorderPdfController({button,status,
        getDisorderId:() => isCurrent() && !detail.getState().creatingChild ? id : null,fetchImpl:request});
    }
  }
  function setMode(mode) {
    central = mode; main.dataset.centralView = mode;
    statistics.hidden = mode !== "statistics"; detailPanel.hidden = mode !== "detail";
    builder.setOpen(mode === "views");
    viewsButton.setAttribute("aria-expanded",String(mode === "views"));
    statsButton.setAttribute("aria-expanded",String(mode === "statistics"));
  }
  function syncUrl() {
    if (!account) return;
    const mode = $("#url-content-mode").value;
    const current = EntityNavigation.automaticUrl(location.href,{view:"data",mode,selected:selected && {entityClass:selected.key,id:selected.id}});
    history.replaceState(history.state,"",current);
  }
  const detail = BaseDetailController.createController({
    definitions, readOnly:true, createEditor:BaseEditing.create,
    canEditResource:key=>Boolean(GemapiEditing.capabilities.get(key)?.edition),
    onMutationConfirmed:item=>{
      if (central==="views") void builder.refresh();
      void heritage.invalidate();
      void refreshStatistics();
      window.InterPageBus?.publish("edition-validee",item);
    },
    repository:{read}, readExtensions:extensions, onLocate:locate,
    getSource:() => central, onShow:() => { followup.clear(); setMode("detail"); },
    onReady:({entityClass:key,entityId:id}) => {
      dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:{family:key,id}}));
      selected = {key,id};
      scope = {resource:key,item:{id}};
      heritage.focusResource(key,id);
      syncUrl();
      const received = remoteSelection?.famille === key && remoteSelection.id === id;
      if (selectionSync.checked && !received) window.InterPageBus?.publish("base-selection",{famille:key,id});
    },
    onClose:({source}) => { dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:null}));
      followup.clear(); selected = null; syncUrl(); setMode(source);
      if (focusedRow) workspace.querySelector(`button[data-entity-id="${CSS.escape(focusedRow)}"]`)?.focus(); },
  });
  const heritage = HeritagePanel.createController({
    onDataChange:() => { if (selected) heritage.focusResource(selected.key,selected.id); },
    fetchJson:json, canZoom:() => Boolean(account), onZoom:(_kind,item,_ids,key) => locate(canonical(key),item.id),
    onSelection:async (s,{origin}) => {
      if (origin !== "restore") return detail.open(canonical(s.resource),s.item.id);
      if (!selected) scope = s;
      return true;
    },
    onScopeChange:(selection,{origin}) => {
      builder.setHeritageExclusions(selection.excluded);
      void refreshStatistics();
      if (origin !== "remote") publishScope?.(selection);
    },
  });
  const navigation = TopNavigation.createController({entries:{
    heritage:{panel:heritage.panel,toggleButton:heritage.toggleButton,closeButton:heritage.closeButton,setOpen:heritage.setOpen},
    tools:{toggleButton:toolsButton,setOpen:open => { toolsMenu.hidden = !open; toolsButton.setAttribute("aria-expanded",String(open)); AppHeaderController.positionMenus(); }},
  },onChange:(state,mode) => {main.dataset.layout=mode; main.classList.toggle("heritage-open",state.heritage);}});
  new ResizeObserver(() => navigation.setLayout(workspace.clientWidth,innerHeight)).observe(workspace);
  DisorderReports.createCatalogueController({button:$('[data-tool-action=disorder-catalogue]'),status,
    getScope:() => detail.getState().creatingChild ? null : selected ? {resource:selected.key,item:selected} : scope,
    getContext:() => account?.context,fetchImpl:request,onInvoke:() => navigation.close("tools")});
  $('[data-tool-action=qgis-download]').onclick = async () => {
    navigation.close("tools");
    try {
      const response = await request("/api/qgis/archive");
      if (!response.ok) throw new Error((await response.json()).detail);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "gemapi-qgis.zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = error.message || "Téléchargement QGIS indisponible.";
    }
  };
  function openMode(mode) { if (central === "detail" && !detail.close()) return; setMode(mode); }
  statsButton.onclick = () => openMode("statistics");
  viewsButton.onclick = () => openMode(central === "views" ? "statistics" : "views");
  $('[data-tool-action=offline-consultation]').hidden = true;
  const preferences = AppHeader.bindPreferences({getAccount:() => account, onUrlChange:syncUrl,
    onSelectionChange(enabled) {
      publishScope?.(heritage.getSelection());
      if (enabled && account && selected) window.InterPageBus?.publish("base-selection",{famille:selected.key,id:selected.id});
    },
  });
  const {newTab} = preferences;
  $(".view-switcher").onclick = e => {
    if (!account || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (selected && selectionSync.checked) { e.preventDefault(); locate(selected.key,selected.id); }
    else if (newTab.checked) { e.preventDefault(); window.open("/carte","gemapi-carte")?.focus(); }
  };
  const communeInput = $("#view-filters [name=commune]"), communeList = $("#view-communes");
  let communeTimer;
  function suggestCommunes() {
    const captured = account, term = communeInput.value;
    clearTimeout(communeTimer);
    communeTimer = setTimeout(async () => {
      try {
        const rows = await json("/api/territoire-administratif?q="+encodeURIComponent(term));
        if (captured === account && term === communeInput.value)
          communeList.replaceChildren(...rows.map(row => new Option(row.nom,row.insee)));
      } catch (error) {
        if (captured === account && error.name !== "AbortError") status.textContent=error.message;
      }
    },200);
  }
  communeInput.addEventListener("focus",suggestCommunes);
  communeInput.addEventListener("input",suggestCommunes);
  let statsCatalog=null, statsGeneration=0;
  let interruptedSelection = null;
  addEventListener("gemapi:interruption", event => {
    if (selected && account?.context === event.detail)
      interruptedSelection = {context:event.detail, key:selected.key, id:selected.id};
  });
  async function refreshStatistics() {
    const identity=account, generation=++statsGeneration;
    if (!identity || !statsCatalog) return;
    try {
      const excluded = heritage.getSelection().excluded;
      const options = Object.keys(excluded).length ? {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({heritage_exclusions:excluded})} : undefined;
      const data=await json("/api/base-summary",options);
      if (identity===account && generation===statsGeneration) renderStatistics(statsCatalog,data);
    } catch(e) {
      if (identity===account && generation===statsGeneration) status.textContent=e.message;
    }
  }
  function reset() {
    statsCatalog=null;++statsGeneration;
    clearTimeout(communeTimer); communeList.replaceChildren();
    account=null; preferenceKey=null; BaseAccess.reset(null); selected=scope=remoteSelection=null;
    focusedRow=null; followup.clear(); privateControls.forEach(c => c.disabled=true);
    preferences.refresh();
    workspace.hidden=true;
    navigation.close("heritage"); navigation.close("tools");
    if (detail.getState().open) detail.close({force:true});
    heritage.reset(); builder.reset(); setMode("statistics");
    detail.getView().subtitle.textContent=""; detail.getView().error.textContent=""; detail.getView().status.textContent="";
    detail.getView().grid.querySelectorAll(".base-detail__column").forEach(n=>n.replaceChildren());
    detail.getView().extensions.replaceChildren(); detail.getView().title.textContent="";
    $("#family-statistics").replaceChildren(); $("#data-view-export-status").textContent="";
    $("#base-summary-crs").textContent=""; status.textContent="";
    for (const key of Object.keys(definitions)) delete definitions[key];
    help.close();
  }
  async function start(identity) {
    reset(); publishScope = null;
    if (!identity) return;
    const resume = interruptedSelection?.context === identity.context ? interruptedSelection : null;
    if (!resume) interruptedSelection = null;
    account=identity; BaseAccess.reset(identity);
    await window.GemapiChanges?.beforeRead(identity.context);
    if (identity !== account) return;
    if (history.state?.baseReturn && history.state.baseReturn.context !== identity.context)
      history.replaceState({...history.state,baseReturn:null},"");
    preferenceKey="gemapi:base:vues:"+encodeURIComponent(identity.login);
    preferences.refresh();
    const mapCatalog=await json("/api/consultation/catalogue-carte");
    const catalog=await json("/api/data/view-catalog");
    await GemapiEditing.permissions();
    if (identity !== account) return;
    for (const item of mapCatalog) {
      const table=catalog.tables.find(t=>t.id===item.famille);
      definitions[item.famille]={label:item.titre,fiche:item.fiche,sections:BaseDetailRegistry.SECTIONS,
        observationParent:catalog.observation_parents?.[item.famille],
        hasChildren:catalog.parents_with_children?.includes(item.famille),
        group:catalog.roots.find(r=>r.id===item.famille)?.group,labels:Object.fromEntries((table?.fields || []).map(f=>[f.id,f.label]))};
    }
    privateControls.forEach(c=>c.disabled=false); workspace.hidden=false;
    const bus=window.InterPageBus;
    publishScope = HeritageSelectionSync.bindScope(bus, identity.context, heritage);
    bus?.subscribe("edition-validee",item=>{
      const related = ["observations","photos"].includes(item?.famille) &&
        (definitions[selected?.key]?.observationParent || selected?.key === "observations");
      if (selected && (item?.terrain || selected.id===item?.id || related)) void detail.reloadCurrent();
      if (central==="views") void builder.refresh();
      void heritage.invalidate();
      void refreshStatistics();
    });
    bus?.subscribe("map-selection",async item=>{
      if (!selectionSync.checked || detail.getState().editing || !definitions[item?.famille]) return;
      if (item.famille === selected?.key && item.id === selected?.id) return;
      remoteSelection = item;
      try { await detail.open(item.famille,item.id); }
      finally { if (remoteSelection === item) remoteSelection = null; }
    });
    let link;
    try { link=EntityNavigation.fromSearch(location.search); } catch { status.textContent="Lien de consultation invalide."; }
    const back=history.state?.baseReturn;
    const draft=GemapiEditing.recover(GemapiEditing.owner(),"base");
    if (draft?.parent && definitions[draft.parent.key] && GemapiEditing.capabilities.get(draft.key)?.creation) {
      await detail.open(draft.parent.key,draft.parent.id);
      if (account === identity) await detail.createRelated(draft.key,draft.fixed,draft.contextLabel);
    } else if(draft && definitions[draft.key] && GemapiEditing.capabilities.get(draft.key)?.edition) {
      await detail.open(draft.key,draft.id);
      if(account===identity) await detail.startEditing();
    } else if (back?.context===identity.context && definitions[back.key]) {
      history.replaceState({...history.state,baseReturn:null},"");
      setMode("views"); await builder.restore(back.view);
      focusedRow=back.row; await detail.open(back.key,back.id,"views");
    } else if (link && definitions[canonical(link.entityClass)]) await detail.open(canonical(link.entityClass),link.id);
    else if (resume && definitions[resume.key]) await detail.open(resume.key,resume.id);
    else if (selectionSync.checked) bus?.publish("request-selection",null);
    if (identity !== account) return;
    interruptedSelection = null;
    statsCatalog=catalog;await refreshStatistics();
    window.GemapiChanges?.ready(identity.context);
  }
  function renderStatistics(catalog,data) {
    $("#base-summary-crs").textContent=data.crs.label; $("#base-summary").hidden=false;
    const grid=$("#family-statistics");grid.replaceChildren();
    for (const group of new Set(catalog.roots.map(r=>r.group))) {
      const section=document.createElement("section"); section.className="base-summary";
      const title=document.createElement("h2"); title.textContent=group;
      const list=document.createElement("dl"); list.className="base-summary-grid";
      const items=catalog.roots.filter(r=>r.group===group);
      if (items.some(r=>r.id==="desordres")) items.push({id:"desordres_actifs",label:"Désordres actifs"},{id:"desordres_archives",label:"Désordres archivés"});
      for (const item of items) {
        const block=document.createElement("div"); block.className="base-summary-item";
        const term=document.createElement("dt"), value=document.createElement("dd");
        term.textContent=item.label; value.textContent=data.effectifs[item.id]; block.append(term,value); list.append(block);
      }
      section.append(title,list); grid.append(section);
    }
  }
  addEventListener("gemapi:modifications", ({detail:change}) => {
    if (!statsCatalog || account?.context !== change.context) return;
    if (central === "views") void builder.refresh();
    if (central === "statistics") void refreshStatistics();
    void heritage.invalidate();
    const state = detail.getState();
    if (state.editing || state.creatingChild) {
      status.textContent = "Des données ont changé. Votre formulaire est conservé.";
    } else if (selected) void detail.reloadCurrent();
  });
  addEventListener("gemapi:session",e=>start(e.detail).catch(err=>{ if (e.detail===account && err.name!=="AbortError") status.textContent=err.message; }));
  const help = HelpPanel.mount({root:window,documentTarget:document,fetchImpl:request});
})();
