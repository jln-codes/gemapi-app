/* Proximité de recherche, sans mutation de la position ni du rattachement. */
(() => {
  "use strict";

  function mount(host, onChange = () => {}) {
    const group = document.createElement("div");
    group.className = "field-proximity";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    const mode = document.createElement("label");
    mode.append(toggle, " Autour de ma position");
    const radius = document.createElement("input");
    radius.type = "number";
    radius.min = PwaMapSettings.LIMITS.radiusKm.min;
    radius.max = PwaMapSettings.LIMITS.radiusKm.max;
    radius.step = "any";
    radius.inputMode = "decimal";
    radius.defaultValue = String(PwaMapSettings.loadSettings().proximity.radiusKm);
    const distance = document.createElement("label");
    distance.append("Rayon (km)", radius);
    distance.hidden = radius.disabled = true;
    group.append(mode, distance);
    host.append(group);
    let fix, requested;
    toggle.onchange = () => {
      distance.hidden = radius.disabled = !toggle.checked;
      if (!toggle.checked) { requested?.cancel(); fix = undefined; }
      onChange();
    };
    radius.onchange = () => {
      if (!radius.checkValidity() || !Number.isFinite(radius.valueAsNumber)) return;
      radius.defaultValue = radius.value;
      const settings = PwaMapSettings.loadSettings();
      try {
        PwaMapSettings.saveSettings({...settings, proximity:{...settings.proximity,radiusKm:radius.valueAsNumber}});
      } catch { /* Le réglage reste utilisable pendant cette consultation. */ }
      onChange();
    };
    return {
      get enabled() { return toggle.checked; },
      reset() {
        toggle.checked = false;
        radius.defaultValue = String(PwaMapSettings.loadSettings().proximity.radiusKm);
        radius.value = radius.defaultValue;
        distance.hidden = radius.disabled = true;
        requested?.cancel();
        fix = undefined;
      },
      async params(keepPosition = false) {
        if (!toggle.checked) return {};
        if (!radius.checkValidity() || !Number.isFinite(radius.valueAsNumber))
          throw new Error("Choisissez un rayon de 0,5 à 50 km.");
        if (!fix || (!keepPosition && Date.now() - fix.timestamp > 60_000)) {
          requested ||= PwaGeolocation.requestCurrentPosition();
          try { fix = await requested.promise; }
          catch (error) {
            if (error.code === "CANCELLED" && !toggle.checked) return {};
            throw new Error(error.code === "PERMISSION_DENIED"
              ? "Accès au GPS refusé. Décochez la proximité pour rechercher sans position."
              : "Position GPS indisponible. Réessayez ou décochez la proximité.");
          } finally { requested = null; }
        }
        return {longitude:fix.longitude,latitude:fix.latitude,rayon_m:radius.valueAsNumber*1000};
      },
    };
  }

  function metricDistance(origin, geometry, project) {
    if (!geometry) return Infinity;
    const point = coordinates => project(coordinates.slice(0,2));
    const distance = p => Math.hypot(p[0]-origin[0],p[1]-origin[1]);
    function segment(a,b) {
      const dx = b[0]-a[0], dy = b[1]-a[1];
      const length = dx*dx+dy*dy;
      const part = length ? Math.max(0,Math.min(1,((origin[0]-a[0])*dx+(origin[1]-a[1])*dy)/length)) : 0;
      return distance([a[0]+part*dx,a[1]+part*dy]);
    }
    function chain(points, closed = false) {
      const projected = points.map(point);
      let nearest = Infinity, inside = false;
      for (let i=0; i<projected.length; i++) {
        const a = projected[i];
        const b = projected[i+1] || (closed ? projected[0] : null);
        nearest = Math.min(nearest,b ? segment(a,b) : distance(a));
        if (closed && (a[1]>origin[1]) !== (b[1]>origin[1]) &&
            origin[0] < (b[0]-a[0])*(origin[1]-a[1])/(b[1]-a[1])+a[0]) inside = !inside;
      }
      return {nearest,inside};
    }
    const {type, coordinates} = geometry;
    if (type === "Point") return distance(point(coordinates));
    if (type === "LineString") return chain(coordinates).nearest;
    if (type === "Polygon") {
      const [shell,...holes] = coordinates.map(ring=>chain(ring,true));
      if (!shell) return Infinity;
      if (shell.inside && !holes.some(ring=>ring.inside)) return 0;
      return holes.reduce((nearest,ring)=>Math.min(nearest,ring.nearest),shell.nearest);
    }
    const parts = type === "GeometryCollection" ? geometry.geometries : type.startsWith("Multi")
      ? coordinates.map(part=>({type:type.slice(5),coordinates:part})) : [];
    return parts.reduce((nearest,part)=>Math.min(nearest,metricDistance(origin,part,project)),Infinity);
  }

  function local(data, params) {
    if (!params.has("rayon_m")) return null;
    const definition = EntityGeometryDraft.projectedCRS[data.identite.srid];
    if (!definition) throw new Error("Système de coordonnées du dossier indisponible.");
    const project = point => proj4("EPSG:4326",definition,point);
    const origin = project([Number(params.get("longitude")),Number(params.get("latitude"))]);
    const radius = Number(params.get("rayon_m"));
    const children = new Map(), activities = new Set(["photos","desordres","observations","prestations"]);
    for (const row of Object.values(data.records)) {
      if (row.removed || activities.has(row.family)) continue;
      for (const [field,family] of Object.entries(data.pointer?.manifest.parents[row.family] || {})) {
        const parent = data.records[family+"/"+row.state.champs[field]];
        if (!parent || parent.removed || family === "cours_eau") continue;
        if (!children.has(parent)) children.set(parent,[]);
        children.get(parent).push(row);
      }
    }
    function distance(row, descendants = false) {
      const own = FieldOperations.spatialDetail(row,data).geometry;
      let nearest = metricDistance(origin,own,project);
      if (descendants || (!own && ["systemes","ah"].includes(row.family)))
        for (const child of children.get(row) || []) nearest = Math.min(nearest,distance(child,true));
      return Number.isFinite(nearest) ? nearest : Infinity;
    }
    return {
      distance(family,id) {
        const row = data.records[family+"/"+id];
        const metres = row && !row.removed ? distance(row) : Infinity;
        return metres <= radius ? metres : null;
      },
    };
  }

  const metres = new Intl.NumberFormat("fr-FR",{maximumFractionDigits:0});
  const kilometres = new Intl.NumberFormat("fr-FR",{maximumFractionDigits:1});
  const label = value => value == null ? "" : value < 1000 ? " · "+metres.format(value)+" m"
    : " · "+kilometres.format(value/1000)+" km";
  window.FieldProximity = {mount,local,metricDistance,label};
})();
