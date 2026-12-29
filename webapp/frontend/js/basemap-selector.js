(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.BasemapSelector = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const choiceKey = win => win.BusinessRuntime?.key?.("basemap-choice-v1") || "gemapi:carte:fond-public:v1";
  const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

  function normalizeCatalogue(payload) {
    if (payload?.contract_version !== 1 || !Array.isArray(payload.basemaps)) {
      throw new Error("Contrat du catalogue de fonds invalide.");
    }
    const seen = new Set();
    const entries = payload.basemaps.map((entry) => {
      const zoom = entry?.zoom;
      const url = entry?.delivery?.url;
      if (!ID.test(entry?.id || "") || seen.has(entry.id) ||
          typeof entry.name !== "string" || !entry.name.trim() ||
          !Number.isSafeInteger(entry.order) ||
          entry.delivery?.adapter !== "tilejson" ||
          typeof url !== "string" ||
          !/^\/basemap\/[a-z0-9/-]+\.json$/.test(url) ||
          !Number.isSafeInteger(zoom?.native_min) ||
          !Number.isSafeInteger(zoom?.native_max) ||
          !Number.isSafeInteger(zoom?.display_max) ||
          zoom.native_min < 0 || zoom.native_min > zoom.native_max ||
          zoom.display_max !== zoom.native_max + 1 ||
          typeof entry.attribution !== "string") {
        throw new Error("Entrée de fond cartographique invalide.");
      }
      seen.add(entry.id);
      return entry;
    }).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    if (payload.default_basemap_id !== null && payload.default_basemap_id !== undefined &&
        !seen.has(payload.default_basemap_id)) {
      throw new Error("Fond par défaut absent du catalogue.");
    }
    return { entries, defaultId: payload.default_basemap_id || entries[0]?.id || null };
  }

  // En HTTP/1.1 les tuiles froides et la session utilisent les mêmes connexions.
  function limitHttpTiles(layer, doc) {
    const pending = new Map();
    const active = new Set();

    function startTiles() {
      for (const [tile, url] of pending) {
        if (active.size >= 4) break;
        pending.delete(tile);
        active.add(tile);
        tile.src = url;
      }
    }

    layer.createTile = (coords, done) => {
      const tile = doc.createElement("img");
      tile.alt = "";
      function finish(error) {
        if (!active.delete(tile)) return;
        done(error, tile);
        startTiles();
      }
      tile.addEventListener("load", () => finish(null), { once: true });
      tile.addEventListener("error", finish, { once: true });
      pending.set(tile, layer.getTileUrl(coords));
      startTiles();
      return tile;
    };

    layer.on("tileabort tileunload", ({ tile }) => {
      pending.delete(tile);
      if (active.delete(tile)) queueMicrotask(startTiles);
    });
  }

  function create({ map, L, container, basemapApi, documentObject, embedded = false,
    runtime, fetchImpl, offlineSource, onChange = () => {}, logger = console } = {}) {
    if (!map || !L?.tileLayer || !container || !basemapApi?.loadStrict || !basemapApi?.load) {
      throw new Error("Sélecteur de fonds incomplet.");
    }
    const win = runtime || (typeof window !== "undefined" ? window : globalThis);
    const doc = documentObject || win.document;
    const request = fetchImpl || ((url, options) => win.BusinessRuntime?.fetch
      ? win.BusinessRuntime.fetch(url, options) : win.fetch(url, options));
    const local = offlineSource || { getState: async () => null };
    let entries = [];
    let defaultId = null;
    let packages = {};
    let active = null;
    let activeLayer = null;
    let activeTileError = null;
    let offline = false;
    let issue = "";
    let scaleIssue = "";
    let selectionEpoch = 0;
    let refreshEpoch = 0;
    let legacyUrl = null;

    const trigger = doc.createElement("button");
    trigger.type = "button";
    trigger.className = "basemap-selector-toggle";
    trigger.setAttribute("aria-controls", "basemap-selector-options");
    trigger.setAttribute("aria-haspopup", "true");
    const panel = doc.createElement("div");
    panel.id = "basemap-selector-options";
    panel.className = "basemap-selector-options";
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "Fonds de carte disponibles");
    panel.hidden = true;
    const status = doc.createElement("p");
    status.className = "basemap-selector-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.hidden = true;
    container.append(trigger, panel, status);
    if (embedded) {
      trigger.hidden = true;
      panel.hidden = false;
      panel.setAttribute("role", "radiogroup");
    }
    L.DomEvent?.disableClickPropagation?.(container);
    L.DomEvent?.disableScrollPropagation?.(container);
    container.addEventListener("pointerdown", (event) => event.stopPropagation());

    function showNotice() {
      const message = issue || scaleIssue;
      status.textContent = message;
      status.hidden = !message || (!embedded && !panel.hidden);
      if (win.FieldTerrain) win.dispatchEvent(new CustomEvent("gemapi:field-basemap-status",{
        detail:offline && message ? (message.startsWith("Précision")?"Précision réduite":"Fond partiel"):""}));
    }

    function setIssue(message) {
      issue = message || "";
      showNotice();
    }

    function updateScaleNotice() {
      const entry = active?.entry;
      scaleIssue = entry && map.getZoom() < entry.zoom.native_min
        ? `${entry.name} n’est pas disponible sous le zoom ${entry.zoom.native_min}. Dézoomez avec un autre fond ou zoomez pour l’afficher.`
        : "";
      showNotice();
    }

    function setOpen(open) {
      panel.hidden = embedded ? false : !open;
      trigger.setAttribute("aria-expanded", String(open));
      showNotice();
    }

    function addRadio(entry, ready) {
      const label = doc.createElement("label");
      const radio = doc.createElement("input");
      radio.type = "radio";
      radio.name = "basemap-choice";
      radio.value = entry.id;
      radio.disabled = !ready;
      radio.checked = active?.id === entry.id;
      const availability = offline
        ? ready ? (packages[entry.id].partial ? " · couverture partielle" : " · hors ligne") : " · indisponible"
        : packages[entry.id] ? " · disponible hors ligne" : "";
      radio.addEventListener("change", async () => {
        if (!await select(entry.id, { remember: true })) render();
      });
      label.append(radio, entry.name + availability);
      panel.append(label);
      return radio;
    }

    function render() {
      trigger.textContent = `Fond : ${active?.name || "aucun"}`;
      trigger.setAttribute("aria-label", `Choisir un fond de carte. Actif : ${active?.name || "aucun"}`);
      const focusedId = embedded && panel.contains(doc.activeElement) ? doc.activeElement.value : null;
      panel.replaceChildren();
      if (embedded && active && !active.id) {
        const fallback = doc.createElement("small");
        fallback.textContent = active.name;
        panel.append(fallback);
      }
      for (const entry of entries) {
        const ready = !offline || Boolean(packages[entry.id]);
        if (embedded) {
          const radio = addRadio(entry, ready);
          if (entry.id === focusedId && ready) radio.focus({ preventScroll: true });
          continue;
        }
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "basemap-selector-choice";
        button.disabled = !ready;
        button.setAttribute("aria-pressed", String(active?.id === entry.id));
        button.textContent = `${active?.id === entry.id ? "✓ " : ""}${entry.name}`;
        const availability = doc.createElement("small");
        availability.textContent = offline
          ? ready ? packages[entry.id]?.partial ? "Couverture partielle hors ligne" : "Disponible hors ligne"
            : "Hors ligne indisponible"
          : packages[entry.id] ? "Disponible aussi hors ligne" : "En ligne";
        button.append(availability);
        button.addEventListener("click", () => { void select(entry.id, { remember: true }); });
        panel.append(button);
      }
      trigger.disabled = entries.length === 0;
      if (trigger.disabled) setOpen(false);
      updateScaleNotice();
    }

    function clearActive() {
      selectionEpoch++;
      if (activeLayer) {
        if (activeTileError) activeLayer.off?.("tileerror", activeTileError);
        map.removeLayer(activeLayer);
      }
      activeLayer = null;
      activeTileError = null;
      active = null;
      onChange(null);
      render();
    }

    function tileLayer(entry, descriptor) {
      const layer = L.tileLayer(descriptor.url, { ...descriptor.options, pane: "tilePane" });
      if (entry && !offline && win.location.protocol === "http:") limitHttpTiles(layer, doc);
      if (offline && descriptor.tiles) {
        layer.createTile = (coords,done) => {
          const tile=doc.createElement("canvas");
          tile.width=tile.height=256;
          const owner=win.FieldTerrain?.scopeOwner;
          (async()=>{
            for (const candidate of win.OfflineBasemapUi.ancestors(coords,descriptor.options.minZoom)) {
              const stored=descriptor.tiles.get(candidate.key);
              if (!stored) continue;
              const response=await win.fetch("/__offline-basemaps/"+stored.id+"/"+candidate.key,{cache:"no-store"});
              if (!response.ok) continue;
              const image=await win.createImageBitmap(await response.blob());
              try {
                if (!owner || owner!==win.FieldTerrain?.scopeOwner) throw new Error("Contexte modifié.");
                const w=image.width/candidate.factor,h=image.height/candidate.factor;
                tile.getContext("2d").drawImage(image,candidate.x*w,candidate.y*h,w,h,0,0,256,256);
                if (candidate.factor>1 && activeLayer===layer && !issue)
                  setIssue("Précision locale réduite dans cette vue.");
                return;
              } finally {image.close();}
            }
            throw new Error("Tuile locale indisponible.");
          })().then(()=>done(null,tile),error=>done(error,tile));
          return tile;
        };
      }
      return layer;
    }

    let activeDescriptor, activeEntry;
    function install(entry, descriptor, fallbackName = "OpenStreetMap (secours)", watchEpure = false) {
      const center = map.getCenter();
      const previousZoom = map.getZoom();
      const layer = tileLayer(entry, descriptor);
      activeDescriptor = descriptor;
      activeEntry = entry;
      const installedEpoch = selectionEpoch;
      let tileLoaded = false;
      let recoveryStarted = false;
      const canRecover = () => watchEpure && !offline && !tileLoaded &&
        activeLayer === layer && selectionEpoch === installedEpoch;
      if (watchEpure) layer.on?.("tileload", () => { tileLoaded = true; });
      const tileError = () => {
        if (activeLayer === layer) {
          setIssue(`Certaines tuiles de ${entry?.name || "ce fond"} sont indisponibles. Les couches métier restent visibles.`);
        }
        if (!recoveryStarted && canRecover()) {
          recoveryStarted = true;
          void showIgnRasterFallback(entry, canRecover);
        }
      };
      layer.on?.("tileerror", tileError);
      if (offline) layer.on?.("loading",()=>{if(activeLayer===layer)setIssue("");});
      if (activeLayer) {
        if (activeTileError) activeLayer.off?.("tileerror", activeTileError);
        map.removeLayer(activeLayer);
      }
      activeLayer = layer;
      activeTileError = tileError;
      active = { ...descriptor, id: entry?.id || null,
        name: entry?.name || fallbackName, entry: entry || null,
        capabilities: entry?.capabilities || null };
      setIssue("");
      map.setMaxZoom(descriptor.options.maxZoom);
      if (previousZoom > descriptor.options.maxZoom) {
        map.setView(center, descriptor.options.maxZoom, { animate: false });
      }
      layer.addTo(map);
      onChange(active);
      render();
      setOpen(false);
      return active;
    }

    async function installFallback(message) {
      if (offline) {
        clearActive();
        setIssue(message || "Aucun fond cartographique préparé hors connexion.");
        return null;
      }
      const descriptor = await basemapApi.load(legacyUrl);
      install(null, descriptor, descriptor === basemapApi.fallback
        ? "OpenStreetMap (secours)" : "Fond configuré (secours)");
      setIssue(message || "Aucun fond publié ; OpenStreetMap est utilisé en secours.");
      return active;
    }

    function validDescriptor(entry, descriptor, localPackage = false) {
      const options = descriptor?.options;
      if (options?.minZoom !== entry.zoom.native_min ||
          options?.maxNativeZoom !== entry.zoom.native_max ||
          options?.maxZoom !== entry.zoom.display_max ||
          typeof descriptor.url !== "string") {
        throw new Error("Zooms du TileJSON incompatibles avec le catalogue.");
      }
      const resolved = new URL(descriptor.url, win.location.href);
      const prefix = localPackage ? "/__offline-basemaps/" : "/basemap/";
      if (resolved.origin !== win.location.origin || !resolved.pathname.startsWith(prefix) ||
          resolved.search || resolved.hash) {
        throw new Error("Gabarit de tuiles hors du service cartographique autorisé.");
      }
      const tileUrl = resolved.href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
      return { url: tileUrl, partial: Boolean(descriptor.partial), tiles:localPackage?descriptor.tiles:undefined, generation:descriptor.generation, options: { ...options,
        minZoom: entry.zoom.native_min, maxNativeZoom: entry.zoom.native_max,
        maxZoom: entry.zoom.display_max, attribution: entry.attribution } };
    }

    // Le shell monobase peut mémoriser le fond public même avant connexion.
    const preferenceKey = choiceKey(win);
    async function showIgnRasterFallback(unavailable, canSwitch) {
      for (const entry of entries.filter(({ id }) => id === "ign-plan" || id === "ign-ortho")) {
        if (!canSwitch()) return false;
        try {
          const descriptor = await basemapApi.loadStrict(entry.delivery.url);
          if (!canSwitch()) return false;
          install(entry, validDescriptor(entry, descriptor));
          setIssue(`${unavailable.name} est indisponible. ${entry.name} est affiché en secours.`);
          return true;
        } catch (error) {
          logger.warn(`Fond ${entry.id} indisponible`, error);
        }
      }
      return false;
    }

    async function select(id, { remember = false, automatic = false } = {}) {
      const entry = entries.find((item) => item.id === id);
      if (!entry || (offline && !packages[id])) return false;
      const epoch = ++selectionEpoch;
      try {
        const descriptor = offline ? packages[id] : await basemapApi.loadStrict(entry.delivery.url);
        if (epoch !== selectionEpoch) return false;
        const resolved = validDescriptor(entry, descriptor, offline);
        install(entry, resolved, undefined, automatic && !offline && id === "ign-epure");
        if (remember && preferenceKey) {
          try { win.localStorage?.setItem(preferenceKey, id); }
          catch (_) { setIssue("Fond changé ; préférence locale indisponible."); }
        }
        return true;
      } catch (error) {
        if (epoch !== selectionEpoch) return false;
        logger.warn(`Fond ${id} indisponible`, error);
        setIssue(`${entry.name} est indisponible. ${active
          ? `Le fond ${active.name} est conservé.` : "Aucun fond n’est affiché."}`);
        return false;
      }
    }

    async function readCatalogue() {
      const response = await request("/api/basemaps", { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error(`Catalogue HTTP ${response.status}`);
      const payload = await response.json();
      const catalogue = normalizeCatalogue(payload);
      try { await local.saveCatalogue?.(payload); } catch (error) {
        logger.warn("Catalogue local non enregistré", error);
      }
      return catalogue;
    }

    async function readOfflineState() {
      const state = await local.getState();
      if (!state) return null;
      const catalogue = normalizeCatalogue(state.catalogue);
      return { ...catalogue, packages: state.packages || {} };
    }

    async function refresh() {
      const epoch = ++refreshEpoch;
      selectionEpoch++; // A catalogue change supersedes an in-flight TileJSON selection.
      const networkStatus = win.OfflineRuntime?.getNetworkState?.()?.status;
      const nowOffline = Boolean(win.FieldTerrain?.local) || networkStatus === "offline" ||
        (networkStatus !== "online" && win.navigator?.onLine === false);
      let next;
      let nextPackages = {};
      try {
        if (nowOffline) {
          const state = await readOfflineState();
          next = state || { entries: [], defaultId: null };
          nextPackages = state?.packages || {};
        } else {
          next = await readCatalogue();
          try { nextPackages = (await readOfflineState())?.packages || {}; } catch (error) {
            logger.warn("État local des fonds indisponible", error);
          }
        }
      } catch (error) {
        if (epoch !== refreshEpoch) return;
        logger.warn("Catalogue des fonds indisponible", error);
        if (!nowOffline && active && !offline) {
          setIssue("Catalogue des fonds indisponible ; le fond actif est conservé.");
          return;
        }
        entries = [];
        packages = {};
        offline = nowOffline;
        clearActive();
        await installFallback(nowOffline
          ? "Catalogue des fonds indisponible hors connexion."
          : "Catalogue des fonds indisponible ; fond de secours utilisé.");
        return;
      }
      if (epoch !== refreshEpoch) return;
      selectionEpoch++;
      const wasOffline = offline;
      offline = nowOffline;
      entries = next.entries;
      defaultId = next.defaultId;
      packages = nextPackages;
      const currentEntry = entries.find((entry) => entry.id === active?.id);
      if (active && (!currentEntry || wasOffline !== offline ||
          JSON.stringify(currentEntry) !== JSON.stringify(active.entry) ||
          offline && (!packages[active.id] || packages[active.id].url !== active.url))) clearActive();
      if (active && currentEntry) {
        active.entry = currentEntry;
        active.name = currentEntry.name;
        render();
        return;
      }
      render();
      let remembered = null;
      try { remembered = preferenceKey && win.localStorage?.getItem(preferenceKey); } catch (_) { /* optional preference */ }
      const preferred = currentEntry?.id || remembered || defaultId;
      const candidate = entries.find((entry) => entry.id === preferred &&
        (!offline || packages[entry.id])) || (!offline ? entries[0] : null);
      if (candidate && await select(candidate.id, { automatic: true })) return;
      if (epoch !== refreshEpoch) return;
      if (!offline && candidate?.id === "ign-epure" && !active) {
        const attemptedEpoch = selectionEpoch;
        if (await showIgnRasterFallback(candidate, () => selectionEpoch === attemptedEpoch && !offline && !active)) return;
        if (selectionEpoch !== attemptedEpoch) return;
      }
      await installFallback(offline
        ? "Fond sélectionné indisponible hors connexion. Choisissez un fond préparé dans la légende."
        : entries.length ? "Fond publié indisponible ; fond de secours utilisé."
          : "Aucun fond publié ; OpenStreetMap est utilisé en secours.");
    }

    trigger.addEventListener("click", () => setOpen(panel.hidden));
    container.addEventListener("keydown", (event) => {
      if (embedded || event.key !== "Escape" || panel.hidden) return;
      event.preventDefault();
      setOpen(false);
      trigger.focus();
    });
    const outside = (event) => { if (!container.contains(event.target)) setOpen(false); };
    doc.addEventListener("pointerdown", outside);
    const connectivity = () => { void refresh(); };
    win.addEventListener?.("online", connectivity);
    win.addEventListener?.("offline", connectivity);
    win.addEventListener?.("gemapi-dev:network-state", connectivity);
    map.on("zoomend", updateScaleNotice);
    render();

    return {
      async start(tilejsonUrl) { legacyUrl = tilejsonUrl; await refresh(); return active; },
      refresh,
      async updateLocalAvailability() {
        if (offline) return refresh();
        try { packages = (await readOfflineState())?.packages || {}; render(); }
        catch (error) { logger.warn("Disponibilité locale indisponible", error); }
      },
      select,
      getActive: () => active,
      previewLayer(local) {
        if (!activeLayer || !activeDescriptor || Boolean(activeDescriptor.tiles) !== local) return null;
        return tileLayer(activeEntry, activeDescriptor);
      },
      getAvailable: () => entries.map((entry) => ({ id: entry.id, name: entry.name,
        online: !offline, offlineReady: Boolean(packages[entry.id]) })),
      getPrintChoices: () => offline ? [] : entries.filter(entry => entry.capabilities?.browser_print),
      async printDescriptor(id) {
        const entry = entries.find(item => item.id === id && item.capabilities?.browser_print);
        if (!entry || offline) throw new Error("Fond indisponible pour l’impression.");
        const descriptor = await basemapApi.loadStrict(entry.delivery.url);
        if (offline || !entries.includes(entry)) throw new Error("Le catalogue de fonds a changé ; relancez l’export.");
        return {...validDescriptor(entry, descriptor), id:entry.id, attribution:entry.attribution, tileFormat:entry.tile_format};
      },
      destroy() {
        selectionEpoch++;
        refreshEpoch++;
        doc.removeEventListener("pointerdown", outside);
        win.removeEventListener?.("online", connectivity);
        win.removeEventListener?.("offline", connectivity);
        win.removeEventListener?.("gemapi-dev:network-state", connectivity);
        map.off("zoomend", updateScaleNotice);
        clearActive();
        container.replaceChildren();
      },
    };
  }

  // Dans Base, respecter la préférence de Carte sans installer un second sélecteur.
  async function previewSource(win) {
    const key = choiceKey(win);
    let choice;
    try { choice = win.localStorage?.getItem(key); } catch { /* Stockage facultatif. */ }
    if (choice) {
      const response = await win.fetch("/api/basemaps", {credentials:"same-origin"});
      if (response.ok) {
        const {entries} = normalizeCatalogue(await response.json());
        const entry = entries.find(item=>item.id===choice);
        if (entry) return entry.delivery.url;
      }
    }
    return "/basemap/plan-ign.json";
  }
  return { create, normalizeCatalogue, previewSource };
});
