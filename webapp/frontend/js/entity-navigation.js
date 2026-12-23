(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.EntityNavigation = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ENTITY_CLASSES = Object.freeze([
    "systemes",
    "digues",
    "parties_physiques",
    "structures_constitutives",
    "troncons_virtuels",
    "equipements_mesure", "reseaux_equipements",
    "ouvrages_particuliers",
    "cheminements",
    "vegetation",
    "prestations", "cours_eau", "ah", "ah_stockage", "ah_ouvrage", "ah_sections", "milieux_naturels",
    "ouvrages_hydrauliques", "desordres", "observations", "photos", "communes",
  ]);
  const classes = new Set(ENTITY_CLASSES);
  const toolDestinations = Object.freeze({"import-sig":"/carte","print-map":"/carte",
    "offline-consultation":"/carte","prestation-report":"/base"});
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function target(entityClass, id) {
    const normalizedClass = String(entityClass || "").trim();
    const normalizedId = String(id || "").trim().toLowerCase();
    if (!classes.has(normalizedClass)) throw new Error("Catégorie de navigation Carte inconnue.");
    if (!UUID.test(normalizedId)) throw new Error("Identifiant de navigation Carte invalide.");
    return Object.freeze({ entityClass: normalizedClass, id: normalizedId });
  }

  function fromSearch(search) {
    const parameters = new URLSearchParams(search || "");
    const entityClass = parameters.get("entity");
    const id = parameters.get("id");
    const tool = parameters.get("tool");
    const command = Object.hasOwn(toolDestinations,tool) ? {tool} : {};
    if (entityClass === null && id === null) return command.tool ? command : null;
    if (entityClass === null || id === null) throw new Error("Lien Carte incomplet.");
    const selected = target(entityClass, id);
    const create = parameters.get("create");
    if (classes.has(create)) return {...selected, create};
    if (command.tool) return {...selected,...command};
    return parameters.get("report") === "1" ? {...selected, report:true} : selected;
  }

  function positionFromSearch(search, maxZoom = 24) {
    const params = new URLSearchParams(search);
    const [lat, lon, zoom] = ["lat", "lon", "zoom"].map(name => {
      const value = params.get(name);
      return value?.trim() ? Number(value) : NaN;
    });
    return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180
      && Number.isInteger(zoom) && zoom >= 0 && zoom <= maxZoom ? {lat, lon, zoom} : null;
  }

  function mapSearch(search) {
    const result = new URLSearchParams(positionFromSearch(search) || {});
    try {
      const entity = fromSearch(search);
      if (entity) {
        if (entity.entityClass) {
          result.set("entity", entity.entityClass);
          result.set("id", entity.id);
        }
        if (entity.tool) result.set("tool",entity.tool);
        if (entity.create) result.set("create",entity.create);
        if (entity.report) result.set("report","1");
      }
    } catch { /* Une cible invalide ne fait pas partie du lien de retour. */ }
    return result.toString();
  }

  function mapUrl(entityClass, id, {
    origin = globalThis.location?.origin || "http://localhost", create,
  } = {}) {
    const selected = target(entityClass, id);
    const url = new URL("/carte", origin);
    url.searchParams.set("entity", selected.entityClass);
    url.searchParams.set("id", selected.id);
    if (classes.has(create)) url.searchParams.set("create",create);
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function toolUrl(tool, selection = null) {
    if (!Object.hasOwn(toolDestinations,tool)) throw new Error("Commande inconnue.");
    const params = new URLSearchParams({tool});
    if (selection) {
      const current = target(selection.entityClass,selection.id);
      params.set("entity", current.entityClass);
      params.set("id", current.id);
    }
    return toolDestinations[tool] + "?" + params;
  }

  function automaticUrl(href, { mode = "position", view, position = null, selected = null,
    origin = globalThis.location?.origin || "http://localhost" } = {}) {
    const url = new URL(href, origin);
    if (view !== "map" && view !== "data") throw new Error("Interface de navigation inconnue.");
    for (const parameter of ["lat", "lon", "zoom", "entity", "id", "create", "report", "tool"]) url.searchParams.delete(parameter);
    const validPosition = view === "map" && mode !== "minimal"
      && Number.isFinite(position?.lat) && position.lat >= -90 && position.lat <= 90
      && Number.isFinite(position?.lon) && position.lon >= -180 && position.lon <= 180
      && Number.isFinite(position?.zoom) && position.zoom >= 0;
    if (validPosition) {
      url.searchParams.set("lat", position.lat.toFixed(6));
      url.searchParams.set("lon", position.lon.toFixed(6));
      url.searchParams.set("zoom", String(position.zoom));
    }
    if (mode === "object" && selected) {
      try {
        const destination = target(selected.entityClass, selected.id);
        url.searchParams.set("entity", destination.entityClass);
        url.searchParams.set("id", destination.id);
      } catch (_) { /* Do not publish a link that the incoming parser cannot reopen. */ }
    }
    return `${url.pathname}${url.search}${url.hash}`;
  }

  // Named windows are also registered on direct entry. A live target receives
  // a selection without a document reload (which would disturb its draft).
  let registeredListener, registeredInterface, connection;
  function registerInterface(view, onSelection, win = globalThis) {
    const expected = view === "data" ? "/base" : "/carte";
    registeredInterface = {path:expected,onSelection,win};
    win.name = view === "data" ? "gemapi-base" : "gemapi-carte";
    if (registeredListener) win.removeEventListener("message", registeredListener);
    registeredListener = event => {
      if (event.origin !== win.location.origin || event.data?.type !== "gemapi:open-interface") return;
      const url = new URL(event.data.url, win.location.origin);
      if (url.origin !== win.location.origin || url.pathname !== expected) return;
      let selected;
      try { selected = fromSearch(url.search); } catch { return; }
      if (selected) onSelection(selected, event.data.context);
    };
    win.addEventListener("message", registeredListener);
  }

  // Le canal de session permet aussi d'atteindre les onglets ouverts indépendamment,
  // que Chromium ne retrouve pas toujours par leur nom de fenêtre.
  function bindInterfaceBus(bus, context) {
    if (!bus || !registeredInterface) return () => {};
    const {path,onSelection,win} = registeredInterface;
    const token = win.crypto.randomUUID();
    const pending = new Map();
    const state = {bus,context,pending};
    connection = state;
    const stops = [
      bus.subscribe("interface-query", request => {
        if (request?.path === path && request.context === context)
          bus.publish("interface-ready",{request:request.id,token});
      }),
      bus.subscribe("interface-ready", reply => pending.get(reply?.request)?.(reply.token)),
      bus.subscribe("interface-open", message => {
        if (message?.token !== token || message.context !== context) return;
        let url, selected;
        try {
          url = new URL(message.url,win.location.origin);
          if (url.origin !== win.location.origin || url.pathname !== path) return;
          selected = fromSearch(url.search);
        } catch { return; }
        if (selected) onSelection(selected,context);
        win.focus();
      }),
    ];
    return () => {
      if (connection === state) connection = null;
      for (const stop of stops) stop();
      for (const finish of pending.values()) finish(null,true);
    };
  }
  function openInterface(href, context, win = globalThis) {
    const url = new URL(href,win.location.origin);
    if (url.origin !== win.location.origin || !["/base","/carte"].includes(url.pathname)) throw new Error("Interface inconnue.");
    if (!connection || connection.context !== context) return openNamedInterface(url,context,win);
    const {bus,pending} = connection;
    const id = win.crypto.randomUUID();
    // Une réponse du document existant évite toute ouverture de fenêtre. En son
    // absence, le clic utilisateur reste utilisable pour la fenêtre nommée.
    const timer = win.setTimeout(()=>finish(null),300);
    function finish(token,cancelled=false) {
      win.clearTimeout(timer);
      pending.delete(id);
      if (cancelled) return;
      if (token) bus.publish("interface-open",{token,context,url:url.href});
      else if (!openNamedInterface(url,context,win))
        win.dispatchEvent(new CustomEvent("gemapi:navigation-refusee"));
    }
    pending.set(id,finish);
    bus.publish("interface-query",{id,path:url.pathname,context});
    return true;
  }
  function openNamedInterface(href, context, win) {
    const url = new URL(href, win.location.origin);
    if (url.origin !== win.location.origin || !["/base","/carte"].includes(url.pathname)) throw new Error("Interface inconnue.");
    const destination = win.open("", url.pathname === "/base" ? "gemapi-base" : "gemapi-carte");
    if (!destination) return false;
    try {
      if (destination.location.pathname === url.pathname && destination.location.origin === url.origin) {
        destination.postMessage({type:"gemapi:open-interface", url:url.href, context}, url.origin);
      } else destination.location.assign(url.href);
    } catch { destination.location = url.href; }
    destination.focus();
    return true;
  }
  return { ENTITY_CLASSES, registerInterface, bindInterfaceBus, openInterface, toolUrl, automaticUrl, fromSearch, mapSearch, mapUrl, positionFromSearch, target };
});
