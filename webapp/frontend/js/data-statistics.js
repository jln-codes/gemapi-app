/* Restitution du bilan fourni par /api/base/statistiques, sans recalcul métier. */
(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const api = factory(common ? require("./entity-form-view.js") : root.EntityFormView,
    common ? require("./disorder-urgency-style.js") : root.DisorderUrgencyStyle);
  if (common) module.exports = api;
  else root.DataStatistics = api;
})(globalThis, function (forms, urgency) {
  "use strict";
  const integer = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:1});
  const colors = ["#397b65", "#6e9a98", "#a58a55", "#7779a6", "#87a467", "#7793ad"];
  const groups = [
    ["territoire", "Territoire et hydrographie", ["communes", "cours_eau"]],
    ["systemes", "Systèmes d’endiguement", ["systemes"]],
    ["digues", "Digues et tronçons", ["digues", "troncons_virtuels"]],
    ["ah", "Aménagements hydrauliques", ["ah", "ah_ouvrage", "ah_sections", "ah_stockage"]],
    ["milieux", "Milieux naturels", ["milieux_naturels"]],
    ["secondaires", "Patrimoines secondaires et équipements", ["parties_physiques", "structures_constitutives",
      "ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure", "reseaux_equipements", "cheminements", "vegetation"]],
    ["suivi", "Interventions et suivi", ["prestations", "desordres", "desordres_actifs", "desordres_archives", "observations", "photos"]],
  ];
  const chartGroups = [
    ["desordres", "Désordres", [
      ["urgence_actuelle", "Dernière urgence des désordres", "ring"],
      ["categorie_desordre", "Désordres par catégorie", "bars"],
      ["type_desordre", "Désordres par type", "bars"],
    ]],
    ["prestations", "Prestations", [
      ["statut", "Prestations par statut", "ring"],
      ["type_prestation", "Prestations par type", "bars"],
      ["annee", "Prestations par année de début", "bars"],
    ]],
    ["observations", "Observations", [
      ["localisation", "Localisation des observations", "ring"],
    ]],
  ];

  function formatMeasure(value, unit, {adaptive = true} = {}) {
    if (value == null || !Number.isFinite(Number(value))) return "Non renseigné";
    const number = Number(value);
    // Les très petites surfaces ou longueurs restent visibles à une unité adaptée.
    if (adaptive && number !== 0 && Math.abs(number) < 0.05) {
      if (unit === "km") return formatMeasure(number * 1000, "m");
      if (unit === "ha") return formatMeasure(number * 10000, "m²");
      if (unit === "km²") return formatMeasure(number * 1000000, "m²");
    }
    const field = {m:"longueur_m", "m²":"surface_m2"}[unit];
    if (field && Math.abs(number) > 0 && Math.abs(number) < 0.5) return `${number < 0 ? "−" : ""}< 1\u00a0${unit}`;
    if (field) return forms.readMeasure(field, number);
    if (!unit) return integer.format(number);
    if (Math.abs(number) > 0 && Math.abs(number) < 0.05) return `${number < 0 ? "−" : ""}< 0,1\u00a0${unit}`;
    return decimal.format(number) + "\u00a0" + unit;
  }

  function formatQuantity(value) {
    // Les quantités SQL sont transmises sous forme décimale textuelle. Éviter une conversion flottante.
    return forms.readNumber(String(value).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, ""));
  }

  function distribution(key, items) {
    const isUrgency = key === "desordres.urgence_actuelle";
    const rank = new Map(urgency.LEVELS.map((level,index) => [level.id,index]));
    const rows = items.map(item => {
      const label = item.libelle || "Non renseigné";
      if (isUrgency) {
        const neverObserved = item.id === "jamais_observe" && label === "Jamais observé";
        const style = urgency.resolve(neverObserved ? null : item.id ?? "urgence-invalide");
        return {id:style.id, label:style.label, count:item.effectif, invalid:!rank.has(style.id)};
      }
      return {id:item.id, label, count:item.effectif};
    });
    if (isUrgency) {
      // Une classe canonique absente de cette distribution complète a un effectif nul.
      for (const level of urgency.LEVELS) {
        if (!rows.some(row => row.id === level.id && !row.invalid))
          rows.push({id:level.id, label:level.label, count:0, invalid:false});
      }
      rows.sort((a,b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
    } else if (key !== "prestations.annee") rows.sort((a,b) => b.count - a.count || a.label.localeCompare(b.label,"fr"));
    return rows.map((row,index) => ({...row, color:isUrgency ? urgency.resolve(row.id).color : colors[index % colors.length]}));
  }

  function render(container, catalog, data, onCounter, doc = document) {
    const node = (tag, cls, content) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (content != null) el.append(content);
      return el;
    };
    const counts = data.effectifs, measurements = data.mesures || {};
    const roots = new Map(catalog.roots.map(root => [root.id, root.label]));
    const labels = {communes:"Communes enregistrées", photos:"Fiches photographiques", desordres:"Désordres totaux",
      desordres_actifs:"Désordres actifs", desordres_archives:"Désordres archivés"};
    const archives = {desordres_actifs:"actifs", desordres_archives:"archives"};
    const sections = [];
    for (const [group, title, families] of groups) {
      const section = node("section", "base-summary");
      section.dataset.statisticsGroup = group;
      const list = node("dl", "base-summary-grid");
      function metric(key, label, content, note = "", extraClass = "") {
        const block = node("div", `base-summary-item ${extraClass}`.trim());
        block.dataset.metric = key;
        block.append(node("dt", "", label), node("dd", "statistics-value", content));
        if (note) block.append(node("dd", "statistics-note", note));
        list.append(block);
      }
      if (families.includes("communes") && data.territoire) {
        for (const [key,label] of [["contour_administratif", "Contour administratif"], ["bassin_hydrographique", "Bassin versant"]]) {
          const perimeter = data.territoire[key];
          metric(key, label, perimeter ? formatMeasure(perimeter.surface_km2, "km²") : "Périmètre absent", perimeter?.nom);
        }
      }
      for (const family of families) {
        if (counts[family] == null) continue;
        const label = labels[family] || roots.get(family) || family;
        const archive = archives[family];
        const root = archive ? "desordres" : family;
        const count = integer.format(counts[family]);
        if (roots.has(root) && counts[family] > 0) {
          const counter = node("button", "statistics-counter", count);
          counter.type = "button";
          counter.dataset.metric = family;
          counter.title = `Ouvrir dans Vues — ${label}`;
          counter.setAttribute("aria-label", `Ouvrir dans Vues — ${label} (${count})`);
          counter.addEventListener("click", () => onCounter(root, archive || "tous"));
          metric(family,label,counter,"","statistics-link-card statistics-count-card");
        } else metric(family,label,count,"","statistics-count-card");
      }
      for (const [family,key,label,unit] of [["cours_eau","cours_eau_km","Linéaire des cours d’eau","km"],
        ["digues","digues_km","Linéaire des digues","km"], ["ah_sections","sections_m","Longueur des cours d’eau AH","m"],
        ["prestations","prestations_points","Points des prestations",""],
        ["prestations","prestations_longueur_m","Longueurs historiques des prestations","m"],
        ["prestations","prestations_surface_m2","Surfaces historiques des prestations","m²"]]) {
        if (families.includes(family) && Object.hasOwn(measurements,key))
          metric(key,label,formatMeasure(measurements[key],unit),"", "statistics-measure-card");
      }
      if (families.includes("ah_stockage") && measurements.stockages_ha != null) {
        const units = [formatMeasure(measurements.stockages_ha,"ha"), formatMeasure(measurements.stockages_m2,"m²"),
          formatMeasure(measurements.stockages_km2,"km²",{adaptive:false})];
        metric("stockages_ha","Surface totale des zones de stockage AH",units[0],
          [...new Set(units.slice(1).filter(value => value !== units[0]))].join(" · "),"statistics-measure-card");
      }
      if (families.includes("photos") && measurements.references_photographiques != null) {
        const distinctPaths = measurements.chemins_photographiques_distincts;
        metric("references_photographiques","Références photographiques",integer.format(measurements.references_photographiques),
          distinctPaths == null ? "" : integer.format(distinctPaths) + (distinctPaths === 1 ? " chemin distinct" : " chemins distincts"));
        metric("fichiers_disponibles","Fichiers réellement disponibles","Non comptés");
      }
      if (families.includes("prestations") && measurements.quantites_declarees?.length) {
        const amounts = node("div", "statistics-quantities");
        for (const q of measurements.quantites_declarees) {
          const unit = q.unite || "sans unité";
          const line = node("div", "statistics-quantity");
          line.append(node("strong", "", q.total == null ? "—" : formatQuantity(q.total)), node("span", "", unit));
          if (q.inconnues) line.append(node("small", "", `${integer.format(q.inconnues)} non renseignée(s) ou non finie(s)`));
          amounts.append(line);
        }
        metric("quantites_declarees","Quantités déclarées par unité",amounts, measurements.quantites_non_finies ?
          `${integer.format(measurements.quantites_non_finies)} valeur(s) non finie(s) exclue(s)` : "", "statistics-quantity-card");
      }
      if (list.childElementCount) {
        section.append(node("h2", "", title), list);
        sections.push(section);
      }
    }

    const distributions = data.repartitions || {};
    const charts = node("section", "statistics-distributions");
    charts.append(node("h2", "", "Répartitions des interventions et du suivi"));
    if (Object.values(distributions).some(items => items.length)) {
      for (const [family,title,definitions] of chartGroups) {
        const available = definitions.filter(([field]) => Object.hasOwn(distributions, `${family}.${field}`));
        if (!available.length) continue;
        const group = node("section", "statistics-chart-group");
        group.dataset.chartFamily = family;
        const grid = node("div", "statistics-chart-grid");
        for (const [field,label,kind] of available) {
          const key = `${family}.${field}`;
          const allRows = distribution(key,distributions[key]);
          const rows = allRows.filter(row => !row.invalid);
          const invalid = allRows.filter(row => row.invalid).reduce((sum,row) => sum + row.count,0);
          const figure = node("figure", `statistics-chart statistics-chart-${kind}`);
          figure.dataset.distribution = key;
          const caption = node("figcaption", "");
          caption.append(node("h4", "", label));
          figure.append(caption);
          const total = rows.reduce((sum,row) => sum + row.count,0);
          if (!total) figure.append(node("p", "statistics-empty", "Aucune donnée"));
          else {
            const legend = node("ul", "statistics-chart-rows");
            if (kind === "ring") {
              let offset = 0;
              const stops = rows.filter(row => row.count > 0).map(row => {
                const start = offset;
                offset += row.count;
                return `${row.color} ${start / total * 100}% ${offset / total * 100}%`;
              });
              const ring = node("div", "statistics-ring");
              ring.style.background = `conic-gradient(${stops.join(", ")})`;
              ring.setAttribute("aria-hidden", "true");
              ring.append(node("span", "statistics-ring-total", integer.format(total)));
              figure.append(ring);
            }
            const maximum = Math.max(...rows.map(row => row.count));
            for (const row of rows) {
              const item = node("li", "statistics-chart-row");
              item.dataset.count = row.count;
              item.dataset.category = row.id ?? "";
              const text = node("span", "statistics-chart-label", row.label);
              if (kind === "ring") {
                const swatch = node("span", "statistics-swatch");
                swatch.style.backgroundColor = row.color;
                swatch.setAttribute("aria-hidden", "true");
                item.append(swatch);
              }
              item.append(text, node("strong", "statistics-chart-count", integer.format(row.count)));
              if (kind === "bars") {
                const track = node("span", "statistics-bar-track"), bar = node("span", "statistics-bar");
                bar.style.width = `${row.count / maximum * 100}%`;
                track.setAttribute("aria-hidden", "true");
                track.append(bar); item.append(track);
              }
              legend.append(item);
            }
            figure.append(legend);
          }
          if (invalid) figure.append(node("p", "statistics-data-warning", `${integer.format(invalid)} désordre(s) avec urgence incohérente, hors graphique.`));
          grid.append(figure);
        }
        group.append(node("h3", "", title), grid);
        charts.append(group);
      }
    } else charts.append(node("p", "statistics-empty", "Aucune donnée de suivi ou d’intervention dans ce périmètre."));
    sections.push(charts);
    container.replaceChildren(...sections);
  }

  return {formatMeasure, formatQuantity, distribution, render};
});
