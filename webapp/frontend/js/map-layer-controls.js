(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const controls = factory(common ? require("./disorder-urgency-style.js") : root.DisorderUrgencyStyle,
    common ? require("./cartographic-style.js") : root.CartographicStyle);
  if (typeof module === "object" && module.exports) module.exports = controls;
  root.MapLayerControls = controls;
})(typeof globalThis !== "undefined" ? globalThis : this, function (defaultUrgencyStyle, cartography) {
  "use strict";

  function urgencyFor(key,feature,urgency) {
    return key === "desordres" && urgency ? defaultUrgencyStyle.resolveFeature(feature) : null;
  }
  function businessStyle(key, feature, {urgency = false, dark = false, classify = true} = {}) {
    return cartography.pathStyle(key,feature.geometry?.type,classify ? feature.properties : {},{dark,urgency:urgencyFor(key,feature,urgency)});
  }
  function markerIcon(L, part, options, extraClass="") {
    const mark = cartography.marker(part,options);
    return L.divIcon({className:`charter-point-marker ${extraClass}`,html:mark.html,
      iconSize:[mark.size,mark.size],iconAnchor:[mark.size/2,mark.size/2]});
  }
  function tronconMarkers(L, feature, pane, interactive, callback) {
    const parts = cartography.symbol("troncons_virtuels","Line").parts;
    const lines = feature.geometry.type === "MultiLineString" ? feature.geometry.coordinates : [feature.geometry.coordinates];
    const markers = [];
    for (const line of lines) {
      if (line.length < 2) continue;
      for (const part of parts) {
        const last = part.placement === "LastVertex";
        const coords = last ? line.at(-1) : line[0];
        const neighbor = last ? line.at(-2) : line[1];
        const position = L.latLng(coords[1],coords[0]);
        const a = L.CRS.EPSG3857.project(position), b = L.CRS.EPSG3857.project(L.latLng(neighbor[1],neighbor[0]));
        const angle = part.rotate ? Math.atan2(a.y-b.y,b.x-a.x)*180/Math.PI : 0;
        const layer = L.marker(position,{pane,interactive,keyboard:interactive,
          icon:markerIcon(L,part.symbol.parts[0],{angle},"charter-troncon-marker")});
        if (callback) callback(feature,layer);
        markers.push(layer);
      }
    }
    return markers;
  }
  const mapLabels = new WeakMap();
  function labelLayout(map) {
    if (mapLabels.has(map)) return mapLabels.get(map);
    const labels = new Map();
    let frame;
    function schedule() {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const placed = [];
        // Laisser la priorité aux repères et étiquettes déjà en service,
        // puis éliminer les chevauchements parmi les désignations secondaires.
        const ordered = [...labels].sort((a,b) => Number(a[1])-Number(b[1]));
        for (const [tooltip,secondary] of ordered) {
          const element = tooltip.getElement();
          if (!element?.isConnected) continue;
          const rect = element.getBoundingClientRect();
          const overlaps = placed.some(other => rect.left < other.right+2 && rect.right+2 > other.left &&
            rect.top < other.bottom+2 && rect.bottom+2 > other.top);
          element.style.visibility = secondary && overlaps ? "hidden" : "";
          if (!secondary || !overlaps) placed.push(rect);
        }
      });
    }
    map.on("moveend zoomend resize",schedule);
    const layout = {labels,schedule};
    mapLabels.set(map,layout);
    return layout;
  }

  // Suspension temporaire des étiquettes des composants dans Carte et PWA.
  // L’impression conserve les paramètres qualifiés en 02D.
  const interactiveComponentLabels = false;
  function addLabel(L, layer, key, feature, forPrint) {
    const component = cartography.componentFamilies.has(key);
    if (component && !forPrint && !interactiveComponentLabels) return;
    const {style, parts} = cartography.symbol(key,feature.geometry.type,feature.properties);
    const labels = style.labels;
    const qualifiedPrint = component && forPrint;
    const name = feature.properties?.[labels.field_or_expression] || feature.properties?.libelle;
    if (!labels.enabled || !name) return;
    const text = document.createElement("span"); text.textContent = name; text.dataset.family = key;
    text.style.fontSize = `${Number(qualifiedPrint ? 8 : labels.font_size)*96/72}px`;
    if (labels.color) text.style.color = labels.color;
    if (labels.buffer?.bufferDraw === "1") {
      const rgba = labels.buffer.bufferColor.split(",").slice(0,4).map(Number);
      text.style.webkitTextStroke = `${2*Number(qualifiedPrint ? 1 : labels.buffer.bufferSize)*cartography.px}px rgba(${rgba.slice(0,3).join(",")},${rgba[3]/255})`;
      text.style.paintOrder = "stroke fill";
    }
    const aroundPoint = labels.placement === "around_point";
    const offset = aroundPoint ? [0,-cartography.marker(parts[0]).size/2-3] : [0,0];
    const tooltip = L.tooltip({permanent:true,interactive:false,direction:aroundPoint?"top":"center",offset,pane:"gemapi-labels",
      className:"charter-map-label"}).setContent(text);
    const maxScale = qualifiedPrint ? Infinity : Number(labels.scale_visibility?.scaleMax || Infinity);
    let target;
    if (!forPrint) {
      layer.on("mouseover", () => { tooltip.getElement()?.classList.add("charter-map-label--hovered"); });
      layer.on("mouseout", () => { tooltip.getElement()?.classList.remove("charter-map-label--hovered"); });
    }
    function update() {
      if (!target) return;
      const scale = 2*Math.PI*6378137/(256*2**target.getZoom()) * cartography.px*1000;
      const layout = labelLayout(target);
      if (scale > maxScale) {
        tooltip.remove();
        layout.labels.delete(tooltip);
      } else {
        const bounds = layer.getBounds();
        if (bounds.isValid()) {
          tooltip.setLatLng(bounds.getCenter()).addTo(target);
          layout.labels.set(tooltip,Boolean(labels.placement));
        }
      }
      layout.schedule();
    }
    layer.on("add", () => { target=layer._map; target.on("zoomend",update); update(); });
    layer.on("remove", () => {
      if (target) {
        target.off("zoomend",update);
        const layout = labelLayout(target);
        layout.labels.delete(tooltip);
        layout.schedule();
      }
      tooltip.remove();
      target = null;
    });
  }
  function businessLayer(L, key, feature, {selected = false, interactive = true, onEachFeature, urgency = false, dark = false, labels = true, forPrint = false, classify = true} = {}) {
    if (feature.geometry.type === "GeometryCollection") {
      return L.featureGroup(feature.geometry.geometries.map(geometry =>
        businessLayer(L,key,{...feature,geometry},{selected,interactive,onEachFeature,urgency,dark,labels,forPrint,classify})));
    }
    const type = feature.geometry.type;
    const pane = selected ? "gemapi-selection" : globalThis.LeafletLayerOrder.paneFor(key,type);
    const state = urgencyFor(key,feature,urgency);
    const options = selected ? {color:"#ffab00",fillColor:"#ffcd52",weight:7,fillOpacity:0.3,
      ...(["systemes","ah"].includes(key) ? {fill:false,fillOpacity:0} : {})} : businessStyle(key,feature,{urgency,dark,classify});
    // Leaflet énumère les couches par identifiant de création, même dans un
    // FeatureGroup construit depuis un tableau. Créer le liseré en premier.
    const halo = selected ? null : cartography.haloStyle(key,type,options,dark);
    const background = halo ? L.geoJSON(feature.geometry,{pane,interactive:false,style:halo}) : null;
    const main = L.geoJSON(feature,{pane,interactive:interactive && !selected,style:options,
      pointToLayer:(f,position) => selected ? L.circleMarker(position,{...options,pane,interactive:false,radius:9,fillOpacity:.85}) :
        L.marker(position,{pane,interactive,keyboard:interactive,
          icon:markerIcon(L,cartography.symbol(key,type,classify ? f.properties : {}).parts[0],{urgency:state},key === "desordres" ? "desordre-point-marker" : "")}),
      onEachFeature:selected ? undefined : onEachFeature});
    if (selected) return main;
    const parts = background ? [background,main] : [main];
    if (key === "troncons_virtuels") parts.push(...tronconMarkers(L,feature,pane,interactive,onEachFeature));
    const group = L.featureGroup(parts);
    if (labels && typeof document !== "undefined") addLabel(L,group,key,feature,forPrint);
    return group;
  }
  function symbolsHtml(key,types,properties={},options={}) {
    const context = ["communes","bassin_hydrographique"].includes(key);
    const classes = "charter-legend-symbol" + (context ? (options.dark ? " charter-context-dark" : " charter-context-light") : "");
    return types.map(type => `<span class="${classes}">${cartography.legendSymbol(key,type,properties,options)}</span>`).join("");
  }
  function initializeCategoryLegend(rootElement = document) {
    rootElement.querySelectorAll("[data-legend-category]").forEach(element => {
      const key = element.dataset.legendCategory;
      const host = element.querySelector(".legend-layer-symbols, i");
      if (!host) return;
      const symbols = rootElement.createElement("span"); symbols.className="legend-layer-symbols";
      symbols.setAttribute("aria-hidden","true");
      symbols.innerHTML = symbolsHtml(key,cartography.family(key).geometries);
      host.replaceWith(symbols);
    });
  }

  function disorderUrgencyLegendItems(urgencyStyle = defaultUrgencyStyle) {
    if (!Array.isArray(urgencyStyle?.LEVELS)) {
      throw new Error("Palette canonique des urgences indisponible.");
    }
    return urgencyStyle.LEVELS.map(style => {
      return Object.freeze({
        borderColor: style.borderColor,
        color: style.color,
        id:style.id,
        label:style.label,
      });
    });
  }

  function createDisclosure({ button, panel, collapsedLabel, expandedLabel }) {
    if (!button || !panel) throw new Error("Contrôle de développement incomplet.");
    let expanded = false;
    function setExpanded(value) {
      expanded = Boolean(value);
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute("aria-label", expanded ? expandedLabel : collapsedLabel);
      panel.hidden = !expanded;
      return expanded;
    }
    button.addEventListener("click", () => setExpanded(!expanded));
    setExpanded(false);
    return { isExpanded: () => expanded, setExpanded };
  }

  function createClassification(label, key, heading) {
    const group = document.createElement("div");
    group.className = "legend-classified-group";
    const header = document.createElement("div");
    header.className = "legend-classified-header";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "legend-classification-toggle";
    const panel = document.createElement("div");
    panel.id = "legend-categories-" + key;
    panel.className = "legend-categories";
    button.setAttribute("aria-controls", panel.id);
    label.replaceWith(group);
    header.append(label,button);
    group.append(header,panel);

    const disorder = key === "desordres";
    const states = disorder ? defaultUrgencyStyle.LEVELS : cartography.charter.prestations.statuts;
    const choices = new Map();
    for (const state of states) {
      const row = document.createElement("label");
      row.className = "legend-category-row";
      const choice = document.createElement("input");
      choice.type = "checkbox";
      const symbols = document.createElement("span");
      symbols.className = "legend-layer-symbols";
      symbols.setAttribute("aria-hidden","true");
      symbols.innerHTML = symbolsHtml(key,cartography.family(key).geometries,
        disorder ? {} : {statut_id:state.id}, disorder ? {urgency:state} : {});
      row.append(choice,symbols,state.label);
      panel.append(row);
      choices.set(disorder ? state.id ?? "sans-observation" : state.label,choice);
    }
    createDisclosure({button,panel,collapsedLabel:`Afficher les catégories · ${heading}`,
      expandedLabel:`Masquer les catégories · ${heading}`});
    return {
      choices,
      active: () => [...choices.values()].some(choice => choice.checked),
      keyFor(feature) {
        if (disorder) return defaultUrgencyStyle.featureKey(feature) ?? "sans-observation";
        const {statut_id, statut} = feature.properties;
        return states.find(state => statut_id ? state.id === statut_id : state.label === statut)?.label;
      },
    };
  }

  function createBusinessLayerToggle({
    rootElement = document,
    map,
    layer,
    label,
    geometryTypes,
    symbolClass,
    checked = true,
    container,
    category,
  }) {
    if (!map || !layer || !label || !category
        || !Array.isArray(geometryTypes) || !geometryTypes.length) {
      throw new Error("Configuration de légende métier incomplète.");
    }
    const legend = container || rootElement.querySelector("#legend-business-layers");
    if (!legend) throw new Error("Légende cartographique introuvable.");

    const toggleLabel = rootElement.createElement("label");
    toggleLabel.className = "legend-business-layer";
    const symbols = symbolsHtml(category,geometryTypes);
    toggleLabel.innerHTML = `<input type="checkbox" checked>`
      + `<span class="legend-layer-symbols ${symbolClass}" aria-hidden="true">${symbols}</span>`
      + `<span>${label}</span>`;
    if (toggleLabel.dataset) toggleLabel.dataset.legendCategory = category;
    const toggle = toggleLabel.querySelector("input");
    toggle.checked = checked;
    toggle.addEventListener("change", () => {
      if (toggle.checked) layer.addTo(map);
      else map.removeLayer(layer);
    });
    legend.append(toggleLabel);
    return { label: toggleLabel, toggle };
  }

  if (typeof document !== "undefined" && document.getElementById("map-legend")) {
    initializeCategoryLegend();
  }
  return {
    businessStyle, businessLayer,
    symbolsHtml,
    createBusinessLayerToggle,
    createDisclosure,
    createClassification,
    disorderUrgencyLegendItems,
    initializeCategoryLegend,
  };
});
