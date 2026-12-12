(() => {
  "use strict";
  const fmt = new Intl.NumberFormat("fr-FR", {maximumSignificantDigits:6});
  const gray = "#acb4ba";

  function attribution(licenses, detailed=false) {
    const node = document.createElement("small");
    node.className = "rain-attribution";
    const entries = new Map(), sources = new Set(["Infoclimat"]);
    for (const {code, license, source, url} of licenses) {
      if (source && !/^(?:www\.)?infoclimat(?:\.fr)?$/i.test(source)) sources.add(source);
      const label = ["Licence Ouverte", "CC BY", "CC BY-NC"][code] || license;
      if (label) entries.set(label+" "+(url || ""), {label,url});
    }
    node.textContent = [...sources].join(" · ");
    let first = true;
    for (const {label,url} of [...entries.values()].sort((a,b)=>a.label.localeCompare(b.label))) {
      node.append(first ? " · " : " / ");
      first = false;
      let target;
      try { target = new URL(url); } catch { /* Certaines sources fournissent seulement le nom. */ }
      if (target?.protocol === "https:" && !target.username && !target.password) {
        const a = document.createElement("a");
        a.href=target.href; a.rel="noopener noreferrer"; a.target="_blank"; a.textContent=label;
        node.append(a);
      } else node.append(label);
    }
    if (detailed) {
      const details = [...new Set(licenses.map(l=>[l.source,l.license].filter(Boolean).join(" · ")).filter(Boolean))];
      if (details.length) {
        const list = document.createElement("details"), title = document.createElement("summary");
        title.textContent = "Provenance";
        list.append(title, details.join(" / "));
        node.append(list);
      }
    }
    return node;
  }

  const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
  function rasterLayer(map, grid, partial) {
    const image = L.imageOverlay("data:image/png;base64,"+grid.png, grid.bounds, {
      pane:LeafletLayerOrder.PANES.WEATHER.name, opacity:.58, className:"rain-raster",
      alt:"Interpolation IDW des cumuls de pluie"
    });
    const values = new DataView(bytes(grid.values).buffer), coverage = bytes(grid.coverage);
    function inspect(event) {
      const {x,y} = L.CRS.EPSG3857.project(event.latlng);
      const col = Math.floor((x-grid.west)/grid.pixel_3857), row = Math.floor((grid.north-y)/grid.pixel_3857);
      if (col<0 || row<0 || col>=grid.width || row>=grid.height) return;
      const i = row*grid.width+col, value = values.getFloat32(i*4,true);
      if (!Number.isFinite(value)) return;
      const extrapolated = !(coverage[i>>3] & (128>>(i%8)));
      const info = ["Interpolation IDW", fmt.format(value)+" mm", extrapolated && "Hors enveloppe des stations",
        partial && "Observations incomplètes"].filter(Boolean).join(" · ");
      image.bindPopup(info).openPopup(event.latlng);
    }
    image.on("add",()=>map.on("click",inspect)).on("remove",()=>map.off("click",inspect));
    return image;
  }

  function attach(map, read) {
    const method = document.getElementById("rain-method");
    const legend = document.getElementById("rain-scale");
    const memo = new Map();
    let layer, controller, current;
    function clear() {
      controller?.abort();
      layer?.remove();
      current = layer = null;
      legend.replaceChildren();
    }
    function row(color,text,insufficient=false) {
      const line = document.createElement("div");
      line.className = "weather-legend-row";
      const swatch = document.createElement("i");
      swatch.className = "weather-legend-swatch";
      swatch.style.background = color;
      line.append(swatch);
      if (insufficient) {
        const drop = document.createElement("i");
        drop.className = "rain-drop unavailable";
        drop.setAttribute("aria-hidden","true");
        line.append(drop);
      }
      line.append(text);
      legend.append(line);
    }
    function note(text) {
      const line = document.createElement("small");
      line.textContent = text;
      legend.append(line);
    }
    function draw(data, stations) {
      legend.replaceChildren();
      if (!data.grid && !data.features.length) {
        if (data.reason) note(data.reason);
        return;
      }
      const partial = data.sites.some(s=>s.partial);
      const color = value => value === null ? gray :
        (data.classes.find(c=>value<=c.max) || data.classes.at(-1)).color;
      layer = data.grid ? rasterLayer(map, data.grid, partial) : L.geoJSON(data,{
        pane:LeafletLayerOrder.PANES.WEATHER.name,
        style: f => ({stroke:false, fillColor:color(f.properties.mm), fillOpacity:.58, fill:true}),
        onEachFeature(f,poly) {
          const info=document.createElement("span"), p=f.properties;
          const site=data.sites[p.site];
          info.textContent = [site?.members.map(m=>m.name+" ("+m.valid+"/"+m.expected+" h)").join(" / "),
            p.mm===null ? "Complétude < 80 %" : fmt.format(p.mm)+" mm",
            p.partial && "Observations incomplètes"].filter(Boolean).join(" · ");
          poly.bindTooltip(info,{sticky:true}).bindPopup(info.cloneNode(true));
        }
      });
      layer.addTo(map);
      let lower=0;
      data.classes.forEach((c,i) => {
        row(c.color,(c.max===0 ? "0" : (i ? "> " : "")+fmt.format(lower)+" – "+fmt.format(c.max))+" mm");
        lower=c.max;
      });
      if (data.features.some(f => f.properties.mm === null)) row(gray,"Complétude < 80 %",true);
      if (partial) note("Inclut des cumuls incomplets admissibles.");
      if (data.grid) note("IDW · pixel ≈ "+fmt.format(data.grid.step_m)+" m · puissance 2");
      legend.append(attribution(stations.flatMap(s=>[s.license,...s.sources])));
    }
    async function render(days, payload) {
      if (!payload) { clear(); return; }
      if (!payload.stations.length) { clear(); return; }
      const key=method.value+"/"+days;
      if (current===key) return;
      clear();
      current=key;
      controller=new AbortController();
      const signal=controller.signal;
      try {
        if (!memo.has(key)) {
          const progress = document.createElement("p");
          EnvironmentStatus.show(progress, "chargement");
          legend.replaceChildren(progress);
          const data=await read("/api/environnement/pluviometrie/surface?method="+method.value+"&days="+days,signal);
          if(signal.aborted) return;
          memo.set(key,data);
        }
        draw(memo.get(key),payload.stations);
      } catch(error) {
        if (!signal.aborted) {
          current = null;
          const message = document.createElement("p");
          EnvironmentStatus.show(message, EnvironmentStatus.failure(error));
          legend.replaceChildren(message);
        }
      }
    }
    return {method,render,clear,invalidate() { clear(); memo.clear(); }};
  }
  window.RainSurface = {attach,attribution};
})();
