/* Dérivé de map.js et du démarrage Carte/Base de Digues App. */
(function () {
  "use strict";

  const publishNetwork = () => window.dispatchEvent(new CustomEvent("gemapi-dev:network-state", {
    detail: { status: navigator.onLine ? "checking" : "offline" },
  }));
  addEventListener("online", publishNetwork);
  addEventListener("offline", publishNetwork);
  publishNetwork();

  const mapElement = document.querySelector("#map");
  if (!mapElement) return;

  const map = L.map(mapElement, { editable: true });
  map.zoomControl.setPosition("topright");
  const incomingPosition = EntityNavigation.positionFromSearch(location.search);
  const center = incomingPosition ? [incomingPosition.lat, incomingPosition.lon] : [46.8, 2.5];
  map.setView(center, incomingPosition?.zoom ?? 6, {animate:false});
  map.attributionControl.setPrefix(false);
  LeafletLayerOrder.install(map);
  let basemapStarted = false, selector;
  try {
    window.FieldBasemaps = OfflineBasemapUi.create({onProgress:row => {
      document.querySelector("#offline-status").textContent =
        "Fonds cartographiques · " + row.done + "/" + row.total + " tuiles à télécharger";
    }});
  } catch (error) { console.warn("Stockage cartographique local indisponible",error); }
  let previousContext, previousLocal;
  addEventListener("gemapi:field-relief", () => {
    const context = FieldTerrain.scopeOwner, local = FieldTerrain.local;
    if (context===previousContext && local===previousLocal) return;
    previousContext=context; previousLocal=local;
    void selector?.refresh();
  });
  addEventListener("gemapi:field-basemaps", () => { void selector?.updateLocalAvailability(); });
  window.activeFieldBasemap = () => selector?.getActive()?.id;
  function startBasemap() {
    if (basemapStarted) return;
    basemapStarted = true;
    selector = BasemapSelector.create({
      map, L, basemapApi: Basemap, embedded: true, offlineSource:window.FieldBasemaps,
      container: document.querySelector("#basemap-selector"),
      onChange: active => map.fire("gemapi:cartographic-background", {dark:CartographicStyle.darkBackground(active)}),
    });
    void selector.start();
  }

  const locate = document.querySelector("#locate-map");
  const status = document.querySelector("#user-position-status");
  const standalone = matchMedia("(display-mode: standalone)");
  const position = L.layerGroup().addTo(map);
  const tracking = PwaMapPosition.createController({
    geolocation: PwaGeolocation,
    settings: PwaMapSettings,
    onChange(state) {
      if (!state.active) position.clearLayers();
      locate.setAttribute("aria-pressed", String(state.active));
      status.textContent = state.error?.message ||
        ({ acquiring: "Recherche de position…", low_accuracy: "Précision insuffisante." }[state.phase] || "");
    },
    onPosition(fix, { first }) {
      const latLng = [fix.latitude, fix.longitude];
      const pane = LeafletLayerOrder.PANES.USER_POSITION.name;
      position.clearLayers();
      L.circle(latLng, { pane, radius: fix.accuracy, interactive: false }).addTo(position);
      L.marker(latLng, { pane, interactive: false, keyboard: false,
        icon: L.divIcon({ className: "user-position-marker", iconSize: [18, 18] }),
      }).addTo(position);
      if (first) {
        map.fire("gemapi:focus");
        map.setView(latLng, Math.max(map.getZoom(), 16));
      }
    },
    onPermanentError(error) {
      const checkbox = document.querySelector("#pwa-show-user-position");
      if (checkbox) checkbox.checked = false;
      try {
        const saved = PwaMapSettings.loadSettings();
        if (saved.showUserPosition) PwaMapSettings.saveSettings({...saved, showUserPosition:false});
      } catch { /* Le suivi est déjà arrêté si le stockage est indisponible. */ }
      if (document.querySelector("#interface-settings")?.open)
        document.querySelector("#pwa-settings-message").textContent = error.message;
    },
  });
  const directions = document.querySelector("#open-directions");
  function applyPositionSettings() {
    const settings = PwaMapSettings.loadSettings();
    const installed = AppHeader.isStandalone(window);
    locate.hidden = !installed;
    directions.hidden = !installed || !settings.showWazeButton;
    if (installed && settings.showUserPosition) tracking.start();
    else tracking.stop();
  }
  directions.addEventListener("click", () => {
    const {lat, lng} = map.getCenter();
    if (Number.isFinite(lat) && Number.isFinite(lng))
      window.open(`https://waze.com/ul?ll=${lat},${lng}&navigate=yes`, "_blank", "noopener,noreferrer");
  });
  locate.setAttribute("aria-label", "Suivre ma position");
  locate.title = "Suivre ma position";
  locate.setAttribute("aria-pressed", "false");
  locate.addEventListener("click", () => {
    if (tracking.getState().active) tracking.stop();
    else tracking.start();
  });
  standalone.addEventListener("change", applyPositionSettings);
  addEventListener("pagehide", tracking.stop);
  addEventListener("pageshow", applyPositionSettings);

  document.querySelector("#map-settings-host").append(document.querySelector("#map-settings-template").content);
  const form = document.querySelector("#pwa-settings-form");
  const message = document.querySelector("#pwa-settings-message");
  const control = id => form.querySelector("#pwa-" + id);
  function fillForm(settings) {
    control("distance-meters").value = settings.tracking.distanceMeters;
    control("interval-seconds").value = settings.tracking.intervalSeconds;
    control("max-accuracy-meters").value = settings.tracking.maxAccuracyMeters;
    control("smart-polygon-correction").checked = settings.tracking.smartPolygonCorrection;
    control("show-user-position").checked = settings.showUserPosition;
    control("show-waze-button").checked = settings.showWazeButton;
  }
  document.querySelector("#open-interface-settings").addEventListener("click", () => {
    fillForm(PwaMapSettings.loadSettings());
    message.textContent = "";
  });
  form.addEventListener("invalid", () => {
    message.textContent = "Corrigez les valeurs hors limites avant d’enregistrer.";
  }, true);
  form.addEventListener("submit", event => {
    event.preventDefault();
    try {
      fillForm(PwaMapSettings.saveSettings({
        ...PwaMapSettings.loadSettings(),
        showUserPosition:control("show-user-position").checked,
        showWazeButton:control("show-waze-button").checked,
        tracking:{
          distanceMeters:control("distance-meters").valueAsNumber,
          intervalSeconds:control("interval-seconds").valueAsNumber,
          maxAccuracyMeters:control("max-accuracy-meters").valueAsNumber,
          smartPolygonCorrection:control("smart-polygon-correction").checked,
        },
      }));
      applyPositionSettings();
      form.closest("dialog").close();
    } catch { message.textContent = "Enregistrement local impossible."; }
  });
  form.querySelector("#reset-pwa-settings").addEventListener("click", () => {
    try {
      fillForm(PwaMapSettings.saveSettings({...PwaMapSettings.DEFAULT_SETTINGS,
        proximity:PwaMapSettings.loadSettings().proximity}));
      applyPositionSettings();
      message.textContent = "Valeurs par défaut rétablies.";
    } catch { message.textContent = "Réinitialisation locale impossible."; }
  });
  addEventListener("storage", event => {
    if (event.key === PwaMapSettings.STORAGE_KEY) applyPositionSettings();
  });
  applyPositionSettings();
  window.EnvironmentMap.attach(map);
  window.MapConsultation?.attach(map, incomingPosition, startBasemap, () => selector);
  if (!window.MapConsultation || incomingPosition || !navigator.onLine) startBasemap();
})();
