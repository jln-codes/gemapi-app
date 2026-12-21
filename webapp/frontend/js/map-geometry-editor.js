// Adaptation des interactions Carte de Digues (map.js, ebd35689).
// Le formulaire GEMAPI reste propriétaire de l'enregistrement et de la suspension.
(() => {
  "use strict";
  const owners = new WeakMap();
  function create({ map, panel, view, field, types, key, srid, request, button, original, available, canErase = available, changed }) {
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
      appendPart = false,
      appendButton,
      layer,
      preview,
      gps,
      disposed = false;
    const effective = () => (value === undefined ? original() : value);
    const entry = controls.coordinateEntry;
    let metricPreview, sourceProof, erase, originNotice;
    const idle = () => !disposed && !owners.has(map) && !entry?.hasDraft?.();
    const mayStart = () => available() && idle();
    const mayErase = () => canErase() && idle();
    function refresh() {
      if (disposed) return;
      position.hidden = !PwaGeolocation.isStandalone() || controls.type.value !== "Point";
      controls.methods.classList.toggle("has-own-drawing",Boolean(effective()));
      adjust.hidden = !effective() || effective()?.type === "GeometryCollection" || !available();
      if (appendButton) {
        const type = controls.type.value;
        appendButton.hidden = !available() || effective()?.type.replace(/^Multi/, "") !== type ||
          !field.types.includes("Multi" + type);
      }
      adjust.textContent = effective()?.type === "Point" ? "Déplacer" : "Ajuster les sommets";
      adjust.disabled = !mayStart();
      if (appendButton) appendButton.disabled = !mayStart();
      if (erase) {
        erase.hidden = !effective();
        erase.disabled = !mayErase();
      }
      controls.draw.disabled = !mayStart();
      if (originNotice) originNotice.textContent = effective()
        ? "Géométrie propre, indépendante du rattachement."
        : "Sans dessin propre, localisation héritée du rattachement.";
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
    function commit(shape, proof) {
      value = shape;
      sourceProof = shape ? proof || sourceProof : undefined;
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
    const ownGeometryActions = document.createElement("div");
    ownGeometryActions.className = "entity-form__geometry-actions";
    controls.block.append(ownGeometryActions);
    const adjust = button("Ajuster les sommets", () => editShape("adjust", effective(), adjust));
    adjust.classList.add("entity-form__button");
    controls.draw.after(adjust);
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
      onCommit: shape => {
        if (!appendPart) return commit(shape);
        appendPart = false;
        const previous = effective();
        const coords = previous.type.startsWith("Multi") ? previous.coordinates : [previous.coordinates];
        return commit({type: "Multi" + shape.type, coordinates: [...coords, shape.coordinates]});
      },
      confirmPoint: key === "desordres",
      panel: {
        beginGeometryDrawing({ instruction, cancel: onCancel, finish: onFinish, returnFocusTarget }) {
          begin("draw", appendPart ? appendButton : returnFocusTarget, instruction, () => {
            appendPart = false;
            onCancel();
          });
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
      appendPart = false;
      draw.start();
      changed();
    };
    if (field.types.some(type => type.startsWith("Multi"))) {
      appendButton = button("Ajouter une partie", () => {
        if (!mayStart() || appendButton.hidden) return;
        appendPart = true;
        draw.start();
        changed();
      });
      appendButton.classList.add("entity-form__button");
      adjust.after(appendButton);
    }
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
    if (!field.required) {
      erase = button("Effacer la géométrie propre", () => {
        if (effective() && mayErase() && confirm("Effacer la géométrie propre de cet objet ?")) commit(null);
      });
      ownGeometryActions.append(erase);
      if (["desordres","observations"].includes(key)) {
        originNotice = document.createElement("p");
        originNotice.className = "entity-form__help";
        controls.block.append(originNotice);
      }
    }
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
      EntityGeometryDraft.bindCoordinates({
        view, getCRS:() => crs, loadCRS:async () => crs, project:window.proj4,
        getGeometry:effective, request,
        previewGeometry:shape => {
          metricPreview?.remove();
          metricPreview = shape && L.geoJSON(shape, {interactive:false, style:{dashArray:"5 5"},
            pointToLayer:(_, latlng) => L.circleMarker(latlng, {interactive:false})}).addTo(map);
        },
        canApply:() => {
          const shape = effective();
          return !disposed && available() && !owners.has(map) && !shape?.type.startsWith("Multi") &&
            !(shape?.type === "Polygon" && shape.coordinates.length > 1);
        },
        applyGeometry:commit,
      });
      entry.sync({writable:true,busy:false});
      view.form.addEventListener("change", refresh);
      view.form.addEventListener("input", refresh);
    }
    draw.renderOriginal();
    refresh();
    function capture() {
      let interaction;
      if (["point", "adjust"].includes(active?.kind))
        interaction = { kind: active.kind, shape: layer.toGeoJSON(false).features[0].geometry };
      if (active?.kind === "drag") interaction = { kind: "adjust", shape: preview.toGeoJSON(false).geometry };
      return { editedGeometry: value, sourceProof, appendPart, numeric:entry?.capture(), geometry: draw.capture(), gps: gps.getState(), interaction };
    }
    function restore(held) {
      value = held.editedGeometry;
      sourceProof = held.sourceProof;
      appendPart = Boolean(held.appendPart);
      const snapshot = held.geometry;
      if (value === undefined && snapshot?.changed && !snapshot.drawing)
        value = EntityGeometryDraft.geometryFromVertices(snapshot.type, snapshot.vertices);
      showValue();
      if (snapshot) draw.restore(snapshot.drawing ? snapshot : { ...snapshot, vertices: [], changed: false });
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
      if (active?.kind === "adjust" || active?.kind === "point") active.abort();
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
      hasGeometry: () => Boolean(effective()),
      clear: () => { if (!active && !disposed) commit(null); },
      copy: (shape,proof) => { if (!active && !disposed && available()) commit(structuredClone(shape),proof); },
      sourceProof: () => sourceProof,
      refresh,
      changes(multi) {
        const result = {};
        const shape = effective();
        if (value !== undefined) {
          const proposed = value && multi && !value.type.startsWith("Multi")
            ? {type:"Multi" + value.type, coordinates:[value.coordinates]} : value;
          if (!EntityGeometryDraft.sameGeometry(proposed, original())) result[field.name] = proposed;
        } else if (multi && shape && !shape.type.startsWith("Multi")) {
          throw new Error("Cette famille exige une géométrie multiple. Confirmez son remplacement sur la carte.");
        }
        return result;
      },
      saved() {
        value = undefined;
        sourceProof = undefined;
        showValue();
      },
    };
  }
  window.MapGeometryEditor = { create, busy: (map) => owners.has(map) };
})();
