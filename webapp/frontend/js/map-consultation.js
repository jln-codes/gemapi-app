/* Raccordement en lecture de la Carte Leaflet au modèle commun. */
(() => {
  "use strict";
  const groups = {
    "Hydrographie": {cours_eau:"Cours d’eau"},
    "Digues et tronçons": {digues:"Digues", troncons_virtuels:"Tronçons"},
    "Aménagements hydrauliques": {ah_ouvrage:"Ouvrages AH", ah_stockage:"Zones de stockage AH", ah_sections:"Cours d’eau AH"},
    "Milieux naturels": {milieux_naturels:"Milieux naturels"},
    "Éléments patrimoniaux": {parties_physiques:"Parties physiques", structures_constitutives:"Structures constitutives", vegetation:"Végétation", cheminements:"Cheminements"},
    "Ouvrages et équipements": {ouvrages_hydrauliques:"Ouvrages hydrauliques", ouvrages_particuliers:"Ouvrages particuliers", equipements_mesure:"Équipements de mesure", reseaux_equipements:"Réseaux et équipements"},
    "Interventions": {prestations:"Prestations"}, "Suivi": {desordres:"Désordres", observations:"Observations localisées"},
    "Contexte": {communes:"Communes"},
  };
  const createGroups = {
    "Systèmes d’endiguement":["systemes","digues","troncons_virtuels"],
    "Aménagements hydrauliques":["ah","ah_ouvrage","ah_stockage","ah_sections"],
    "Hydrographie":["cours_eau"], "Milieux naturels":["milieux_naturels"],
    "Éléments patrimoniaux":["parties_physiques","structures_constitutives","vegetation","cheminements"],
    "Ouvrages et équipements":["ouvrages_hydrauliques","ouvrages_particuliers","equipements_mesure","reseaux_equipements"],
    "Interventions":["prestations"], "Suivi":["desordres","observations","photos"],
  };
  const createLabels = {digues:"Digue", ah_sections:"Cours d’eau AH", photos:"Photographie"};
  const lines = ["cours_eau", "ah_ouvrage", "ah_sections", "digues", "troncons_virtuels", "cheminements"];
  const polygons = ["communes", "milieux_naturels", "ah_stockage"];
  const shapes = key => lines.includes(key) ? ["LineString"] : polygons.includes(key) ? ["Polygon"] :
    key === "equipements_mesure" ? ["Point"] :
    ["parties_physiques","structures_constitutives"].includes(key) ? ["LineString", "Polygon"] : ["Point", "LineString", "Polygon"];
  const category = key => ({ah_stockage:"zones-stockage", ouvrages_particuliers:"ouvrages-particuliers",
    equipements_mesure:"equipements-mesure", reseaux_equipements:"reseaux-equipements"})[key] || key;
  const labels = {date_debut:"Date de début",date_fin:"Date de fin",date_observation:"Date d’observation",
    date_photo:"Date de prise de vue",urgence_recente:"Urgence actuelle",type_desordre:"Type de désordre",
    categorie_desordre:"Catégorie",cote:"Côté",type_prestation:"Type de prestation",capture_le:"Acquisition du dessin",
    source:"Origine de la donnée",nombre_points:"Nombre de points",nom:"Nom", libelle:"Libellé", designation:"Désignation", insee:"Code INSEE",
    etat_reference:"État de la référence", mode_geometrique:"Mode géométrique",origine_mesures:"Provenance du dessin",
    surface_m2:"Surface mesurée", longueur_m:"Longueur mesurée", quantite:"Quantité déclarée",
    dernier_niveau_urgence_id:"Urgence de la dernière observation", derniere_observation_id:"Dernière observation",
    cree_le:"Créé le", cree_par:"Créé par", modifie_par:"Modifié par", date_modification:"Modifié le",
    geometry:"Localisation", identite:"Identifiant"};
  const fieldLabel = name => labels[name] || (name[0].toUpperCase() + name.slice(1)).replace(/_/g," ").replace(/ id$/,"");
  const $ = selector => document.querySelector(selector);
  function button(text, action) {
    const node = document.createElement("button");
    node.type = "button"; node.textContent = text; node.addEventListener("click", action);
    return node;
  }

  // Seules les lignes qui passent derrière les onglets demandent un retrait.
  function fitRowsBesideTabs(panels) {
    const tabs = $(".navigation-tabs");
    const rows = [
      ".navigation-panel-title", ".heritage-selection-summary", "#heritage-loading",
      ".heritage-branch h3", ".tree-row", ".tree-consultation", "summary",
      "label:not(.rain-selectors > label)", ".rain-selectors", "#rain-period", "#rain-scale > small",
      "#rain-status", ".legend-disorder-urgencies", ".basemap-selector-status",
      "#weather-status", "#hydro-status", ".weather-legend-row", "#lidar-status", "#lidar-range",
    ].join(",");
    let observer;
    function observeRows() {
      observer.disconnect();
      for (const panel of panels) {
        for (const row of panel.querySelectorAll(rows)) {
          row.classList.add("navigation-panel-row");
          observer.observe(row);
        }
      }
    }
    function measureTabs() {
      const rect = tabs.getBoundingClientRect();
      observer?.disconnect();
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          entry.target.classList.toggle("beside-navigation-tabs", entry.isIntersecting &&
            entry.boundingClientRect.left < rect.right && entry.boundingClientRect.height > 0);
        }
      }, {rootMargin: `-${rect.top}px 0px -${Math.max(0, innerHeight-rect.bottom)}px 0px`});
      observeRows();
    }
    measureTabs();
    const changes = new MutationObserver(observeRows);
    for (const panel of panels) changes.observe(panel, {subtree:true, childList:true});
    const size = new ResizeObserver(measureTabs);
    size.observe(tabs);
    size.observe($(".app-header"));
    addEventListener("resize", measureTabs);
  }

  function attach(map, incomingPosition, onFrameReady = () => {}) {
    const field = FieldTerrain, editing = field.editor;
    let incomingTarget;
    try { incomingTarget = EntityNavigation.fromSearch(location.search); } catch { /* Lien incomplet. */ }
    let initialFrameDone = false, cameraRevision = 0;
    map.on("movestart dragstart zoomstart gemapi:focus", () => { cameraRevision++; });
    const main = $("main"), legend = $("#map-legend"), legendButton = $("#toggle-map-legend");
    const form = $("#map-search"), searchButton = $("#toggle-map-search");
    const results = $("#map-results"), editor = $("#editor-panel");
    const host = $("#business-editor-content"), status = $("#status");
    const layers = new Map(), catalogue = new Map(), requests = new Map();
    let scopeSync, scopeBody;
    const navigationSubscriptions = [];
    const highlight = L.layerGroup().addTo(map);
    let identity, preferenceKey, active, photoUrl, gallery = [], photoIndex, timer, ready = false;
    let selectionGeometry, selectedObject, descendants = [], revealSelection = false;
    const cancelled = () => new DOMException("Lecture annulée", "AbortError");
    const report = error => { if (identity && error.name !== "AbortError") status.textContent = error.message; };
    const perform = task => task.catch(report);
    const cancel = slot => { requests.get(slot)?.abort(); requests.delete(slot); };
    function begin(slot) {
      cancel(slot);
      const controller = new AbortController();
      requests.set(slot, controller);
      return controller.signal;
    }
    let queue = Promise.resolve();
    // Une session possède une seule connexion SQL. Annuler avant d'entrer dans la file
    // évite de saturer le verrou en envoyant simultanément toutes les couches visibles.
    function read(url, signal, {binary = false, body} = {}) {
      const run = queue.then(async () => {
        for (const delay of [0,250,700]) {
          if (signal?.aborted) throw cancelled();
          if (delay) await new Promise(done => setTimeout(done,delay));
          if (field.local || field.pending(url)) return field.localRead(url,body);
          try { return await fetchPrivate(url,signal,binary,body); }
          catch (err) {
            if (signal?.aborted) throw cancelled();
            if ((err instanceof TypeError || err.unavailable) && field.prepared) {
              dispatchEvent(new Event("gemapi:network-failure"));
              return field.localRead(url,body);
            }
            if (!err.capacity || delay === 700) throw err;
          }
        }
      });
      queue = run.catch(() => {});
      return run;
    }
    async function fetchPrivate(url, signal, binary, body) {
      const context = identity?.context;
      if (!context || signal?.aborted) throw cancelled();
      const res = await fetch(url, {signal, cache:"no-store", credentials:"same-origin",
        method:body ? "POST" : "GET", body,
        headers:{"X-Gemapi-Context":context, ...(body && {"Content-Type":"application/json", "X-Gemapi-CSRF":"1"})}});
      if (context !== identity?.context || signal?.aborted) throw cancelled();
      if (res.status === 401 || res.status === 409) {
        dispatchEvent(new Event("gemapi:access-lost"));
        throw cancelled();
      }
      if (!res.ok) {
        const {detail} = await res.json().catch(() => ({}));
        if (signal?.aborted || context !== identity?.context) throw cancelled();
        if (res.status === 403 && detail === "Compte non autorisé dans cette instance.") {
          dispatchEvent(new Event("gemapi:access-lost"));
          throw cancelled();
        }
        const error = new Error(detail || "Lecture indisponible.");
        error.capacity = res.status === 503 && typeof detail === "string" && detail.startsWith("Capacité de connexion");
        error.unavailable = [502,503,504].includes(res.status) && !error.capacity;
        throw error;
      }
      const data = binary ? await res.blob() : await res.json();
      if (context !== identity?.context || signal?.aborted) throw cancelled();
      return data;
    }
    function preference(key, value, type = "boolean") {
      const name = preferenceKey;
      if (!name) return;
      try {
        const prefs = JSON.parse(localStorage.getItem(name) || "{}");
        if (value === undefined) return typeof prefs[key] === type ? prefs[key] : undefined;
        prefs[key] = value; localStorage.setItem(name, JSON.stringify(prefs));
      } catch { /* Stockage facultatif. */ }
    }
    function style(key, feature) {
      if (key === "desordres") return DisorderUrgencyStyle.pathStyle(feature);
      const palette = MapLayerControls.categoryStyle(category(key));
      if (key === "troncons_virtuels") return {color:"#7d3993", weight:4, dashArray:"8 5"};
      return {...palette.path, fillColor:palette.fillColor, fillOpacity:key === "communes" ? 0.035 : 0.35,
        weight:key === "communes" ? 1 : 3};
    }
    function draw(key, feature, selected = false) {
      if (feature.geometry.type === "GeometryCollection") {
        return L.featureGroup(feature.geometry.geometries.map(geometry => draw(key, {...feature, geometry}, selected)));
      }
      const type = feature.geometry.type.replace("Multi", "");
      const pane = key === "communes" ? LeafletLayerOrder.PANES.TERRITORY_COMMUNES.name :
        selected ? "gemapi-selection" : type === "Point" ? "markerPane" :
        type === "Polygon" ? "gemapi-surfaces" : "overlayPane";
      const options = selected ? {color:"#ffab00", fillColor:"#ffcd52", weight:7, fillOpacity:0.3} : style(key,feature);
      return L.geoJSON(feature, {pane, interactive:!selected, style:options,
        pointToLayer:(f, position) => {
          if (key === "desordres" && !selected) {
            const mark = document.createElement("span");
            for (const [name,value] of Object.entries(DisorderUrgencyStyle.pointVariables(f))) mark.style.setProperty(name,value);
            return L.marker(position,{pane,icon:L.divIcon({className:"desordre-point-marker", html:mark, iconSize:[18,18], iconAnchor:[9,9]})});
          }
          return L.circleMarker(position,{...options,pane,interactive:!selected,radius:selected ? 9 : 6,fillOpacity:0.85});
        },
        onEachFeature:(f, layer) => {
          if (selected) return;
          const title = document.createElement("span");
          title.textContent = f.properties.libelle;
          layer.bindTooltip(title);
          layer.on("click", () => {
            if (!MapGeometryEditor.busy(map)) perform(inspect(key,f.id));
          });
        }});
    }
    map.createPane("gemapi-surfaces").style.zIndex = "390";
    map.createPane("gemapi-selection").style.cssText = "z-index:610;pointer-events:none";
    function matchesLegend(item, feature) {
      return !item?.choices || item.choices.get(item.choiceKey(feature))?.checked;
    }
    function paintSelection() {
      highlight.clearLayers();
      const visible = (family, id, feature) => {
        const item = layers.get(family);
        const loaded = item?.features.find(f => f.id === id);
        if (scopeBody && (!item?.toggle.checked || !loaded)) return false;
        return !item?.choices || (item.toggle.checked && matchesLegend(item, loaded || feature));
      };
      if (selectionGeometry && (revealSelection || visible(active.famille, active.id, selectionGeometry)))
        draw(active.famille,selectionGeometry,true).addTo(highlight);
      for (const child of descendants)
        if (revealSelection && !selectionGeometry || visible(child.properties.famille, child.id, child)) draw(child.properties.famille,child,true).addTo(highlight);
    }
    function paint(key) {
      const item = layers.get(key);
      if (!item) return;
      item.group.clearLayers();
      for (const f of item.features) {
        if (!matchesLegend(item, f)) continue;
        draw(key,f).addTo(item.group);
      }
      paintSelection();
    }
    let communes = new Map();
    const sigDialog = $("#sig-import");
    function setSearchOpen(open, restoreFocus = false) {
      form.hidden = !open;
      searchButton.setAttribute("aria-expanded", String(open));
      if (open) form.elements.q.focus();
      else if (restoreFocus) searchButton.focus();
    }
    searchButton.addEventListener("click", () => setSearchOpen(form.hidden, true));
    document.addEventListener("pointerdown", event => {
      if (!form.hidden && !sigDialog.open && !form.contains(event.target) && !searchButton.contains(event.target)) {
        setSearchOpen(false);
      }
    });
    const searchCommunes = new Map();
    const searchPicker = $("#search-communes");
    function searchCount() {
      $("#search-commune-count").textContent = searchCommunes.size ? searchCommunes.size+" commune(s)" : "Toutes les communes";
    }
    function communeSelector(prefix, selected, count) {
      const query = $(prefix+"-query"), list = $(prefix+"-choices"), next = $(prefix+"-next");
      let offset = 0;
      async function page(start = 0) {
        const signal = begin(prefix);
        next.hidden = true;
        if (!start) list.replaceChildren();
        const params = new URLSearchParams({q:query.value.trim(), offset:start});
        const rows = await read("/api/territoire-administratif?"+params,signal);
        if (signal.aborted) return;
        for (const row of rows) {
          const label = document.createElement("label"), choice = document.createElement("input");
          choice.type = "checkbox"; choice.value = row.insee; choice.checked = selected().has(row.insee);
          choice.onchange = () => {
            if (choice.checked) selected().set(row.insee,row.nom);
            else selected().delete(row.insee);
            count();
          };
          label.append(choice,row.nom+" ("+row.insee+")"); list.append(label);
        }
        offset = start + rows.length;
        next.hidden = rows.length < 100;
      }
      query.oninput = () => perform(page());
      next.onclick = () => perform(page(offset));
      return page;
    }
    const searchCommunePage = communeSelector("#search-commune", () => searchCommunes, searchCount);
    searchPicker.ontoggle = () => {
      if (searchPicker.open && !searchPicker.hidden) perform(searchCommunePage());
    };
    const reportScopes = new Set(["systemes","digues","ah","ah_ouvrage","ah_stockage","ah_sections",
      "milieux_naturels","parties_physiques","structures_constitutives","equipements_mesure","reseaux_equipements",
      "ouvrages_hydrauliques","ouvrages_particuliers","cheminements","vegetation"]);
    async function disorderReport(action, filters) {
      const context = identity?.context;
      if (!context || action.disabled) return;
      action.disabled = true;
      try {
        await DisorderReports.generateDisorderReport({filters, request:BaseAccess.request, status,
          isCurrent:() => identity?.context === context});
      } finally {
        if (identity?.context === context) action.disabled = false;
      }
    }
    // Conserver le menu Outils et ses points d’entrée historiques.
    const toolsMenu = $(".tools-menu");
    const toolsToggle = toolsMenu.querySelector("#toggle-tools-menu");
    const toolsList = toolsMenu.querySelector("#tools-menu-list");
    for (const action of toolsList.querySelectorAll("[data-tool-action]")) {
      if (action.dataset.toolAction === "import-sig") action.onclick = () => { openTools(false); perform(sigImport.open()); };
      else if (action.dataset.toolAction === "offline-consultation") {action.onclick=()=>{openTools(false);window.FieldTerrain?.show();};}
      else if (action.dataset.toolAction === "disorder-catalogue") {
        action.onclick = () => {
          openTools(false);
          const resource = selectedObject?.resource;
          if (!reportScopes.has(resource)) {
            DisorderReports.setStatus(status,"Consultez un objet du patrimoine pour choisir son périmètre.",true);
            return;
          }
          void disorderReport(action,{[resource]:[selectedObject.item.id],etat:[]});
        };
      }
      else action.remove();
    }

    const createMenu=$(".create-menu"), createList=createMenu.querySelector("[role=menu]");
    const createToggle=createMenu.querySelector("#toggle-create-menu");
    function openCreate(open) {createList.hidden=!open;createToggle.setAttribute("aria-expanded",String(open)); AppHeaderController.positionMenus();}
    createList.replaceChildren();
    createToggle.onclick=()=>openCreate(createList.hidden);
    document.addEventListener("click",e=>{if(!createMenu.contains(e.target))openCreate(false);});
    document.addEventListener("keydown",e=>{if(e.key==="Escape" && !createList.hidden){openCreate(false);createToggle.focus();}});

    function setPrivateTools(enabled) {
      for (const action of toolsList.querySelectorAll("[data-tool-action]"))
        action.disabled = !enabled && action.dataset.toolAction !== "offline-consultation";
    }
    setPrivateTools(false);
    function openTools(open) {
      toolsList.hidden = !open; toolsToggle.setAttribute("aria-expanded",String(open)); AppHeaderController.positionMenus();
    }
    toolsToggle.onclick = () => openTools(toolsList.hidden);
    document.addEventListener("click",event => { if (!toolsMenu.contains(event.target)) openTools(false); });
    document.addEventListener("keydown",event => {
      if (event.key !== "Escape") return;
      if (!$("#photo-lightbox").hidden) closePhoto();
      else if (sigDialog.open) return;
      else if (!toolsList.hidden) { openTools(false); toolsToggle.focus(); }
      else if (!form.hidden) { event.preventDefault(); setSearchOpen(false, true); }
      else if (!legend.hidden || main.classList.contains("heritage-open")) {
        const tab = legend.hidden ? heritage.toggleButton : legendButton;
        setNavigationPanel(null);
        tab.focus();
      }
    });
    let communeOverlay = null;
    const sigImport = SigImport.mount({dialog:sigDialog,request:BaseAccess.request,onImported: imported});
    const territoryRequests = new Map();
    const {TERRITORY_MASK, TERRITORY_FILL, TERRITORY_OUTLINE, TERRITORY_ADMIN_OUTLINE} = LeafletLayerOrder.PANES;
    const territoryStyles = {
      masque:{sources:["bassin", "administratif"], opacity:100},
      administratif:{sources:["administratif"], color:"#c52222", outlinePane:TERRITORY_ADMIN_OUTLINE.name, opacity:0},
      bassin:{sources:["bassin", "administratif"], color:"#000", outlinePane:TERRITORY_OUTLINE.name, opacity:0},
    };
    // L’inversion utilise la fenêtre SVG projetée, y compris au-delà de l’antiméridien.
    const ExteriorRenderer = L.SVG.extend({
      _updatePoly(layer, closed) {
        L.SVG.prototype._updatePoly.call(this,layer,closed);
        const {min,max} = this._bounds;
        const path = layer.getElement();
        path.setAttribute("d", `M${min.x},${min.y}H${max.x}V${max.y}H${min.x}Z ${path.getAttribute("d")}`);
      },
    });
    let maskRenderer;
    const territoryLayers = Object.fromEntries(Object.entries(territoryStyles).map(([key, style]) => {
      const control = $(`[data-terr-layer="${key}"]`);
      return [key,{...style, filled:null, layer:null, checkbox:control.querySelector("[data-terr-visible]"),
        range:control.querySelector("[data-terr-opacity]"), output:control.querySelector("output")}];
    }));

    function territoryGeometry(key) {
      if (!territoryRequests.has(key)) {
        const task = read("/api/territoires/"+key+"?geometrie=true",begin("territoire:"+key)).catch(error => {
          if (territoryRequests.get(key) === task) territoryRequests.delete(key);
          throw error;
        });
        territoryRequests.set(key,task);
      }
      return territoryRequests.get(key);
    }
    function exteriorLayer(features, style) {
      // Un seul chemin en parité paire-impaire conserve les îlots et les trous.
      const coordinates = features.flatMap(({geometry}) => {
        if (geometry?.type === "MultiPolygon") return geometry.coordinates;
        return geometry?.type === "Polygon" ? [geometry.coordinates] : [];
      });
      const geometry = {type:"MultiPolygon",coordinates};
      maskRenderer ||= new ExteriorRenderer({pane:TERRITORY_MASK.name,padding:1.1});
      return L.geoJSON(geometry, {pane:TERRITORY_MASK.name, renderer:maskRenderer, interactive:false, style});
    }
    function clipTerritoryFill(key, entry, boundary) {
      const exterior = exteriorLayer(boundary, {stroke:false, fillRule:"evenodd"});
      const clip = document.createElementNS("http://www.w3.org/2000/svg", "clipPath");
      clip.id = `territoire-decoupe-${key}-${L.stamp(map)}`;
      entry.layer.on("add", () => {
        exterior.addTo(map);
        // Leaflet continue à projeter le chemin lors des changements de vue.
        exterior.eachLayer(layer => {
          const path = layer.getElement();
          path.ownerSVGElement.append(clip);
          path.setAttribute("clip-rule", "evenodd");
          clip.append(path);
        });
        entry.filled.eachLayer(layer => layer.getElement().setAttribute("clip-path", `url(#${clip.id})`));
      });
      entry.layer.on("remove", () => {
        exterior.remove();
        clip.remove();
      });
    }
    // Leaflet ouvre aussi les marqueurs au clavier, sans passer par le hit-test SVG du pointeur.
    function coveredContextElement(element) {
      const pane = element?.closest(".leaflet-pane");
      if (!pane?.style.zIndex || Number(pane.style.zIndex) >= TERRITORY_MASK.zIndex) return false;
      const rect = element.getBoundingClientRect();
      return document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        .some(node => node.matches(".territoire-masque, .territoire-aplat-bassin, .territoire-aplat-administratif"));
    }
    function guardContextActivation(event) {
      if ((event.key === "Enter" || event.key === " " || (event.type === "click" && event.detail === 0)) &&
          coveredContextElement(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    for (const type of ["keypress", "keydown", "click"])
      map.getContainer().addEventListener(type,guardContextActivation,true);

    let popupSource;
    map.on("popupopen", ({popup}) => {
      map.eachLayer(layer => {
        if (layer.getPopup?.() === popup && layer.getElement) popupSource = layer;
      });
    });
    map.on("popupclose", () => { popupSource = null; });
    function setTerritoryOpacity(entry) {
      entry.output.value = entry.range.value + " %";
      entry.filled?.setStyle({fillOpacity:Number(entry.range.value) / 100});
      entry.filled?.eachLayer(layer => {
        const path = layer.getElement();
        if (path) path.style.pointerEvents = Number(entry.range.value) === 100 ? "fill" : "none";
      });
      if (popupSource && coveredContextElement(popupSource.getElement())) popupSource.closePopup();
    }
    async function showTerritoryLayer(key) {
      const entry = territoryLayers[key];
      if (!entry.checkbox.checked) {
        entry.layer?.remove();
        return null;
      }
      if (field.local) return entry.layer;
      const activeSources = () => entry.sources.filter(source => key !== "masque" || territoryLayers[source].checkbox.checked);
      const sources = activeSources(), selection = sources.join(",");
      const requests = sources.map(territoryGeometry);
      const dataSets = await Promise.all(requests);
      if (!entry.checkbox.checked || activeSources().join(",") !== selection ||
          sources.some((source, i) => territoryRequests.get(source) !== requests[i])) return null;
      if (key === "masque" && entry.selection !== selection) {
        entry.layer?.remove();
        entry.layer = entry.filled = null;
        entry.selection = selection;
      }
      if (!entry.layer) {
        const features = dataSets[0]?.features ?? [];
        const data = {type:"FeatureCollection",features};
        const fillStyle = {className:"territoire-aplat-"+key, stroke:false, fillColor:"#fff", fillRule:"evenodd"};
        const boundary = dataSets[1]?.features;
        if (key === "masque") {
          // L’extérieur d’une union est l’intersection des extérieurs. Sans contour, il couvre le monde.
          entry.layer = entry.filled = exteriorLayer(features, {...fillStyle,className:"territoire-masque"});
          if (boundary?.length) clipTerritoryFill(key, entry, boundary);
        } else {
          if (!features.length) return null;
          entry.filled = L.geoJSON(data, {pane:TERRITORY_FILL.name, interactive:false, style:fillStyle});
          const outline = L.geoJSON(data, {pane:entry.outlinePane, interactive:false,
            style:{className:"territoire-trait-"+key, color:entry.color, weight:3, fill:false, opacity:1}});
          entry.layer = L.featureGroup([entry.filled,outline]);
          if (boundary?.length) clipTerritoryFill(key, entry, boundary);
        }
      }
      entry.layer.addTo(map);
      setTerritoryOpacity(entry);
      return entry.layer;
    }
    for (const [key, entry] of Object.entries(territoryLayers)) {
      entry.checkbox.onchange = () => {
        preference("territoire."+key,entry.checkbox.checked);
        perform(showTerritoryLayer(key));
        if (key !== "masque") perform(showTerritoryLayer("masque"));
      };
      entry.range.oninput = () => setTerritoryOpacity(entry);
      entry.range.onchange = () => preference("territoire."+key+".opacite",Number(entry.range.value));
    }
    function resetTerritories() {
      for (const entry of Object.values(territoryLayers)) {
        entry.layer?.remove();
        entry.layer = entry.filled = null;
        entry.checkbox.checked = false;
      }
      territoryRequests.clear();
    }
    function loadTerritoryPreferences() {
      for (const [key, entry] of Object.entries(territoryLayers)) {
        entry.checkbox.checked = preference("territoire."+key) ?? true;
        entry.range.value = preference("territoire."+key+".opacite",undefined,"number") ?? entry.opacity;
        setTerritoryOpacity(entry);
      }
    }
    function hideCommunes() {
      communeOverlay?.remove();
      communeOverlay = null;
      $("#search-commune-hide").hidden = true;
    }
    function territoryChanged(key) {
      if (key === "communes") {
        hideCommunes();
        return;
      }
      if (key !== "administratif" && key !== "bassin") return;
      dispatchEvent(new Event("gemapi:territoire-service"));
      cancel("territoire:"+key);
      territoryRequests.delete(key);
      for (const [name, entry] of Object.entries(territoryLayers)) {
        if (!entry.sources.includes(key)) continue;
        entry.layer?.remove();
        entry.layer = entry.filled = null;
        if (entry.checkbox.checked) perform(showTerritoryLayer(name));
      }
    }
    const territorialAreas = {contour_administratif:"administratif",bassin_hydrographique:"bassin",communes:"communes"};
    function imported(key) {
      const area = territorialAreas[key];
      if (area) {
        territoryChanged(area);
        window.InterPageBus?.publish("territoire-modifie",area);
      }
      if (area === "communes") {
        communes.clear(); searchCommunes.clear(); searchCount();
        if (searchPicker.open) perform(searchCommunePage());
        refresh();
      } else if (layers.has(key)) {
        perform(loadLayer(key));
      }
      perform(heritage.invalidate());
    }
    $("#search-commune-apply").onclick = () => {
      if (searchCommunes.size > 100) { status.textContent = "Sélectionnez au plus 100 communes."; return; }
      communes = new Map(searchCommunes);
      refresh();
    };
    $("#search-commune-clear").onclick = () => {
      searchCommunes.clear(); communes.clear(); searchCount();
      if (searchPicker.open) perform(searchCommunePage());
      refresh();
    };
    $("#search-commune-hide").onclick = hideCommunes;
    $("#search-commune-locate").onclick = () => perform((async () => {
      const camera = ++cameraRevision;
      const signal = begin("affichage-territoire");
      const data = await read("/api/territoires/communes?geometrie=true",signal);
      if (camera !== cameraRevision || signal.aborted) return;
      hideCommunes();
      const features = data.features.filter(feature => !searchCommunes.size || searchCommunes.has(feature.properties.insee));
      communeOverlay = L.geoJSON({type:"FeatureCollection",features},
        {pane:LeafletLayerOrder.PANES.TERRITORY_COMMUNES.name, interactive:false, style:{color:"#686868",fillOpacity:0.09}});
      if (communeOverlay.getBounds().isValid()) {
        communeOverlay.addTo(map);
        map.fitBounds(communeOverlay.getBounds(),{padding:[24,24],animate:false});
        $("#search-commune-hide").hidden = false;
      }
    })());
    for (const control of document.querySelectorAll("[data-terr-locate]")) {
      control.onclick = () => perform((async () => {
        const key = control.dataset.terrLocate;
        const camera = ++cameraRevision;
        territoryLayers[key].checkbox.checked = true;
        preference("territoire."+key,true);
        const [shape] = await Promise.all([showTerritoryLayer(key),showTerritoryLayer("masque")]);
        if (camera === cameraRevision && shape?.getBounds().isValid())
          map.fitBounds(shape.getBounds(),{padding:[24,24],animate:false});
      })());
    }
    function filters(selection) {
      const params = new URLSearchParams();
      for (const code of selection.keys()) params.append("commune",code);
      return params;
    }
    async function loadLayer(key) {
      const item = layers.get(key);
      const signal = begin(key);
      if (!ready || !item?.toggle.checked || (field.local && key === "communes")) return;
      const b = map.getBounds();
      const box = [Math.max(-180,b.getWest()),Math.max(-89,b.getSouth()),Math.min(180,b.getEast()),Math.min(89,b.getNorth())];
      const params = filters(communes);
      const data = [];
      try {
        if (box[0] < box[2] && box[1] < box[3]) {
          params.set("bbox",box.join(","));
          let cursor;
          do {
            if (cursor) params.set("curseur",cursor);
            const body = key === "cours_eau" ? undefined : scopeBody;
            const url = body ? "/api/consultation/couches/"+key : item.spec.couche;
            const page = await read(url+"?"+params,signal,{body});
            data.push(...page.features); cursor = page.suite;
            if (cursor && data.length >= 2000) throw new Error(item.spec.titre+" · Rapprochez la carte pour afficher cette couche.");
          } while (cursor);
        }
        if (signal.aborted) return;
        item.features = data; paint(key);
      } catch (error) {
        if (!signal.aborted) { item.features = []; paint(key); report(error); }
      }
    }
    let viewportVersion = 0;
    function refresh() {
      const version = ++viewportVersion;
      map.getContainer().setAttribute("aria-busy",String(ready));
      clearTimeout(timer);
      for (const key of layers.keys()) cancel(key);
      timer = setTimeout(async () => {
        // Laisser les interactions utilisateur passer entre deux couches de fond.
        for (const [key,item] of layers) {
          if (!ready || version !== viewportVersion) return;
          if (item.toggle.checked) await loadLayer(key);
        }
        if (version === viewportVersion) map.getContainer().setAttribute("aria-busy","false");
      },90);
    }
    map.on("movestart", () => { viewportVersion++; for (const key of layers.keys()) cancel(key); });
    function syncUrl() {
      if (!ready || !identity || !initialFrameDone) return;
      const url = EntityNavigation.automaticUrl(location.href,{view:"map",mode:"minimal"});
      history.replaceState(history.state,"",url);
    }
    $("#open-interface-settings").disabled = false;
    const webNavigation = () => Boolean(identity && !identity.local && !field.local && !PwaGeolocation.isStandalone());
    map.on("moveend",() => { refresh(); syncUrl(); });
    $(".view-switcher").addEventListener("click",event => {
      if (!webNavigation()) { event.preventDefault(); return; }
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openBase(selectedObject);
    });
    EntityNavigation.registerInterface("map", (target, context) => {
      if (!webNavigation() || !ready || context !== identity.context || !catalogue.has(target.entityClass)) return;
      if (formEditor.isOpen()) {
        if (status) status.textContent = "Terminez la modification en cours avant de changer de fiche.";
        return;
      }
      perform((async () => {
        const current = active?.famille === target.entityClass && active.id === target.id;
        if (current) { revealSelection = true; paintSelection(); }
        if (current || await inspect(target.entityClass,target.id,{reveal:true})) {
          if (target.create) await openRelated(target.create);
          else await zoom(target.entityClass,target.id);
        }
      })());
    });
    function openBase(selection) {
      const target = new URL("/base",location.origin);
      if (selection) {
        target.searchParams.set("entity",selection.resource);
        target.searchParams.set("id",selection.item.id);
      }
      if (webNavigation()) EntityNavigation.openInterface(target.href,identity.context);
    }
    function fit(box) {
      if (!box) return false;
      map.invalidateSize({pan:false,animate:false});
      map.fitBounds([[box[1],box[0]],[box[3],box[2]]],{padding:[25,25],maxZoom:17,animate:false});
      return true;
    }
    async function zoom(key,id,{revision = ++cameraRevision, quiet = false} = {}) {
      const response = await read("/api/consultation/"+key+"/"+id+"/emprise",begin("zoom"));
      if (revision !== cameraRevision) return false;
      if (fit(response.bbox)) return true;
      if (!quiet) status.textContent = "Cet objet ne porte pas de géométrie. Consultez ses rattachements.";
      return false;
    }
    const heritage = HeritagePanel.createController({
      fetchJson:url => read(url,begin("arbre")),
      canZoom:() => Boolean(identity),
      onZoom:(kind,item,resource) => perform(zoom(resource,item.id)),
      onScopeChange:(selection, {origin}) => {
        scopeBody = Object.keys(selection.excluded).length ? JSON.stringify({heritage_exclusions:selection.excluded}) : undefined;
        for (const [family,item] of layers) {
          if (family === "cours_eau" || family === "communes") continue;
          item.features = []; item.group.clearLayers();
        }
        paintSelection();
        refresh();
        if (origin !== "remote") scopeSync?.publish(selection);
      },
      onSelection:({item,resource}) => inspect(resource,item.id),
      onDataChange:() => { if (selectedObject) heritage.focusResource(selectedObject.resource,selectedObject.item.id); },
    });
    function setNavigationPanel(name) {
      const treeOpen = name === "heritage", legendOpen = name === "legend";
      if (treeOpen !== main.classList.contains("heritage-open")) heritage.setOpen(treeOpen, {loadTree: Boolean(identity)});
      if (legendOpen) heritage.panel.hidden = true;
      main.classList.toggle("heritage-open",treeOpen);
      main.classList.toggle("legend-open",legendOpen);
      legend.hidden = !legendOpen;
      legendButton.setAttribute("aria-expanded",String(legendOpen));
      legendButton.title = legendOpen ? "Fermer la légende" : "Ouvrir la légende";
    }
    for (const [name,tab,close] of [
      ["heritage",heritage.toggleButton,heritage.closeButton],["legend",legendButton,$("#close-map-legend")],
    ]) {
      tab.disabled = false;
      tab.addEventListener("click", () => setNavigationPanel(tab.getAttribute("aria-expanded") === "true" ? null : name));
      close.addEventListener("click", () => { setNavigationPanel(null); tab.focus(); });
    }
    // Sur un espace étroit, l'éditeur a priorité et garde son brouillon.
    const narrow = matchMedia("(max-width: 960px)");
    function leaveRoomForEditor() {
      if (narrow.matches && !editor.hidden && (!legend.hidden || main.classList.contains("heritage-open")))
        setNavigationPanel(null);
    }
    narrow.addEventListener("change", leaveRoomForEditor);
    new MutationObserver(leaveRoomForEditor).observe(editor,{attributes:true, attributeFilter:["hidden"]});
    const legendHost = $("#legend-business-layers"), territoryControls = $("#legend-territory-controls");
    const tronconLabel = $('[data-legend-category="parties_physiques"]');
    const disorderBlock = $(".legend-disorders-group");
    function buildLegend() {
      for (const [title,entries] of Object.entries(groups)) {
        const section = title === "Contexte" ? territoryControls : document.createElement("details");
        if (section !== territoryControls) {
          const heading = document.createElement("summary");
          section.open = true; heading.textContent = title; section.append(heading); legendHost.append(section);
        }
        for (const [key,label] of Object.entries(entries)) {
          const group = L.layerGroup();
          let toggle;
          if (key === "desordres" || key === "parties_physiques") {
            const row = key === "desordres" ? disorderBlock : tronconLabel;
            section.append(row); toggle = row.querySelector("input"); toggle.checked = false;
          } else {
            ({toggle} = MapLayerControls.createBusinessLayerToggle({map,layer:group,label,
              geometryTypes:shapes(key),category:category(key),symbolClass:"",checked:false,container:section}));
          }
          toggle.dataset.mapLayer = key;
          toggle.onchange = () => {
            preference(key,toggle.checked);
            if (toggle.checked) group.addTo(map);
            else { map.removeLayer(group); layers.get(key).features = []; paint(key); }
            void loadLayer(key);
          };
          layers.set(key,{group,toggle,features:[]});
          if (key === "desordres") {
            const item = layers.get(key);
            item.choices = new Map();
            item.choiceKey = feature => DisorderUrgencyStyle.featureKey(feature) ?? "sans-observation";
            for (const choice of disorderBlock.querySelectorAll("input[data-urgency]")) {
              const level = choice.dataset.urgency;
              item.choices.set(level,choice);
              choice.onchange = () => { preference(key+"."+level,choice.checked); paint(key); };
            }
          }
          if (key === "prestations") {
            const detail = document.createElement("details"), summary = document.createElement("summary");
            summary.textContent = "Statuts des prestations"; detail.append(summary); section.append(detail);
            const statuses = ["Planifié", "En cours", "Terminé", "Annulé"];
            const choices = new Map();
            const item = layers.get(key);
            item.choices = choices;
            item.choiceKey = feature => statuses.includes(feature.properties.statut) ? feature.properties.statut : "autre";
            for (const status of [...statuses,"autre"]) {
              const label = document.createElement("label"), choice = document.createElement("input");
              choice.type = "checkbox";
              choice.onchange = () => { preference(key+"."+status,choice.checked); paint(key); };
              label.append(choice,status === "autre" ? "Statut absent ou inconnu" : status);
              detail.append(label);
              choices.set(status,choice);
            }
          }
        }
      }
    }
    buildLegend();
    fitRowsBesideTabs([legend, heritage.panel]);
    function syncLegend() {
      for (const [key,item] of layers) {
        item.spec = catalogue.get(key);
        item.toggle.disabled = !item.spec;
        item.toggle.checked = Boolean(item.spec && (preference(key) ?? item.spec.initial));
        if (item.toggle.checked) item.group.addTo(map);
        for (const [type,choice] of item.choices || []) {
          choice.disabled = !item.spec;
          choice.checked = Boolean(item.spec && (preference(key+"."+type) ?? true));
        }
      }
      for (const entry of Object.values(territoryLayers)) {
        entry.checkbox.disabled = entry.range.disabled = !identity;
      }
    }
    syncLegend();
    const previewUrls = new Set();
    function clearPhotoPreviews() {
      for (const url of previewUrls) URL.revokeObjectURL(url);
      previewUrls.clear();
    }
    function closePhoto() {
      cancel("photo"); $("#photo-lightbox").hidden = true;
      $("#lightbox-image").removeAttribute("src");
      $("#lightbox-title").textContent = ""; $("#lightbox-caption").textContent = "";
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      photoUrl = null;
    }
    async function showPhoto(index) {
      closePhoto(); photoIndex = index;
      const item = gallery[index]; if (!item) return;
      $("#photo-lightbox").hidden = false; $("#lightbox-title").textContent = item.libelle;
      $("#lightbox-image").hidden = true; $("#lightbox-unavailable").hidden = true;
      $("#previous-photo").hidden = index === 0; $("#next-photo").hidden = index+1 >= gallery.length;
      const signal = begin("photo");
      try {
        const blob = await read(item.media || "/api/photos/"+item.id+"/content",signal,{binary:true});
        photoUrl = URL.createObjectURL(blob); const image = $("#lightbox-image");
        image.src = photoUrl; image.alt = item.libelle; image.hidden = false;
      } catch (err) { if (!signal.aborted) { $("#lightbox-unavailable").hidden = false; report(err); } }
    }
    $("#close-lightbox").onclick = closePhoto;
    $("#previous-photo").onclick = () => void showPhoto(photoIndex-1);
    $("#next-photo").onclick = () => void showPhoto(photoIndex+1);
    function invalidateRelief(family) {
      if (["systemes","digues","parties_physiques","ah","ah_ouvrage","ah_stockage"].includes(family))
        dispatchEvent(new Event("gemapi:patrimoine-lidar"));
    }
    const formEditor=MapEditing.mount({map,host,panel:editor,api:editing,
      onReturn:(key,id)=>{closeDetail();if(id)perform(inspect(key,id));},
      onSave:async (key,id,returnTo)=>{
        invalidateRelief(key);
        closeDetail();
        if (id) await perform(inspect(returnTo?.key || key,returnTo?.id || id));
        void loadLayer(key);
        perform(heritage.invalidate());
        window.InterPageBus?.publish("edition-validee",{famille:key,id});
      }});
    function closeDetail(force=false) {
      if (!formEditor.discard(force===true)) return false;
      closePhoto(); clearPhotoPreviews(); gallery = []; active = null; selectionGeometry = null; descendants = [];
      selectedObject = null; revealSelection = false; heritage.focusResource(null,null);
      cancel("detail"); cancel("zoom"); highlight.clearLayers(); host.replaceChildren(); host.hidden = editor.hidden = true;
      main.classList.remove("editor-open"); map.invalidateSize(); syncUrl(); return true;
    }
    function publishSelection() {
      if (selectedObject && webNavigation())
        window.InterPageBus?.publish("map-selection", {famille:selectedObject.resource,
          id:selectedObject.item.id,libelle:selectedObject.item.libelle});
    }
    async function openRelated(family) {
      const data = active;
      const child = data && BusinessEditing.children(editing,data.famille).find(item => item.family === family);
      if (!child) throw new Error("Création liée indisponible pour ce rattachement.");
      await formEditor.open(family,null,null,{fixed:{[child.field]:data.id},
        parent:{key:data.famille,id:data.id},contextLabel:data.libelle});
    }
    async function inspect(key,id,{focusDetail = false, announce = true, reveal = false} = {}) {
      if (!catalogue.has(key)) return false;
      const updating = active?.famille === key && active.id === id && !formEditor.isOpen();
      const changed = selectedObject?.resource !== key || selectedObject.item.id !== id;
      if (!updating && !closeDetail()) return false;
      revealSelection = reveal || updating && revealSelection;
      const signal = begin("detail");
      const data = await read(catalogue.get(key).fiche+encodeURIComponent(id),signal);
      if (updating) {
        if (formEditor.isOpen()) return false;
        closePhoto();
        clearPhotoPreviews(); gallery = [];
      }
      dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:{family:key,id}}));
      active = data; selectedObject = {resource:key,item:{id,libelle:data.libelle}}; syncUrl();
      if (status) status.textContent = "";
      selectionGeometry = data.geometry && {type:"Feature", geometry:data.geometry,properties:data.champs};
      const values = {identite:data.id,...data.champs, geometry:({aucune:"Sans géométrie",propre:"Géométrie propre, indépendante du parent",
        associée:"Géométrie issue des objets associés",calculée:"Tracé calculé sur la digue",rattachement:"Géométrie héritée du parent",référence:"Géométrie de référence"})[data.origine]};
      const fields = {};
      for (const name of Object.keys(values)) {
        if ((name.endsWith("_id") && name.slice(0,-3) in values) ||
            (["designation","nom","libelle"].includes(name) && values[name] === data.libelle)) continue;
        const validation = EntityFormView.validationLabel(name,key);
        const technical = name === "identite" || name === "id" || name.endsWith("_id") ||
          ["cree_le","cree_par","modifie_par","date_modification","version","storage_key","id_cible","famille_cible","type_geometrie_postgis","mode_geometrique"].includes(name);
        const section = technical ? "technical" : ["geometry","mode_geometrique","origine_mesures","capture_le","nombre_points","longueur_m","surface_m2","surface_ha","surface_km2","type_geometrie"].includes(name) ? "geometry" : ["nom","designation","libelle"].includes(name)
          ? "identification" : name.endsWith("_id") ? "classification" : "characteristics";
        (fields[section] ||= []).push({name,kind:"output",label:validation || fieldLabel(name)});
      }
      const view = EntityFormView.create({descriptor:{family:key,fields},id:"map-read-detail",submitAction:false,
        onClose:closeDetail,onCancel:closeDetail});
      view.sync({mode:"read",objectId:id}); view.setSubject({objectName:data.libelle});
      if (Object.hasOwn(data.champs,"valid")) {
        const validation = data.champs.valid === true ? "Validé" : data.champs.valid === false ? "À vérifier" : "Validation non renseignée";
        view.element.querySelector(".entity-form__subtitle").textContent += " · " + validation;
      }

      for (const [name,control] of view.controls) {
        const value = EntityFormView.readMode(name,values[name]);
        control.textContent = EntityFormView.readMeasure(name,value) ?? (typeof value === "boolean" ? (value ? "Oui" : "Non")
          : (DisplayDate.isField(name) ? DisplayDate.format(value) : Array.isArray(value) ? value.join(" · ")
            : value && typeof value === "object" ? Object.entries(value).filter(([k]) => k !== "id")
              .map(([k,v]) => DisplayDate.isField(k) ? DisplayDate.format(v) : v).filter(v => v != null).join(" · ")
            : typeof value === "number" || name === "quantite" ? EntityFormView.readNumber(value) : value) ?? "Non renseigné");
      }
      EntityGeometryDraft.mountReadDetail(view.extensions, data, () => active === data && view.element.isConnected);
      host.replaceChildren(view.element); host.hidden = editor.hidden = false; main.classList.add("editor-open");
      if (focusDetail) view.element.querySelector("[data-role=close]")?.focus({preventScroll:true});
      map.invalidateSize(); paintSelection(); if (announce && changed) publishSelection();
      if (data.localisable)
        view.context.append(button(data.geometry ? "Localiser" : "Localiser les descendants",() => perform(zoom(key,id))));
      if (editing.canEdit(key, data.champs))
        {
          const modify = button("Modifier",()=>perform(formEditor.open(key,id)));
          modify.classList.add("entity-form__button", "entity-form__primary-action");
          view.context.prepend(modify);
        }
      const related = BusinessEditing.children(editing,key);
      if (related.length) {
        const group = document.createElement("details");
        const heading = document.createElement("summary");
        heading.textContent = "Ajouter à cette fiche";
        group.append(heading);
        for (const child of related) {
          const caption = child.family === "observations" ? "Ajouter une observation" : child.family === "photos"
            ? "Ajouter une photographie" : "Créer · " + catalogue.get(child.family)?.titre;
          const action = button(caption, () => perform(openRelated(child.family)));
          action.classList.add("entity-form__button");
          if (["observations","photos"].includes(child.family)) view.context.append(action);
          else group.append(action);
        }
        if (group.children.length > 1) view.extensions.prepend(group);
      }
      let transfer;
      if (HeritageTransfer.available(editing,key))
        transfer = button("Transférer", () => HeritageTransfer.open(editing,key,id,data.libelle,() => {
          window.InterPageBus?.publish("edition-validee",{famille:key,id});
          perform(heritage.invalidate());
          void loadLayer(key);
          if (active?.famille === key && active.id === id && !formEditor.isOpen()) perform(inspect(key,id));
        }));
      void BusinessEditing.relations(view.extensions,editing,key,id,(f,i)=>perform(inspect(f,i)),target=>{
        perform(heritage.invalidate());
        for (const f of new Set([key,target,"prestations","troncons_virtuels"])) void loadLayer(f);
      },transfer);
      if (key === "desordres") {
        const report = button("Fiche PDF", () => void disorderReport(report,{objet:[id],etat:[]}));
        view.extensions.append(report);
      }
      if (key === "photos") {
        gallery.push(data); view.extensions.append(button("Voir la photographie",() => void showPhoto(0)));
      }
      if (webNavigation()) view.context.append(button("Voir dans Base", () => openBase({resource:key,item:{id}})));
      const heading = document.createElement("h3");
      heading.textContent = "Objets liés";
      view.extensions.append(heading);
      const ancestors = new Set();
      let relationCount = 0;
      const relationGroups = new Map();
      async function relations(offset) {
        const page = await read("/api/consultation/"+key+"/"+id+"/relations?offset="+offset,signal);
        if (!offset && page.chemin?.length) {
          for (const row of page.chemin) ancestors.add(row.famille + ":" + row.id);
          view.general.prepend(HeritagePanel.breadcrumb(page.chemin,data.libelle,
            family => catalogue.get(family).titre, (family,id) => perform(inspect(family,id))));
        }
        const items = page.items.filter(row => !(row.liens.length === 1 && row.liens[0] === "Parent direct" &&
          ancestors.has(row.famille + ":" + row.id)));
        if (!offset && !data.geometry && data.parent && ancestors.has(data.parent.famille + ":" + data.parent.id))
          view.context.append(button("Localiser le rattachement", () => perform(zoom(data.parent.famille,data.parent.id))));
        relationCount += items.length;
        heading.hidden = !relationCount && page.suite === null;
        for (const row of items) {
          const line = document.createElement("div"); line.className = "map-read-relation";
          const role = document.createElement("small");
          role.textContent = row.liens.filter(link => link !== "Enfant direct").join(" · ");
          line.append(button(row.libelle, () => perform(inspect(row.famille,row.id))));
          if (role.textContent) line.append(role);
          const groupKey = row.famille;
          if (!relationGroups.has(groupKey)) {
            const group = document.createElement("section");
            group.className = "entity-relation-group";
            const title = document.createElement("h4");
            title.textContent = catalogue.get(row.famille).titre;
            group.append(title); view.extensions.append(group); relationGroups.set(groupKey,group);
          }
          if (!data.geometry && (row.liens.includes("Parent direct") || row.liens.includes("Association explicite")))
            line.append(button("Localiser le rattachement",() => perform(zoom(row.famille,row.id))));
          if (row.famille === "photos") {
            const index = gallery.push(row)-1;
            const photo = button("Voir la photographie",() => void showPhoto(index));
            photo.classList.add("entity-photo-preview");
            line.append(photo);
            const observer = new IntersectionObserver(entries => {
              if (!entries.some(entry => entry.isIntersecting)) return;
              observer.disconnect();
              if (signal.aborted || active !== data || !photo.isConnected) return;
              // Offline reading resolves the original from the existing projection.
              void read("/api/photos/"+row.id+"/content?variant=preview",signal,{binary:true}).then(blob => {
                if (signal.aborted || active !== data || !photo.isConnected) return;
                const src = URL.createObjectURL(blob);
                previewUrls.add(src);
                const image = document.createElement("img");
                image.alt = row.libelle; image.src = src;
                photo.prepend(image);
              }).catch(() => {});
            });
            observer.observe(photo);
            signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
          }
          relationGroups.get(groupKey).append(line);
        }
        paintSelection();
        if (page.suite !== null) {
          const more = button("Autres objets liés",() => { more.remove(); perform(relations(page.suite)); });
          view.extensions.append(more);
        }
      }
      await relations(0);
      const technical = view.sections.get("technical");
      if (technical) view.extensions.append(technical);
      if (["systemes","digues","ah"].includes(key)) {
        descendants = (await read("/api/consultation/"+key+"/"+id+"/descendants",signal)).features;
        paintSelection();
      }
      heritage.focusResource(key,id);
      return true;
    }
    async function search(offset = 0) {
      const params = searchPicker.hidden ? new URLSearchParams() : filters(searchCommunes);
      if (!form.elements.archives.disabled && form.elements.archives.checked) params.set("archives","true");
      params.set("q",form.elements.q.value.trim()); params.set("offset",offset);
      if (form.elements.family.value) params.set("famille",form.elements.family.value);
      if (!offset) results.replaceChildren();
      const page = await read("/api/consultation/recherche?"+params,begin("recherche"));
      if (!page.items.length && !offset) results.textContent = "Aucun résultat.";
      for (const row of page.items) {
        results.append(button(catalogue.get(row.famille).titre+" · "+row.libelle,() => {
          setSearchOpen(false, true);
          perform(inspect(row.famille,row.id,{focusDetail:true}));
        }));
      }
      if (page.suite !== null) {
        const more = button("Résultats suivants",() => { more.remove(); perform(search(page.suite)); }); results.append(more);
      }
    }
    form.onsubmit = event => { event.preventDefault(); perform(search()); };
    function updateSearchFields() {
      const family = form.elements.family.value;
      searchPicker.hidden = family === "communes";
      if (searchPicker.hidden) searchPicker.open = false;
      const archives = form.elements.archives;
      archives.disabled = Boolean(family && family !== "desordres");
      archives.closest("label").hidden = archives.disabled;
    }
    form.elements.family.onchange = updateSearchFields;
    form.addEventListener("input", () => { cancel("recherche"); results.replaceChildren(); });
    function reset() {
      dispatchEvent(new CustomEvent("gemapi:selection-assistant", {detail:null}));
      selectedObject = null; BaseAccess.reset(null);
      ready = false; viewportVersion++; clearTimeout(timer); identity = null; preferenceKey = null; queue = Promise.resolve();
      map.getContainer().setAttribute("aria-busy","false");
      for (const slot of requests.keys()) cancel(slot);
      closeDetail(true); createList.replaceChildren(); createToggle.disabled=true; openCreate(false); heritage.reset();
      $("#heritage-loading").textContent = "Connectez-vous pour consulter le patrimoine.";
      setSearchOpen(false); searchButton.disabled = true;
      setPrivateTools(false);
      for (const item of layers.values()) { item.features = []; item.group.clearLayers(); map.removeLayer(item.group); }
      hideCommunes();
      resetTerritories();
      catalogue.clear(); syncLegend(); loadTerritoryPreferences(); results.replaceChildren(); form.reset();
      form.elements.family.options.length = 1; communes.clear(); sigImport.close();
      searchCommunes.clear(); searchCount(); searchPicker.open = false;
      $("#search-commune-choices").replaceChildren(); updateSearchFields();
      if (status) status.textContent = "";
    }
    async function start(account) {
      scopeSync?.close(); scopeSync = null;
      for (const unsubscribe of navigationSubscriptions.splice(0)) unsubscribe?.();
      scopeBody = undefined; reset();
      if (!account) return;
      identity = account; BaseAccess.reset(account); map.getContainer().setAttribute("aria-busy","true");
      const signal = begin("démarrage");
      if (!account.local) await window.GemapiChanges?.beforeRead(account.context);
      if (signal.aborted) return;
      if (crypto.subtle) {
        const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(location.origin + "/" + account.login));
        if (signal.aborted) return;
        preferenceKey = "gemapi:carte:couches:" + [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2,"0")).join("");
      }
      const items = await read("/api/consultation/catalogue-carte",signal);
      for (const spec of items) {
        catalogue.set(spec.famille,spec); form.elements.family.add(new Option(spec.titre,spec.famille));
      }
      loadTerritoryPreferences();
      syncLegend();
      $("#heritage-loading").textContent = "Ouvrez le module pour charger l’arbre.";
      if (!heritage.panel.hidden) void heritage.load();
      searchButton.disabled = false;
      setPrivateTools(true);
      let permissions = new Map();
      try { permissions = account.local ? editing.capabilities : await GemapiEditing.permissions(); }
      catch (error) { if (!signal.aborted) report(error); }
      if (signal.aborted) return;
      if (!account.local) await field.connect(account,items);
      if (signal.aborted) return;
      createList.replaceChildren();
      for (const [label, keys] of Object.entries(createGroups)) {
        const permitted = keys.filter(key => permissions.get(key)?.creation);
        if (!permitted.length) continue;
        const group = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = label;
        group.append(summary);
        for (const key of permitted) {
          const label = createLabels[key] || EntityFormView.familyLabel(key) || catalogue.get(key).titre;
          const entry = button(label, () => {
            openCreate(false);
            if (closeDetail()) perform(formEditor.open(key));
          });
          entry.dataset.createType = key;
          entry.setAttribute("role","menuitem");
          group.append(entry);
        }
        createList.append(group);
      }
      createToggle.disabled=!createList.children.length;
      window.InterPageBus?.subscribe("edition-validee",item=>{
        invalidateRelief(item?.famille);
        if (item?.famille) void loadLayer(item.famille);
        perform(heritage.invalidate());
        if(active?.id===item?.id && !formEditor.isOpen())perform(inspect(item.famille,item.id));
      });
      window.InterPageBus?.subscribe("territoire-modifie",territoryChanged);
      const navigationBus = webNavigation() ? window.InterPageBus : null;
      navigationSubscriptions.push(navigationBus?.subscribe("request-selection",publishSelection));
      navigationSubscriptions.push(navigationBus?.subscribe("base-selection",item => {
        if (webNavigation() && catalogue.has(item?.famille)
            && (active?.id !== item.id || active.famille !== item.famille) && !formEditor.isOpen())
          perform(inspect(item.famille,item.id,{announce:false}));
      }));
      const terrain = !webNavigation();
      scopeSync = HeritageSelectionSync.bindScope(navigationBus,terrain ? field.scopeOwner || account.context : account.context,heritage,{terrain});
      navigationSubscriptions.push(navigationBus?.subscribe("locate-selection", item => {
        if (webNavigation() && catalogue.has(item?.famille)) perform(zoom(item.famille,item.id));
      }));
      ready = true;
      navigationSubscriptions.push(EntityNavigation.bindInterfaceBus(navigationBus,account.context));
      if (!account.local) window.GemapiChanges?.ready(account.context);
      try {
        if (await formEditor.resume()) return;
        if (initialFrameDone || signal.aborted || cameraRevision) return;
        if (incomingTarget) {
          const family = incomingTarget.entityClass, id = incomingTarget.id;
          try {
            if (await inspect(family,id,{reveal:true})) {
              if (incomingTarget.create) { await openRelated(incomingTarget.create); return; }
              if (!cameraRevision && !signal.aborted && await zoom(family,id,{revision:0,quiet:true})) return;
            }
          } catch (error) { report(error); }
        }
        if (incomingPosition || cameraRevision || signal.aborted) return;
        const initial = await read("/api/consultation/emprise-initiale",signal);
        if (!cameraRevision && !signal.aborted) fit(initial.bbox);
      } finally {
        if (!signal.aborted) {
          initialFrameDone = true;
          refresh(); syncUrl();
          for (const [key,entry] of Object.entries(territoryLayers))
            if (entry.checkbox.checked) perform(showTerritoryLayer(key));
        }
      }
    }
    window.FieldTerrain?.mount(map,()=>active && {famille:active.famille,id:active.id},()=>{
      refresh();
      perform(heritage.invalidate());
      if (active && !formEditor.isOpen()) perform(inspect(active.famille,active.id));
    }, draft => formEditor.open(draft.key,draft.id,draft));
    addEventListener("gemapi:navigation-refusee",()=>{status.textContent="Autorisez l’ouverture de Base dans le navigateur.";});
    addEventListener("gemapi:modifications", ({detail}) => {
      if (!ready || detail.context !== identity?.context) return;
      const touched = new Set(detail.families);
      if (touched.has("observations") || touched.has("urgences")) touched.add("desordres");
      if (["digues","ah_ouvrage","ah_stockage","ah_sections","milieux_naturels","parties_physiques","structures_constitutives","ouvrages_hydrauliques","ouvrages_particuliers","reseaux_equipements","equipements_mesure","cheminements","vegetation"].some(key=>touched.has(key))) {
        touched.add("desordres");
        touched.add("prestations");
      }
      if (["desordres","cours_eau","statuts_prestations","prestations_objets"].some(key=>touched.has(key))) touched.add("prestations");
      if (touched.has("digues")) touched.add("troncons_virtuels");
      for (const key of touched) {
        if (territorialAreas[key]) territoryChanged(territorialAreas[key]);
        if (layers.get(key)?.toggle.checked) void loadLayer(key);
        invalidateRelief(key);
      }
      perform(heritage.invalidate());
      const form = host.querySelector("#terrain-edition");
      if (form) {
        if (touched.has(form.dataset.family) || (touched.has("photos") &&
            ["prestations","observations"].includes(form.dataset.family))) status.textContent =
          "Des données de cette famille ont changé. Votre saisie est conservée.";
      } else if (!formEditor.isOpen() && active)
        perform(inspect(active.famille, active.id, {announce:false}));
    });
    addEventListener("gemapi:local-map", event => perform(start(event.detail).finally(onFrameReady)));
    addEventListener("gemapi:session", event => {
      const account = event.detail;
      perform(start(account).finally(() => {
        if (account && identity === account) onFrameReady();
      }));
    });
  }
  window.MapConsultation = {attach};
})();
