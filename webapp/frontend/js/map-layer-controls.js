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
  function businessStyle(key, feature, {urgency = false, dark = false} = {}) {
    return cartography.pathStyle(key,feature.geometry?.type,feature.properties,{dark,urgency:urgencyFor(key,feature,urgency)});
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
  function addLabel(L, layer, key, feature) {
    const labels = cartography.symbol(key,feature.geometry.type,feature.properties).style.labels;
    const name = feature.properties?.designation || feature.properties?.libelle;
    if (!labels.enabled || !name) return;
    const text = document.createElement("span"); text.textContent = name;
    text.style.fontSize = `${Number(labels.font_size)*96/72}px`;
    if (labels.buffer?.bufferDraw === "1") {
      text.style.webkitTextStroke = `${Number(labels.buffer.bufferSize)*cartography.px}px white`;
      text.style.paintOrder = "stroke fill";
    }
    const tooltip = L.tooltip({permanent:true,interactive:false,direction:"center",pane:"gemapi-labels",
      className:"charter-map-label"}).setContent(text);
    const maxScale = Number(labels.scale_visibility?.scaleMax || Infinity);
    let target;
    function update() {
      if (!target) return;
      const scale = 2*Math.PI*6378137/(256*2**target.getZoom()) * cartography.px*1000;
      if (scale > maxScale) { tooltip.remove(); return; }
      const bounds = layer.getBounds();
      if (bounds.isValid()) tooltip.setLatLng(bounds.getCenter()).addTo(target);
    }
    layer.on("add", () => { target=layer._map; target.on("zoomend",update); update(); });
    layer.on("remove", () => { target?.off("zoomend",update); tooltip.remove(); target=null; });
  }
  function businessLayer(L, key, feature, {selected = false, interactive = true, onEachFeature, urgency = false, dark = false, labels = true} = {}) {
    if (feature.geometry.type === "GeometryCollection") {
      return L.featureGroup(feature.geometry.geometries.map(geometry =>
        businessLayer(L,key,{...feature,geometry},{selected,interactive,onEachFeature,urgency,dark,labels})));
    }
    const type = feature.geometry.type;
    const pane = selected ? "gemapi-selection" : globalThis.LeafletLayerOrder.paneFor(key,type);
    const state = urgencyFor(key,feature,urgency);
    const options = selected ? {color:"#ffab00",fillColor:"#ffcd52",weight:7,fillOpacity:0.3,
      ...(["systemes","ah"].includes(key) ? {fill:false,fillOpacity:0} : {})} : businessStyle(key,feature,{urgency,dark});
    // Leaflet énumère les couches par identifiant de création, même dans un
    // FeatureGroup construit depuis un tableau. Créer le liseré en premier.
    const halo = selected ? null : cartography.haloStyle(key,type,options,dark);
    const background = halo ? L.geoJSON(feature.geometry,{pane,interactive:false,style:halo}) : null;
    const main = L.geoJSON(feature,{pane,interactive:interactive && !selected,style:options,
      pointToLayer:(f,position) => selected ? L.circleMarker(position,{...options,pane,interactive:false,radius:9,fillOpacity:.85}) :
        L.marker(position,{pane,interactive,keyboard:interactive,
          icon:markerIcon(L,cartography.symbol(key,type,f.properties).parts[0],{urgency:state},key === "desordres" ? "desordre-point-marker" : "")}),
      onEachFeature:selected ? undefined : onEachFeature});
    if (selected) return main;
    const parts = background ? [background,main] : [main];
    if (key === "troncons_virtuels") parts.push(...tronconMarkers(L,feature,pane,interactive,onEachFeature));
    const group = L.featureGroup(parts);
    if (labels && typeof document !== "undefined") addLabel(L,group,key,feature);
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
      const host = element.querySelector(".legend-disorder-symbols, .legend-layer-symbols, i");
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

  function createDisorderUrgencyLegend({
    rootElement = document,
    urgencyStyle = defaultUrgencyStyle,
  } = {}) {
    const button = rootElement.querySelector(".legend-disorders-toggle");
    const panel = rootElement.querySelector("#legend-disorder-urgencies");
    if (!button || !panel) throw new Error("Légende d’urgence des désordres incomplète.");
    const items = disorderUrgencyLegendItems(urgencyStyle);
    panel.replaceChildren();
    const mode = rootElement.createElement("label");
    mode.className = "legend-disorder-urgency-row legend-disorder-mode";
    const thematic = rootElement.createElement("input");
    thematic.type = "checkbox";
    thematic.id = "disorder-thematic-urgency";
    mode.append(thematic, "Couleurs par niveau d’urgence");
    panel.append(mode);
    items.forEach((item) => {
      const row = rootElement.createElement("label");
      row.className = "legend-disorder-urgency-row";
      const choice = rootElement.createElement("input");
      choice.type = "checkbox";
      choice.checked = true;
      choice.dataset.urgency = item.id ?? "sans-observation";
      const swatch = rootElement.createElement("i");
      swatch.className = "legend-disorder-urgency-swatch";
      swatch.setAttribute("aria-hidden", "true");
      swatch.style.setProperty("--legend-urgency-color", item.color);
      swatch.style.setProperty("--legend-urgency-border", item.borderColor);
      const label = rootElement.createElement("span");
      label.className = "legend-disorder-urgency-label";
      label.textContent = item.label;
      row.append(choice, swatch, label);
      panel.append(row);
    });
    const disclosure = createDisclosure({
      button,
      panel,
      collapsedLabel: "Afficher les niveaux d’urgence des désordres",
      expandedLabel: "Masquer les niveaux d’urgence des désordres",
    });
    return { ...disclosure, button, items, panel };
  }

  function createDisorderToggle({ rootElement = document, EventClass = Event } = {}) {
    const master = rootElement.querySelector("[data-disorder-layer-master]");
    const geometryToggles = Array.from(
      rootElement.querySelectorAll("[data-disorder-layer-toggle]"),
    );
    if (!master || geometryToggles.length !== 3) {
      throw new Error("Structure de la légende des désordres incomplète.");
    }

    const apply = () => {
      geometryToggles.forEach((toggle) => {
        toggle.checked = master.checked;
        toggle.dispatchEvent(new EventClass("change", { bubbles: true }));
      });
    };
    master.addEventListener("change", apply);
    return { apply, geometryToggles, master };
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
    createDisorderToggle();
    createDisorderUrgencyLegend();
  }
  return {
    businessStyle, businessLayer,
    symbolsHtml,
    createBusinessLayerToggle,
    createDisclosure,
    createDisorderToggle,
    createDisorderUrgencyLegend,
    disorderUrgencyLegendItems,
    initializeCategoryLegend,
  };
});
