// Commandes météo de la légende reprises de digues-app (ebd35689).
(() => {
  "use strict";
  const {show, failure} = EnvironmentStatus;
  function attach(map) {
    const $ = selector => document.querySelector(selector);
    const rain = $('[data-layer-toggle="precipitations"]');
    const weatherLegend = $("#weather-legend");
    const weatherLegendToggle = $("#toggle-weather-legend");
    const weatherTimeline = $("#weather-timeline");
    const weatherTimelineLabels = $("#weather-timeline-labels");
    const weatherTimelineRange = $("#weather-timeline-range");
    const weatherTimelineProvenance = $("#weather-timeline-provenance");
    const weatherStatus = $("#weather-status");
    const WEATHER_PANE = LeafletLayerOrder.PANES.WEATHER.name;
    let externalAllowed = AppHeaderController.capabilities().canShowExternalMapLayers;
    let context, precipitationLayer, weatherForecastSession, controller, displayedStep, selectedWeatherStepIndex = 0;
    const WEATHER_LEGEND_CLASSES = Object.freeze([
      ["0 mm", "transparent"],
      [">0–1 mm", "#d7ecfb"],
      ["1–5 mm", "#96cdec"],
      ["5–10 mm", "#4b9fd8"],
      ["10–20 mm", "#2377b7"],
      ["20–40 mm", "#15508a"],
      [">40 mm", "#6f2c8f"],
    ]);
    function precipitationColor(value) {
      if (value === null || value === undefined || value <= 0) return "transparent";
      if (value < 1) return "#d7ecfb";
      if (value < 5) return "#96cdec";
      if (value < 10) return "#4b9fd8";
      if (value < 20) return "#2377b7";
      if (value < 40) return "#15508a";
      return "#6f2c8f";
    }
    function precipitationLabel(value) {
      if (value === null || value === undefined) return "NoData";
      return `${Number(value).toFixed(1)} mm`;
    }
    const measureDate = value => DisplayDate.format(value, "minutes") || "non précisée";
    function clearPrecipitationLayer() {
      displayedStep = null;
      if (precipitationLayer) {
        map.removeLayer(precipitationLayer);
        precipitationLayer = null;
      }
    }
    function clearWeatherLegend() {
      if (!weatherLegend) return;
      weatherLegend.hidden = true;
      weatherLegend.replaceChildren();
      if (weatherLegendToggle) {
        weatherLegendToggle.hidden = true;
        weatherLegendToggle.setAttribute("aria-expanded", "false");
        weatherLegendToggle.setAttribute(
          "aria-label",
          "Déplier la légende des précipitations",
        );
      }
    }
    function setWeatherLegendExpanded(expanded) {
      if (!weatherLegend || !weatherLegendToggle) return;
      const isExpanded = !weatherLegendToggle.hidden && Boolean(expanded);
      weatherLegend.hidden = !isExpanded;
      weatherLegendToggle.setAttribute("aria-expanded", String(isExpanded));
      weatherLegendToggle.setAttribute(
        "aria-label",
        `${isExpanded ? "Replier" : "Déplier"} la légende des précipitations`,
      );
    }
    function toggleWeatherLegend() {
      setWeatherLegendExpanded(
        weatherLegendToggle?.getAttribute("aria-expanded") !== "true",
      );
    }
    function renderWeatherLegend() {
      if (!weatherLegend) return;
      const wasAvailable = weatherLegendToggle && !weatherLegendToggle.hidden;
      const wasExpanded = weatherLegendToggle?.getAttribute("aria-expanded") === "true";
      weatherLegend.replaceChildren();
      WEATHER_LEGEND_CLASSES.forEach(([label, color]) => {
        const row = document.createElement("div");
        row.className = "weather-legend-row";
        const swatch = document.createElement("i");
        swatch.className = "weather-legend-swatch";
        swatch.style.background = color;
        const textNode = document.createElement("span");
        textNode.textContent = label;
        row.append(swatch, textNode);
        weatherLegend.append(row);
      });
      if (weatherLegendToggle) weatherLegendToggle.hidden = false;
      setWeatherLegendExpanded(wasAvailable && wasExpanded);
    }
    function renderPrecipitationLayer(data) {
      clearPrecipitationLayer();
      if (!Array.isArray(data?.cells)) {
        throw new Error("Réponse météo invalide.");
      }
      precipitationLayer = L.layerGroup();
      data.cells.forEach((cell) => {
        const bounds = cell.bounds;
        if (!Array.isArray(bounds) || bounds.length !== 2) {
          return;
        }
        const value = cell.value_mm;
        const rectangle = L.rectangle(bounds, {
          pane: WEATHER_PANE,
          interactive: true,
          className: "weather-precipitation-cell",
          stroke: false,
          fillColor: precipitationColor(value),
          fillOpacity: value && value > 0 ? 0.48 : 0,
        });
        rectangle.bindTooltip(
          `Précipitations 24 h : ${precipitationLabel(value)}<br>Échéance : ${measureDate(data.valid_time)}`
        );
        rectangle.addTo(precipitationLayer);
      });
      precipitationLayer.addTo(map);
      renderWeatherLegend();
    }
    function clearWeatherTimeline() {
      if (!weatherTimeline) return;
      weatherTimeline.hidden = true;
      weatherTimelineLabels.replaceChildren();
      if (weatherTimelineProvenance) weatherTimelineProvenance.textContent = "";
      weatherTimelineRange.min = "0";
      weatherTimelineRange.max = "0";
      weatherTimelineRange.value = "0";
    }
    function renderWeatherTimeline() {
      const steps = weatherForecastSession?.forecast_steps;
      if (!weatherTimeline || !Array.isArray(steps) || !steps.length) {
        clearWeatherTimeline();
        return;
      }
      weatherTimelineLabels.replaceChildren();
      steps.forEach((step) => {
        const label = document.createElement("span");
        label.textContent = step.label;
        label.dataset.status = step.status || "pending";
        weatherTimelineLabels.append(label);
      });
      weatherTimelineRange.min = "0";
      weatherTimelineRange.max = String(steps.length - 1);
      weatherTimelineRange.step = "1";
      weatherTimelineRange.value = String(selectedWeatherStepIndex);
      weatherTimelineRange.disabled = steps.length < 2;
      const selected = steps[selectedWeatherStepIndex];
      if (weatherTimelineProvenance) {
        const provenance = selected?.model ? `${selected.model} · cumul 24 h` : "Cumul 24 h";
        weatherTimelineProvenance.textContent = selected?.valid_time
          ? `${provenance} · ${measureDate(selected.valid_time)}` : provenance;
      }
      weatherTimeline.hidden = false;
    }

    async function read(url, signal) {
      const owner = context;
      if (!owner || signal.aborted) throw new DOMException("Session terminée", "AbortError");
      const response = await fetch(url, {signal, cache:"no-store", credentials:"same-origin",
        headers:{"X-Gemapi-Context":owner}});
      const data = await response.json().catch(() => ({}));
      if (owner !== context || signal.aborted) throw new DOMException("Session terminée", "AbortError");
      if (response.status === 401) dispatchEvent(new Event("gemapi:access-lost"));
      if (response.status === 409 || (response.status === 403 && data.detail === "Compte non autorisé dans cette instance.")) reset();
      if (!response.ok) throw Object.assign(new Error("Lecture environnementale indisponible."), {
        code:data.detail?.code, status:response.status,
      });
      return data;
    }
    function clearWeather() {
      controller?.abort();
      weatherForecastSession = null;
      selectedWeatherStepIndex = 0;
      clearPrecipitationLayer();
      clearWeatherLegend();
      clearWeatherTimeline();
      show(weatherStatus, null);
    }
    async function loadWeather() {
      controller?.abort();
      if (!externalAllowed || !rain.checked) return clearWeather();
      const signal = (controller = new AbortController()).signal;
      let requested = weatherForecastSession?.forecast_steps?.[selectedWeatherStepIndex]?.valid_time;
      show(weatherStatus, "chargement");
      try {
        const timeline = weatherForecastSession || await read("/api/meteo/precipitations/echances", signal);
        if (signal.aborted) return;
        weatherForecastSession = timeline;
        if (!timeline.forecast_steps?.length) {
          clearPrecipitationLayer();
          show(weatherStatus, "aucune");
          return;
        }
        renderWeatherTimeline();
        const step = weatherForecastSession.forecast_steps[selectedWeatherStepIndex];
        requested = step.valid_time;
        const grid = await read("/api/meteo/precipitations?valid_time="+encodeURIComponent(step.valid_time), signal);
        if (signal.aborted || grid.valid_time !== step.valid_time) return;
        renderPrecipitationLayer(grid);
        displayedStep = requested;
        step.model = grid.model;
        renderWeatherTimeline();
        show(weatherStatus, grid.stale ? "ancienne" : null);
      } catch (error) {
        if (!signal.aborted) {
          if (displayedStep && displayedStep === requested && failure(error) !== "aucune") {
            show(weatherStatus, "ancienne");
          } else {
            clearPrecipitationLayer();
            show(weatherStatus, failure(error));
          }
        }
      }
    }
    rain.addEventListener("change", loadWeather);
    weatherLegendToggle.addEventListener("click", toggleWeatherLegend);
    weatherTimelineRange.addEventListener("input", () => {
      selectedWeatherStepIndex = Number(weatherTimelineRange.value);
      void loadWeather();
    });
    const vigicruesStationIcon = L.divIcon({
      className: "vigicrues-station-marker",
      html: `
        <span>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M16 19.875c0 .621-.512 1.125-1.143 1.125h-5.714a1.134 1.134 0 0 1-1.143-1.125v-15.875a1 1 0 0 1 1-1h5.857c.631 0 1.143.504 1.143 1.125l0 15.75M16 9h-2M16 6h-3M16 12h-3M16 18h-3M16 15h-2"
            />
          </svg>
        </span>
      `,
      iconAnchor: [12, 12],
      iconSize: [24, 24],
    });

    function text(value, fallback = "—") {
      if (value === null || value === undefined || value === "") {
        return fallback;
      }
      return String(value);
    }

    function popupContent(properties, popupFields) {
      const list = document.createElement("dl");
      list.className = "popup-fields";
      popupFields.forEach(([label, key]) => {
        const term = document.createElement("dt");
        const value = document.createElement("dd");
        term.textContent = label;
        value.textContent = text(properties[key]);
        list.append(term, value);
      });
      return list;
    }

    function configureVigicruesStation(feature, layer) {
      const properties = feature.properties || {};
      const observations = properties.observations || {};
      const height = observations.latest?.height;
      const discharge = observations.latest?.discharge;
      const hasHeight = Number.isFinite(height?.value);
      const hasDischarge = Number.isFinite(discharge?.value);
      const heightTime = hasHeight ? height.source_time : null;
      const dischargeTime = hasDischarge ? discharge.source_time : null;
      const popup = document.createElement("div");
      const title = document.createElement("strong");
      const stationName = text(properties.name, "Site sans nom");
      const watercourse = properties.watercourse?.name;
      title.textContent = watercourse
        ? `${stationName} — ${watercourse}`
        : stationName;
      const analyze = document.createElement("button");
      analyze.type = "button";
      analyze.textContent = "Analyser";
      analyze.onclick = () => analysis.open(properties.code_site, analyze);
      popup.append(title, analyze);

      const values = {};
      const fields = [];
      if (observations.series_resolution?.height?.status === "multiple_unresolved") {
        values.height = "Plusieurs séries H (aucune série de référence)";
        fields.push(["Hauteur", "height"]);
      }
      if (observations.series_resolution?.discharge?.status === "multiple_unresolved") {
        values.discharge = "Plusieurs séries Q (aucune série de référence)";
        fields.push(["Débit", "discharge"]);
      }
      if (hasHeight && observations.series_resolution?.height?.status !== "multiple_unresolved") {
        values.height = `${height.value} m`;
        fields.push(["Hauteur", "height"]);
      }
      if (hasDischarge && observations.series_resolution?.discharge?.status !== "multiple_unresolved") {
        values.discharge = `${discharge.value} m³/s`;
        fields.push(["Débit", "discharge"]);
      }
      if (heightTime && dischargeTime && heightTime === dischargeTime) {
        values.measure_time = measureDate(heightTime);
        fields.push(["Mesure", "measure_time"]);
      } else {
        if (heightTime) {
          values.height_time = measureDate(heightTime);
          fields.push(["Mesure hauteur", "height_time"]);
        }
        if (dischargeTime) {
          values.discharge_time = measureDate(dischargeTime);
          fields.push(["Mesure débit", "discharge_time"]);
        }
      }
      for (const [quantity, measurements] of Object.entries(observations.station_series || {})) {
        const [label, unit] = quantity === "height" ? ["H", "m"] : ["Q", "m³/s"];
        for (const measurement of measurements) {
          const key = quantity + measurement.station_code;
          values[key] = `${measurement.value} ${unit} · ${measureDate(measurement.source_time)}`;
          fields.push([`${label} · ${measurement.station_code}`, key]);
        }
      }
      if (fields.length) popup.append(popupContent(values, fields));
      const note = document.createElement("p");
      note.className = "environment-status";
      if (properties.measurementStatus) {
        show(note, properties.measurementStatus);
      } else if (!properties.observations) {
        show(note, "chargement");
      } else {
        const sources = [height?.station_code && `H · ${height.station_code}`, discharge?.station_code && `Q · ${discharge.station_code}`].filter(Boolean);
        const partial = Object.values(observations.series_resolution || {}).some(r => r.status === "partial");
        if (partial || !fields.length) show(note, partial ? "partielle" : "aucune");
        if (sources.length || fields.length && !partial) {
          const attribution = document.createElement("p");
          attribution.textContent = ["Source : Hub’Eau Hydrométrie", ...sources].join(" · ");
          popup.append(attribution);
        }
      }
      popup.append(note);
      for (const [kind, label] of [["observation", "Historique Hub’Eau"], ["forecast", "Prévisions Vigicrues"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        const output = document.createElement("div");
        const message = document.createElement("p");
        message.className = "environment-status";
        button.addEventListener("click", async () => {
          const signal = hydroController.signal;
          button.disabled = true;
          output.textContent = "";
          show(message, "chargement");
          try {
            const params = new URLSearchParams({station: properties.code_site, kind});
            const data = await read("/api/hydrometrie/series?" + params, signal);
            const points = data.series.flatMap(series => series.points.map(point =>
              [DisplayDate.format(point.source_time || point.forecast_time || point.time, "minutes"),
                kind === "forecast" ? [["Min",point.minimum],["Moy",point.mean],["Max",point.maximum]]
                  .filter(([,v]) => v != null).map(([label,v]) => label+" "+v).join(" · ") : point.value,
                series.unit].filter(v => v != null).join(" · ")));
            if (signal.aborted) return;
            show(message, points.length ? null : "aucune");
            if (points.length) output.textContent = [data.source, ...points].join(" / ");
          } catch (error) {
            if (!signal.aborted) show(message, failure(error));
          } finally {
            button.disabled = false;
          }
        });
        popup.append(button, message, output);
      }
      if (layer.getPopup()) layer.setPopupContent(popup);
      else layer.bindPopup(popup, {className:"hydro-popup", maxWidth:320, autoPanPadding:[28, 72]});
    }

    async function loadHydrometricMeasurements(group) {
      if (group.measurementsPending || Date.now() - (group.measurementsUpdatedAt || 0) < 300_000) return;
      group.measurementsPending = true;
      const remaining = new Map(group.getLayers().map(marker => [marker.feature.properties.code_site, marker]));
      function markUnavailable(state) {
        for (const marker of remaining.values()) {
          const properties = marker.feature.properties;
          const previous = properties.observations;
          const hasMeasures = Object.values(previous?.latest || {}).some(value => Number.isFinite(value?.value)) ||
            Object.values(previous?.station_series || {}).some(series => series.length);
          properties.measurementStatus = hasMeasures ? "ancienne" : state;
          configureVigicruesStation(marker.feature, marker);
        }
      }
      try {
        let offset = 0;
        do {
          const url = "/api/hydrometrie/mesures" + (offset ? `?offset=${offset}` : "");
          const data = await read(url, group.signal);
          if (group !== vigicruesStationLayer) return;
          if (data.territory_fingerprint !== group.territoryFingerprint) throw new Error("Territoire modifié");
          for (const [code, observations] of Object.entries(data.sites)) {
            const marker = remaining.get(code);
            if (!marker) continue;
            marker.feature.properties.observations = observations;
            marker.feature.properties.measurementStatus = null;
            configureVigicruesStation(marker.feature, marker);
            remaining.delete(code);
          }
          if (data.next_offset == null) break;
          if (!Number.isSafeInteger(data.next_offset) || data.next_offset <= offset) throw new Error("Page de mesures invalide");
          offset = data.next_offset;
        } while (remaining.size);
        markUnavailable("aucune");
        group.measurementsUpdatedAt = Date.now();
      } catch (error) {
        if (group === vigicruesStationLayer && !group.signal.aborted) markUnavailable(failure(error));
      } finally {
        group.measurementsPending = false;
      }
    }


    const hydroToggle = document.querySelector('[data-layer-toggle="vigicrues"]');
    const hydroStatus = document.getElementById("hydro-status");
    let hydroController, vigicruesStationLayer;
    function clearHydro() {
      hydroController?.abort();
      vigicruesStationLayer?.remove();
      vigicruesStationLayer = null;
      show(hydroStatus, null);
    }
    async function loadHydro() {
      clearHydro();
      if (!externalAllowed || !hydroToggle.checked || !context) return;
      const signal = (hydroController = new AbortController()).signal;
      show(hydroStatus, "chargement");
      try {
        const data = await read("/api/hydrometrie/sites", signal);
        if (signal.aborted) return;
        vigicruesStationLayer = L.geoJSON(data, {
          pointToLayer: (_, point) => L.marker(point, {icon: vigicruesStationIcon, pane: LeafletLayerOrder.PANES.HYDROMETRY.name}),
          onEachFeature: configureVigicruesStation,
        }).addTo(map);
        vigicruesStationLayer.signal = signal;
        vigicruesStationLayer.territoryFingerprint = data.territory_fingerprint;
        show(hydroStatus, data.features.length ? null : "aucune");
        if (data.features.length) void loadHydrometricMeasurements(vigicruesStationLayer);
      } catch (error) {
        if (!signal.aborted) show(hydroStatus, failure(error));
      }
    }
    hydroToggle.addEventListener("change", loadHydro);

    let relief, reliefOwner;
    function startLidar() {
      const field = FieldTerrain.lidarRuntime();
      const owner = context;
      const runtime = field || (owner && {
        context:{key:owner},isActive:()=>context===owner,can:action=>action==="business.read",
        async fetch(url,options={}) {
          if (context!==owner) throw new DOMException("Session terminée","AbortError");
          const response=await fetch(url,{...options,cache:"no-store",credentials:"same-origin",
            headers:{...options.headers,"X-Gemapi-Context":owner,"X-Gemapi-CSRF":"1"}});
          if (context!==owner || options.signal?.aborted) throw new DOMException("Session terminée","AbortError");
          if (response.status===401) dispatchEvent(new Event("gemapi:access-lost"));
          return response;
        },
      });
      const key=runtime?.context.key;
      if (key===reliefOwner && relief) { relief.schedule(); return; }
      relief?.dispose(); relief=null; reliefOwner=key;
      if (runtime) relief=LidarMap.create({map,L,loadLibraries:LidarMap.loadLibraries,core:LidarPrototypeCore,
        canvas:LidarCanvas,runtime,storage:field?OfflineBasemapStore:null,
        offline:{isOffline:()=>FieldTerrain.local},getMission:()=>FieldTerrain.lidarMission,
        getPatrimoine:({signal})=>read("/api/lidar/emprises",signal)});
      $("#lidar-toggle").disabled=!relief;
    }
    const analysis = HydroAnalysis.attach(map, read);
    const gauges = RainMap.attach(map, read);
    function resetExternal() {
      gauges.reset(Boolean(context) && externalAllowed);
      clearHydro();
      hydroToggle.checked = false;
      clearWeather();
      rain.checked = false;
      hydroToggle.disabled = rain.disabled = !context || !externalAllowed;
    }
    function reset() {
      analysis.reset(Boolean(context));
      resetExternal();
      $("#lidar-toggle").disabled = !relief;
      $("#lidar-legend-item").hidden = false;
    }
    reset();
    document.addEventListener("gemapi-dev:header-capabilities", event => {
      const allowed = event.detail.canShowExternalMapLayers;
      if (allowed === externalAllowed) return;
      externalAllowed = allowed;
      resetExternal();
    });
    addEventListener("gemapi:session", event => {
      context = event.detail?.context;
      startLidar();
      reset();
    });
    addEventListener("gemapi:field-relief",startLidar);
    addEventListener("gemapi:territoire-service", () => {
      analysis.reset(Boolean(context));
      gauges.invalidate();
      clearWeather();
      if (rain.checked && context) void loadWeather();
      if (hydroToggle.checked && context) void loadHydro();
    });
    addEventListener("gemapi:patrimoine-lidar", () => void relief?.invalidatePatrimoine(true));
  }
  window.EnvironmentMap = {attach};
})();
