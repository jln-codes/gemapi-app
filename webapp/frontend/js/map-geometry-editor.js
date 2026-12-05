// Adaptation des interactions Carte de Digues (map.js, ebd35689).
// Le formulaire GEMAPI reste propriétaire de l'enregistrement et de la suspension.
(() => {
  "use strict";
  const owners = new WeakMap();
  function create({ map, panel, view, field, types, key, srid, request, button, original, originalAxis, available, changed }) {
    const controls = view.geometry;
    const main = document.querySelector("main");
    const bar = document.querySelector("#editor-map-interaction");
    const finish = bar.querySelector("#finish-editor-map-interaction");
    const cancel = bar.querySelector("#cancel-editor-map-interaction");
    const notice = bar.querySelector("p");
    const candidatePanel = document.querySelector("#gps-position-candidate");
    const gpsControl = (name) => candidatePanel.querySelector("#gps-candidate-" + name);
    const style = { color: "#c34427", weight: 4 };
    let active = null,
      locks = [],
      value,
      axis,
      layer,
      preview,
      gps,
      disposed = false;
    const effective = () => (value === undefined ? original() : value);
    const entry = controls.coordinateEntry;
    let metricPreview;
    const mayStart = () => !disposed && available() && !owners.has(map) && !entry?.hasDraft?.();
    function refresh() {
      if (disposed) return;
      position.hidden = !PwaGeolocation.isStandalone() || controls.type.value !== "Point";
      adjust.hidden = !effective();
      gps?.refresh();
      entry?.refresh?.();
    }
    function begin(kind, trigger, instruction, abort, accept) {
      if (!mayStart()) return false;
      active = { kind, trigger, abort };
      owners.set(map, active);
      const competing = new Set([
        panel,
        ...document.querySelectorAll(
          ".app-header, #editor-panel, .navigation-panel, .map-bottom-controls, .navigation-tabs",
        ),
      ]);
      locks = [...competing].map((el) => [el, el.inert]);
      for (const [el] of locks) el.inert = true;
      if (kind !== "drag") preview?.remove();
      main.classList.add("editor-map-mode");
      panel.classList.add("map-acquisition-owner");
      bar.hidden = !instruction;
      notice.textContent = instruction || "";
      finish.hidden = !accept;
      finish.onclick = accept || null;
      cancel.onclick = abort;
      map.invalidateSize();
      if (instruction) (accept ? finish : cancel).focus({ preventScroll: true });
      refresh();
      return true;
    }
    function end(restoreFocus = true) {
      if (!active) return;
      const { trigger } = active;
      owners.delete(map);
      active = null;
      for (const [el, inert] of locks) el.inert = inert;
      locks = [];
      main.classList.remove("editor-map-mode");
      panel.classList.remove("map-acquisition-owner");
      bar.hidden = true;
      finish.onclick = cancel.onclick = null;
      layer?.remove();
      layer = null;
      if (!disposed) preview?.addTo(map);
      map.invalidateSize();
      refresh();
      if (restoreFocus && !disposed)
        queueMicrotask(() => {
          if (!owners.has(map) && trigger?.isConnected) trigger.focus({ preventScroll: true });
        });
    }
    function showValue() {
      preview?.remove();
      if (value?.type === "Point") {
        // Comme le marqueur de EntityGeometryDraft, le Point validé peut aussi
        // être déplacé directement quand la carte et le formulaire sont visibles.
        const [lng, lat] = value.coordinates;
        const marker = L.marker([lat, lng], { draggable: true });
        marker.on("dragstart", () => begin("drag", adjust, null));
        marker.on("dragend", () => {
          if (active?.kind !== "drag") {
            marker.setLatLng([lat, lng]);
            return;
          }
          const shape = marker.toGeoJSON(false).geometry;
          end();
          commit(shape);
        });
        preview = marker;
      } else preview = value ? L.geoJSON(value, { style, interactive: false }) : null;
      if (!active) preview?.addTo(map);
      draw.updateStatus();
      refresh();
    }
    function commit(shape) {
      value = shape;
      showValue();
      changed();
      return true;
    }
    const position = button("Utiliser ma position", () => {
      if (controls.type.value !== "Point" || !PwaGeolocation.isStandalone()) return;
      if (begin("candidate", position, null, () => candidate.cancel())) candidate.start("point");
    });
    position.classList.add("geometry-method-button");
    controls.methods.append(position);
    const adjust = button("Ajuster les sommets existants", () => editShape("adjust", effective(), adjust));
    view.extensions.append(adjust);
    const draw = EntityGeometryDraft.create({
      map,
      L,
      controls,
      allowedGeometryTypes: types,
      pathStyle: style,
      getOriginal: effective,
      getGpsTracking: () => gps,
      setStatus: view.setStatus,
      canStart: () => mayStart() || active?.kind === "draw",
      onDirty: changed,
      onCommit: commit,
      confirmPoint: key === "desordres",
      panel: {
        beginGeometryDrawing({ instruction, cancel: onCancel, finish: onFinish, returnFocusTarget }) {
          begin("draw", returnFocusTarget, instruction, onCancel);
          finish.onclick = onFinish;
        },
        updateGeometryDrawing(text, ready) {
          notice.textContent = text;
          finish.hidden = !ready;
        },
        finishGeometryDrawing() {
          if (active?.kind === "draw") end();
        },
      },
    });
    controls.draw.onclick = () => {
      if (!mayStart() || (effective() && !confirm("Remplacer la géométrie complète par un nouveau dessin ?")))
        return;
      draw.start();
      changed();
    };
    controls.confirm.onclick = () => {
      if (active?.kind === "draw") draw.confirm();
    };
    controls.type.onchange = () => {
      if (active?.kind === "candidate") candidate.cancel();
      if (!mayStart()) {
        controls.type.value = draw.capture().type;
        return;
      }
      draw.changeType();
      refresh();
      changed();
    };
    function visitParts(group, visit) {
      group.eachLayer((part) => (part.eachLayer ? visitParts(part, visit) : visit(part)));
    }
    function editShape(kind, shape, trigger) {
      if (!shape || !mayStart()) return;
      const done = (keep) => {
        if (active?.kind !== kind) return;
        const result = layer.toGeoJSON(false).features[0].geometry;
        visitParts(layer, (part) => part.disableEdit?.());
        end();
        if (keep) {
          commit(result);
          if (kind === "point") view.setStatus("Position GPS reportée dans le brouillon.");
        } else changed();
      };
      begin(
        kind,
        trigger,
        "Ajustez les sommets puis validez.",
        () => done(false),
        () => done(true),
      );
      layer = L.geoJSON(shape, { style, pointToLayer: (_f, ll) => L.marker(ll) }).addTo(map);
      visitParts(layer, (part) => part.enableEdit?.(map));
      if (layer.getBounds().isValid()) map.fitBounds(layer.getBounds(), { maxZoom: 19, animate: false });
      changed();
    }
    function editingChanged() {
      if (["adjust", "point"].includes(active?.kind)) changed();
    }
    map.on("editable:editing dragend", editingChanged);
    if (!field.required)
      view.extensions.append(
        button("Effacer la géométrie propre", () => {
          if (mayStart() && confirm("Effacer la géométrie propre de cet objet ?")) commit(null);
        }),
      );
    function drawAxis(trigger, vertices = []) {
      if (!mayStart()) return;
      let acquisition;
      function update() {
        layer?.remove();
        layer = vertices.length ? L.polyline(vertices, style).addTo(map) : null;
        finish.hidden = vertices.length < 2;
        notice.textContent = vertices.length
          ? vertices.length + " sommets de l’axe"
          : "Dessinez l’axe, distinct de la géométrie physique.";
      }
      const done = (keep) => {
        if (keep) axis = EntityGeometryDraft.geometryFromVertices("LineString", vertices);
        acquisition.stop();
        end();
        changed();
      };
      begin("axis", trigger, "Dessinez l’axe.", () => done(false));
      finish.onclick = () => acquisition.finish();
      active.vertices = vertices;
      acquisition = EntityGeometryDraft.beginAcquisition({
        map,
        getType: () => "LineString",
        getVertices: () => vertices,
        onVertex: (e) => {
          vertices.push(e.latlng);
          update();
          changed();
        },
        finish: () => done(true),
      });
      update();
      changed();
    }
    const axisButton = button("Dessiner l’axe de repérage", () => drawAxis(axisButton));
    if (key === "troncons") view.extensions.append(axisButton);

    const messages = {
      PERMISSION_DENIED: "Accès à la position refusé. Autorisez-le puis réessayez.",
      POSITION_UNAVAILABLE: "Position indisponible. Réessayez lorsque le signal revient.",
      TIMEOUT: "L’acquisition a expiré. Réessayez.",
      INVALID_POSITION: "La position reçue est invalide. Réessayez.",
      LOW_ACCURACY: "Précision insuffisante pour le seuil réglé. Réessayez.",
      STALE_POSITION: "La position reçue est trop ancienne. Réessayez.",
    };
    function clearCandidate() {
      candidatePanel.hidden = true;
      for (const name of ["accept", "retry", "cancel"]) gpsControl(name).onclick = null;
      for (const name of ["status", "longitude", "latitude", "accuracy"]) gpsControl(name).textContent = "";
    }
    const candidate = PwaPositionCandidate.createController({
      geolocation: PwaGeolocation,
      settings: PwaMapSettings,
      onChange(state) {
        if (active?.kind !== "candidate") return;
        const { phase, candidate: fix, error } = state;
        candidatePanel.hidden = phase === "idle";
        layer?.remove();
        layer = null;
        if (phase === "idle") {
          clearCandidate();
          end();
          return;
        }
        gpsControl("status").textContent = error
          ? messages[error.code] || error.message
          : phase === "ready"
            ? "Position proposée sur la carte. Acceptez-la pour placer le Point."
            : "Acquisition de la position…";
        if (error && fix) gpsControl("status").textContent += " Position précédente conservée sur la carte.";
        gpsControl("details").hidden = !fix;
        gpsControl("accept").hidden = !fix;
        gpsControl("accept").disabled = gpsControl("retry").disabled = phase === "acquiring";
        gpsControl("accept").onclick = () => candidate.accept();
        gpsControl("cancel").onclick = () => candidate.cancel();
        gpsControl("retry").onclick = () => candidate.retry();
        if (fix) {
          for (const name of ["longitude", "latitude", "accuracy"])
            gpsControl(name).textContent = String(fix[name]);
          const ll = [fix.latitude, fix.longitude];
          layer = L.layerGroup().addTo(map);
          const circle = L.circle(ll, {
            pane: LeafletLayerOrder.PANES.MAP_CANDIDATE.name,
            radius: fix.accuracy,
            color: "#274f43",
            fillOpacity: 0.16,
            interactive: false,
          }).addTo(layer);
          L.marker(ll, {
            pane: LeafletLayerOrder.PANES.MAP_CANDIDATE.name,
            interactive: false,
            keyboard: false,
            icon: L.divIcon({ className: "map-candidate-marker", iconSize: [24, 24] }),
          }).addTo(layer);
          if (phase === "ready") map.fitBounds(circle.getBounds(), { maxZoom: 19, animate: false });
        }
        (phase === "ready" ? gpsControl("accept") : error ? gpsControl("retry") : candidatePanel).focus();
      },
      onAccept(_target, fix, isCurrent) {
        if (!isCurrent() || !available() || active?.kind !== "candidate" || controls.type.value !== "Point")
          return;
        clearCandidate();
        end(false);
        editShape("point", { type: "Point", coordinates: [fix.longitude, fix.latitude] }, position);
      },
    });
    gps = PwaGeometryTracking.createWidget({
      root: window,
      map,
      L,
      container: controls.methods,
      geometryType: () => controls.type.value,
      ownerId: key,
      formManaged: true,
      getOriginal: effective,
      canStart: () => available() && !disposed && (mayStart() || active?.kind === "tracking"),
      onConfirm: (shape) => active?.kind === "tracking" && commit(shape),
      onState(state) {
        if (disposed) return;
        if (state.phase !== "idle" && !active) begin("tracking", gps.startButton, null, () => gps.cancel());
        if (state.phase === "idle" && active?.kind === "tracking") end();
        changed();
      },
    });
    if (entry) {
      const crs = EntityGeometryDraft.businessCRS(srid);
      const site = view.controls.get("site_terrestre_id");
      EntityGeometryDraft.bindCoordinates({
        view, getCRS:() => crs, loadCRS:async () => crs, project:window.proj4,
        getGeometry:effective, showReading:false, request,
        previewGeometry:shape => {
          metricPreview?.remove();
          metricPreview = shape && L.geoJSON(shape, {interactive:false, style:{dashArray:"5 5"},
            pointToLayer:(_, latlng) => L.circleMarker(latlng, {interactive:false})}).addTo(map);
        },
        canApply:() => {
          const shape = effective();
          return !disposed && available() && !owners.has(map) && !shape?.type.startsWith("Multi") &&
            !(shape?.type === "Polygon" && shape.coordinates.length > 1) &&
            !(key === "prestations" && site?.value);
        },
        applyGeometry:commit,
      });
      entry.sync({writable:true,busy:false});
      view.form.addEventListener("change", () => entry.refresh());
    }
    draw.renderOriginal();
    refresh();
    function capture() {
      let interaction;
      if (active?.kind === "axis")
        interaction = { kind: "axis", vertices: active.vertices.map(({ lat, lng }) => ({ lat, lng })) };
      if (["point", "adjust"].includes(active?.kind))
        interaction = { kind: active.kind, shape: layer.toGeoJSON(false).features[0].geometry };
      if (active?.kind === "drag") interaction = { kind: "adjust", shape: preview.toGeoJSON(false).geometry };
      return { editedGeometry: value, numeric:entry?.capture(), axis, geometry: draw.capture(), gps: gps.getState(), interaction };
    }
    function restore(held) {
      value = held.editedGeometry;
      axis = held.axis;
      const snapshot = held.geometry;
      if (value === undefined && snapshot?.changed && !snapshot.drawing)
        value = EntityGeometryDraft.geometryFromVertices(snapshot.type, snapshot.vertices);
      showValue();
      if (snapshot) draw.restore(snapshot.drawing ? snapshot : { ...snapshot, vertices: [], changed: false });
      if (held.interaction?.kind === "axis") drawAxis(axisButton, held.interaction.vertices);
      if (["point", "adjust"].includes(held.interaction?.kind))
        editShape(
          held.interaction.kind,
          held.interaction.shape,
          held.interaction.kind === "point" ? position : adjust,
        );
      entry?.restore(held.numeric);
      if (!active) gps.restoreSuspended(held.gps);
      refresh();
    }
    const displayMode = window.matchMedia("(display-mode: standalone)");
    function updateMode() {
      if (!PwaGeolocation.isStandalone() && active?.kind === "candidate") candidate.cancel();
      refresh();
    }
    function leavePage() {
      if (active?.kind === "candidate") candidate.cancel();
    }
    displayMode.addEventListener("change", updateMode);
    window.addEventListener("pagehide", leavePage);
    function dispose() {
      displayMode.removeEventListener("change", updateMode);
      window.removeEventListener("pagehide", leavePage);
      disposed = true;
      metricPreview?.remove();
      map.off("editable:editing dragend", editingChanged);
      if (active?.kind === "candidate") candidate.cancel();
      if (active?.kind === "axis" || active?.kind === "adjust" || active?.kind === "point") active.abort();
      gps.destroy();
      draw.dispose();
      end(false);
      preview?.remove();
    }
    return {
      capture,
      restore,
      dispose,
      active: () => !!active,
      changes(multi) {
        const result = {};
        const shape = effective();
        const selected = name => view.controls.get(name)?.value;
        const requiredTrunk = key === "troncons" && selected("valid") === "true" &&
          ["RISBERME","FRANC_BORD"].includes(selected("type_troncon_id"));
        if (requiredTrunk && !["LineString","Polygon"].includes(shape?.type))
          throw new Error("Un tronçon valide de ce type exige une ligne ou un polygone.");
        if (key === "prestations" && !shape &&
            ["site_terrestre_id","digue_id","troncon_id","cours_eau_id","ah_section_id"].some(selected))
          throw new Error("Ce rattachement de prestation exige une géométrie propre.");
        if (value !== undefined) {
          const proposed = value && multi && !value.type.startsWith("Multi")
            ? {type:"Multi" + value.type, coordinates:[value.coordinates]} : value;
          if (!EntityGeometryDraft.sameGeometry(proposed, original())) result[field.name] = proposed;
        } else if (multi && shape && !shape.type.startsWith("Multi")) {
          throw new Error("Ce rattachement exige une géométrie multiple. Confirmez son remplacement sur la carte.");
        }
        if (axis && !EntityGeometryDraft.sameGeometry(axis, originalAxis())) result.geometry_reperage = axis;
        return result;
      },
      saved() {
        value = axis = undefined;
        showValue();
      },
    };
  }
  window.MapGeometryEditor = { create, busy: (map) => owners.has(map) };
})();
