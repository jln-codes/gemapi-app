// Adaptation des interactions Carte de Digues (map.js, ebd35689).
// Le formulaire GEMAPI reste propriétaire de l'enregistrement et de la suspension.
(() => {
  "use strict";
  const owners = new WeakMap();
  // Un seul propriétaire de la carte, pour les dessins et les acquisitions métriques.
  function acquire(map, panel, trigger, instruction, abort, accept) {
    if (owners.has(map)) return null;
    const main = document.querySelector("main");
    const bar = document.querySelector("#editor-map-interaction");
    const finish = bar.querySelector("#finish-editor-map-interaction");
    const cancel = bar.querySelector("#cancel-editor-map-interaction");
    const notice = bar.querySelector("p");
    const competing = new Set([panel, ...document.querySelectorAll(
      ".app-header, #editor-panel, .navigation-panel, .map-bottom-controls, .navigation-tabs")]);
    const locks = [...competing].map(el => [el, el.inert]);
    for (const [el] of locks) el.inert = true;
    main.classList.add("editor-map-mode");
    panel.classList.add("map-acquisition-owner");
    bar.hidden = !instruction;
    notice.textContent = instruction || "";
    finish.textContent = "Terminer";
    finish.hidden = !accept;
    finish.onclick = accept || null;
    cancel.onclick = abort;
    const lease = {finish, notice, release(restoreFocus = true) {
      if (owners.get(map) !== lease) return;
      owners.delete(map);
      for (const [el, inert] of locks) el.inert = inert;
      main.classList.remove("editor-map-mode");
      panel.classList.remove("map-acquisition-owner");
      bar.hidden = true;
      finish.onclick = cancel.onclick = null;
      finish.disabled = false;
      map.invalidateSize();
      if (restoreFocus) queueMicrotask(() => {
        if (!owners.has(map) && trigger?.isConnected) trigger.focus({preventScroll:true});
      });
    }};
    owners.set(map, lease);
    map.invalidateSize();
    if (instruction) (accept ? finish : cancel).focus({preventScroll:true});
    return lease;
  }

  function create({ map, panel, view, field, types, key, srid, request, button, original, available, canErase = available, changed }) {
    const controls = view.geometry;
    const bar = document.querySelector("#editor-map-interaction");
    const finish = bar.querySelector("#finish-editor-map-interaction");
    const notice = bar.querySelector("p");
    const candidatePanel = document.querySelector("#gps-position-candidate");
    const gpsControl = (name) => candidatePanel.querySelector("#gps-candidate-" + name);
    const style = { color: "#c34427", weight: 4 };
    let active = null,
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
      const lease = acquire(map, panel, trigger, instruction, abort, accept);
      if (!lease) return false;
      active = {kind, abort, lease};
      if (kind !== "drag") preview?.remove();
      refresh();
      return true;
    }
    function end(restoreFocus = true) {
      if (!active) return;
      const {lease} = active;
      active = null;
      layer?.remove();
      layer = null;
      if (!disposed) preview?.addTo(map);
      lease.release(restoreFocus && !disposed);
      refresh();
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
      const rootExtent = ["systemes","ah"].includes(key);
      erase = button(rootExtent ? "Effacer l’emprise déclarée" : "Effacer la géométrie propre", () => {
        if (effective() && mayErase() && confirm(rootExtent ? "Effacer l’emprise déclarée de cet objet ?" : "Effacer la géométrie propre de cet objet ?")) commit(null);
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
  function selectBoundary({map, panel, trigger, axis, srid, identifier, onAccept, onClose}) {
    const trace = FieldMap.axis({state:axis},srid);
    const rows = axis.decoupage.troncons;
    const length = axis.longueur_m ?? trace.longueur;
    if (!Number.isFinite(length) || length <= 0) throw new Error("Axe de digue inexploitable.");
    const first = !rows.length || rows[0].id === identifier;
    const source = axis.champs.geom;
    const container = map.getContainer();
    const instruction = "Cliquez ou touchez l’axe de la digue pour choisir la borne de début.";
    const pane = LeafletLayerOrder.PANES.MAP_CANDIDATE.name;
    const options = {pane, interactive:false};
    const layer = L.layerGroup();
    const preview = L.layerGroup();
    const snap = L.circleMarker([0,0],{...options,radius:8,color:"#fff",weight:3,fillColor:"#153e52",fillOpacity:1});
    let candidate = null, closed = false;
    const lease = acquire(map,panel,trigger,instruction,() => close(),() => {
      if (!candidate) return;
      const metres = candidate.metres;
      close();
      onAccept(metres);
    });
    if (!lease) return null;
    lease.finish.textContent = "Reporter la borne";
    lease.finish.disabled = true;
    const ll = coordinates => L.latLng(coordinates[1],coordinates[0]);
    try {
      container.classList.add("geometry-drawing-surface");
      layer.addTo(map);
      const background = L.geoJSON(source,{...options,style:{color:"#fff",weight:9}}).addTo(layer);
      L.geoJSON(source,{...options,style:{color:"#153e52",weight:5}}).addTo(layer);
      preview.addTo(layer);
      for (const [coordinates,label] of [[source.coordinates[0],"Origine · 0 m"],
        [source.coordinates.at(-1),"Fin · "+EntityFormView.readMeasure("longueur_m",length)]]) {
        L.circleMarker(ll(coordinates),{...options,radius:5,color:"#fff",weight:2,fillColor:"#153e52",fillOpacity:1})
          .bindTooltip(label,{permanent:true,direction:"top",offset:[0,-6]}).addTo(layer);
      }
      map.fitBounds(background.getBounds(),{padding:[35,35],maxZoom:19,animate:false});
    } catch (error) {
      close(false);
      throw error;
    }
    function projected(event) {
      const point = [event.latlng.lng,event.latlng.lat];
      const pixel = map.latLngToContainerPoint(event.latlng);
      const screenDistance = coordinates => map.latLngToContainerPoint(ll(coordinates)).distanceTo(pixel);
      if (first) return screenDistance(source.coordinates[0]) <= 20 ? {coordinates:source.coordinates[0],metres:0} : null;
      const hit = trace.nearest(point);
      if (!hit || screenDistance(hit.coordinates) > 20) return null;
      // Les extrémités visibles occupent plusieurs pixels. Leur accrochage
      // explicite évite les séparations accidentelles dues au pixel du clic.
      const ends = [{coordinates:source.coordinates[0],metres:0},
        {coordinates:source.coordinates.at(-1),metres:length}].map(end=>({...end,pixels:screenDistance(end.coordinates)}))
        .sort((a,b)=>a.pixels-b.pixels);
      if (ends[0].pixels <= 8) return ends[0].pixels === ends[1].pixels ? null : ends[0];
      if (hit.metres <= 1e-6) hit.metres = 0;
      if (Math.abs(hit.metres-trace.longueur) <= 1e-6) hit.metres = length;
      return hit;
    }
    function hover(event) {
      const hit = projected(event);
      if (hit) snap.setLatLng(ll(hit.coordinates)).addTo(layer);
      else snap.remove();
    }
    function choose(event) {
      candidate = null;
      preview.clearLayers();
      lease.finish.disabled = true;
      const hit = projected(event);
      if (!hit) {
        snap.remove();
        lease.notice.textContent = first ? "Choisissez l’origine de la digue (0 m)." : "Approchez l’axe : aucun accrochage univoque ici.";
        return;
      }
      snap.setLatLng(ll(hit.coordinates)).addTo(layer);
      try {
        const proposed = FieldMap.proposedDivision(rows,length,identifier,hit.metres);
        for (const [i,row] of proposed.entries()) {
          const selected = row.id === identifier;
          const geometry = trace.section(row.debut_m,row.fin_m);
          L.geoJSON(geometry,{...options,style:{color:selected?"#d87916":i%2?"#3c7891":"#476858",weight:selected?7:5}}).addTo(preview);
          L.circleMarker(ll(geometry.coordinates[0]),{...options,radius:4,color:"#fff",weight:2,fillColor:"#153e52",fillOpacity:1}).addTo(preview);
          if (selected) {
            L.circleMarker(ll(hit.coordinates),{...options,radius:7,color:"#fff",weight:3,fillColor:"#d87916",fillOpacity:1}).addTo(preview);
            const metres = n => EntityFormView.readMeasure("debut_m",n);
            lease.notice.textContent = `Borne accrochée · ${metres(row.debut_m)} → ${metres(row.fin_m)} · Longueur ${metres(row.fin_m-row.debut_m)}. Tronçon proposé en orange.`;
          }
        }
        candidate = hit;
        lease.finish.disabled = false;
      } catch(error) {
        preview.clearLayers();
        lease.notice.textContent = error.message;
      }
    }
    function leave() { snap.remove(); }
    function close(restoreFocus = true) {
      if (closed) return;
      closed = true;
      map.off("mousemove",hover).off("mouseout",leave).off("click",choose);
      container.classList.remove("geometry-drawing-surface");
      layer.remove();
      lease.release(restoreFocus);
      onClose?.();
    }
    map.on("mousemove",hover).on("mouseout",leave).on("click",choose);
    return {dispose:() => close(false)};
  }
  window.MapGeometryEditor = { create, selectBoundary, busy: (map) => owners.has(map) };
})();
