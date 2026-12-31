/* Brouillon de dessin cartographique ; les règles métier et les mutations restent dans les éditeurs. */
(function (root, factory) {
  const view = typeof module === "object" && module.exports ? require("./entity-form-view.js") : root.EntityFormView;
  const api = factory(view);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EntityGeometryDraft = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (EntityFormView) {
  "use strict";

  const MIN_VERTICES = { Point: 1, LineString: 2, Polygon: 3 };
  // Exact EPSG Lambert 2SP parameters, GRS80 (RGF93 v1). EPSG 1671
  // uses a null translation to WGS84 at 1 m accuracy, without a grid.
  // Qualified against PostGIS AND independent EPSG 9802 control points.
  const PROJECTED = Object.freeze({
    2154: "+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m",
    ...Object.fromEntries(Array.from({ length: 9 }, (_, index) => {
      const latitude = 42 + index;
      return [3942 + index, `+proj=lcc +lat_0=${latitude} +lon_0=3 +lat_1=${latitude - 0.75} +lat_2=${latitude + 0.75} +x_0=1700000 +y_0=${1200000 + index * 1000000} +ellps=GRS80 +units=m`];
    })),
  });

  function businessCRS(srid) {
    return Object.hasOwn(PROJECTED, srid) ? {authority:"EPSG", srid, code:"EPSG:" + srid} : null;
  }

  function sameGeometry(left, right) {
    if (!left || !right) return left == null && right == null;
    return left.type === right.type && JSON.stringify(left.coordinates) === JSON.stringify(right.coordinates);
  }

  function coordinateLabels(crs) {
    return crs === "EPSG:4326" ? ["Longitude", "Latitude"] : [`X (${crs})`, `Y (${crs})`];
  }

  function formatCoordinate(value, projected) {
    return Number.isFinite(value) ? value.toFixed(projected ? 1 : 6) : "";
  }

  function preserveDisplayedCoordinates(pair, original, projected) {
    if (!original) return pair;
    return pair.map((value, axis) => value === Number(formatCoordinate(original[axis], projected))
      ? original[axis] : value);
  }

  function readCoordinatePair(values, message = "Renseignez les deux coordonnées.") {
    const coordinates = values.map(Number);
    if (values.some(value => value.trim() === "") || !coordinates.every(Number.isFinite)) {
      throw new Error(message);
    }
    return coordinates;
  }

  function geometryFromVertexText(type, text) {
    const points = text.trim().split(/\n/).filter(line => line.trim()).map(line => {
      const values = line.trim().split(/[\s,;]+/);
      if (values.length !== 2 || values.some(value => !value))
        throw new Error("Deux coordonnées par sommet sont requises.");
      const [x, y] = readCoordinatePair(values);
      if (Math.abs(x) > 180 || Math.abs(y) > 90)
        throw new Error("Coordonnées hors du domaine longitude/latitude.");
      return [x, y];
    });
    if (!Object.hasOwn(MIN_VERTICES, type) || points.length < MIN_VERTICES[type] ||
        (type === "Point" && points.length !== 1) ||
        (type === "Polygon" && (points.length < 4 || !points[0].every((v, i) => v === points.at(-1)[i]))))
      throw new Error("Nombre de sommets ou fermeture de surface invalide.");
    return { type, coordinates: type === "Point" ? points[0] : type === "Polygon" ? [points] : points };
  }

  function geometryFromCoordinates(type, pairs, original) {
    if (pairs.length !== (type === "LineString" ? 2 : 1)
        || !["Point", "LineString"].includes(type)
        || pairs.some(([lng, lat]) => !Number.isFinite(lng) || !Number.isFinite(lat)
          || Math.abs(lng) > 180 || Math.abs(lat) > 90)) {
      throw new Error("Coordonnées hors du domaine longitude/latitude.");
    }
    if (type === "Point") return { type, coordinates: pairs[0] };
    const middle = original?.type === "LineString" ? original.coordinates.slice(1, -1) : [];
    if (!middle.length && pairs[0].every((value, index) => value === pairs[1][index])) {
      throw new Error("Le début et la fin de la ligne doivent être distincts.");
    }
    return { type, coordinates: [pairs[0], ...middle, pairs[1]] };
  }

  function renderRead({ container, geometry, request, crs, isCurrent = () => true }) {
    const documentTarget = container.ownerDocument;
    container.replaceChildren();
    const heading = documentTarget.createElement("h2");
    heading.textContent = "Coordonnées et repérage";
    container.append(heading);
    const fields = documentTarget.createElement("dl");
    fields.className = "data-entity-detail-fields";
    container.append(fields);
    const add = (label, value, target = fields) => {
      const row = documentTarget.createElement("div");
      const term = documentTarget.createElement("dt"), output = documentTarget.createElement("dd");
      term.textContent = label; output.textContent = String(value ?? "").trim() || "Non renseigné";
      row.append(term, output); target.append(row);
      return output;
    };
    function* positions(shape, prefix = "") {
      if (shape?.type === "Point") yield {coordinates:shape.coordinates,label:prefix + "Position"};
      else if (shape?.type === "LineString" && shape.coordinates.length > 1) {
        yield {coordinates:shape.coordinates[0],label:prefix + "Début"};
        yield {coordinates:shape.coordinates.at(-1),label:prefix + "Fin"};
      } else if (shape?.type === "MultiPoint" || shape?.type === "MultiLineString") {
        const type = shape.type.slice(5);
        for (const [i, coordinates] of shape.coordinates.entries())
          yield* positions({type,coordinates},prefix + (i+1) + " · ");
      } else if (shape?.type === "GeometryCollection") {
        for (const [i, part] of shape.geometries.entries()) yield* positions(part,prefix + (i+1) + " · ");
      }
    }
    const rows = [...positions(geometry)];
    let projection = crs, loading = crs === undefined;
    function display() {
      fields.replaceChildren();
      for (const {coordinates, label} of rows) {
        add(label + " — longitude (EPSG:4326)", formatCoordinate(coordinates[0], false));
        add(label + " — latitude (EPSG:4326)", formatCoordinate(coordinates[1], false));
        let text = loading ? "Chargement…" : "Coordonnées projetées indisponibles";
        const definition = PROJECTED[projection?.srid];
        if (definition && typeof globalThis.proj4 === "function") {
          try {
            const xy = globalThis.proj4("EPSG:4326", definition, coordinates.slice(0, 2));
            if (xy.every(Number.isFinite))
              text = `X : ${formatCoordinate(xy[0], true)} · Y : ${formatCoordinate(xy[1], true)} (${projection.code})`;
          } catch { /* La lecture WGS84 reste disponible. */ }
        }
        add(label + " · X/Y", text);
      }
    }
    if (!rows.length) {
      add("Coordonnées", geometry ? "Les sommets sont accessibles sur la carte." : "Géométrie non renseignée");
      return;
    }
    display();
    if (loading) void (async () => {
      try {
        const summary = await request("/api/base-summary");
        projection = globalThis.LocalProjection.validateBusinessCRS(summary?.crs);
      } catch { projection = null; }
      loading = false;
      if (isCurrent()) display();
    })();
  }

  // Repérage 02A, calculé sur la géométrie effective de lecture. Ne sert jamais à la saisie.
  function summarizeCoordinates(detail) {
    const shape=detail?.geometry;
    if (!shape) return [];
    const projection=typeof proj4 === "function" && PROJECTED[detail.srid];
    const crs=projection ? "EPSG:"+detail.srid : null;
    const finite=pair=>Array.isArray(pair) && pair.length>=2 && pair.slice(0,2).every(Number.isFinite);
    function work(point) {
      if (!finite(point) || Math.abs(point[0])>180 || Math.abs(point[1])>90) throw Error("Position invalide");
      const result=projection ? proj4("EPSG:4326",projection,point.slice(0,2)) : point.slice(0,2);
      if (!finite(result)) throw Error("Projection invalide");
      return result;
    }
    function row(label,point,original) {
      const lonlat=original?.slice(0,2) || (projection ? proj4(projection,"EPSG:4326",point) : point);
      if (!finite(lonlat) || !finite(point)) throw Error("Position invalide");
      return {label,lonlat,xy:projection ? point : null,crs};
    }
    const exact=(label,point)=>row(label,work(point),point);
    // Calcul sur des coordonnées translatées pour éviter la perte de précision
    // des grandes coordonnées Lambert. L’orientation du contour ne change pas
    // son poids : les trous sont soustraits indépendamment du sens des anneaux.
    function ringMoment(ring) {
      const points=ring.map(work);
      if (points.length<4) throw Error("Anneau incomplet");
      const [ox,oy]=points[0];
      let twiceArea=0,mx=0,my=0;
      for (let i=0;i<points.length;i++) {
        const [x,y]=points[i].map((v,j)=>v-[ox,oy][j]);
        const [u,v]=points[(i+1)%points.length].map((n,j)=>n-[ox,oy][j]);
        const cross=x*v-u*y;
        twiceArea+=cross;
        mx+=(x+u)*cross; my+=(y+v)*cross;
      }
      if (!twiceArea) throw Error("Anneau sans aire");
      return {weight:Math.abs(twiceArea),point:[ox+mx/(3*twiceArea),oy+my/(3*twiceArea)]};
    }
    function surfaceCenter(polygons) {
      let area=0,x=0,y=0;
      for (const polygon of polygons) for (const [i,ring] of polygon.entries()) {
        const {weight,point}=ringMoment(ring);
        const signed=i ? -weight : weight;
        area+=signed; x+=signed*point[0]; y+=signed*point[1];
      }
      if (!(area>0)) throw Error("Surface sans aire");
      return [x/area,y/area];
    }
    function extentCenter(collection) {
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      function add(point) {
        const [x,y]=work(point);
        minX=Math.min(minX,x); minY=Math.min(minY,y); maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
      }
      function visit(geometry) {
        const {type,coordinates,geometries}=geometry;
        if (type==="GeometryCollection") return geometries.forEach(visit);
        const depth={Point:0,MultiPoint:1,LineString:1,MultiLineString:2,Polygon:2,MultiPolygon:3}[type];
        if (depth===undefined) throw Error("Type non pris en charge");
        function descend(value,d) {
          if (d===0) add(value);
          else value.forEach(part=>descend(part,d-1));
        }
        descend(coordinates,depth);
      }
      visit(collection);
      if (!Number.isFinite(minX)) throw Error("Emprise vide");
      return [(minX+maxX)/2,(minY+maxY)/2];
    }
    try {
      const {type,coordinates}=shape;
      if (type==="Point") return [exact("Position",coordinates)];
      if (type==="LineString" || type==="MultiLineString") {
        const lines=(type==="LineString" ? [coordinates] : coordinates).filter(line=>line.length);
        if (!lines.length) return [];
        // Ordre de la géométrie fournie, sans supposer un sens hydraulique.
        return [exact("Début",lines[0][0]),exact("Fin",lines.at(-1).at(-1))];
      }
      if (type==="Polygon" || type==="MultiPolygon")
        return [row("Centroïde",surfaceCenter(type==="Polygon" ? [coordinates] : coordinates))];
      if (type==="MultiPoint") {
        if (!coordinates.length) return [];
        const sum=coordinates.map(work).reduce(([x,y],[u,v])=>[x+u,y+v],[0,0]);
        return [row("Centroïde",sum.map(value=>value/coordinates.length))];
      }
      if (type==="GeometryCollection") return [row("Centre",extentCenter(shape))];
    } catch { /* Ne jamais inventer un emplacement ni reprendre une liste de sommets. */ }
    return [];
  }

  function mountReadDetail(container, detail, isCurrent) {
    const coordinates = summarizeCoordinates(detail);
    if (!coordinates.length && !detail.spatialNotice && !detail.reperage_metrique?.length) return;
    const doc = container.ownerDocument;
    const section = doc.createElement("section");
    section.dataset.spatialRead = "";
    const heading=container.querySelector("h2");
    if (heading && detail.reperage_metrique?.length) heading.textContent="Repérage";
    if (detail.spatialNotice) {
      const note = doc.createElement("p");
      note.textContent = detail.spatialNotice;
      section.append(note);
    }
    const measures = doc.createElement("div");
    measures.className = "read-location-metrics";
    for (const [i, measure] of (detail.reperage_metrique || []).entries()) {
      const row = doc.createElement("p");
      const label = detail.reperage_metrique.length === 1 ? "Position" : (i ? "Fin" : "Début");
      const metres = value => EntityFormView.readMeasure("longueur_m",value);
      row.textContent = measure.depuis_debut_m == null
        ? label + " · projection sur l’axe non univoque."
        : label + (label==="Début" ? " projeté" : " projetée") + " sur le tracé de la digue · " +
          metres(measure.depuis_debut_m) + " depuis le début · " +
          metres(measure.depuis_fin_m) + " depuis la fin · écart " + metres(measure.ecart_m);
      measures.append(row);
    }
    if (measures.childElementCount) container.append(measures);
    if (coordinates.length) {
      const pairs = doc.createElement("div");
      pairs.className = "read-coordinates";
      const add = (tag,text) => {
        const cell = doc.createElement(tag);
        cell.textContent = text;
        pairs.append(cell);
      };
      const {crs} = coordinates[0];
      add("strong","Position");
      if (crs) add("strong","X / Y · " + crs);
      else pairs.classList.add("geographic-only");
      add("strong","Lat. / Lon. · WGS 84");
      const format = (n, digits) => n.toLocaleString("fr-FR", {
        useGrouping:false, minimumFractionDigits:digits, maximumFractionDigits:digits,
      });
      for (const {label,xy,lonlat} of coordinates) {
        add("span",label);
        if (xy) add("span",xy.map(n => format(n,0)).join(" / "));
        add("span",[lonlat[1],lonlat[0]].map(n => format(n,5)).join(" / "));
      }
      section.append(EntityFormView.disclosure(doc,"Coordonnées",pairs));
    }
    container.append(section);
  }

  // Confirmed coordinates join the existing cartographic draft. Before
  // confirmation, the form protects the input as part of the same session.
  function bindCoordinates({ view, getCRS, loadCRS, project, request, getGeometry, canApply, applyGeometry, previewGeometry, showReading = true }) {
    const { geometry, form } = view;
    const { coordinateEntry: entry, type, modeChoices, methods, operationActions } = geometry;
    const { endpoints, start, end, panel, accept, cancel, status, bornage } = entry;
    const reading = form.ownerDocument.createElement("section");
    reading.dataset.spatialRead = "";
    const disclosure = EntityFormView.disclosure(form.ownerDocument,"Coordonnées du dessin",reading);
    if (showReading) geometry.block.append(disclosure);
    disclosure.addEventListener("toggle", syncReading);
    let readSignature = null, readRuntime = null, readSequence = 0;
    function syncReading() {
      if (!showReading) return;
      const shape = getGeometry(), runtime = globalThis.BusinessRuntime;
      disclosure.hidden = !shape;
      if (!shape || !disclosure.open) return;
      const signature = JSON.stringify(shape ?? null);
      if (signature === readSignature && runtime === readRuntime) return;
      readSignature = signature; readRuntime = runtime;
      const sequence = ++readSequence;
      renderRead({ container: reading, geometry: shape, request, crs:getCRS(),
        isCurrent: () => sequence === readSequence && runtime === globalThis.BusinessRuntime
          && runtime?.isActive?.() !== false && signature === JSON.stringify(getGeometry() ?? null) });
    }
    const radios = [...modeChoices.values()].map(({ input }) => input);
    let activeMode = "map";
    let activeType = "";
    let writable = false;
    let busy = false;
    let pending = false;
    let basis = null;
    let crsRequested = false;
    let parentSignature = "";
    let referenceId = "";
    let referenceOptions = null;
    let previewBasis = null;
    let heldMetric = null;
    function clearMetricPreview() {
      previewBasis = null;
      previewGeometry?.(null);
    }
    const identityOf = options => options?.signature;
    let referenceSequence = 0;
    let calculationSequence = 0;
    let calculating = false;
    const fields = endpoints.flat().map(({ input }) => input);
    const selected = () => radios.find(input => input.checked)?.value || "map";
    const currentCRS = () => getCRS();
    const definition = () => PROJECTED[currentCRS()?.srid];
    const supported = () => writable && canApply() && ["Point", "LineString"].includes(type.value);
    const supportsVertices = () => writable && canApply() && Boolean(entry.vertices);
    const draftBasis = () => JSON.stringify([getGeometry(), activeMode === "xy" ? currentCRS()?.code : null,
      activeMode === "bornage" ? [referenceId, identityOf(referenceOptions)] : null]);

    function invalidateBornage() {
      referenceSequence++;
      calculationSequence++;
      calculating = false;
      referenceOptions = null;
      clearMetricPreview();
      if (activeMode === "bornage") {
        pending = Boolean(heldMetric?.pending);
        basis = heldMetric?.basis ?? null;
      }
      for (const controls of bornage.endpoints) {
        controls.borne.replaceChildren();
        EntityFormView.setMetreDistance(controls.distance, "");
      }
    }

    function refreshReferences() {
      if (!bornage) return;
      const selectedOptions = [...bornage.parent.selectedOptions].filter(option => option.value);
      const signature = JSON.stringify(selectedOptions.map(option => option.value).sort());
      if (signature !== parentSignature) {
        parentSignature = signature;
        const previous = bornage.referenceInput.value;
        bornage.referenceInput.replaceChildren(new Option("Choisir une digue", ""),
          ...selectedOptions.map(option => new Option(option.textContent, option.value)));
        if (selectedOptions.some(option => option.value === previous)) bornage.referenceInput.value = previous;
      }
      bornage.reference.hidden = selectedOptions.length < 2 || !supported();
      if (!supported()) return;
      const next = selectedOptions.length === 1 ? selectedOptions[0].value
        : bornage.referenceInput.value;
      if (next === referenceId) return;
      if (bornage.retry) bornage.retry.hidden = true;
      if (heldMetric && heldMetric.metric.id !== next) heldMetric = null;
      const hadReference = Boolean(referenceId);
      referenceId = next;
      invalidateBornage();
      if (hadReference) geometry.diagnostics.textContent =
        "Les références du support précédent ont été retirées. Les attributs et la géométrie sont conservés.";
      if (!next) return;
      const sequence = referenceSequence;
      const path = `/api/edition/digues/${encodeURIComponent(next)}/axe`;
      void request(path).then(options => {
        if (sequence !== referenceSequence || next !== referenceId) return;
        if (options.digue_id !== next || !identityOf(options)) return;
        const choices = [{id:"debut", libelle:"Début de l’axe"}, {id:"fin", libelle:"Fin de l’axe"}];
        referenceOptions = options;
        for (const controls of bornage.endpoints) controls.borne.replaceChildren(
          ...choices.map(borne => new Option(borne.libelle, borne.id)));
        bornage.notice.textContent = "Longueur de l’axe · " + EntityFormView.readMeasure("longueur_m",options.longueur);
        if (heldMetric) restoreMetric();
        render();
      }, error => {
        if (sequence !== referenceSequence) return;
        if (bornage.retry && (error.status !== 404 || pending)) bornage.retry.hidden = false;
        if (error.status !== 404 || pending) status.textContent = error.message;
      });
    }

    function positions(geometry) {
      if (geometry?.type !== type.value) return [];
      return type.value === "LineString"
        ? [geometry.coordinates[0], geometry.coordinates.at(-1)] : [geometry.coordinates];
    }

    function fill() {
      const projected = activeMode === "xy";
      const labels = coordinateLabels(projected ? currentCRS()?.code : "EPSG:4326");
      const shape = getGeometry();
      if (activeMode === "vertices") {
        entry.vertices.value = "";
        return;
      }
      const points = positions(shape);
      endpoints.forEach((controls, index) => {
        const point = points[index];
        const coordinates = point && projected ? project("EPSG:4326", definition(), point.slice(0, 2)) : point;
        controls.forEach(({ input, label }, axis) => {
          label.textContent = labels[axis];
          input.value = formatCoordinate(coordinates?.[axis], projected);
        });
      });
    }

    function render({ refill = false } = {}) {
      syncReading();
      refreshReferences();
      geometry.setCoordinateCalculation?.(calculating);
      const allowed = supported();
      geometry.setModeAvailability({
        xy: (allowed && Boolean(definition() && project)) || (pending && activeMode === "xy"),
        lonlat: allowed || (pending && activeMode === "lonlat"),
        ...(entry.vertices ? {vertices: supportsVertices() || (pending && activeMode === "vertices")} : {}),
        ...(bornage ? { bornage: allowed && Boolean(referenceOptions) || (pending && activeMode === "bornage") } : {}),
      }, { locked: busy || calculating });
      const mode = selected();
      modeChoices.get("map").choice.hidden = mode === "map";
      const numeric = ["xy", "lonlat"].includes(mode);
      const vertexMode = mode === "vertices";
      const relative = mode === "bornage";
      const line = type.value === "LineString";
      if ((numeric || vertexMode) && !pending && (refill || activeMode !== mode || activeType !== type.value)) {
        activeMode = mode;
        fill();
      }
      if (!pending) {
        activeMode = mode;
        activeType = type.value;
      }
      methods.hidden = operationActions.hidden = mode !== "map";
      panel.hidden = !numeric && !vertexMode;
      start.hidden = vertexMode;
      if (entry.vertices) {
        entry.vertices.parentElement.hidden = !vertexMode;
        entry.vertices.disabled = !vertexMode || busy;
      }
      start.classList.toggle("entity-form__coordinate-pair", !line);
      start.firstElementChild.hidden = !line;
      if (line) start.removeAttribute("aria-label");
      else start.setAttribute("aria-label", "Coordonnées du Point");
      end.hidden = !line || vertexMode;
      for (const { input } of endpoints[0]) input.disabled = !numeric || busy;
      for (const { input } of endpoints[1]) input.disabled = !numeric || !line || busy;
      accept.disabled = !pending || busy;
      cancel.hidden = !pending;
      if (bornage) {
        bornage.panel.hidden = !relative;
        bornage.end.hidden = !line;
        bornage.start.firstElementChild.hidden = !line;
        for (const [index, controls] of bornage.endpoints.entries()) {
          for (const control of Object.values(controls).filter(Boolean)) control.disabled = !relative || busy || calculating || !referenceOptions || (index === 1 && !line);
        }
        bornage.preview.disabled = !pending || !referenceOptions || busy || calculating;
        bornage.confirm.disabled = !pending || busy || calculating || !previewBasis;
        bornage.cancel.hidden = !pending;
      }
    }

    function reset() {
      pending = false;
      basis = null;
      crsRequested = false;
      if (bornage) {
        invalidateBornage();
        referenceId = "";
        parentSignature = "";
        bornage.referenceInput.value = "";
      }
      for (const input of fields) input.value = "";
      modeChoices.get("map").input.checked = true;
      activeMode = "map";
      status.textContent = "";
    }

    entry.sync = state => {
      ({ writable, busy } = state);
      render();
      if (!busy && supported() && project && !currentCRS() && !crsRequested) {
        crsRequested = true;
        // This only refreshes availability. The current draft is never reloaded.
        void loadCRS().then(() => render(), () => {});
      }
    };
    entry.refresh = () => render({refill:true});
    entry.capture = () => heldMetric || ({mode:activeMode, pending, basis,
      fields:fields.map(input => input.value), vertices:entry.vertices?.value,
      metric:bornage?.preview && activeMode === "bornage" ? {id:referenceId, signature:identityOf(referenceOptions),
        values:bornage.endpoints.map(c => [c.borne.value,c.distance.value])} : undefined});
    function restoreMetric() {
      const snapshot = heldMetric;
      heldMetric = null;
      if (snapshot.metric.id !== referenceId) {
        status.textContent = "L’axe a changé. Vérifiez le bornage.";
        return;
      }
      activeMode = "bornage";
      modeChoices.get(activeMode).input.checked = true;
      snapshot.metric.values.forEach(([borne, distance], i) => {
        bornage.endpoints[i].borne.value = borne;
        EntityFormView.setMetreDistance(bornage.endpoints[i].distance, distance);
      });
      pending = snapshot.pending;
      basis = snapshot.basis;
      if (snapshot.metric.signature !== identityOf(referenceOptions)) {
        clearMetricPreview();
        status.textContent = "L’axe a changé. Prévisualisez de nouveau les distances saisies.";
        basis = draftBasis();
      }
      render();
    }
    entry.restore = snapshot => {
      if (!snapshot || !modeChoices.has(snapshot.mode)) return;
      if (snapshot.metric && bornage?.preview) {
        heldMetric = snapshot;
        render();
        if (heldMetric && referenceOptions) restoreMetric();
        else if (heldMetric) {
          activeMode = snapshot.mode;
          activeType = type.value;
          pending = snapshot.pending;
          modeChoices.get(activeMode).input.checked = true;
          render();
        }
        return;
      }
      activeMode = snapshot.mode;
      activeType = type.value;
      modeChoices.get(activeMode).input.checked = true;
      pending = snapshot.pending;
      basis = snapshot.basis;
      if (pending) {
        fields.forEach((input,i) => { input.value = snapshot.fields[i]; });
        if (entry.vertices) entry.vertices.value = snapshot.vertices || "";
      }
      render({refill:true});
    };
    entry.hasDraft = () => pending;
    entry.reset = reset;
    form.addEventListener("reset", reset);
    geometry.modeSelector.addEventListener("change", () => {
      if (pending) {
        modeChoices.get(activeMode).input.checked = true;
        status.textContent = "Confirmez ou annulez les coordonnées avant de changer de mode.";
      } else status.textContent = "";
      render();
    });
    type.addEventListener("change", event => {
      if (!pending) return;
      type.value = activeType;
      event.stopImmediatePropagation();
      status.textContent = "Confirmez ou annulez les coordonnées avant de changer le type.";
      render();
    }, true);
    panel.addEventListener("input", () => {
      if (!pending) basis = draftBasis();
      pending = true;
      render();
    });
    cancel.addEventListener("click", () => {
      pending = false;
      basis = null;
      render({ refill: true });
      status.textContent = "";
      form.dispatchEvent(new Event("input", { bubbles: true }));
    });
    accept.addEventListener("click", () => {
      if (!pending || busy || !(activeMode === "vertices" ? supportsVertices() : supported())) return;
      try {
        const original = getGeometry();
        if (basis !== draftBasis()) {
          throw new Error("La géométrie a changé. Annulez la saisie pour relire ses coordonnées.");
        }
        let proposed;
        if (activeMode === "vertices") {
          proposed = geometryFromVertexText(type.value, entry.vertices.value);
        } else {
          const points = positions(original);
          const pairs = endpoints.slice(0, type.value === "LineString" ? 2 : 1).map((controls, index) => {
            const projected = activeMode === "xy";
            const point = points[index];
            const previous = point && projected ? project("EPSG:4326", definition(), point.slice(0, 2)) : point;
            const entered = readCoordinatePair(controls.map(({ input }) => input.value));
            // Une case laissée à sa valeur d’affichage conserve sa précision source.
            const pair = preserveDisplayedCoordinates(entered, previous, projected);
            if (previous && pair.every((value, axis) => value === previous[axis])) return point;
            return projected ? project(definition(), "EPSG:4326", pair) : pair;
          });
          proposed = geometryFromCoordinates(type.value, pairs, original);
        }
        if (!sameGeometry(proposed, original) && applyGeometry(proposed) === false) return;
        pending = false;
        basis = null;
        render({ refill: true });
        status.textContent = "";
        form.dispatchEvent(new Event("input", { bubbles: true }));
      } catch (error) {
        status.textContent = error.message;
      }
    });
    if (bornage) {
      if (bornage.retry) bornage.retry.onclick = () => { referenceId = ""; render(); };
      bornage.parent.addEventListener("change", () => render());
      bornage.referenceInput.addEventListener("change", () => render());
      bornage.panel.addEventListener("input", () => {
        clearMetricPreview();
        calculationSequence++;
        calculating = false;
        if (!pending) basis = draftBasis();
        pending = true;
        render();
      });
      bornage.cancel.addEventListener("click", () => {
        clearMetricPreview();
        heldMetric = null;
        calculationSequence++;
        calculating = false;
        pending = false;
        basis = null;
        for (const controls of bornage.endpoints) EntityFormView.setMetreDistance(controls.distance, "");
        render();
        status.textContent = "";
        form.dispatchEvent(new Event("input", { bubbles: true }));
      });
      async function calculateMetric(confirm) {
        if (!pending || !supported() || !referenceOptions || calculating || busy) return;
        const stamp = ++calculationSequence;
        const shape = type.value, id = referenceId;
        const params = new URLSearchParams({signature:referenceOptions.signature});
        const inputs = bornage.endpoints.slice(0, shape === "LineString" ? 2 : 1);
        for (const [i, controls] of inputs.entries()) {
          const metres = controls.distance.valueAsNumber;
          if (!Number.isFinite(metres) || metres < 0 || metres > referenceOptions.longueur) {
            status.textContent = "Distance hors de la longueur de l’axe.";
            return;
          }
          params.set(i ? "origine_fin" : "origine", controls.borne.value);
          params.set(i ? "distance_fin" : "distance", String(metres));
        }
        const query = params.toString();
        if (confirm && previewBasis !== query) return;
        calculating = true;
        render();
        try {
          const result = await request(`/api/edition/digues/${id}/axe?${query}`);
          if (stamp !== calculationSequence || !supported() || referenceId !== id || basis !== draftBasis()) return;
          const proposed = geometryFromCoordinates(shape, result.points.map(p => p.coordinates), getGeometry());
          if (confirm) {
            clearMetricPreview();
            if (!sameGeometry(proposed, getGeometry())) applyGeometry(proposed,{famille:"digues",id,
              ...(result.source_geometry ? {geometry:result.source_geometry} : {signature:result.signature})});
            pending = false;
            basis = null;
            status.textContent = "Bornage confirmé dans le brouillon.";
            form.dispatchEvent(new Event("input", {bubbles:true}));
          } else {
            previewBasis = query;
            previewGeometry(proposed);
            status.textContent = "Position proposée (longitude, latitude) · " +
              result.points.map(p => p.coordinates.map(value => formatCoordinate(value, false)).join(", ")).join(" / ");
          }
        } catch (error) {
          if (stamp !== calculationSequence) return;
          clearMetricPreview();
          if ([404,409].includes(error.status)) {
            heldMetric = entry.capture();
            referenceId = "";
            invalidateBornage();
          }
          status.textContent = error.message;
        } finally {
          if (stamp === calculationSequence) calculating = false;
          render();
        }
      }
      bornage.preview.onclick = () => calculateMetric(false);
      bornage.confirm.onclick = () => calculateMetric(true);
    }
    form.addEventListener("submit", event => {
      if (!pending) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      status.textContent = activeMode === "bornage"
        ? "Confirmez ou annulez le bornage avant d’enregistrer."
        : "Confirmez ou annulez la saisie des coordonnées avant d’enregistrer.";
      (activeMode === "bornage" ? bornage.confirm : accept).focus();
    }, true);
  }

  function readContract(value, resource) {
    if (!value || value.schemaVersion !== 1 || value.resource !== resource
        || !["approved", "compatibility"].includes(value.status)
        || !/^[a-f0-9]{64}$/.test(value.contractVersion || "")
        || !/^[a-f0-9]{64}$/.test(value.modelDigest || "")
        || !Array.isArray(value.allowedTypes) || !value.allowedTypes.length
        || new Set(value.allowedTypes).size !== value.allowedTypes.length
        || value.allowedTypes.some(type => !Object.hasOwn(MIN_VERTICES, type))
        || ["required", "create", "edit", "replace", "convert", "remove"]
          .some(key => typeof value[key] !== "boolean")
        || (value.allowMissingWhenInvalid !== undefined && typeof value.allowMissingWhenInvalid !== "boolean")
        || (value.requiredForValid !== undefined && typeof value.requiredForValid !== "boolean")
        || (value.allowMissingWhenInvalid === true && (value.status !== "approved" || value.requiredForValid !== true))
        || value.validity?.preserveExisting !== true
        || value.validity?.requiresConformingForValid !== true) {
      throw new Error("Le contrat géométrique est indisponible ou incompatible. Rechargez la fiche.");
    }
    return Object.freeze({ ...value, allowedTypes: Object.freeze([...value.allowedTypes]),
      validity: Object.freeze({ ...value.validity }) });
  }

  function geometryFromVertices(type, vertices) {
    if (!Object.hasOwn(MIN_VERTICES, type) || vertices.length < MIN_VERTICES[type]) {
      throw new Error("Type de géométrie ou nombre de sommets invalide.");
    }
    const coordinates = vertices.map(({ lng, lat }) => [Number(lng), Number(lat)]);
    if (type === "Point") return { type, coordinates: coordinates[0] };
    if (type === "LineString") return { type, coordinates };
    return { type, coordinates: [[...coordinates, coordinates[0]]] };
  }

  // Acquisition only: neither this transition nor its callbacks persist a resource.
  // A second click of a dblclick must not reach either a local vertex handler
  // or Leaflet.Editable's mouseup handler.
  const terminalGuards = new WeakMap();
  function beginAcquisition({ map, getType, getVertices, onVertex, finish,
    readDraft, restoreDraft, external = false, blockLayerClicks = !external }) {
    const previous = readDraft?.();
    let active = true;
    const container = map.getContainer?.();
    terminalGuards.get(map)?.();
    const zoom = map.doubleClickZoom;
    const zoomEnabled = zoom?.enabled();
    zoom?.disable();
    if(blockLayerClicks) map.editTools?.blockEvents();
    // A viewport refresh can add new interactive layers after Editable blocked the old ones.
    if (blockLayerClicks && !external) container?.classList?.add("geometry-drawing-surface");
    const minimum = () => MIN_VERTICES[getType()];
    function end() {
      if (!active) return;
      active = false;
      map.off("click", click);
      map.off("dblclick", doubleClick);
      container?.removeEventListener("mousedown", secondClick, true);
      container?.removeEventListener("mouseup", secondClick, true);
      container?.removeEventListener("click", secondClick, true);
      if(blockLayerClicks) map.editTools?.unblockEvents();
      if (blockLayerClicks && !external) container?.classList?.remove("geometry-drawing-surface");
      if (zoomEnabled) zoom.enable();
      // Native Editable can finish on the first mouseup over its end vertex.
      // Consume only the trailing dblclick; a fresh first mousedown removes it.
      if (container) {
        const clear = () => {
          container.removeEventListener("dblclick", trailingDoubleClick, true);
          container.removeEventListener("mousedown", freshClick, true);
          terminalGuards.delete(map);
        };
        const trailingDoubleClick = event => { event.preventDefault(); event.stopImmediatePropagation(); clear(); };
        const freshClick = event => { if (event.detail === 1) clear(); };
        container.addEventListener("dblclick", trailingDoubleClick, true);
        container.addEventListener("mousedown", freshClick, true);
        terminalGuards.set(map, clear);
      }
    }
    function complete() {
      if (!active || getVertices().length < minimum()) return false;
      finish();
      return true;
    }
    const touchGesture = event => event?.pointerType === "touch" || event?._simulated
      || event?.sourceCapabilities?.firesTouchEvents
      || container?.ownerDocument?.defaultView?.matchMedia("(pointer: coarse)").matches;
    function secondClick(event) {
      if (!touchGesture(event) && event.detail > 1) { event.preventDefault(); event.stopImmediatePropagation(); }
    }
    function doubleClick(event) {
      if(touchGesture(event.originalEvent)) {
        // Leaflet may emit only a simulated dblclick for the second tap.
        // It is a vertex, never a mandatory touch shortcut for finishing.
        if(!external) click({ ...event, originalEvent: null });
        return;
      }
      event.originalEvent?.preventDefault?.();
      complete();
    }
    function click(event) {
      if (!active || (!touchGesture(event.originalEvent) && event.originalEvent?.detail > 1)) return;
      const vertices = getVertices();
      const same = (a, b) => a && b && a.lat === b.lat && a.lng === b.lng;
      const nearStart = vertices.length >= 3 && map.latLngToContainerPoint
        && map.latLngToContainerPoint(vertices[0]).distanceTo(map.latLngToContainerPoint(event.latlng)) <= 10;
      if (getType() === "Polygon" && (same(vertices[0], event.latlng) || nearStart)) {
        complete(); return;
      }
      if (same(vertices.at(-1), event.latlng)) return;
      onVertex(event);
    }
    container?.addEventListener("mousedown", secondClick, true);
    container?.addEventListener("mouseup", secondClick, true);
    container?.addEventListener("click", secondClick, true);
    if (!external) map.on("click", click);
    map.on("dblclick", doubleClick);
    return { stop: end, finish: complete, cancel() { end(); restoreDraft?.(previous); } };
  }

  function syncDrawingControls(controls, { drawing, type, count = 0, geometry = null }) {
    controls.setDrawingActive?.(drawing);
    if(!drawing && geometry?.coordinates?.length) controls.resolveGeometryError?.(geometry, controls.ownerState);
    controls.draw.hidden = drawing;
    controls.draw.textContent = geometry ? "Redessiner" : "Dessiner";
    controls.confirm.textContent = "Terminer";
    controls.confirm.hidden = !drawing || type === "Point";
    controls.confirm.disabled = count < MIN_VERTICES[type];
    if (controls.cancel) controls.cancel.hidden = !drawing;
  }

  function create({ map, L, panel, pathStyle, controls, allowedGeometryTypes,
    contractResource = null, getMode = () => "edit",
    getOriginal, canStart, onDirty, onCommit, confirmPoint = false, setStatus, getGpsTracking, getOwnerState }) {
    if (!map || !L || !panel || !controls || !getOriginal || !canStart || !onDirty
        || !setStatus || !Array.isArray(allowedGeometryTypes) || (!allowedGeometryTypes.length && !contractResource)
        || allowedGeometryTypes.some(type => !Object.hasOwn(MIN_VERTICES, type))) {
      throw new Error("Configuration du brouillon géométrique incomplète.");
    }
    const { type: typeControl, status, draw, confirm } = controls;
    let selectedType = allowedGeometryTypes[0];
    let vertices = [];
    let draftLayer = null;
    let drawing = false;
    let changed = false;
    let disposed = false;
    let acquisition = null;
    let contract = null;

    const permitted = type => allowedGeometryTypes.includes(type);
    const canAcquire = () => !disposed && (!contractResource || Boolean(contract
      && (getMode() === "create" ? contract.create : contract.edit)
      && (!getOriginal() || (contract.replace
        && (contract.convert || typeControl.value === getOriginal().type))))) && permitted(typeControl.value);
    const minimum = () => MIN_VERTICES[selectedType];
    const draftGeometry = () => vertices.length >= minimum()
      ? geometryFromVertices(selectedType, vertices) : null;

    function updateStatus() {
      if (draftLayer?.dragging) draftLayer.dragging[canStart() ? "enable" : "disable"]();
      const geometry = changed ? draftGeometry() : getOriginal();
      const message = EntityFormView.geometryStatus({ geometry, drawing, count: vertices.length, minimum: minimum() });
      status.textContent = message;
      if (!drawing && geometry && contract && !permitted(geometry.type)) {
        status.textContent = `${geometry.type} existante hors contrat — conservée sans transformation ; correction requise pour la rendre valide.`;
      }
      if (!drawing && geometry && contract && Array.isArray(geometry.coordinates)
          && geometry.coordinates.length === 0) {
        status.textContent = `${geometry.type} vide, non dessinable — conservée sans transformation ; correction requise pour la rendre valide.`;
      }
      if (contractResource) {
        draw.disabled = !canAcquire() || !canStart();
        typeControl.disabled = !contract || !canStart();
      }
      syncDrawingControls({ ...controls, ownerState: getOwnerState?.() }, { drawing, type: selectedType, count: vertices.length, geometry });
      if (drawing) panel.updateGeometryDrawing(message,
        (selectedType !== "Point" || confirmPoint) && vertices.length >= minimum());
    }

    function stop() {
      if (drawing) {
        acquisition?.stop(); acquisition = null;
        panel.finishGeometryDrawing();
      }
      drawing = false;
      getGpsTracking()?.refresh();

      updateStatus();
    }

    function clearLayer() {
      if (draftLayer) map.removeLayer(draftLayer);
      draftLayer = null;
    }

    function redraw() {
      clearLayer();
      if (!vertices.length) return;
      if (selectedType === "Point") {
        const marker = L.marker(vertices[0], { draggable: true }).addTo(map);
        draftLayer = marker;
        marker.on("dragend", () => {
          if (disposed || draftLayer !== marker) return;
          vertices = [marker.getLatLng()];
          changed = true;
          onDirty();
          updateStatus();
        });
      } else if (selectedType === "Polygon" && vertices.length >= 3) {
        draftLayer = L.polygon(vertices, pathStyle).addTo(map);
      } else {
        draftLayer = L.polyline(vertices, pathStyle).addTo(map);
      }
    }

    // Les formulaires à plusieurs méthodes gardent la géométrie validée dans
    // leur champ commun. Le moteur ne conserve alors que le dessin en cours.
    function completeDrawing() {
      const result = draftGeometry();
      changed = true;
      if (!onCommit) onDirty();
      stop();
      if (onCommit) {
        clearLayer();
        vertices = [];
        changed = false;
        onCommit(result);
        updateStatus();
      }
    }

    function captureVertex(event) {
      if (selectedType === "Point") vertices = [event.latlng];
      else vertices.push(event.latlng);
      redraw();
      if (selectedType === "Point" && !confirmPoint) completeDrawing();
      else onDirty();
      updateStatus();
    }

    function start() {
      if (disposed || !canStart() || !canAcquire()) return;
      if (!permitted(typeControl.value)) {
        typeControl.value = selectedType;
        setStatus("Ce type de géométrie n'est pas autorisé.", true);
        return;
      }
      selectedType = typeControl.value;
      stop();
      const previous = { vertices: vertices.slice(), changed, selectedType };
      clearLayer();
      vertices = [];
      changed = false;
      drawing = true;
      getGpsTracking()?.refresh();
      acquisition = beginAcquisition({ map, getType: () => selectedType, getVertices: () => vertices,
        onVertex: captureVertex, finish: confirmDraft, readDraft: () => previous,
        restoreDraft(before) {
          vertices = before.vertices; changed = before.changed; selectedType = before.selectedType;
          drawing = false; redraw(); panel.finishGeometryDrawing(); getGpsTracking()?.refresh(); onDirty(); updateStatus();
        } });
      panel.beginGeometryDrawing({
        instruction: "Dessinez sur la carte.",
        cancel: cancelDrawing, finish: confirmDraft, returnFocusTarget: draw,
      });

      updateStatus();
    }

    function confirmDraft() {
      if (!drawing) return;
      if (vertices.length < minimum()) {
        setStatus(`Ce dessin exige ${minimum()} sommet(s) minimum.`, true);
        return;
      }
      completeDrawing();
    }

    function reset() {
      getGpsTracking()?.cancel();
      stop();
      clearLayer();
      vertices = [];
      changed = false;
      updateStatus();
    }

    function chooseOriginalType() {
      const originalType = getOriginal()?.type;
      const type = onCommit ? originalType?.replace(/^Multi/, "") : originalType;
      selectedType = permitted(type) ? type : allowedGeometryTypes[0];
      typeControl.value = selectedType;
    }

    function changeType() {
      const requested = typeControl.value;
      if (contract && getOriginal() && !contract.convert && requested !== getOriginal().type) {
        typeControl.value = selectedType;
        setStatus("La conversion de la géométrie est interdite.", true);
        return false;
      }
      if (!permitted(requested)) {
        typeControl.value = selectedType;
        setStatus("Ce type de géométrie n'est pas autorisé.", true);
        return false;
      }
      if (drawing || changed) reset();
      selectedType = requested;
      typeControl.value = requested;
      updateStatus();
      getGpsTracking()?.refresh();
      return true;
    }

    function renderOriginal() {
      chooseOriginalType();
      updateStatus();
      getGpsTracking()?.refresh();
    }

    function acceptGeometry(geometry) {
      if (!canAcquire() || !canStart()) return false;
      if (contract && getOriginal() && !contract.convert && geometry?.type !== getOriginal().type) {
        setStatus("La conversion de la géométrie est interdite.", true);
        return false;
      }
      if (!permitted(geometry?.type)) {
        setStatus("Ce type de géométrie n'est pas autorisé.", true);
        return false;
      }
      const coordinates = geometry.type === "Point" ? [geometry.coordinates]
        : geometry.type === "Polygon" ? geometry.coordinates[0].slice(0, -1)
          : geometry.coordinates;
      if (!Array.isArray(coordinates) || coordinates.length < MIN_VERTICES[geometry.type]) {
        setStatus("Le tracé ne contient pas assez de sommets.", true);
        return false;
      }
      stop();
      selectedType = geometry.type;
      typeControl.value = selectedType;
      vertices = coordinates.map(([lng, lat]) => ({ lng, lat }));
      redraw();
      changed = true;
      onDirty();
      updateStatus();
      return true;
    }

    function dispose() {
      if (disposed) return;
      reset();
      disposed = true;
      controls.cancel?.removeEventListener("click", cancelDrawing);
    }

    function setContract(value) {
      const next = readContract(value, contractResource);
      if (drawing || changed) throw new Error("Terminez ou annulez le brouillon avant de changer le contrat géométrique.");
      contract = next;
      allowedGeometryTypes = next.allowedTypes;
      if (controls.setTypes) controls.setTypes(allowedGeometryTypes);
      else if (typeControl.ownerDocument) {
        typeControl.replaceChildren(...allowedGeometryTypes.map(type => {
          const option = typeControl.ownerDocument.createElement("option");
          option.value = type;
          option.textContent = type;
          return option;
        }));
      }
      controls.setRequirement?.(next.required, next.allowMissingWhenInvalid);
      if (controls.contractStatus) controls.contractStatus.textContent = next.status === "compatibility"
        ? "Configuration actuelle conservée ; contrat géométrique à qualifier."
        : "";
      renderOriginal();
      return next;
    }

    function clearContract() {
      if (!contractResource) return;
      contract = null;
      allowedGeometryTypes = [];
      if (controls.setTypes) controls.setTypes([]);
      else typeControl.replaceChildren?.();
      typeControl.value = "";
      if (controls.contractStatus) controls.contractStatus.textContent = "Chargement du contrat géométrique…";
      updateStatus();
    }

    function validate({ mode = getMode(), valid = true, label = "cet objet" } = {}) {
      if (!contract) throw new Error("Le contrat géométrique n'est pas chargé.");
      if (drawing) throw new Error("Confirmez ou annulez le dessin en cours.");
      const original = getOriginal();
      const geometry = changed ? draftGeometry() : original;
      if ((mode === "create" && !contract.create) || (mode !== "create" && changed && !contract.edit)) {
        throw new Error("La saisie géométrique n'est pas disponible.");
      }
      if (changed && original && !contract.replace) throw new Error("Le remplacement de la géométrie est interdit.");
      if (changed && original && geometry?.type !== original.type && !contract.convert) {
        throw new Error("La conversion de la géométrie est interdite.");
      }
      // Omettre geometry sur un PUT conserve exactement l'état serveur, même
      // historique. Une nouvelle forme interdite n'emprunte jamais cette voie.
      if (mode === "edit" && !changed && valid === false && contract.validity.preserveExisting) return geometry;
      if (!geometry && contract.required && !(valid === false && contract.allowMissingWhenInvalid === true)) throw Object.assign(new Error(`La géométrie de ${label} est obligatoire.`), { geometryCause: "required" });
      if (geometry && !permitted(geometry.type)) {
        throw new Error(`La géométrie de ${label} doit être de type ${allowedGeometryTypes.join(" ou ")}.`);
      }
      if (geometry && Array.isArray(geometry.coordinates) && geometry.coordinates.length === 0) {
        throw new Error(`La géométrie de ${label} est vide.`);
      }
      return geometry;
    }

    function cancelDrawing() {
      if (!canStart()) return;
      acquisition?.cancel(); acquisition = null;
      updateStatus();
    }
    controls.cancel?.addEventListener("click", cancelDrawing);
    typeControl.value = selectedType;
    updateStatus();
    return { start, stop, confirm: confirmDraft, reset, changeType,
      renderOriginal, acceptGeometry, dispose, updateStatus, draftGeometry,
      capture() { return { type: selectedType, vertices: vertices.map(({lat,lng})=>({lat,lng})), changed, drawing }; },
      restore(snapshot) {
        if (!snapshot || !permitted(snapshot.type) || !canStart()) return;
        selectedType=snapshot.type;typeControl.value=selectedType;
        if(snapshot.drawing)start();
        vertices=snapshot.vertices.map(({lat,lng})=>({lat,lng}));changed=snapshot.changed;
        redraw();updateStatus();
        if(snapshot.drawing) setStatus("Dessin repris. Vérifiez les sommets avant enregistrement.");
      },
      setContract, clearContract, validate, canAcquire, contractVersion: () => contract?.contractVersion,
      isDrawing: () => drawing, isChanged: () => changed };
  }

  return { summarizeCoordinates, mountReadDetail, businessCRS, sameGeometry, projectedCRS: PROJECTED, renderRead, create, beginAcquisition, syncDrawingControls, geometryFromVertices, readContract, bindCoordinates, coordinateLabels,
    readCoordinatePair, geometryFromCoordinates, geometryFromVertexText,
    supportedTypes: Object.freeze(Object.keys(MIN_VERTICES)) };
});
