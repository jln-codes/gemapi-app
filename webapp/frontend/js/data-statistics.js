/* Restitution du bilan fourni par /api/base/statistiques, sans recalcul métier. */
(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const api = factory(common ? require("./entity-form-view.js") : root.EntityFormView,
    common ? require("./disorder-urgency-style.js") : root.DisorderUrgencyStyle,
    common ? require("./cartographic-charter-data.js") : root.CartographicCharter,
    common ? require("./entity-graphics.js") : root.EntityGraphics);
  if (common) module.exports = api;
  else root.DataStatistics = api;
})(globalThis, function (forms, urgency, charter, graphics) {
  "use strict";
  const integer = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:1});
  const statuses = new Map(charter.prestations.statuts.map(row=>[row.id,row]));
  const statusColors = {PLANIFIE:"#8271B2",EN_COURS:"#2B87B3",TERMINE:"#1C806C",ANNULE:"#A6B4BE"};
  const locations = new Map([["Propre",["Position propre","#9965a2"]],["Désordre",["Position du désordre","#237963"]],
    ["Patrimoine",["Position du patrimoine","#749CC6"]]]);
  const groups = [
    ["territoire", "Territoire et hydrographie", ["communes", "cours_eau"]],
    ["systemes", "Endiguement", ["systemes","digues", "troncons_virtuels"]],
    ["ah", "Aménagements hydrauliques", ["ah", "ah_ouvrage", "ah_sections", "ah_stockage"]],
    ["milieux", "Milieux naturels", ["milieux_naturels"]],
    ["secondaires", "Patrimoines secondaires et équipements", ["parties_physiques", "structures_constitutives",
      "ouvrages_hydrauliques", "ouvrages_particuliers", "equipements_mesure", "reseaux_equipements", "cheminements", "vegetation"]],
    ["suivi", "Mesures des prestations", ["prestations", "desordres", "desordres_actifs", "desordres_archives", "observations", "photos"]],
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
      const status = key==="prestations.statut" && statuses.get(item.id);
      const location = key==="observations.localisation" && locations.get(label);
      const agreed = status && graphics.statusLabel(status.label);
      return {id:item.id, count:item.effectif,
        label:status ? agreed+(agreed.endsWith("ée")?"s":"") : location?.[0] || label,
        color:statusColors[status?.code] || location?.[1] || "#6d737a",
        order:status ? Object.keys(statusColors).indexOf(status.code) : 99};
    });
    if (isUrgency) {
      // Une classe canonique absente de cette distribution complète a un effectif nul.
      for (const level of urgency.LEVELS) {
        if (!rows.some(row => row.id === level.id && !row.invalid))
          rows.push({id:level.id, label:level.label, count:0, invalid:false});
      }
      rows.sort((a,b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
      return rows.map(row=>({...row,color:urgency.resolve(row.id).color}));
    }
    const tie=(a,b)=>a.label.localeCompare(b.label,"fr") || String(a.id).localeCompare(String(b.id));
    if (key==="prestations.annee") return rows.sort((a,b)=>(a.id==null)-(b.id==null) || Number(a.id)-Number(b.id) || tie(a,b));
    if (key==="prestations.statut") return rows.sort((a,b)=>a.order-b.order || tie(a,b));
    return rows.sort((a,b)=>b.count-a.count || tie(a,b));
  }

  const effects = [
    ["systemes","Systèmes"],["digues","Digues"],["digues_km","Linéaire (km)"],
    ["desordres","Désordres"],["observations","Observations"],["prestations","Prestations"],["photos","Fiches photo"],
  ];
  function compare(reference, retained) {
    return effects.map(([key,label]) => {
      const km = key === "digues_km";
      const field = km ? "mesures" : "effectifs";
      const value = data => data?.[field]?.[key];
      const first=value(reference), last=value(retained);
      const format=(data,n) => Number.isFinite(n) ? n.toLocaleString("fr-FR",{minimumFractionDigits:+km,maximumFractionDigits:+km})
        : data?.patrimoine && !Object.hasOwn(data[field] || {},key) ? "S. O." : "Indisponible";
      const delta = Number.isFinite(first) && Number.isFinite(last) ? last-first : null;
      const change = delta == null ? (format(retained,last)==="S. O." ? "S. O." : "Indisponible")
        : delta === 0 ? "—" : (delta<0 ? "−" : "+") + Math.abs(delta).toLocaleString("fr-FR",
          km && Math.abs(delta)<.05 ? {maximumSignificantDigits:2} : {minimumFractionDigits:+km,maximumFractionDigits:+km});
      return {key,label,full:format(reference,first),kept:format(retained,last),delta,change};
    });
  }

  function effectTable(container,rows,target,available) {
    const doc=container.ownerDocument;
    const table=doc.createElement("table");
    const header=table.createTHead().insertRow();
    function heading(row,text,scope) {
      const cell=doc.createElement("th");
      cell.scope=scope; cell.textContent=text; row.append(cell);
    }
    for (const text of ["Indicateur",target?"Cible":"Territoire","Retenu","Écart"]) heading(header,text,"col");
    const body=table.createTBody();
    for (const entry of rows) {
      const row=body.insertRow();
      row.dataset.indicator=entry.key;
      heading(row,entry.label,"row");
      for (const value of [entry.full,entry.kept,entry.change]) {
        const cell=row.insertCell();
        cell.textContent=value;
        if (value==="—") cell.setAttribute("aria-label","aucun écart");
        if (value==="S. O.") cell.title="Sans objet pour cette cible";
      }
    }
    container.replaceChildren(table);
    if (!available) container.prepend("Comparaison indisponible");
  }

  function scale(maximum) {
    if (!(maximum>0)) return 1;
    const unit=10**Math.floor(Math.log10(maximum));
    return Math.ceil([1,1.5,2,2.5,3,4,5,6,8,10].find(n=>n*unit>=maximum)*unit);
  }

  // Un seul abonnement au document pour les deux anneaux, libéré à chaque rendu.
  const bindings=new WeakMap();
  function drawCharts(doc,node,container,data,metrics) {
    bindings.get(container)?.abort();
    const events=new AbortController();
    bindings.set(container,events);
    const charts=node("div","statistics-distributions");
    const series=data.repartitions || {};
    const maxOf=key=>Math.max(0,...(series[key] || []).map(item=>item.effectif));
    const shared=scale(Math.max(maxOf("desordres.type_desordre"),maxOf("prestations.type_prestation")));
    const metric=key=>metrics.querySelector('[data-metric="'+key+'"]');
    function panel(title,family,keys) {
      const part=node("section","statistics-panel "+family);
      part.dataset.chartFamily=family;
      const header=node("header");
      header.append(node("h2","",title));
      for (const key of keys) if (metric(key)) header.append(metric(key));
      part.append(header);
      charts.append(part);
      return part;
    }
    function chart(parent,key,title,kind) {
      if (!Object.hasOwn(series,key)) return;
      const items=distribution(key,series[key]);
      const rows=items.filter(row=>!row.invalid);
      const invalid=items.filter(row=>row.invalid).reduce((sum,row)=>sum+row.count,0);
      const total=rows.reduce((sum,row)=>sum+row.count,0);
      const figure=node("figure","statistics-chart "+kind);
      figure.dataset.distribution=key;
      const caption=node("figcaption");
      caption.append(node("h3","",title));
      figure.append(caption);
      parent.append(figure);
      const list=node("ul","statistics-chart-rows");
      const segment=node("div","stat-segment");
      const pct=row=>decimal.format(total ? row.count*100/total : 0)+" %";
      const maximum=kind==="annual" || key==="desordres.categorie_desordre" ? scale(maxOf(key)) : shared;
      const entries=rows.map(row=>{
        const item=node(kind==="annual" && row.id==null ? "div" : "li","statistics-chart-row");
        item.dataset.count=row.count;
        item.dataset.category=row.id ?? "";
        const text=node("span","statistics-chart-label",row.label);
        const count=node("strong","statistics-chart-count",integer.format(row.count));
        if (kind==="annual" && row.id!=null) {
          item.style.setProperty("--share",row.count/maximum);
          item.append(count,node("span","annual-column"),text);
        } else if (kind==="bars") {
          const track=node("span","statistics-bar-track"), bar=node("span","statistics-bar");
          bar.style.width=row.count*100/maximum+"%";
          track.append(bar);
          item.append(text,track,count);
        } else if (kind==="annual") {
          item.classList.add("missing-year");
          item.append(text,count);
        } else {
          const swatch=node("span","statistics-swatch");
          swatch.style.backgroundColor=row.color;
          const line=node(kind==="ring"?"button":"div","stat-line");
          line.append(swatch,text,count);
          if (kind==="locations") {
            const slice=node("span");
            slice.style.width=(total ? row.count*100/total : 0)+"%";
            slice.style.backgroundColor=row.color;
            segment.append(slice);
            line.append(node("span","stat-pct",pct(row)));
          }
          item.append(line);
        }
        list.append(item);
        return item;
      });
      if (kind==="ring") {
        const family=key.split(".")[0];
        const ring=node("div","statistics-ring");
        const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
        svg.setAttribute("viewBox","0 0 120 120");
        svg.setAttribute("aria-hidden","true");
        const center=node("div","statistics-ring-total");
        if (metric(family)) center.append(metric(family));
        const detail=node("div","stat-share");
        let pinned=null, offset=0;
        function highlight(index) {
          ring.classList.toggle("inspecting",index!=null);
          detail.replaceChildren();
          if (index!=null) detail.append(node("strong","",pct(rows[index])),node("span","",rows[index].label));
          entries.forEach((entry,i)=>{
            entry.classList.toggle("current",index===i);
            entry.firstChild.setAttribute("aria-pressed",String(pinned===i));
            entry.sector?.classList.toggle("current",index===i);
          });
        }
        function release() { pinned=null; highlight(null); }
        function bind(el,i) {
          el.addEventListener("pointerenter",event=>{ if (event.pointerType!=="touch") highlight(i); });
          el.addEventListener("pointerleave",()=>highlight(pinned));
          el.addEventListener("focus",()=>highlight(i));
          el.addEventListener("blur",()=>highlight(pinned));
          el.onclick=()=>{ pinned=pinned===i ? null : i; highlight(pinned); };
        }
        doc.addEventListener("keydown",event=>{ if (event.key==="Escape") release(); },{signal:events.signal});
        doc.addEventListener("click",event=>{ if (!figure.contains(event.target)) release(); },{signal:events.signal});
        for (const [i,row] of rows.entries()) {
          const entry=entries[i];
          bind(entry.firstChild,i);
          if (!row.count) continue;
          const fraction=row.count/total;
          const circle=doc.createElementNS(svg.namespaceURI,"circle");
          circle.setAttribute("cx","60"); circle.setAttribute("cy","60"); circle.setAttribute("r","50");
          circle.setAttribute("stroke",row.color);
          circle.setAttribute("pathLength","1");
          if (fraction<1) {
            const gap=Math.min(.006,fraction*.12);
            circle.setAttribute("stroke-dasharray",(fraction-gap)+" 1");
            circle.setAttribute("stroke-dashoffset",String(-offset-gap/2));
          }
          offset+=fraction;
          bind(circle,i);
          svg.append(circle);
          entry.sector=circle;
        }
        highlight(null);
        ring.append(svg,center,detail);
        figure.prepend(ring);
        if (invalid) figure.append(node("p","statistics-data-warning",invalid+" désordre(s) avec urgence incohérente, hors graphique. Parts sur "+total+"."));
      }
      if (kind==="locations") figure.prepend(segment);
      if (kind==="bars") {
        const ticks=node("div","stat-scale");
        for (const n of [0,maximum/2,maximum]) ticks.append(node("span","",Number.isInteger(n)?integer.format(n):""));
        figure.append(ticks);
      }
      if (kind==="annual") {
        const plot=node("div","stat-years");
        const axis=node("div","year-axis");
        const steps=[4,5,3,2,1].find(n=>maximum%n===0);
        list.style.setProperty("--step",100/steps+"%");
        for (let i=steps;i>=0;i--) axis.append(node("span","",integer.format(i*maximum/steps)));
        plot.append(axis,list);
        figure.append(node("small","","Tous statuts confondus"),plot);
        for (const item of entries) if (item.classList.contains("missing-year")) figure.append(item);
      } else figure.append(list);
      if (!total) figure.append(node("p","statistics-empty","Aucune donnée"));
    }
    if (!Object.values(series).some(items=>items.length))
      charts.append(node("p","statistics-empty","Aucune donnée de suivi ou d’intervention dans ce périmètre."));
    if (metric("desordres")) chart(panel("Désordres","desordres",["desordres_actifs","desordres_archives"]),
      "desordres.urgence_actuelle","Dernière urgence","ring");
    if (metric("prestations")) chart(panel("Prestations","prestations",[]),"prestations.statut","Statut","ring");
    chart(charts,"prestations.annee","Prestations par année de début","annual");
    if (metric("observations")) chart(panel("Observations","observations",["observations"]),"observations.localisation","Localisation des observations","locations");
    if (metric("photos")) {
      const photos=panel("Fiches photographiques","photos",["photos"]);
      for (const key of ["references_photographiques","fichiers_disponibles"]) if (metric(key)) photos.append(metric(key));
    }
    const ranks=node("div","stat-ranks");
    chart(ranks,"desordres.categorie_desordre","Désordres par catégorie","bars");
    chart(ranks,"desordres.type_desordre","Désordres par type","bars");
    if (ranks.childElementCount) charts.append(ranks);
    chart(charts,"prestations.type_prestation","Prestations par type","bars");
    if (metrics.querySelector(".base-summary-item")) charts.append(metrics);
    return charts;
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
      desordres_actifs:"actifs", desordres_archives:"archivés"};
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
          const destination=archive ? "Désordres "+label : label;
          counter.title = `Ouvrir dans Vues — ${destination}`;
          counter.setAttribute("aria-label", `Ouvrir dans Vues — ${destination} (${count})`);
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

    const inventory=node("div","stat-inventory");
    const metrics=sections.find(el=>el.dataset.statisticsGroup==="suivi") || node("section");
    inventory.append(...sections.filter(el=>el!==metrics));
    const layout=node("div","stat-layout");
    layout.append(drawCharts(doc,node,container,data,metrics),inventory);
    container.replaceChildren(layout);
  }

  return {formatMeasure,formatQuantity,distribution,compare,effectTable,scale,render};
});
