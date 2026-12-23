(function exposeMapPrint(globalScope) {
  "use strict";

  const PAPER_SIZES_MM = Object.freeze({
    A4: Object.freeze([210, 297]),
    A3: Object.freeze([297, 420]),
  });
  const PNG_DPI = 150;
  const TILE_LOAD_TIMEOUT_MS = 60000;
  const PRINT_TILE_CONCURRENCY = 6;
  const PRINT_TILE_RETRY_DELAYS_MS = [250, 500, 1000, 2000, 4000];
  const TRANSIENT_TILE_STATUSES = new Set([429, 500, 502, 503, 504]);
  const PRINT_TILE_MAX_BYTES = 8 * 1024 * 1024;
  const TILE_MIME = Object.freeze({ webp: "image/webp", png: "image/png", jpeg: "image/jpeg" });

  function printTileFormat(tileUrl, declaredFormat) {
    if (declaredFormat === "jpg") declaredFormat = "jpeg";
    const format = declaredFormat || (/\.(webp|png|jpe?g)(?:\?|$)/i.exec(tileUrl)?.[1] || "").toLowerCase();
    const normalized = format === "jpg" ? "jpeg" : format;
    if (!TILE_MIME[normalized]) throw new Error("Format du fond non pris en charge pour l’impression.");
    return normalized;
  }

  async function checkedPrintTile(response, format) {
    const mime = response.headers?.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (mime !== TILE_MIME[format]) throw new Error("Type de tuile du fond invalide.");
    const bytes = await response.arrayBuffer();
    const data = new Uint8Array(bytes);
    const png = [137, 80, 78, 71, 13, 10, 26, 10];
    const valid = format === "png" ? data.length >= 24 && png.every((byte, index) => data[index] === byte)
      : format === "jpeg" ? data.length >= 16 && data[0] === 255 && data[1] === 216 &&
        data[2] === 255 && data.at(-2) === 255 && data.at(-1) === 217
        : data.length >= 12 && String.fromCharCode(...data.slice(0, 4)) === "RIFF" &&
          String.fromCharCode(...data.slice(8, 12)) === "WEBP";
    if (!valid || data.length > PRINT_TILE_MAX_BYTES) throw new Error("Image du fond invalide.");
    return new Blob([bytes], { type: TILE_MIME[format] });
  }

  function paperDimensions(format, orientation) {
    const size = PAPER_SIZES_MM[String(format || "").toUpperCase()];
    if (!size) {
      throw new Error("Format de papier non pris en charge.");
    }
    const portrait = orientation === "portrait";
    if (!portrait && orientation !== "landscape") {
      throw new Error("Orientation non prise en charge.");
    }
    const [shortSide, longSide] = size;
    const widthMm = portrait ? shortSide : longSide;
    const heightMm = portrait ? longSide : shortSide;
    return {
      widthMm,
      heightMm,
      widthPx: Math.round((widthMm / 25.4) * PNG_DPI),
      heightPx: Math.round((heightMm / 25.4) * PNG_DPI),
      aspectRatio: widthMm / heightMm,
    };
  }

  function expandProjectedBounds(bounds, targetAspectRatio) {
    const width = bounds.maxX - bounds.minX;
    const height = bounds.maxY - bounds.minY;
    if (!(width > 0) || !(height > 0) || !(targetAspectRatio > 0)) {
      throw new Error("Emprise cartographique invalide.");
    }
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    let expandedWidth = width;
    let expandedHeight = height;
    if (width / height < targetAspectRatio) {
      expandedWidth = height * targetAspectRatio;
    } else {
      expandedHeight = width / targetAspectRatio;
    }
    return {
      minX: centerX - expandedWidth / 2,
      maxX: centerX + expandedWidth / 2,
      minY: centerY - expandedHeight / 2,
      maxY: centerY + expandedHeight / 2,
    };
  }

  function projectedBounds(L, bounds) {
    if (!bounds?.isValid?.()) throw new Error("Le patrimoine ne possède pas d’emprise exportable.");
    const crs = L.CRS.EPSG3857;
    const sw = crs.project(bounds.getSouthWest()), ne = crs.project(bounds.getNorthEast());
    return {minX:sw.x,minY:sw.y,maxX:ne.x,maxY:ne.y};
  }

  function orientationForBounds(bounds) {
    return bounds.maxX - bounds.minX >= bounds.maxY - bounds.minY ? "landscape" : "portrait";
  }

  function adaptLeafletBounds(L, bounds, targetAspectRatio) {
    const raw = projectedBounds(L,bounds);
    const cx = (raw.minX + raw.maxX) / 2, cy = (raw.minY + raw.maxY) / 2;
    // Réserver la marge des symboles, y compris pour un objet ponctuel.
    const halfWidth = Math.max(60,(raw.maxX - raw.minX) * .56);
    const halfHeight = Math.max(60,(raw.maxY - raw.minY) * .56);
    const expanded = expandProjectedBounds({minX:cx-halfWidth,maxX:cx+halfWidth,
      minY:cy-halfHeight,maxY:cy+halfHeight}, targetAspectRatio);
    const crs = L.CRS.EPSG3857;
    return L.latLngBounds(crs.unproject(L.point(expanded.minX,expanded.minY)),
      crs.unproject(L.point(expanded.maxX,expanded.maxY)));
  }

  function geometryDimensions(geometry) {
    if (!geometry) return [];
    if (geometry.type === "GeometryCollection") return geometry.geometries.flatMap(geometryDimensions);
    return [geometry.type.replace("Multi","")];
  }

  function legendItems(features, families, order, urgencyStyle = globalScope.DisorderUrgencyStyle) {
    const items = new Map();
    for (const feature of features) {
      const key = feature.properties.famille;
      const urgency = key === "desordres" ? urgencyStyle.resolveFeature(feature) : null;
      const id = urgency ? key + ":" + (urgency.id ?? "sans-observation") : key;
      if (!items.has(id)) items.set(id,{key,feature,urgency,dimensions:new Set()});
      for (const type of geometryDimensions(feature.geometry)) items.get(id).dimensions.add(type);
    }
    const urgencyLabels = new Map(globalScope.MapLayerControls.disorderUrgencyLegendItems(urgencyStyle)
      .map(item => [item.id,item.label]));
    return [...items.values()].sort((a,b) => order.indexOf(a.key)-order.indexOf(b.key) ||
      String(a.urgency?.id).localeCompare(String(b.urgency?.id))).map(item => ({
      ...item, label:item.urgency ? "Désordres · " + (urgencyLabels.get(item.urgency.id) || item.urgency.label)
        : families[item.key] || item.key
    }));
  }

  function appendLegend(doc, container, features, families, order) {
    for (const item of legendItems(features,families,order)) {
      const row = doc.createElement("div");
      row.className = "map-print-legend-row";
      const symbols = doc.createElement("span");
      symbols.className = "map-print-symbol-group";
      const style = globalScope.MapLayerControls.businessStyle(item.key,item.feature);
      for (const dimension of ["Point","LineString","Polygon"]) {
        if (!item.dimensions.has(dimension)) continue;
        const symbol = doc.createElement("i");
        symbol.className = "map-print-symbol " + dimension;
        symbol.style.borderColor = dimension === "Point" && item.urgency ? item.urgency.borderColor : style.color;
        if (dimension === "LineString") symbol.style.backgroundColor = style.color;
        else if (dimension === "Polygon") {
          symbol.style.backgroundColor = style.fillColor + Math.round(255*style.fillOpacity).toString(16).padStart(2,"0");
          if (style.dashArray) symbol.style.borderStyle = "dashed";
        } else symbol.style.backgroundColor = style.fillColor;
        symbols.append(symbol);
      }
      const label = doc.createElement("span");
      label.textContent = item.label;
      row.append(symbols,label);
      container.append(row);
    }
  }

  function createNorthArrow(doc) {
    const north = doc.createElement("div");
    north.className = "map-print-north";
    north.setAttribute("aria-label","Nord");
    north.textContent = "↑ N";
    return north;
  }

  function niceScaleDistance(maxDistance) {
    const magnitude = 10 ** Math.floor(Math.log10(maxDistance));
    return [5,2,1].map(factor => factor * magnitude)
      .find(distance => distance <= maxDistance) || magnitude / 10;
  }

  function createScaleBar(doc, printMap, widthPx) {
    const maximumWidth = Math.min(260, Math.round(widthPx * .22));
    const {x,y} = printMap.getSize();
    const left = printMap.containerPointToLatLng([x/2-maximumWidth/2,y/2]);
    const right = printMap.containerPointToLatLng([x/2+maximumWidth/2,y/2]);
    const maximumDistance = printMap.distance(left,right);
    const distance = niceScaleDistance(maximumDistance);
    const scale = doc.createElement("div");
    scale.className = "map-print-scale";
    scale.style.width = `${Math.max(1,maximumWidth * distance / maximumDistance)}px`;
    scale.textContent = distance >= 1000 ? `${(distance/1000).toLocaleString("fr-FR")} km`
      : `${distance.toLocaleString("fr-FR")} m`;
    return scale;
  }

  function waitForTiles(tileLayer, signal = null, timeoutMs = TILE_LOAD_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        globalScope.clearTimeout(timeout);
        tileLayer.off?.("load", onLoad);
        tileLayer.off?.("tileerror", onError);
        signal?.removeEventListener("abort", onAbort);
        if (error) reject(error); else resolve();
      };
      const onLoad = () => finish();
      const onError = () => finish(new Error("Une tuile du fond de carte n'a pas pu être chargée pour l'export."));
      const onAbort = () => finish(new Error("Le fond a changé pendant l’impression ; relancez l’export."));
      const timeout = globalScope.setTimeout(() => finish(new Error("Le fond de carte n'a pas pu être chargé à temps.")), timeoutMs);
      tileLayer.on("load", onLoad);
      tileLayer.on("tileerror", onError);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  }

  // Only the export map uses this loader. Fetch exposes the HTTP status that an
  // <img> error event hides, so permanent 400/404 errors are never retried.
  function createPrintTileLayer(L, tileUrl, tileOptions, attribution, runtime = globalScope, tileFormat = null) {
    const format = printTileFormat(tileUrl, tileFormat);
    const layer = L.tileLayer(tileUrl, {
      ...tileOptions,
      attribution,
      crossOrigin: "anonymous",
    });
    const waiting = [];
    const controllers = new Set();
    const objectUrls = new Set();
    let active = 0;
    let stopped = false;

    function pause(ms, signal) {
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          runtime.clearTimeout(timer);
          reject(new Error("Export cartographique interrompu."));
        };
        const timer = runtime.setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
    }

    async function load(task) {
      const controller = new AbortController();
      controllers.add(controller);
      try {
        const url = layer.getTileUrl(task.coords);
        for (let attempt = 0; ; attempt++) {
          const response = await (runtime.BusinessRuntime?.fetch || runtime.fetch)(url, {
            mode: "cors", credentials: "same-origin", signal: controller.signal,
          });
          if (!response.ok) {
            if (TRANSIENT_TILE_STATUSES.has(response.status) &&
                attempt < PRINT_TILE_RETRY_DELAYS_MS.length) {
              await pause(PRINT_TILE_RETRY_DELAYS_MS[attempt], controller.signal);
              continue;
            }
            throw new Error(`Tuile du fond indisponible (HTTP ${response.status}).`);
          }
          const blob = await checkedPrintTile(response, format);
          if (stopped) throw new Error("Export cartographique interrompu.");
          const objectUrl = runtime.URL.createObjectURL(blob);
          objectUrls.add(objectUrl);
          await new Promise((resolve, reject) => {
            task.image.onload = resolve;
            task.image.onerror = () => reject(new Error("Image du fond invalide."));
            task.image.src = objectUrl;
          });
          if (!stopped) task.done(null, task.image);
          return;
        }
      } catch (error) {
        task.done(error, task.image);
      } finally {
        controllers.delete(controller);
        active--;
        pump();
      }
    }

    function pump() {
      while (!stopped && active < PRINT_TILE_CONCURRENCY && waiting.length) {
        active++;
        void load(waiting.shift());
      }
    }

    layer.createTile = (coords, done) => {
      const image = runtime.document.createElement("img");
      image.alt = "";
      image.crossOrigin = "anonymous";
      waiting.push({ coords, done, image });
      pump();
      return image;
    };
    layer.stopPrintTiles = () => {
      stopped = true;
      for (const controller of controllers) controller.abort();
      for (const task of waiting.splice(0)) {
        task.done(new Error("Export cartographique interrompu."), task.image);
      }
      for (const url of objectUrls) runtime.URL.revokeObjectURL(url);
      objectUrls.clear();
    };
    return layer;
  }

  function downloadBlob(documentObject, blob, filename) {
    const url = globalScope.URL.createObjectURL(blob);
    const link = documentObject.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    globalScope.URL.revokeObjectURL(url);
  }

  function timestamp() {
    return new Date().toISOString().replace(/[-:]/g, "").replace(/T/, "-").slice(0, 15);
  }

  function waitForPaint(signal) {
    return new Promise((resolve,reject) => {
      let frame;
      const finish = error => {
        globalScope.cancelAnimationFrame(frame);
        globalScope.clearTimeout(timeout);
        signal?.removeEventListener("abort",abort);
        if (error) reject(error); else resolve();
      };
      const abort = () => finish(new Error("Export cartographique interrompu."));
      const timeout = globalScope.setTimeout(()=>finish(new Error("Le dessin cartographique n’a pas pu être finalisé.")),5000);
      signal?.addEventListener("abort",abort,{once:true});
      if (signal?.aborted) abort();
      else frame = globalScope.requestAnimationFrame(()=>{
        // Leaflet Canvas dessine les couches au prochain cycle de rendu.
        frame = globalScope.requestAnimationFrame(()=>finish());
      });
    });
  }

  async function exportMap({L,snapshot,options,basemap,loadContext,order,signal,onProgress=()=>{},isCurrent=()=>true}) {
    const assertActive = () => {
      if (signal?.aborted || !isCurrent()) throw new Error("Export cartographique interrompu.");
    };
    assertActive();
    if (typeof globalScope.html2canvas !== "function") throw new Error("Le moteur d’export est indisponible.");
    const sourceBounds = L.geoJSON(snapshot).getBounds();
    const orientation = orientationForBounds(projectedBounds(L,sourceBounds));
    const dimensions = paperDimensions(options.format,orientation);
    const doc = globalScope.document;
    const composition = doc.createElement("div");
    composition.className = "map-print-composition";
    composition.style.width = `${dimensions.widthPx}px`;
    composition.style.height = `${dimensions.heightPx}px`;
    const heading = doc.createElement("header");
    const family = doc.createElement("div");
    family.className = "map-print-family";
    family.textContent = options.family === "systemes" ? "Système d’endiguement" : "Aménagement hydraulique";
    const title = doc.createElement("h1");
    title.textContent = snapshot.patrimoine.libelle;
    heading.append(family,title);
    const mapContainer = doc.createElement("div");
    mapContainer.className = "map-print-map";
    const footer = doc.createElement("footer");
    const legend = doc.createElement("div");
    legend.className = "map-print-legend";
    const info = doc.createElement("div");
    info.className = "map-print-info";
    const attribution = doc.createElement("span");
    attribution.textContent = basemap?.attribution || "Sans fond cartographique";
    const brand = doc.createElement("strong");
    brand.textContent = "gemapi.app";
    info.append(createNorthArrow(doc),attribution,brand);
    footer.append(legend,info);
    composition.append(heading,mapContainer,footer);
    doc.body.append(composition);
    let printMap, tileLayer;
    try {
      onProgress(`Cadrage automatique · ${options.format} ${orientation === "portrait" ? "portrait" : "paysage"}…`);
      // La légende réserve sa place avant le calcul du ratio. Prévoir l’hydrographie,
      // puis retirer son entrée si aucune géométrie n'est effectivement visible.
      const riverLegend = {type:"Feature",geometry:{type:"MultiLineString",coordinates:[]},properties:{famille:"cours_eau"}};
      const families = {...snapshot.familles,cours_eau:"Cours d’eau"};
      appendLegend(doc,legend,[riverLegend,...snapshot.features],families,order);
      if (doc.fonts?.ready) await doc.fonts.ready;
      // Figer la surface physique avant le rendu et le chargement du contexte.
      // Le moteur raster de Leaflet évite la conversion d'un SVG hors écran
      // lors de la capture d'une page plus grande que la fenêtre.
      const mapHeight = mapContainer.getBoundingClientRect().height;
      mapContainer.style.height = `${mapHeight}px`;
      mapContainer.style.flex = "none";
      if (composition.scrollHeight > dimensions.heightPx + 1)
        throw new Error("Le titre et la légende dépassent la place disponible sur ce format.");
      printMap = L.map(mapContainer,{attributionControl:false,zoomControl:false,zoomAnimation:false,
        preferCanvas:true,fadeAnimation:false,markerZoomAnimation:false,zoomSnap:0,minZoom:0,maxZoom:basemap?.options.maxZoom ?? 22});
      printMap.createPane("gemapi-surfaces").style.zIndex = "390";
      const exportBounds = adaptLeafletBounds(L,sourceBounds,mapContainer.clientWidth/mapContainer.clientHeight);
      if (basemap && printMap.getBoundsZoom(exportBounds,false,[0,0]) < (basemap.options.minZoom ?? 0))
        throw new Error("Le fond demandé ne couvre pas cette échelle d’impression.");
      printMap.fitBounds(exportBounds,{animate:false,padding:[0,0]});
      if (!printMap.getBounds().contains(sourceBounds)) throw new Error("L’emprise ne peut pas être cadrée intégralement.");
      const rivers = await loadContext(printMap.getBounds());
      assertActive();
      // Conserver la surface cartographique calculée même en l'absence de cours d'eau.
      if (!rivers.length) {
        legend.replaceChildren();
        appendLegend(doc,legend,snapshot.features,families,order);
      }
      for (const feature of [...rivers,...snapshot.features].sort((a,b) =>
        order.indexOf(a.properties.famille)-order.indexOf(b.properties.famille))) {
        globalScope.MapLayerControls.businessLayer(L,feature.properties.famille,feature,{interactive:false}).addTo(printMap);
      }
      info.insertBefore(createScaleBar(doc,printMap,mapContainer.clientWidth), attribution);
      if (basemap) {
        onProgress("Chargement du fond cartographique…");
        tileLayer = createPrintTileLayer(L,basemap.url,basemap.options,basemap.attribution,globalScope,basemap.tileFormat);
        const tilesReady = waitForTiles(tileLayer,signal);
        tilesReady.catch(()=>{});
        tileLayer.addTo(printMap);
        await tilesReady;
      }
      assertActive();
      onProgress("Composition du document…");
      if (doc.fonts?.ready) await doc.fonts.ready;
      await waitForPaint(signal);
      assertActive();
      if (printMap.getSize().x !== mapContainer.clientWidth || printMap.getSize().y !== mapContainer.clientHeight)
        throw new Error("La surface cartographique a changé pendant la composition.");
      const canvas = await globalScope.html2canvas(composition,{allowTaint: false,backgroundColor:"#ffffff",
        logging:false,scale:1,useCORS: true,
        width:dimensions.widthPx,height:dimensions.heightPx,
        windowWidth:dimensions.widthPx,windowHeight:dimensions.heightPx,scrollX:0,scrollY:0,
        onclone:cloned=>{cloned.querySelector(".map-print-composition").style.left="0";}});
      if (canvas.width !== dimensions.widthPx || canvas.height !== dimensions.heightPx)
        throw new Error("Dimensions de la composition raster incompatibles avec le format choisi.");
      assertActive();
      const filename = `carte-${options.family === "systemes" ? "se" : "ah"}-${options.format.toLowerCase()}-${timestamp()}`;
      if (options.output === "png") {
        const blob = await new Promise(resolve => canvas.toBlob(resolve,"image/png"));
        if (!blob) throw new Error("La génération du PNG a échoué.");
        assertActive();
        downloadBlob(doc,blob,filename+".png");
      } else {
        const JsPdf = globalScope.jspdf?.jsPDF;
        if (!JsPdf) throw new Error("Le moteur d’export PDF est indisponible.");
        const pdf = new JsPdf({compress:true,format:options.format.toLowerCase(),orientation,unit:"mm"});
        pdf.addImage(canvas.toDataURL("image/png"),"PNG",0,0,dimensions.widthMm,dimensions.heightMm);
        assertActive();
        pdf.save(filename+".pdf");
      }
      return {dimensions,orientation,exportBounds};
    } finally {
      tileLayer?.stopPrintTiles();
      printMap?.remove();
      composition.remove();
    }
  }

  function createDialog({L,getBasemap,getContext,read,hydroUrl,order}) {
    const doc = globalScope.document;
    const modal = doc.querySelector("#map-print-modal"), form = modal.querySelector("form");
    const family = form.elements.family, patrimony = form.elements.patrimony, base = form.elements.basemap;
    const message = doc.querySelector("#map-print-message");
    const submit = [...form.querySelectorAll('button[type="submit"]')];
    let operation = null, loading = null, context = null, trigger = null;
    const current = () => context && getContext() === context && !modal.hidden;
    function update(busy = false) {
      family.disabled = base.disabled = busy;
      patrimony.disabled = busy || Boolean(loading);
      for (const input of form.querySelectorAll('input[type="radio"]')) input.disabled = busy;
      for (const button of submit) button.disabled = busy || Boolean(loading) || !patrimony.value;
    }
    async function loadRoots(selected) {
      loading?.abort();
      const controller = loading = new AbortController();
      patrimony.replaceChildren();
      message.textContent = "Chargement des patrimoines actifs…";
      update();
      try {
        const rows = await read("/api/consultation/cartographie/"+family.value, controller.signal);
        if (!current() || controller.signal.aborted) return;
        patrimony.replaceChildren(...rows.map(row => new Option(row.libelle,row.id)));
        if (rows.some(row => row.id === selected)) patrimony.value = selected;
        message.textContent = rows.length ? "" : "Aucun patrimoine actif.";
      } catch (error) {
        if (current() && !controller.signal.aborted) message.textContent = error.message;
      } finally {
        if (loading === controller) { loading = null; update(); }
      }
    }
    function close() {
      operation?.abort(); operation = null; loading?.abort(); loading = null;
      context = null; modal.hidden = true;
      trigger?.focus();
    }
    function open(selection, returnFocus = doc.activeElement) {
      if (operation || !getContext()) return;
      trigger = returnFocus;
      context = getContext();
      modal.hidden = false;
      const choices = getBasemap()?.getPrintChoices() || [];
      base.replaceChildren(...choices.map(entry => new Option(entry.name,entry.id)),new Option("Sans fond","sans"));
      const activeId = getBasemap()?.getActive()?.id;
      if (choices.some(entry => entry.id === activeId)) base.value = activeId;
      family.value = selection?.famille === "ah" ? "ah" : "systemes";
      family.focus();
      void loadRoots(selection?.famille === family.value ? selection.id : null);
    }
    family.addEventListener("change",()=>void loadRoots(null));
    for (const id of ["#close-map-print-modal","#cancel-map-print-modal"])
      doc.querySelector(id).addEventListener("click",close);
    doc.addEventListener("keydown",event => {
      if (!modal.hidden && event.key === "Escape") {event.preventDefault(); close();}
    });
    form.addEventListener("submit",async event => {
      event.preventDefault();
      if (operation || !current() || !patrimony.value) return;
      const controller = operation = new AbortController();
      const options = {family:family.value,format:form.elements["print-format"].value,
        output:event.submitter?.value || "pdf"};
      const id = patrimony.value, basemapId = base.value;
      const isCurrent = () => current() && operation === controller;
      update(true);
      message.textContent = "Lecture du périmètre patrimonial complet…";
      try {
        const snapshot = await read(`/api/consultation/cartographie/${options.family}/${id}`,controller.signal);
        const basemap = basemapId === "sans" ? null : await getBasemap().printDescriptor(basemapId);
        await exportMap({L,snapshot,options,basemap,order,signal:controller.signal,isCurrent,
          onProgress:text=>{if(isCurrent()) message.textContent=text;},
          loadContext:async bounds=>{
            const url = hydroUrl();
            if (!url) throw new Error("Couche hydrographique indisponible.");
            const bbox = [Math.max(-180,bounds.getWest()),Math.max(-90,bounds.getSouth()),
              Math.min(180,bounds.getEast()),Math.min(90,bounds.getNorth())].join(",");
            const data = await read(url+"?bbox="+encodeURIComponent(bbox)+"&limite=2000",controller.signal);
            if (data.suite) throw new Error("L’hydrographie dépasse la limite de 2 000 objets dans cette emprise.");
            return data.features;
          },
        });
        if (isCurrent()) message.textContent = "Document exporté.";
      } catch (error) {
        if (isCurrent()) message.textContent = error.message;
      } finally {
        if (operation === controller) {operation=null;update();}
      }
    });
    return {open,close};
  }

  const api = {
    adaptLeafletBounds, orientationForBounds, legendItems, niceScaleDistance,
    createPrintTileLayer, checkedPrintTile, expandProjectedBounds, exportMap,
    paperDimensions, printTileFormat, waitForTiles, createDialog,
  };
  globalScope.MapPrint = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
}(typeof window !== "undefined" ? window : globalThis));
