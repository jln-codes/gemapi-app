/* Consultation Base : constructeur, navigation centrale, patrimoine et fiches desktop. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const main = $("main"), workspace = $("#app-workspace");
  const statistics = $("#data-statistics-view"), detailPanel = $("#data-entity-detail");
  const statisticsGrid = $("#family-statistics"), statisticsGlobal = $("#statistics-global");
  const statisticsPerimeter = $("#statistics-perimeter"), statisticsStatus = $("#statistics-status");
  const statisticsExclusions = $("#statistics-exclusions");
  const statsButton = $("#show-statistics"), viewsButton = $("#toggle-views");
  const toolsButton = $("#toggle-tools-menu"), toolsMenu = $("#tools-menu-list");
  const qgisDownload = $('[data-tool-action=qgis-download]');
  const status = $("#status"), selectionSync = $("#sync-heritage-selection");
  const privateControls = [$("#show-statistics"),$("#toggle-views"),$("#toggle-tools-menu"),$("#toggle-heritage"),$("#toggle-help"),$("#url-content-mode")];
  const definitions = Object.create(null);
  const statisticsRoots = new Set(["systemes", "digues", "ah", "milieux_naturels"]);
  const statisticNumber = new Intl.NumberFormat("fr-FR", {maximumFractionDigits: 3});
  let statisticsDirty = false;
  let statisticsScope = null, statisticsScopeLabel = "", statisticsSources = null;
  const subscriptions = [];
  let account, preferenceKey, central = "statistics", selected, remoteSelection, focusedRow;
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
  EntityNavigation.registerInterface("data", (target, context) => {
    if (!account || account.context !== context || !definitions[target.entityClass]) return;
    if (detail.getState().editing) {
      status.textContent = "Terminez la modification en cours avant de changer de fiche.";
      return;
    }
    void detail.open(target.entityClass,target.id);
  },window);
  function objectUrl(key,id) { return EntityNavigation.mapUrl(key,id); }
  function locate(key,id,create) {
    const url = typeof create === "string" ? EntityNavigation.mapUrl(key,id,{create}) : objectUrl(key,id);
    if ($("#open-interface-in-new-tab").checked) EntityNavigation.openInterface(url,account?.context);
    else {
      history.replaceState({...history.state,baseReturn:{
        context:account.context, detail:detail.historySnapshot(), row:focusedRow,
        source:central === "detail" ? detail.getSource() : central, view:builder.snapshot(),
        statisticsScope, panel:navigation.getState().heritage,
      }}, "");
      location.assign(url);
    }
    return true;
  }
  const repository = BaseDetailRepository.create({definitions, request:json,
    fieldLabel:BaseDetailView.fieldLabel, validationLabel:EntityFormView.validationLabel, isDate:DisplayDate.isField});
  function extensions(view,item,navigate,isCurrent,createRelated) {
    const {resource:key,id} = item;
    if (item.links.chemin?.length)
      view.primary.prepend(HeritagePanel.breadcrumb(item.links.chemin,item.title,
        family => definitions[family].label, navigate));
    if (HeritagePanel.isPatrimony(key)) {
      view.primary.append(view.button("Ouvrir dans Vues", () =>
        showCounter(key,"tous",{famille:key,id},{
          valid:() => isCurrent() && !detail.getState().editing, label:item.title, error:view.error,
        }), "view-object"));
    }
    let transfer;
    if (HeritageTransfer.available(GemapiEditing,key)) {
      transfer = view.button("Transférer", () => {
        if (detail.getState().editing) return;
        HeritageTransfer.open(GemapiEditing,key,id,item.title,() => {
          invalidateFamilies([key]);
          window.InterPageBus?.publish("edition-validee",{famille:key,id});
        });
      }, "transfer-object");
    }
    void BusinessEditing.relations(view.extensions,GemapiEditing,key,id,navigate,
      target=>invalidateFamilies([key,target,"prestations","observations","desordres","troncons_virtuels"]),transfer,view.children);
    if (statisticsRoots.has(key)) void showSummary(view,item,isCurrent);
    EntityGeometryDraft.mountReadDetail(view.slots.get("geometry") || view.extensions,item.payload,isCurrent);
    if (item.payload.geometry) view.preview?.(item.payload.geometry,isCurrent);
    else if (item.payload.localisable && ["systemes","ah"].includes(key))
      void json("/api/consultation/"+key+"/"+id+"/descendants").then(result => {
        if (isCurrent()) view.preview?.({type:"FeatureCollection",features:result.features},isCurrent);
      }).catch(() => {});

    if (key === "desordres") {
      const current = item.payload.derniere_observation;
      const summary = view.slot("disorder-current", "État et dernière observation", {parent:view.primary});
      summary.append(view.node("p", null, item.values.date_fin ? "Archivé" : "Actif"));
      if (current) {
        summary.append(view.node("p", null, "Urgence actuelle · " + (current.urgence || "Non renseignée")));
        const date = DisplayDate.format(current.date_observation);
        summary.append(view.button([date, current.designation || "Observation"]
          .filter(Boolean).join(" · "), () => navigate("observations", current.id)));
      } else {
        summary.append(view.node("p", null, "Jamais observé"));
      }
    }
    followup.open({view,item,navigate,isCurrent,createRelated,
      canCreate:key => Boolean(GemapiEditing.capabilities.get(key)?.creation)});
    const children = BusinessEditing.children(GemapiEditing,key).filter(child => !["observations","photos"].includes(child.family));
    if (children.length) {
      const group = view.slot("create-children","Ajouter à cette fiche",{parent:view.extensions,collapsed:true});
      for (const child of children) {
        const inBase = ["desordres","troncons_virtuels","prestations"].includes(child.family);
        group.append(view.button("Créer · " + (definitions[child.family]?.label || child.family) + (inBase ? "" : " sur Carte"),
          () => inBase ? createRelated(child.family,{[child.field]:id},item.title) : locate(key,id,child.family)));
      }
    }
    const relationGroups = new Map();
    const ancestors = new Set((item.links.chemin || []).map(row => row.famille + ":" + row.id));
    function append(page) {
      for (const row of page.items) {
        if ((item.definition.observationParent && row.famille === "observations" && row.liens.includes("Enfant direct")) ||
            (["observations","prestations"].includes(key) && row.famille === "photos")) continue;
        if (row.liens.length === 1 && row.liens[0] === "Parent direct" &&
            ancestors.has(row.famille + ":" + row.id)) continue;
        const activity = ["desordres","observations","prestations","photos"].includes(row.famille);
        const child = row.liens.includes("Enfant direct");
        const section = activity ? "objets-suivis" : child ? "enfants" : "relations";
        const block = view.slot(section,activity ? "Objets de suivi" : child ? "Patrimoine rattaché" : "Relations",{parent:activity ? view.children : view.extensions});
        if (activity) view.children.hidden = false;
        const groupKey = section + "-" + row.famille;
        if (!relationGroups.has(groupKey)) {
          const group = view.node("div","entity-relation-group");
          group.append(view.node("h4",null,definitions[row.famille].label));
          block.append(group);
          relationGroups.set(groupKey,group);
        }
        const entry = view.node("div","base-relation");
        entry.append(view.button(row.libelle,() => navigate(row.famille,row.id)));
        const roles = row.liens.filter(role => role !== "Enfant direct");
        if (roles.length) entry.append(view.node("small","base-detail__qualification",roles.join(" · ")));
        if (!item.map && (row.liens.includes("Parent direct") || row.liens.includes("Association explicite"))) {
          const focus = view.button("Localiser le rattachement",() => {
            if (!detail.getState().editing) locate(row.famille,row.id);
          });
          focus.classList.add("base-relation__locate");
          entry.append(focus);
        }
        relationGroups.get(groupKey).append(entry);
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
    }
    append(item.links);
    if (key === "digues") {
      const block = view.slot("bilan", "Prestations et Tronçons");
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
    if (!["cours_eau", "troncons_virtuels", "observations", "photos"].includes(key)) {
      const block = view.slot("reports","Documents");
      const button = view.button(key === "desordres" ? "Fiche PDF" : "Éditer un rapport", () => {
        if (isCurrent() && !detail.getState().creatingChild) {
          const family = key === "prestations" ? "prestations" : "desordres";
          const target = {key:["desordres","prestations"].includes(key) ? "objet" : key, id, label:item.title};
          prestationReports.open(family,target,button);
        }
      });
      block.append(button);
    }
  }
  let reopenNavigator = false;
  function setMode(mode) {
    if (mode === "views" && central !== "views") {
      reopenNavigator = navigation.getState().heritage;
      navigation.close("heritage");
      heritage.panel.hidden = true;
    }
    heritage.toggleButton.hidden = mode === "views";
    const restorePanel = central === "views" && mode !== "views" && reopenNavigator && account;
    central = mode; main.dataset.centralView = mode;
    if (restorePanel) navigation.open("heritage");
    statistics.hidden = mode !== "statistics"; detailPanel.hidden = mode !== "detail";
    builder.setOpen(mode === "views");
    if (mode === "statistics" && statisticsDirty) void refreshStatistics();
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
    definitions, createEditor:BaseEditing.create,
    canEditResource:(key,fields)=>GemapiEditing.canEdit(key, fields),
    onMutationConfirmed:item=>{
      invalidateFamilies([item.famille], {detailChanged:false});
      window.InterPageBus?.publish("edition-validee",item);
    },
    repository, readExtensions:extensions, onLocate:locate,
    getSource:() => central, onShow:() => { followup.clear(); setMode("detail"); },
    onReady:({entityClass:key,entityId:id}) => {
      dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:{family:key,id}}));
      selected = {key,id};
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
    navigationOnly:true,
    onDataChange:() => { if (selected) heritage.focusResource(selected.key,selected.id); },
    fetchJson:json, canZoom:() => Boolean(account), onZoom:(_kind,item,key) => locate(key,item.id),
    statisticsAction: (family, item, label) => statisticsRoots.has(family)
      ? () => {
        if (central === "detail" && !detail.close()) return;
        navigation.close("heritage");
        setStatisticsScope({famille:family, id:item.id}, label);
        openMode("statistics");
        statisticsPerimeter.focus();
      } : null,
    onSelection:async (s,{origin}) => {
      if (origin !== "restore") return detail.open(s.resource,s.item.id);
      return true;
    },
  });
  async function checkQgisDownload() {
    const identity = account;
    qgisDownload.disabled = true;
    if (!identity) return;
    qgisDownload.textContent = "Vérification du kit QGIS 901…";
    try {
      const response = await request("/api/qgis/archive", {method:"HEAD"});
      if (account !== identity) return;
      qgisDownload.disabled = !response.ok;
      qgisDownload.textContent = response.ok ? "Télécharger le kit QGIS 901…" :
        response.headers.get("X-Gemapi-QGIS-State") === "qualification" ? "Kit QGIS 901 en attente de qualification" :
          "Kit QGIS 901 indisponible pour cette instance";
    } catch (error) {
      if (account === identity && error.name !== "AbortError")
        qgisDownload.textContent = "Kit QGIS 901 indisponible pour cette instance";
    }
  }
  const navigation = TopNavigation.createController({entries:{
    heritage:{canOpen:() => central !== "views",panel:heritage.panel,toggleButton:heritage.toggleButton,closeButton:heritage.closeButton,setOpen:heritage.setOpen},
    tools:{toggleButton:toolsButton,setOpen:open => { toolsMenu.hidden = !open; toolsButton.setAttribute("aria-expanded",String(open)); AppHeaderController.positionMenus(); if (open && qgisDownload) void checkQgisDownload(); }},
  },onChange:(state,mode) => {main.dataset.layout=mode; main.classList.toggle("heritage-open",state.heritage);}});
  new ResizeObserver(() => navigation.setLayout(workspace.clientWidth,innerHeight)).observe(workspace);
  const prestationReports = window.PrestationReports?.mount({dialog:$("#prestation-report"),
    button:$('[data-tool-action=prestation-report]'),getContext:() => account?.context,request,
    closeMenu:() => navigation.close("tools"),returnFocus:toolsButton});
  qgisDownload?.addEventListener("click", async () => {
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
  });
  function openMode(mode) { if (central === "detail" && !detail.close()) return; setMode(mode); }
  statsButton.onclick = () => openMode("statistics");
  statisticsPerimeter.tabIndex = -1;
  statisticsGlobal.onclick = () => {
    setStatisticsScope(null);
    statisticsPerimeter.focus();
  };
  viewsButton.onclick = () => openMode(central === "views" ? "statistics" : "views");
  toolsButton.hidden = !toolsMenu.querySelector('[role="menuitem"]:not([hidden])');
  const preferences = AppHeader.bindPreferences({getAccount:() => account, onUrlChange:syncUrl,
    onSelectionChange(enabled) {
      if (enabled && account && selected) window.InterPageBus?.publish("base-selection",{famille:selected.key,id:selected.id});
    },
  });
  const {newTab} = preferences;
  $(".view-switcher").onclick = e => {
    if (!account || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (selected && selectionSync.checked) { e.preventDefault(); locate(selected.key,selected.id); }
    else if (newTab.checked) { e.preventDefault(); EntityNavigation.openInterface("/carte",account?.context); }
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
  let interruptedSelection = null, interruptedStatistics = null;
  addEventListener("gemapi:interruption", event => {
    if (account?.context !== event.detail) return;
    if (selected) interruptedSelection = {context:event.detail, key:selected.key, id:selected.id};
    if (statisticsScope) interruptedStatistics = {context:event.detail, scope:statisticsScope, label:statisticsScopeLabel};
  });
  function setStatisticsScope(value, label = "") {
    ++statsGeneration;
    statisticsScope = value; statisticsScopeLabel = label; statisticsSources = null;
    $("#statistics-partial").hidden = !value;
    statisticsPerimeter.textContent = value ? label || "Patrimoine sélectionné" : "Ensemble du territoire";
    statisticsGlobal.hidden = !value;
    statisticsGrid.replaceChildren();
    void refreshStatistics();
  }
  async function refreshStatistics() {
    const identity=account;
    if (!identity || !statsCatalog) return;
    if (central !== "statistics") {
      statisticsDirty = true;
      return;
    }
    const generation=++statsGeneration;
    const activeScope = statisticsScope;
    statisticsDirty = false;
    statisticsGrid.setAttribute("aria-busy","true");
    statisticsStatus.textContent = "Calcul des statistiques…";
    try {
      statisticsExclusions.textContent = "Les réglages de Carte et les filtres de Vues sont indépendants de ces résultats.";
      const data = await readStatistics(activeScope);
      if (identity !== account || generation !== statsGeneration) return;
      statisticsScopeLabel = data.patrimoine?.libelle || statisticsScopeLabel;
      statisticsPerimeter.textContent = activeScope ? statisticsScopeLabel || "Patrimoine sélectionné" : "Ensemble du territoire";
      statisticsSources = new Set([...Object.keys(data.effectifs), "types_prestations", "statuts_prestations",
        "categories_desordre", "types_desordre", "urgences"]);
      if (!activeScope) {
        for (const key of ["communes", "contour_administratif", "bassin_hydrographique"])
          statisticsSources.add(key);
      } else statisticsSources.add(activeScope.famille);
      renderStatistics(statsCatalog,data,activeScope);
      statisticsStatus.textContent = "";
    } catch(e) {
      if (identity===account && generation===statsGeneration) {
        statisticsDirty = true;
        if (e.name !== "AbortError") {
          statisticsGrid.replaceChildren();
          statisticsStatus.textContent = e.message;
        }
      }
    } finally {
      if (identity===account && generation===statsGeneration)
        statisticsGrid.setAttribute("aria-busy","false");
    }
  }
  function reset() {
    prestationReports?.reset();
    for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
    statisticsDirty=false;statsCatalog=null;++statsGeneration;
    clearTimeout(communeTimer); communeList.replaceChildren();
    account=null; preferenceKey=null; BaseAccess.reset(null); selected=remoteSelection=null;
    setStatisticsScope(null);
    statisticsStatus.textContent = ""; statisticsExclusions.textContent = "";
    statisticsGrid.setAttribute("aria-busy","false");
    if (qgisDownload) {
      qgisDownload.disabled=true; qgisDownload.textContent="Kit QGIS 901 indisponible";
    }
    focusedRow=null; followup.clear(); privateControls.forEach(c => c.disabled=true);
    preferences.refresh();
    workspace.hidden=true;
    navigation.close("heritage"); navigation.close("tools");
    if (detail.getState().open) detail.close({force:true});
    heritage.reset(); builder.reset(); setMode("statistics");
    detail.getView().subtitle.textContent=""; detail.getView().error.textContent=""; detail.getView().status.textContent="";
    detail.getView().grid.querySelectorAll(".base-detail__column").forEach(n=>n.replaceChildren());
    detail.getView().extensions.replaceChildren(); detail.getView().title.textContent="";
    $("#data-view-export-status").textContent="";
    $("#base-summary-crs").textContent=""; status.textContent="";
    $("#base-summary").hidden = true;
    for (const key of Object.keys(definitions)) delete definitions[key];
    help.close();
  }
  async function start(identity) {
    reset();
    if (!identity) return;
    const resume = interruptedSelection?.context === identity.context ? interruptedSelection : null;
    const resumeStatistics = interruptedStatistics?.context === identity.context ? interruptedStatistics : null;
    interruptedStatistics = null;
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
    Object.assign(definitions, BaseDetailRegistry.fromCatalog(mapCatalog, catalog));
    privateControls.forEach(c=>c.disabled=false); workspace.hidden=false;
    const bus=window.InterPageBus;
    if (bus) {
      subscriptions.push(bus.subscribe("edition-validee", item => {
        if (account === identity && item?.famille) invalidateFamilies([item.famille]);
      }));
      subscriptions.push(bus.subscribe("map-selection",async item=>{
      if (!selectionSync.checked || detail.getState().editing || !definitions[item?.famille]) return;
      if (item.famille === selected?.key && item.id === selected?.id) return;
      remoteSelection = item;
      try { await detail.open(item.famille,item.id); }
      finally { if (remoteSelection === item) remoteSelection = null; }
      }));
    }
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
    } else if (back?.context === identity.context) {
      history.replaceState({...history.state,baseReturn:null},"");
      if (back.statisticsScope) setStatisticsScope(back.statisticsScope);
      if (back.panel) navigation.open("heritage");
      if (back.source === "views") {
        setMode("views");
        await builder.restore(back.view);
        if (identity !== account) return;
        focusedRow = back.row;
      }
      if (back.detail?.current) await detail.resume(back.detail);
    } else if (link && definitions[link.entityClass]) await detail.open(link.entityClass,link.id);
    else if (resume && definitions[resume.key]) await detail.open(resume.key,resume.id);
    else if (selectionSync.checked) bus?.publish("request-selection",null);
    if (identity !== account) return;
    interruptedSelection = null;
    if (resumeStatistics) setStatisticsScope(resumeStatistics.scope, resumeStatistics.label);
    statsCatalog=catalog;await refreshStatistics();
    if (identity===account) window.GemapiChanges?.ready(identity.context);
  }
  function readStatistics(patrimoine) {
    return json("/api/base/statistiques", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({patrimoine})});
  }
  async function showSummary(view,item,isCurrent) {
    const target = {famille:item.resource, id:item.id};
    const block = view.slot("summary","Synthèse du patrimoine",{parent:view.primary});
    const note = view.node("p","field-help","Calcul de la synthèse…");
    block.append(note);
    const valid = () => isCurrent() && !detail.getState().editing;
    try {
      const {effectifs, mesures, patrimoine} = await readStatistics(target);
      if (!isCurrent()) return;
      const metrics = view.node("div","heritage-metrics");
      const names = {desordres_actifs:"Désordres actifs",desordres_archives:"Désordres archivés"};
      for (const key of ["digues","ah_sections","ah_ouvrage","ah_stockage","prestations",
                         "desordres_actifs","desordres_archives","observations","photos"]) {
        if (effectifs[key] == null || key === item.resource) continue;
        const archive = names[key] ? key.slice("desordres_".length) : "tous";
        const root = names[key] ? "desordres" : key;
        const text = names[key] || definitions[root].label;
        const action = view.button(text, () => showCounter(root, archive, target, {
          valid, label:patrimoine.libelle, error:view.error,
        }));
        action.dataset.metric = key;
        action.disabled = !effectifs[key];
        action.append(view.node("strong","",statisticNumber.format(effectifs[key])));
        metrics.append(action);
      }
      note.remove();
      block.append(metrics);
      const dimensions = [];
      for (const [key,label,unit] of [["digues_km","Digues","km"],["sections_m","Sections","m"]]) {
        if (mesures[key] != null) dimensions.push(label + " · " + statisticNumber.format(mesures[key]) + " " + unit);
      }
      if (dimensions.length) block.append(view.node("p","heritage-measures",dimensions.join("   /   ")));
      block.append(view.button("Statistiques de ce patrimoine", () => {
        if (!valid() || !detail.close()) return;
        setStatisticsScope(target,patrimoine.libelle);
        openMode("statistics");
        statisticsPerimeter.focus();
      }));
    } catch (error) {
      if (isCurrent()) note.textContent = "Synthèse indisponible. " + error.message;
    }
  }
  async function showCounter(root, archive, activeScope, fromDetail) {
    const identity = account;
    const isCurrent = () => identity === account && (fromDetail ? fromDetail.valid() :
      activeScope === statisticsScope && central === "statistics");
    const prepared = await builder.prepareStatisticsView({root, archive, patrimoine:activeScope,
      patrimoineLabel:fromDetail?.label || statisticsScopeLabel}, isCurrent);
    if (!isCurrent()) return;
    if (!prepared) {
      (fromDetail?.error || statisticsStatus).textContent = "Cette vue est indisponible.";
      return;
    }
    if (fromDetail && !detail.close()) return;
    setMode("views");
    $("#data-view-result-title").focus();
  }
  function renderStatistics(catalog,data,activeScope) {
    $("#base-summary-crs").textContent=data.crs.label; $("#base-summary").hidden=false;
    const focusMetric = document.activeElement?.dataset.metric;
    const groups = [
      ["Territoire et hydrographie", ["communes", "cours_eau"]],
      ["Systèmes d’endiguement", ["systemes"]],
      ["Digues et tronçons", ["digues", "troncons_virtuels"]],
      ["Aménagements hydrauliques", ["ah", "ah_ouvrage", "ah_sections", "ah_stockage"]],
      ["Milieux naturels et patrimoine secondaire", ["milieux_naturels", "parties_physiques", "structures_constitutives",
        "ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure", "reseaux_equipements", "cheminements", "vegetation"]],
      ["Surveillance et interventions", ["desordres", "desordres_actifs", "desordres_archives", "observations", "photos", "prestations"]],
    ];
    const counts = data.effectifs, measurements = data.mesures || {};
    const roots = new Map(catalog.roots.map(root => [root.id, root.label]));
    const labels = {communes:"Communes enregistrées", photos:"Fiches photographiques",
      desordres:"Désordres totaux", desordres_actifs:"Désordres actifs", desordres_archives:"Désordres archivés"};
    const archives = {desordres_actifs:"actifs", desordres_archives:"archives"};
    const sections = [];
    for (const [group, families] of groups) {
      const section=document.createElement("section"); section.className="base-summary";
      const title=document.createElement("h2"); title.textContent=group;
      const list=document.createElement("dl"); list.className="base-summary-grid";
      function metric(key, label, content, note) {
        const block=document.createElement("div"); block.className="base-summary-item";
        block.dataset.metric=key;
        const term=document.createElement("dt"), value=document.createElement("dd");
        term.textContent=label; value.append(content); block.append(term,value);
        if (note) {
          const caption = document.createElement("dd");
          caption.className = "statistics-note"; caption.textContent = note; block.append(caption);
        }
        list.append(block);
      }
      if (families.includes("communes") && data.territoire) {
        for (const [key,label] of [["contour_administratif", "Contour administratif"], ["bassin_hydrographique", "Bassin versant"]]) {
          const perimeter = data.territoire[key];
          metric(key, label, perimeter ? statisticNumber.format(perimeter.surface_km2) + " km²" : "Périmètre absent",
            perimeter?.nom);
        }
      }
      for (const family of families) {
        if (counts[family] == null) continue;
        const label = labels[family] || roots.get(family);
        const archive = archives[family];
        const root = archive ? "desordres" : family;
        const count = statisticNumber.format(counts[family]);
        if (roots.has(root) && counts[family] > 0) {
          const counter = document.createElement("button");
          counter.type = "button"; counter.className = "statistics-counter";
          counter.dataset.metric = family; counter.textContent = count;
          counter.setAttribute("aria-label", `Ouvrir dans Vues — ${label} (${count})`);
          counter.addEventListener("click", () => void showCounter(root, archive || "tous", activeScope));
          metric(family,label,counter);
        } else metric(family,label,count);
      }
      if (families.includes("cours_eau") && measurements.cours_eau_km != null)
        metric("cours_eau_km","Linéaire des cours d’eau enregistrés",statisticNumber.format(measurements.cours_eau_km) + " km");
      if (families.includes("digues") && measurements.digues_km != null)
        metric("digues_km","Linéaire des digues",statisticNumber.format(measurements.digues_km) + " km");
      if (families.includes("ah_sections") && measurements.sections_m != null)
        metric("sections_m","Longueur des cours d’eau AH",statisticNumber.format(measurements.sections_m) + " m");
      if (families.includes("ah_stockage") && measurements.stockages_ha != null)
        metric("stockages_ha","Surface totale des zones de stockage AH",statisticNumber.format(measurements.stockages_ha) + " ha",
          [`${statisticNumber.format(measurements.stockages_m2)} m²`,
            `${statisticNumber.format(measurements.stockages_km2)} km²`].join(" · "));
      if (families.includes("prestations")) {
        for (const [key,label,unit] of [["prestations_points","Points des prestations",""],
          ["prestations_longueur_m","Longueurs historiques des prestations"," m"],
          ["prestations_surface_m2","Surfaces historiques des prestations"," m²"]]) {
          if (measurements[key] != null) metric(key,label,statisticNumber.format(measurements[key])+unit);
        }
        const quantities = measurements.quantites_declarees || [];
        if (quantities.length) {
          const amounts = document.createElement("div");
          for (const q of quantities) {
            const line = document.createElement("div"), unit = q.unite || "sans unité";
            line.textContent = q.total == null ? `${q.inconnues} non renseignée(s) · ${unit}` :
              `${q.total} ${unit}${q.inconnues ? ` (+ ${q.inconnues} inconnue(s))` : ""}`;
            amounts.append(line);
          }
          metric("quantites_declarees","Quantités déclarées",amounts, measurements.quantites_non_finies ?
            `${measurements.quantites_non_finies} valeur(s) non finie(s) exclue(s)` : "");
        }
      }
      if (families.includes("photos") && measurements.references_photographiques != null) {
        const distinctPaths = measurements.chemins_photographiques_distincts;
        metric("references_photographiques","Références photographiques",
          statisticNumber.format(measurements.references_photographiques),
          distinctPaths == null ? "" : statisticNumber.format(distinctPaths) +
            (distinctPaths === 1 ? " chemin distinct" : " chemins distincts"));
        metric("fichiers_disponibles","Fichiers réellement disponibles","Non comptés");
      }
      if (list.childElementCount) {
        section.append(title,list);
        if (families.includes("prestations")) {
          const detail = document.createElement("details"), caption = document.createElement("summary");
          caption.textContent = "Répartitions des interventions et du suivi";
          detail.append(caption);
          const titles = {"prestations.annee":"Prestations par année de début", "prestations.type_prestation":"Prestations par type",
            "prestations.statut":"Prestations par statut", "desordres.categorie_desordre":"Désordres par catégorie",
            "desordres.type_desordre":"Désordres par type", "desordres.urgence_actuelle":"Dernière urgence des désordres",
            "observations.localisation":"Localisation des observations"};
          for (const [key,items] of Object.entries(data.repartitions || {})) {
            if (!items.length) continue;
            const heading = document.createElement("h3"), values = document.createElement("p");
            heading.textContent = titles[key];
            values.textContent = items.map(item=>`${item.libelle} (${statisticNumber.format(item.effectif)})`).join(" · ");
            detail.append(heading,values);
          }
          if (detail.childElementCount > 1) section.append(detail);
        }
        sections.push(section);
      }
    }
    statisticsGrid.replaceChildren(...sections);
    if (focusMetric)
      statisticsGrid.querySelector(`button[data-metric="${CSS.escape(focusMetric)}"]`)?.focus();
  }
  function invalidateFamilies(families, {detailChanged=true}={}) {
    if (!statsCatalog || !families?.length) return;
    const selection = builder.snapshot();
    if (BaseDetailRegistry.viewAffected(statsCatalog, selection, {}, families))
      void builder.refresh(); // Le constructeur marque aussi sa vue masquée pour la prochaine ouverture.
    if (families.some(key => statisticsSources?.has(key) ??
        (statsCatalog.roots.some(root => root.id === key) ||
        (!statisticsScope && ["communes","contour_administratif","bassin_hydrographique"].includes(key)))))
      void refreshStatistics();
    if (families.some(key => statsCatalog.dependances_arbre.includes(key)))
      void heritage.invalidate();
    if (detailChanged) {
      const identity = account;
      void detail.invalidate(families).catch(error => {
        if (identity === account && error.name !== "AbortError") status.textContent = error.message;
      });
    }
  }
  addEventListener("gemapi:modifications", ({detail:change}) => {
    if (account?.context === change.context) invalidateFamilies(change.families);
  });
  addEventListener("gemapi:session",e=>start(e.detail).catch(err=>{ if (e.detail===account && err.name!=="AbortError") status.textContent=err.message; }));
  const help = HelpPanel.mount({root:window,documentTarget:document,fetchImpl:request});
})();
