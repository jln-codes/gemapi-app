// Observations horaires mutualisées entre les contrôles de la carte.
(() => {
  "use strict";
  const api = "/api/environnement/pluviometrie";
  const labels = {
    configuration:"Configuration Infoclimat manquante ou invalide.",
    authentification:"Authentification Infoclimat refusée.",
    indisponible:"Service Infoclimat indisponible.",
    avertissement:"Avertissement du fournisseur.",
    reponse_partielle:"Acquisition partielle.",
  };
  const mm = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:2});
  const day = value => value.slice(0,10).split("-").reverse().join("/");
  function interval(p) {
    return "Du " + day(p.start) + " au " + day(p.end) + " · 00 h UTC";
  }

  function attach(map, read) {
    const el = id => document.getElementById(id);
    const toggle = el("rain-stations"), duration = el("rain-duration"), controls = el("rain-controls");
    const status = el("rain-status"), period = el("rain-period");
    let payload, controller, loading, enabled, timer, expires = 0;
    const surface = RainSurface.attach(map, read);
    const visible = () => toggle.checked;
    const points = L.layerGroup();
    const icons = [false,true].map(ok => L.divIcon({className:"rain-marker"+(ok?"":" unavailable"),
      html:"<span></span>", iconSize:[24,24], iconAnchor:[12,12]}));

    function popup(s,p) {
      const box = document.createElement("section");
      box.className = "rain-popup";
      const title = document.createElement("strong");
      title.textContent = s.name;
      box.append(title);
      const add = text => {
        const line = document.createElement("p");
        line.textContent = text;
        box.append(line);
      };
      add(p.mm === null ? "Aucune mesure de pluie" : mm.format(p.mm)+" mm observés");
      add(interval(p));
      add(mm.format(p.percent)+" % · "+p.valid+" / "+p.expected+" h");
      if (p.state === "partiel") add("Cumul incomplet admissible");
      if (p.state === "insuffisant") add("Cumul incomplet · couverture insuffisante");
      if (payload.stale) add("Cache ancien ou acquisition indisponible");
      if (s.anomaly) add("Qualité du lot : "+s.anomaly.replaceAll("_"," "));
      add("Dernière acquisition : "+(s.success ? s.success.replace("T"," ").replace("Z"," UTC") : "aucune"));
      box.append(RainSurface.attribution([s.license,...s.sources], true));
      return box;
    }
    function render() {
      points.clearLayers();
      period.textContent = "";
      void surface.render(duration.value, visible() ? payload : null);
      if (!payload || !visible()) return;
      const n = duration.value;
      const selected = payload.stations;
      const info = labels[payload.status] || (payload.status !== "ok" ? "Acquisition Infoclimat indisponible." : "");
      status.textContent = [!navigator.onLine ? "Hors connexion." : "", info, payload.stale ? "Cache ancien ou incomplet." : "",
        !selected.length && !info ? "Aucune station autorisée sur ce territoire." : ""].filter(Boolean).join(" ");
      if (selected.length) period.textContent = interval(selected[0].periods[n]);
      const atPosition = new Map();
      for (const station of selected) {
        const key = station.coordinates.join(",");
        if (!atPosition.has(key)) atPosition.set(key, []);
        atPosition.get(key).push(station);
      }
      for (const s of selected) {
        const p = s.periods[n], usable = ["complet","partiel"].includes(p.state);
        const [lon,lat] = s.coordinates;
        const marker = L.marker([lat,lon], {pane:LeafletLayerOrder.PANES.HYDROMETRY.name,
          icon:icons[Number(usable)], title:s.name, alt:s.name});
        marker.bindPopup(() => {
          const content = popup(s,p);
          for (const other of atPosition.get(s.coordinates.join(","))) {
            if (other.id === s.id) continue;
            const details = document.createElement("details"), summary = document.createElement("summary");
            summary.textContent = other.name + " · même position";
            details.append(summary, popup(other,other.periods[n]));
            content.append(details);
          }
          return content;
        }, {maxHeight:280}).addTo(points);
      }
      points.addTo(map);
    }
    function schedule() {
      clearTimeout(timer);
      if (!enabled || !visible()) return;
      const now = new Date();
      const next = new Date(now);
      next.setUTCHours(now.getUTCHours()<2 ? 2 : 24, 1, 0, 0);
      const delay = payload?.status === "ok" ? next-now : 15*60000;
      expires = Math.min(expires || Infinity, Date.now()+delay);
      timer = setTimeout(invalidate, Math.max(1000,expires-Date.now()));
    }
    async function refresh() {
      controls.hidden = !visible();
      if (!visible() || !enabled) {
        surface.clear();
        points.remove();
        clearTimeout(timer);
        status.textContent = "";
        return;
      }
      if (expires && Date.now() >= expires) { surface.invalidate(); payload = null; expires = 0; }
      if (!payload && !loading) {
        controller = new AbortController();
        const signal = controller.signal;
        status.textContent = "Chargement des pluviomètres…";
        loading = read(api,signal).then(data => {
          if (!signal.aborted) payload = data;
        }).catch(error => {
          if (!signal.aborted && visible()) status.textContent = navigator.onLine ? error.message : "Hors connexion · mesures indisponibles.";
        }).finally(() => { if (!signal.aborted) loading = null; });
      }
      await loading;
      if (visible() && enabled) { render(); schedule(); }
    }
    function invalidate() {
      surface.invalidate();
      controller?.abort();
      loading = payload = null;
      expires = 0;
      points.clearLayers();
      void refresh();
    }
    function reset(active) {
      enabled = active;
      toggle.checked = false;
      toggle.disabled = surface.method.disabled = !active;
      surface.method.value = "thiessen";
      duration.value = "1";
      invalidate();
    }
    surface.method.addEventListener("change", refresh);
    const forecast = document.querySelector('[data-layer-toggle="precipitations"]');
    function disable(control) {
      control.checked = false;
      control.dispatchEvent(new Event("change"));
    }
    toggle.addEventListener("change", () => {
      if (toggle.checked && forecast.checked) disable(forecast);
      void refresh();
    });
    forecast.addEventListener("change", () => {
      if (forecast.checked && toggle.checked) disable(toggle);
    });
    duration.addEventListener("change", render);
    addEventListener("online", invalidate);
    addEventListener("offline", () => {
      if (visible()) status.textContent = "Hors connexion · dernière lecture en mémoire.";
    });
    return {reset,invalidate};
  }
  window.RainMap = {attach};
})();
