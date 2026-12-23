(function (root, factory) {
  const controls = factory(root.DisorderUrgencyStyle);
  if (typeof module === "object" && module.exports) module.exports = controls;
  root.MapLayerControls = controls;
})(typeof globalThis !== "undefined" ? globalThis : this, function (defaultUrgencyStyle) {
  "use strict";

  const DISORDER_URGENCY_LEVELS = Object.freeze([
    Object.freeze({ id: "RefUrgence:4", label: "Élevée" }),
    Object.freeze({ id: "RefUrgence:3", label: "Intermédiaire" }),
    Object.freeze({ id: "RefUrgence:1", label: "Faible" }),
    Object.freeze({ id: "RefUrgence:99", label: "Indéfini" }),
    Object.freeze({ id: "observation-sans-urgence", label: "Urgence non renseignée" }),
    Object.freeze({ id: null, label: "Sans observation" }),
  ]);

  const CATEGORY_STYLES = Object.freeze({
    communes: {color:"#232323",fillColor:"#ffffff"},
    cours_eau: {color:"#1f78b4",fillColor:"#1f78b4"},
    digues_reperes: {color:"#1f78b4",fillColor:"#1f78b4"},
    ah_ouvrage: {color:"#0610b4",fillColor:"#0610b4"},
    ah_sections: {color:"#11824b",fillColor:"#11824b"},
    milieux_naturels: {color:"#598445",fillColor:"#b2df8a"},
    ouvrages_hydrauliques: {color:"#1769aa",fillColor:"#4b91c8"},
    systemes: {color:"#28588b",fillColor:"#28588b"},
    ah: {color:"#11824b",fillColor:"#11824b"},
    digues: Object.freeze({color: "#28588b", fillColor: "#5183ae"}),
    structures_constitutives: Object.freeze({color: "#a65c31", fillColor: "#cb8a62"}),
    troncons_virtuels: Object.freeze({color: "#7d3993", fillColor: "#a679bc"}),
    parties_physiques: Object.freeze({ color: "#5b6470", fillColor: "#89919a" }),
    observations: Object.freeze({ color: "#725eaa", fillColor: "#b3a5db" }),
    desordres: Object.freeze({ color: "#c92f3c", fillColor: "#df6b75" }),
    "equipements-mesure": Object.freeze({ color: "#00838f", fillColor: "#36aab3" }),
    "reseaux-equipements": Object.freeze({ color: "#995619", fillColor: "#dc923e" }),
    "ouvrages-particuliers": Object.freeze({ color: "#6f4a8e", fillColor: "#9670b3" }),
    cheminements: Object.freeze({ color: "#7a6f22", fillColor: "#a49a4c" }),
    vegetation: Object.freeze({ color: "#3f7d44", fillColor: "#67a66c" }),
    "zones-stockage": Object.freeze({ color: "#1769aa", fillColor: "#4b91c8" }),
    prestations: Object.freeze({ color: "#ff0000", fillColor: "#ff0000" }),
  });

  function categoryStyle(category) {
    const colors = CATEGORY_STYLES[category];
    if (!colors) throw new Error(`Catégorie de légende inconnue : ${category}.`);
    const path = Object.freeze({ color: colors.color, weight: 4 });
    return Object.freeze({
      color: colors.color,
      fillColor: colors.fillColor,
      path,
      polygon: category === "zones-stockage"
        ? Object.freeze({ ...path, stroke: false, fillOpacity: 0.4 })
        : path,
      point: Object.freeze({
        color: colors.color,
        fillColor: colors.fillColor,
        fillOpacity: 0.9,
        radius: 7,
        weight: 2,
      }),
    });
  }

  function businessCategory(key) {
    return ({ah_stockage:"zones-stockage", ouvrages_particuliers:"ouvrages-particuliers",
      equipements_mesure:"equipements-mesure", reseaux_equipements:"reseaux-equipements"})[key] || key;
  }

  function businessStyle(key, feature, {urgency = true} = {}) {
    if (key === "desordres" && urgency) return defaultUrgencyStyle.pathStyle(feature);
    const palette = categoryStyle(businessCategory(key));
    if (["systemes","ah"].includes(key)) return {color:palette.color, fillColor:palette.fillColor, weight:3, fill:false, fillOpacity:0, dashArray:"10 5"};
    if (key === "troncons_virtuels") return {color:"#7d3993", weight:4, dashArray:"8 5"};
    return {...palette.path, fillColor:palette.fillColor, fillOpacity:key === "communes" ? 0.035 : 0.35,
      weight:key === "communes" ? 1 : 3};
  }

  function businessLayer(L, key, feature, {selected = false, interactive = true, onEachFeature, urgency = true} = {}) {
    if (feature.geometry.type === "GeometryCollection") {
      return L.featureGroup(feature.geometry.geometries.map(geometry =>
        businessLayer(L,key,{...feature,geometry},{selected,interactive,onEachFeature,urgency})));
    }
    const type = feature.geometry.type.replace("Multi", "");
    const pane = key === "communes" ? globalThis.LeafletLayerOrder.PANES.TERRITORY_COMMUNES.name :
      selected ? "gemapi-selection" : type === "Point" ? "markerPane" :
      type === "Polygon" ? "gemapi-surfaces" : "overlayPane";
    const options = selected ? {color:"#ffab00", fillColor:"#ffcd52", weight:7, fillOpacity:0.3,
      ...(["systemes","ah"].includes(key) ? {fill:false,fillOpacity:0} : {})} : businessStyle(key,feature,{urgency});
    return L.geoJSON(feature, {pane, interactive:interactive && !selected, style:options,
      pointToLayer:(f, position) => {
        if (key === "desordres" && !selected) {
          const mark = document.createElement("span");
          const palette = categoryStyle("desordres");
          const variables = urgency ? defaultUrgencyStyle.pointVariables(f) : {
            "--disorder-urgency-color":palette.fillColor, "--disorder-urgency-border":palette.color};
          for (const [name,value] of Object.entries(variables)) mark.style.setProperty(name,value);
          return L.marker(position,{pane,interactive,keyboard:interactive,
            icon:L.divIcon({className:"desordre-point-marker",html:mark,iconSize:[18,18],iconAnchor:[9,9]})});
        }
        return L.circleMarker(position,{...options,pane,interactive:interactive && !selected,radius:selected ? 9 : 6,fillOpacity:0.85});
      },
      onEachFeature:selected ? undefined : onEachFeature});
  }

  function applyCategoryLegendColor(element, category) {
    const style = categoryStyle(category);
    element.style?.setProperty?.("--legend-category-color", style.color);
    return style;
  }

  function initializeCategoryLegend(rootElement = document) {
    rootElement.querySelectorAll("[data-legend-category]").forEach((element) => {
      applyCategoryLegendColor(element, element.dataset.legendCategory);
    });
  }

  function disorderUrgencyLegendItems(urgencyStyle = defaultUrgencyStyle) {
    if (typeof urgencyStyle?.resolve !== "function") {
      throw new Error("Palette canonique des urgences indisponible.");
    }
    return DISORDER_URGENCY_LEVELS.map(({ id, label }) => {
      const style = urgencyStyle.resolve(id);
      return Object.freeze({
        borderColor: style.borderColor,
        color: style.color,
        id,
        label,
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
    const symbols = geometryTypes.map((geometryType) => {
      const geometryClass = {
        Point: "point",
        LineString: "line",
        Polygon: "polygon",
      }[geometryType];
      if (!geometryClass) throw new Error(`Géométrie de légende inconnue : ${geometryType}.`);
      return `<i class="${geometryClass}"></i>`;
    }).join("");
    toggleLabel.innerHTML = `<input type="checkbox" checked>`
      + `<span class="legend-layer-symbols ${symbolClass}" aria-hidden="true">${symbols}</span>`
      + `<span>${label}</span>`;
    if (toggleLabel.dataset) toggleLabel.dataset.legendCategory = category;
    applyCategoryLegendColor(toggleLabel, category);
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
    CATEGORY_STYLES,
    businessCategory, businessStyle, businessLayer,
    applyCategoryLegendColor,
    categoryStyle,
    createBusinessLayerToggle,
    createDisclosure,
    createDisorderToggle,
    createDisorderUrgencyLegend,
    disorderUrgencyLegendItems,
    initializeCategoryLegend,
  };
});
