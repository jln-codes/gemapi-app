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
  const status = $("#status");
  const privateControls = [$("#show-statistics"),$("#toggle-views"),$("#toggle-tools-menu"),$("#toggle-heritage"),$("#toggle-help")];
  const definitions = Object.create(null);
  const statisticsRoots = new Set(["systemes", "digues", "ah", "milieux_naturels"]);
  const statisticNumber = new Intl.NumberFormat("fr-FR", {maximumFractionDigits: 0});
  let statisticsDirty = false;
  let statisticsScope = null, statisticsScopeLabel = "", statisticsSources = null;
  const subscriptions = [];
  let account, preferenceKey, central = "statistics", selected, remoteSelection, focusedRow, scopeSync;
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
    if (!account || account.context !== context || (target.entityClass && !definitions[target.entityClass])) return;
    if (detail.getState().editing) {
      status.textContent = "Terminez la modification en cours avant de changer de fiche.";
      return;
    }
    void openDestination(target, context);
  },window);
  async function openDestination(target, context) {
    if (target.entityClass && (selected?.key !== target.entityClass || selected.id !== target.id)) {
      if (!await detail.open(target.entityClass, target.id)) return;
    }
    if ((target.report || target.tool === "prestation-report") && account?.context === context && !detail.getState().editing) {
      if (target.entityClass) openReport();
      else prestationReports.open();
    }
  }
  function objectUrl(key,id) { return EntityNavigation.mapUrl(key,id); }
  function locate(key,id,create) {
    const url = typeof create === "string" ? EntityNavigation.mapUrl(key,id,{create}) : objectUrl(key,id);
    return EntityNavigation.openInterface(url,account?.context);
  }
  const repository = BaseDetailRepository.create({definitions, request:json,
    fieldLabel:BaseDetailView.fieldLabel, validationLabel:EntityFormView.validationLabel, isDate:DisplayDate.isField});
  function extensions(view,item,navigate,isCurrent,createRelated) {
    const {resource:key,id} = item;
    if (item.links.chemin?.length)
      view.path.replaceChildren(HeritagePanel.breadcrumb(item.links.chemin,item.title,
        family => definitions[family].label, navigate));
    view.path.querySelector("[aria-current]")?.remove();
    if (HeritagePanel.isPatrimony(key)) {
      view.operations.append(view.button("Ouvrir dans Vues", () =>
        showCounter(key,"tous",{famille:key,id},{
          valid:() => isCurrent() && !detail.getState().editing, label:item.title, error:view.error,
        }), "view-object"));
    }
    if (key==="prestations" && GemapiEditing.canEdit(key,item.values)) {
      view.operations.append(view.button("Gérer les associations",async()=>{
        if (await detail.startEditing()) EntityGraphics.focusAssociations(view.editorHost);
      }));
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
    const spatial = item.payload.geometry || item.payload.reperage_metrique?.length || item.payload.spatialNotice;
    const readGeometry = spatial ? view.slot("geometry","Localisation",{parent:view.primary}) : view.readGeometry;
    void BusinessEditing.relations({...view,readGeometry,isCurrent,followup:view.children},GemapiEditing,key,id,navigate,
      target=>invalidateFamilies([key,target,"prestations","observations","desordres","troncons_virtuels"]),transfer);
    if (statisticsRoots.has(key)) void showSummary(view,item,isCurrent);
    EntityGeometryDraft.mountReadDetail(readGeometry,item.payload,isCurrent);
    if (["systemes","ah"].includes(key) && item.payload.localisable) {
      const own = item.payload.geometry ? [{type:"Feature",geometry:item.payload.geometry,properties:{famille:key}}] : [];
      void json("/api/consultation/"+key+"/"+id+"/descendants").then(result => {
        if (isCurrent()) view.preview?.({type:"FeatureCollection",features:[...own,...result.features]},isCurrent);
      }).catch(() => { if (own.length && isCurrent()) view.preview?.(own[0],isCurrent); });
    } else if (item.payload.geometry) view.preview?.(item.payload.geometry,isCurrent);

    followup.open({view,item,navigate,isCurrent,createRelated,
      canCreate:key => Boolean(GemapiEditing.capabilities.get(key)?.creation)});
    const children = BusinessEditing.children(GemapiEditing,key).filter(child => !["observations","photos"].includes(child.family));
    if (children.length) {
      const group = EntityFormView.consultationActions(document,children.map(child => {
        const inBase = ["desordres","troncons_virtuels","prestations"].includes(child.family);
        return {family:child.family,label: EntityFormView.familyLabel(child.family),
          run: () => inBase ? createRelated(child.family,{[child.field]:id},item.title) : locate(key,id,child.family)};
      }), (family,title) => view.slot(EntityFormView.followupTitles[family] ? "galerie-"+family : family,
        title,{parent:view.children}));
      if (group) view.slots.set("create-children",group);
    }
    const relationGroups = new Map(), identities = new Set();
    const ancestors = new Set((item.links.chemin || []).map(row => row.famille + ":" + row.id));
    function append(page) {
      for (const row of page.items) {
        if ((item.definition.observationParent && row.famille === "observations" && row.liens.includes("Enfant direct")) ||
            (["observations","prestations"].includes(key) && row.famille === "photos")) continue;
        if (row.liens.length === 1 && row.liens[0] === "Parent direct" &&
            ancestors.has(row.famille + ":" + row.id)) continue;
        const identity=row.famille+":"+row.id;
        if (identities.has(identity)) continue;
        identities.add(identity);
        const activity = ["desordres","observations","prestations","photos"].includes(row.famille);
        const child = row.liens.includes("Enfant direct");
        const section = activity ? "galerie-"+row.famille : child ? "enfants" : "relations";
        const block = view.slot(section,activity ? EntityFormView.followupTitles[row.famille] : child ? "Patrimoine rattaché" : "Relations",{parent:view.children});
        if (activity) view.children.hidden = false;
        const groupKey = section + "-" + row.famille;
        if (!relationGroups.has(groupKey)) {
          const group = activity ? view.node("div","read-links") : EntityFormView.relationGroup(document,definitions[row.famille].label);
          const album=block.querySelector(".base-followup__carousel");
          block.insertBefore(group,album);
          relationGroups.set(groupKey,group);
        }
        const entry = EntityFormView.readRelation(block,relationGroups.get(groupKey),row,
          () => navigate(row.famille,row.id),navigate);
        entry.classList.add("base-relation");
        if (!item.map && (row.liens.includes("Parent direct") || row.liens.includes("Association explicite"))) {
          const focus = view.button("Localiser le rattachement",() => {
            if (!detail.getState().editing) locate(row.famille,row.id);
          });
          focus.classList.add("base-relation__locate");
          entry.append(focus);
        }

      }
      if (page.suite != null) {
        const button = view.button("Afficher la suite",async () => {
          button.disabled = true;
          try {
            const next = await json(`/api/consultation/${key}/${id}/relations?chronologie=true&offset=${page.suite}`);
            if (isCurrent()) { button.remove(); append(next); }
          } catch (e) {
            if (isCurrent()) {
              if (!detail.getState().creatingChild) view.error.textContent=e.message;
              button.disabled=false;
            }
          }
        });
        (item.definition.hasChildren ? view.children : view.related).append(button);
      }
    }
    append(item.links);
    if (item.followupState?.limit) {
      const jobs=view.children.querySelector(".read-links[data-limit]");
      if (jobs) EntityGraphics.jobProgress(jobs,Number(item.followupState.limit));
    }
    if (key === "digues") {
      const load = view.button("Calculer le bilan", async () => {
        load.disabled = true;
        try {
          const balance = await json("/api/base/digues/" + id + "/bilan-troncons-virtuels");
          if (!isCurrent()) return;
          const block = view.slot("bilan", "Bilan des prestations et tronçons",{parent:view.related});
          const number = value => Number(value).toLocaleString("fr-FR", {maximumFractionDigits: 3});
          const quantities = Object.entries(balance.quantites).map(([unit, val]) => val + " " + unit);
          block.append(view.node("p", "", [
            balance.count + " fiches", balance.parties + " parties", balance.points + " points",
            EntityFormView.readMeasure("longueur_m",balance.longueur), number(balance.surface) + " m²", ...quantities,
          ].join(" · ")));
          for (const section of balance.secteurs) {
            block.append(view.node("p", "", EntityFormView.readMeasure("debut_m",section.debut) + " – " + EntityFormView.readMeasure("fin_m",section.fin) +
              " · " + section.count + " fiches · " + EntityFormView.readMeasure("longueur_m",section.longueur) + " d’intersection · " +
              section.points + " points"));
          }
          load.remove();
        } catch (error) {
          if (isCurrent()) { view.error.textContent = error.message; load.disabled = false; }
        }
      });
      view.operations.append(load);
    }
    if (DisorderReports.reportContext(key, id, item.title)) {
      const button = view.button("Éditer un rapport", () => {
        if (isCurrent() && !detail.getState().creatingChild) {
          const {family,target} = DisorderReports.reportContext(key,id,item.title);
          prestationReports.open(family,target,button);
        }
      });
      button.dataset.report="";
      view.operations.insertBefore(button,view.operations.querySelector("button:not(#view-object)"));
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
    effect.hidden=all.hidden=mode!=="statistics";
    if (mode === "statistics" && statisticsDirty) void refreshStatistics();
    viewsButton.setAttribute("aria-expanded",String(mode === "views"));
    statsButton.setAttribute("aria-expanded",String(mode === "statistics"));
  }
  function syncUrl() {
    if (!account) return;
    const current = EntityNavigation.automaticUrl(location.href,{view:"data",mode:"minimal"});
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
    onReady:({entityClass:key,entityId:id,entity}) => {
      dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:{family:key,id}}));
      const changed = selected?.key !== key || selected.id !== id;
      selected = {key,id,title:entity.title};
      heritage.focusResource(key,id);
      syncUrl();
      const received = remoteSelection?.famille === key && remoteSelection.id === id;
      if (changed && !received) window.InterPageBus?.publish("base-selection",{famille:key,id});
    },
    onClose:({source}) => { dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:null}));
      followup.clear(); selected = null; heritage.focusResource(null,null); syncUrl(); setMode(source);
      if (focusedRow) workspace.querySelector(`button[data-entity-id="${CSS.escape(focusedRow)}"]`)?.focus(); },
  });
  const heritage = HeritagePanel.createController({
    showZoom:false,
    onDataChange:() => { if (selected) heritage.focusResource(selected.key,selected.id); },
    fetchJson:json,
    onScopeChange:scopeChanged,
    onSelection:s => detail.open(s.resource,s.item.id),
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
  },onChange:(state,mode) => {main.dataset.layout=mode; main.classList.toggle("heritage-open",state.heritage);
    if (account && statsCatalog) scopeHeader(Object.keys(heritage.getSelection().excluded).length>0);}});
  new ResizeObserver(() => navigation.setLayout(workspace.clientWidth,innerHeight)).observe(workspace);
  const prestationReports = window.PrestationReports?.mount({host:$("main"),
    button:$('[data-tool-action=prestation-report]'),getContext:() => account?.context,request,
    closeMenu:() => navigation.close("tools"),returnFocus:toolsButton,onCommand:openReport});
  function openReport() {
    const context = selected || (statisticsScope && {key:statisticsScope.famille,id:statisticsScope.id,title:statisticsScopeLabel});
    const report = context && DisorderReports.reportContext(context.key, context.id, context.title);
    prestationReports.open(report?.family, report?.target);
  }
  for (const command of ["import-sig","print-map"]) {
    const button = $(`[data-tool-action="${command}"]`);
    privateControls.push(button);
    button.onclick = () => {
      if (!account) return;
      navigation.close("tools");
      const context = selected || (statisticsScope && {key:statisticsScope.famille,id:statisticsScope.id});
      EntityNavigation.openInterface(EntityNavigation.toolUrl(command,context && {entityClass:context.key,id:context.id}),account.context);
    };
  }
  $('[data-tool-action=diagnostic]').onclick = () => {navigation.close("tools"); window.GemapiDiagnostic?.open();};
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
  $("#open-interface-settings").disabled = false;
  $(".view-switcher").onclick = e => {
    if (!account || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (selected) locate(selected.key,selected.id);
    else EntityNavigation.openInterface("/carte",account.context);
  };
  let statsCatalog=null, statsGeneration=0;
  let interruptedSelection = null, interruptedStatistics = null;
  addEventListener("gemapi:interruption", event => {
    if (account?.context !== event.detail) return;
    if (selected) interruptedSelection = {context:event.detail, key:selected.key, id:selected.id};
    if (statisticsScope) interruptedStatistics = {context:event.detail, scope:statisticsScope, label:statisticsScopeLabel};
  });
  const effect=$("#statistics-effect"), all=$("#statistics-all"), include=$("#statistics-include");
  const undo=$("#statistics-undo"), clear=$("#statistics-reset");
  const wide=matchMedia("(min-width:1030px)");
  let reference, timer, previousScope, choice, focusMetric;
  effect.open=wide.matches;
  effect.querySelector("summary").onclick=()=>{ choice=true; };
  wide.onchange=()=>{ if (!choice) effect.open=wide.matches; };

  function snapshot(selection=heritage.getSelection()) {
    return {selection,target:statisticsScope,label:statisticsScopeLabel};
  }
  function scopeChanged(selection,{origin,previous}) {
    if (origin!=="remote") scopeSync?.publish(selection);
    if (origin==="user") previousScope=snapshot(previous);
    else if (origin!=="command") previousScope=null;
    invalidateStatistics(false);
  }
  function applyScope(selection,target=statisticsScope,label=statisticsScopeLabel,restore=false) {
    const saved=snapshot();
    if (!heritage.applySelection(selection,{origin:"command"})) {
      statisticsStatus.textContent="Sélection refusée. Limite de 5 000 objets par famille.";
      return;
    }
    previousScope=restore ? null : saved;
    if (target!==statisticsScope) setStatisticsScope(target,label,false);
    undo.disabled=!previousScope;
  }
  all.onclick=()=>applyScope(heritage.describeScope().included ? heritage.allExcluded() : {excluded:{}});
  include.onclick=()=>applyScope({excluded:{}});
  clear.onclick=()=>applyScope({excluded:{}},null,"");
  undo.onclick=()=>{
    if (previousScope) applyScope(previousScope.selection,previousScope.target,previousScope.label,true);
  };
  function setStatisticsScope(value,label="",remember=true) {
    if (remember) previousScope=snapshot();
    statisticsScope=value; statisticsScopeLabel=label; statisticsSources=null;
    invalidateStatistics(true);
  }
  function scopeHeader(filtered) {
    const target=!!statisticsScope;
    const {included,total}=heritage.describeScope();
    statisticsPerimeter.textContent=target ? statisticsScopeLabel || "Patrimoine sélectionné"
      : filtered ? "Sélection patrimoniale" : "Ensemble du territoire";
    statisticsGlobal.hidden=!target;
    statisticsGlobal.title=filtered ? "Revenir à la sélection partagée sans modifier les cases" : "Revenir au territoire entier";
    $("#statistics-partial").hidden=!target && !filtered;
    $("#statistics-partial").textContent=target && filtered ? "Sélection patrimoniale appliquée" : "Résultats partiels";
    all.textContent=included ? "Tout exclure" : "Tout inclure";
    all.disabled=!total;
    include.hidden=!filtered || (!included && navigation.getState().heritage);
    clear.disabled=!filtered && !target;
    undo.disabled=!previousScope;
    effect.querySelector("summary").textContent=target ? "Effet sur la cible" : "Effet de la sélection";
  }
  function invalidateStatistics(dataChanged=true) {
    if (dataChanged) reference=null;
    clearTimeout(timer);
    ++statsGeneration;
    statisticsDirty=true;
    focusMetric=document.activeElement?.dataset.metric || focusMetric;
    statisticsGrid.replaceChildren();
    effect.querySelector("div").textContent="Calcul en cours…";
    statisticsExclusions.textContent="";
    if (!account || !statsCatalog) return;
    scopeHeader(Object.keys(heritage.getSelection().excluded).length>0);
    statisticsStatus.textContent="Calcul des statistiques…";
    if (central==="statistics") timer=setTimeout(refreshStatistics,130);
  }
  function displayEffect(full,data,filtered) {
    const rows=DataStatistics.compare(full,data);
    DataStatistics.effectTable(effect.querySelector("div"),rows,!!statisticsScope,!!full);
    const {names,targetExcluded,remaining,total,included}=heritage.describeScope(statisticsScope);
    const notices=[];
    if (!filtered) notices.push(statisticsScope ? "Branche complète incluse. Retirer la cible conserve les cases."
      : "Décochez un objet du panneau Patrimoine pour voir les écarts.");
    else {
      if (targetExcluded) notices.push(remaining ? "Cible exclue, des descendants restent inclus."
        : "Branche cible entièrement exclue. Réincluez-la dans Patrimoine ou retirez la cible.");
      notices.push("Hors sélection · "+(names.slice(0,3).join(", ") || "voir Patrimoine")+
        (names.length>3 ? " et "+(names.length-3)+" autres dans Patrimoine" : "")+".");
      if (total && !included && !statisticsScope)
        notices.push("Les repères territoriaux et le suivi des cours d’eau indépendants restent inclus.");
      const follow=rows.slice(3);
      if (!full || follow.some(r=>r.delta==null)) notices.push("Comparaison indisponible.");
      else notices.push(follow.filter(r=>r.delta).map(r=>r.change+" "+r.label.toLocaleLowerCase("fr").replace(/s(?= photo|$)/,s=>Math.abs(r.delta)===1?"":s)).join(" · ") || "Effectifs de suivi inchangés");
    }
    statisticsExclusions.textContent=notices.join(" ");
  }
  async function refreshStatistics() {
    clearTimeout(timer);
    const identity=account;
    if (!identity || !statsCatalog) return;
    if (central!=="statistics") { statisticsDirty=true; return; }
    const generation=++statsGeneration;
    const activeScope=statisticsScope;
    const {excluded}=heritage.getSelection();
    const filtered=Object.keys(excluded).length>0;
    scopeHeader(filtered);
    statisticsDirty=false;
    statisticsGrid.setAttribute("aria-busy","true");
    statisticsStatus.textContent="Calcul des statistiques…";
    try {
      // La promesse en cours est aussi réutilisée lors de changements rapides.
      const current=reference ||= readStatistics(activeScope).catch(error=>{
        if (reference===current) reference=null;
        throw error;
      });
      const [data,full]=await Promise.all([filtered ? readStatistics(activeScope,excluded) : current,
        current.catch(()=>null)]);
      if (identity!==account || generation!==statsGeneration) return;
      statisticsScopeLabel=data.patrimoine?.libelle || statisticsScopeLabel;
      scopeHeader(filtered);
      displayEffect(full,data,filtered);
      statisticsSources = new Set([...Object.keys(data.effectifs), "types_prestations", "statuts_prestations",
        "categories_desordre", "types_desordre", "urgences"]);
      if (!activeScope) {
        for (const key of ["communes", "contour_administratif", "bassin_hydrographique"])
          statisticsSources.add(key);
      } else statisticsSources.add(activeScope.famille);
      renderStatistics(statsCatalog,data,activeScope,excluded,generation);
      statisticsStatus.textContent = "";
    } catch(e) {
      if (identity===account && generation===statsGeneration) {
        statisticsDirty = true;
        if (e.name !== "AbortError") {
          statisticsGrid.replaceChildren();
          statisticsStatus.textContent = e.message;
          effect.querySelector("div").textContent="Comparaison indisponible.";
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
    scopeSync?.close(); scopeSync = null;
    statisticsDirty=false;statsCatalog=null;++statsGeneration;
    account=null; preferenceKey=null; BaseAccess.reset(null); selected=remoteSelection=null;
    previousScope=null; setStatisticsScope(null,"",false); focusMetric=null;
    choice=false; effect.open=wide.matches;
    statisticsStatus.textContent = ""; statisticsExclusions.textContent = "";
    statisticsGrid.setAttribute("aria-busy","false");
    if (qgisDownload) {
      qgisDownload.disabled=true; qgisDownload.textContent="Kit QGIS 901 indisponible";
    }
    focusedRow=null; followup.clear(); privateControls.forEach(c => c.disabled=true);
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
    preferenceKey="gemapi:base:vues:"+encodeURIComponent(identity.login);
    const mapCatalog=await json("/api/consultation/catalogue-carte");
    const catalog=await json("/api/data/view-catalog");
    await GemapiEditing.permissions();
    if (identity !== account) return;
    Object.assign(definitions, BaseDetailRegistry.fromCatalog(mapCatalog, catalog));
    privateControls.forEach(c=>c.disabled=false); workspace.hidden=false;
    const bus=window.InterPageBus;
    scopeSync = HeritageSelectionSync.bindScope(bus,identity.context,heritage);
    if (bus) {
      subscriptions.push(EntityNavigation.bindInterfaceBus(bus,identity.context));
      subscriptions.push(bus.subscribe("edition-validee", item => {
        if (account === identity && item?.famille) invalidateFamilies([item.famille]);
      }));
      subscriptions.push(bus.subscribe("map-selection",async item=>{
      if (detail.getState().editing || !definitions[item?.famille]) return;
      if (item.famille === selected?.key && item.id === selected?.id) return;
      remoteSelection = item;
      try { await detail.open(item.famille,item.id); }
      finally { if (remoteSelection === item) remoteSelection = null; }
      }));
    }
    let link;
    try { link=EntityNavigation.fromSearch(location.search); } catch { status.textContent="Lien de consultation invalide."; }
    const draft=GemapiEditing.recover(GemapiEditing.owner(),"base");
    if (draft?.parent && definitions[draft.parent.key] && GemapiEditing.capabilities.get(draft.key)?.creation) {
      await detail.open(draft.parent.key,draft.parent.id);
      if (account === identity) await detail.createRelated(draft.key,draft.fixed,draft.contextLabel);
    } else if(draft && definitions[draft.key] && GemapiEditing.capabilities.get(draft.key)?.edition) {
      await detail.open(draft.key,draft.id);
      if(account===identity) await detail.startEditing();
    } else if (link && (link.tool === "prestation-report" || definitions[link.entityClass])) await openDestination(link,identity.context);
    else if (resume && definitions[resume.key]) await detail.open(resume.key,resume.id);
    else bus?.publish("request-selection",null);
    if (identity !== account) return;
    interruptedSelection = null;
    if (resumeStatistics) setStatisticsScope(resumeStatistics.scope, resumeStatistics.label,false);
    await heritage.load();
    if (identity!==account) return;
    statsCatalog=catalog;await refreshStatistics();
    if (identity===account) window.GemapiChanges?.ready(identity.context);
  }
  function readStatistics(patrimoine,heritage_exclusions={}) {
    return json("/api/base/statistiques", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({patrimoine,heritage_exclusions})});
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
      note.textContent="Filiation complète, descendants inclus";
      block.append(metrics);
      const dimensions = [];
      for (const [key,label,unit] of [["digues_km","Digues","km"],["sections_m","Sections","m"]]) {
        if (mesures[key] != null && item.values.longueur_m==null) dimensions.push(label + " · " + DataStatistics.formatMeasure(mesures[key],unit));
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
  async function showCounter(root, archive, activeScope, fromDetail, exclusions={}, generation) {
    const identity = account;
    const isCurrent = () => identity === account && (fromDetail ? fromDetail.valid() :
      generation===statsGeneration && activeScope === statisticsScope && central === "statistics");
    const prepared = await builder.prepareStatisticsView({root, archive, patrimoine:activeScope, exclusions,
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
  function renderStatistics(catalog,data,activeScope,excluded,generation) {
    $("#base-summary-crs").textContent=data.crs.label; $("#base-summary").hidden=false;

    DataStatistics.render(statisticsGrid,catalog,data,(root,archive) => void showCounter(root,archive,activeScope,null,excluded,generation),document);
    if (focusMetric)
      statisticsGrid.querySelector(`button[data-metric="${CSS.escape(focusMetric)}"]`)?.focus();
    focusMetric=null;
  }
  function invalidateFamilies(families, {detailChanged=true}={}) {
    if (!statsCatalog || !families?.length) return;
    const selection = builder.snapshot();
    if (BaseDetailRegistry.viewAffected(statsCatalog, selection, {}, families))
      void builder.refresh(); // Le constructeur marque aussi sa vue masquée pour la prochaine ouverture.
    if (families.some(key => statisticsSources?.has(key) ??
        (statsCatalog.roots.some(root => root.id === key) ||
        (!statisticsScope && ["communes","contour_administratif","bassin_hydrographique"].includes(key)))))
      invalidateStatistics();
    if (families.some(key => statsCatalog.dependances_arbre.includes(key))) {
        previousScope=null;
        undo.disabled=true;
        const identity=account;
        void heritage.invalidate().then(()=>identity===account && heritage.load());
      }
    if (detailChanged) {
      const identity = account;
      void detail.invalidate(families).catch(error => {
        if (identity === account && error.name !== "AbortError") status.textContent = error.message;
      });
    }
  }
  addEventListener("gemapi:navigation-refusee",()=>{status.textContent="Autorisez l’ouverture de Carte dans le navigateur.";});
  addEventListener("gemapi:modifications", ({detail:change}) => {
    if (account?.context === change.context) invalidateFamilies(change.families);
  });
  addEventListener("gemapi:session",e=>start(e.detail).catch(err=>{ if (e.detail===account && err.name!=="AbortError") status.textContent=err.message; }));
  const help = HelpPanel.mount({root:window,documentTarget:document,fetchImpl:request});
})();
