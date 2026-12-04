/* Les hôtes Carte, le formulaire à sections, le dessin Leaflet et le relevé GPS sont ceux du socle. */
(() => {
  "use strict";
  function mount({ map, host, panel, onReturn, onSave, api = GemapiEditing, formId = "terrain-edition" }) {
    let current = null,
      generation = 0;
    function discard(force = false) {
      if (
        current &&
        !force &&
        !EntityFormSession.mayLeave({
          pending: current.pending,
          dirty: current.dirty,
          confirm: () => confirm("Abandonner les modifications en cours ?"),
        })
      )
        return false;
      generation++;
      current?.dispose();
      current = null;
      return true;
    }
    async function open(key, id, held = null) {
      if (!discard()) return;
      const seq = generation;
      const spec = await api.loadForm(key, id);
      const firstRepere = key === "digues" && !id;
      const extra = firstRepere
        ? (await api.loadForm("digues_reperes")).champs.filter((f) => f.name !== "digue_id")
        : [];
      if (seq !== generation) return;
      const owner = api.owner();
      let state = held?.state || spec.objet,
        signature = null,
        preview = null,
        draft = null,
        gps = null;
      const creationId = held?.creationId || id || crypto.randomUUID();
      const columns = [...spec.champs.filter((f) => f.name !== "geometry_reperage"), ...extra];
      const geom = columns.find((f) => f.types);
      const types = geom ? [...new Set(geom.types.map((t) => t.replace("Multi", "")))] : [];
      const inputs = columns.filter(
        (f) => !f.types && !(id && key === "digues_reperes" && f.name === "digue_id"),
      );
      const fields = { identification: [], characteristics: [], attachments: [] };
      const initial = new Map(),
        linkChanges = [],
        files = {};
      let editedGeometry,
        vertexLayer = null,
        axis;
      const parent = api.parentSelector(inputs);
      for (const field of inputs) {
        const section = field.reference
          ? "attachments"
          : ["nom", "intitule", "designation", "libelle"].includes(field.name)
            ? "identification"
            : "characteristics";
        const definition = api.descriptor(field, state?.champs[field.name]);
        if (field.parent_unique) {
          if (!fields[section].includes(parent.field)) fields[section].push(parent.field);
          definition.label = "Objet patrimonial";
        }
        fields[section].push(definition);
      }
      for (const slot of key === "photos"
        ? ["original"]
        : key === "prestations"
          ? ["photo_1", "photo_2"]
          : []) {
        fields.characteristics.push({
          name: slot,
          label: slot === "original" ? "Photographie" : "Photographie " + slot.at(-1),
          kind: "file",
          accept: "image/jpeg,image/png,image/webp",
          capture: "environment",
        });
        files[slot] = null;
      }
      const descriptor = { family: key, fields };
      if (geom) descriptor.geometry = { types, editable: true, required: geom.required, controls: "draft" };
      const close = () => {
        if (discard()) onReturn(key, state?.id);
      };
      const view = EntityFormView.create({
        descriptor,
        id: formId,
        onClose: close,
        onCancel: close,
        onSubmit: save,
      });
      const live = () => current === editor && seq === generation;
      const changed = () => {
        editor.dirty = true;
        if (api.local) editor.hold?.();
      };
      const editor = {
        dirty: false,
        pending: false,
        dispose() {
          editor.positionRequest?.cancel();
          gps?.destroy();
          draft?.dispose();
          preview?.remove();
          vertexLayer?.remove();
          editor.stopAxis?.();
          document.querySelector("#editor-map-interaction").hidden = true;
          view.element.remove();
          removeEventListener("beforeunload", warn);
        },
      };
      current = editor;
      function warn(e) {
        if (editor.dirty || editor.pending) e.preventDefault();
      }
      addEventListener("beforeunload", warn);
      panel.hidden = host.hidden = false;
      document.querySelector("main").classList.add("editor-open");
      host.replaceChildren(view.element);
      map.invalidateSize();
      view.sync({ mode: id ? "edit" : "create", objectId: id });
      for (const field of inputs) {
        const input = view.controls.get(field.name);
        const v = state?.champs[field.name];
        input.value = v ?? "";
        initial.set(field.name, input.value);
        if (field.reference) {
          const owner = extra.includes(field) ? "digues_reperes" : key;
          api.attachOptions(input, "/api/edition/" + owner + "/options/" + field.name, live, (msg) =>
            view.setStatus(msg, true),
          );
        }
      }
      view.form.addEventListener("input", changed);
      view.form.addEventListener("change", changed);
      const river = view.controls.get("riviere_id") || view.controls.get("cours_eau_id");
      if (river) {
        river.onchange = () => {
          signature = null;
          preview?.remove();
        };
        const riverHost = parent ? river.closest("label") : view.extensions;
        view.controls.get("famille_patrimoniale")?.addEventListener("change", river.onchange);
        riverHost.append(
          api.button("Prévisualiser le cours d’eau", async () => {
            try {
              const selected = river.value;
              const r = await api.send("/api/edition/reference/" + selected + "/apercu");
              if (!live() || selected !== river.value) return;
              signature = r.signature;
              preview?.remove();
              preview = L.geoJSON(r.geometry).addTo(map);
              map.fitBounds(preview.getBounds());
              view.setStatus("Référence affichée · " + r.nom);
            } catch (e) {
              if (live()) view.setStatus(e.message, true);
            }
          }),
        );
      }
      if (key === "ouvrages_hydrauliques") {
        const section = document.createElement("fieldset"),
          title = document.createElement("legend");
        title.textContent = "Objets liés";
        section.append(title);
        view.extensions.append(section);
        for (const row of state?.objets_lies || []) {
          const item = document.createElement("div");
          item.append(
            row.champ.replaceAll("_", " ") + " · " + row.cible,
            api.button("Retirer", () => {
              linkChanges.push({ id: row.id, revision: row.revision, action: "retirer" });
              item.remove();
              changed();
            }),
          );
          section.append(item);
        }
        const type = document.createElement("select"),
          target = document.createElement("span");
        for (const [field, title] of Object.entries({
          cheminement_id: "Cheminement",
          autre_ouvrage_hydraulique_id: "Ouvrage hydraulique",
          ouvrage_particulier_id: "Ouvrage particulier",
          equipement_mesure_id: "Équipement",
          berge_id: "Tronçon de berge",
          digue_id: "Digue",
        }))
          type.add(new Option(title, field));
        section.append(type, target);
        const selectTarget = () => {
          const select = document.createElement("select");
          target.replaceChildren(select);
          api.attachOptions(
            select,
            "/api/edition/" + key + "/options/lien_" + type.value,
            () => live() && select.isConnected,
            (msg) => view.setStatus(msg, true),
          );
        };
        type.onchange = selectTarget;
        selectTarget();
        section.append(
          api.button("Ajouter un lien", () => {
            const select = target.querySelector("select");
            if (!select.value) return;
            const link = {
              id: crypto.randomUUID(),
              champ: type.value,
              cible: select.value,
              action: "ajouter",
            };
            linkChanges.push(link);
            changed();
            const item = document.createElement("div");
            item.append(
              select.selectedOptions[0].textContent,
              api.button("Annuler le lien", () => {
                linkChanges.splice(linkChanges.indexOf(link), 1);
                item.remove();
              }),
            );
            section.append(item);
          }),
        );
      }
      if (state && !api.local) {
        for (const slot of Object.keys(files)) {
          const detach = api.button(
            "Détacher " + (slot === "original" ? "l’original" : slot.replace("_", " ")),
            async () => {
              if (editor.dirty || editor.pending) {
                view.setStatus("Enregistrez ou annulez la saisie avant le détachement.");
                return;
              }
              if (!confirm("Détacher ce média en conservant son fichier ?")) return;
              editor.pending = true;
              try {
                state = await api.send("/api/edition/" + key + "/" + state.id + "/medias/" + slot, {
                  method: "DELETE",
                  headers: { "If-Match": '"' + state.revision + '"' },
                });
                if (live()) view.setStatus("Média détaché.");
              } catch (e) {
                if (live()) view.setStatus(e.message, true);
              } finally {
                editor.pending = false;
              }
            },
          );
          view.extensions.append(detach);
        }
        if (api.capabilities.get(key)?.suppression)
          view.extensions.append(
            api.button("Supprimer la fiche", async () => {
              if (editor.dirty || editor.pending || !confirm("Supprimer définitivement cette fiche ?"))
                return;
              editor.pending = true;
              const params =
                key === "digues"
                  ? "?" +
                    new URLSearchParams({
                      repere: state.repere.id,
                      revision: state.repere.revision_validation,
                    })
                  : "";
              try {
                await api.send(api.capabilities.get(key).path + "/" + state.id + params, {
                  method: "DELETE",
                  headers: { "If-Match": '"' + state.revision + '"' },
                });
                if (live()) {
                  discard(true);
                  onSave(key, null);
                }
              } catch (e) {
                if (live()) view.setStatus(e.message, true);
              } finally {
                editor.pending = false;
              }
            }),
          );
      }
      if (geom) {
        const geometry = view.geometry;
        const original = state?.champs[geom.name] || null;
        const layerOptions = { color: "#c34427", weight: 4 };
        const bar = document.querySelector("#editor-map-interaction"),
          finish = bar.querySelector("#finish-editor-map-interaction");
        const cancel = bar.querySelector("#cancel-editor-map-interaction"),
          notice = bar.querySelector("p");
        const geoPanel = {
          beginGeometryDrawing({ instruction, cancel: onCancel, finish: onFinish }) {
            notice.textContent = instruction;
            bar.hidden = false;
            finish.hidden = true;
            finish.onclick = onFinish;
            cancel.onclick = onCancel;
            panel.hidden = true;
            document.querySelector("main").classList.remove("editor-open");
            map.invalidateSize();
          },
          finishGeometryDrawing() {
            bar.hidden = true;
            if (!live()) return;
            panel.hidden = false;
            document.querySelector("main").classList.add("editor-open");
            map.invalidateSize();
          },
          updateGeometryDrawing(text, ready) {
            notice.textContent = text;
            finish.hidden = !ready;
          },
        };
        const canStart = () => live() && !editor.pending;
        draft = EntityGeometryDraft.create({
          map,
          L,
          panel: geoPanel,
          pathStyle: layerOptions,
          controls: geometry,
          allowedGeometryTypes: types,
          getOriginal: () => state?.champs[geom.name] || null,
          canStart,
          onDirty: changed,
          setStatus: view.setStatus,
          getGpsTracking: () => gps,
        });
        geometry.draw.onclick = () => {
          if (original && !confirm("Remplacer la géométrie complète par un nouveau dessin ?")) return;
          editedGeometry = undefined;
          draft.start();
        };
        geometry.confirm.onclick = () => draft.confirm();
        geometry.type.onchange = () => draft.changeType();
        draft.renderOriginal();
        if (original) {
          view.extensions.append(
            api.button("Ajuster les sommets existants", () => {
              vertexLayer?.remove();
              vertexLayer = L.geoJSON(editedGeometry || original, {
                style: layerOptions,
                pointToLayer: (_f, ll) => L.marker(ll),
              }).addTo(map);
              const baseline = editedGeometry;
              const each = (fn) =>
                vertexLayer.eachLayer((layer) => (layer.eachLayer ? layer.eachLayer(fn) : fn(layer)));
              each((layer) => layer.enableEdit?.(map));
              const done = (keep) => {
                each((layer) => layer.disableEdit?.());
                if (keep) {
                  const shape = vertexLayer.toGeoJSON(false).features[0].geometry;
                  editedGeometry =
                    original.type === "Multi" + shape.type
                      ? { type: original.type, coordinates: [shape.coordinates] }
                      : shape;
                  changed();
                } else editedGeometry = baseline;
                vertexLayer.remove();
                vertexLayer = null;
                geoPanel.finishGeometryDrawing();
              };
              geoPanel.beginGeometryDrawing({
                instruction: "Ajustez les sommets puis validez.",
                cancel: () => done(false),
                finish: () => done(true),
              });
              geoPanel.updateGeometryDrawing("Ajustez les sommets puis validez.", true);
            }),
          );
        }
        if (!geom.required)
          view.extensions.append(
            api.button("Effacer la géométrie propre", () => {
              if (confirm("Effacer la géométrie propre de cet objet ?")) {
                draft.reset();
                editedGeometry = null;
                changed();
              }
            }),
          );
        if (key === "troncons")
          view.extensions.append(
            api.button("Dessiner l’axe de repérage", () => {
              const vertices = [];
              let acquisition;
              const end = () => {
                acquisition.stop();
                editor.stopAxis = null;
                geoPanel.finishGeometryDrawing();
              };
              acquisition = EntityGeometryDraft.beginAcquisition({
                map,
                getType: () => "LineString",
                getVertices: () => vertices,
                onVertex: (e) => {
                  vertices.push(e.latlng);
                  geoPanel.updateGeometryDrawing(vertices.length + " sommets de l’axe", vertices.length >= 2);
                },
                finish: () => {
                  axis = EntityGeometryDraft.geometryFromVertices("LineString", vertices);
                  changed();
                  end();
                },
              });
              geoPanel.beginGeometryDrawing({
                instruction: "Dessinez l’axe, distinct de la géométrie physique.",
                cancel: end,
                finish: () => acquisition.finish(),
              });
              editor.stopAxis = end;
            }),
          );
        gps = PwaGeometryTracking.createWidget({
          root: window,
          map,
          L,
          container: geometry.methods,
          geometryType: () => geometry.type.value,
          ownerId: key,
          onState: (state) => {
            if (state.phase !== "idle") changed();
          },
          getOriginal: () => state?.champs[geom.name] || null,
          canStart: () => canStart() && !draft.isDrawing(),
          onConfirm: (g) => draft.acceptGeometry(g),
        });
        if (PwaGeolocation.isStandalone() && types.includes("Point"))
          geometry.methods.append(
            api.button("Utiliser ma position", async () => {
              try {
                editor.positionRequest?.cancel();
                editor.positionRequest = PwaGeolocation.requestCurrentPosition();
                const p = await editor.positionRequest.promise;
                if (
                  live() &&
                  draft.acceptGeometry({ type: "Point", coordinates: [p.longitude, p.latitude] })
                ) {
                  editedGeometry = undefined;
                  view.setStatus("Position GPS reportée dans le brouillon.");
                }
              } catch (e) {
                if (live()) view.setStatus(e.message, true);
              } finally {
                editor.positionRequest = null;
              }
            }),
          );
      }
      editor.hold = () => {
        if (!editor.dirty && !editor.pending && !gps?.isActive()) return;
        const values = {},
          uploads = {};
        for (const [name, input] of view.controls) {
          if (input.type === "file") {
            if (input.files[0]) uploads[name] = input.files[0];
          } else if (input.multiple)
            values[name] = [...input.selectedOptions].map((o) => [o.value, o.textContent]);
          else values[name] = [input.value, input.selectedOptions?.[0]?.textContent];
        }
        return api.preserve(owner, "carte", {
          key,
          id,
          creationId,
          state,
          values,
          uploads,
          initial: new Map(initial),
          signature,
          axis,
          editedGeometry,
          links: [...linkChanges],
          geometry: draft?.capture(),
          gps: gps?.getState(),
          uncertain: editor.pending || editor.uncertain,
        });
      };
      if (held) {
        for (const [name, value] of Object.entries(held.values)) {
          const input = view.controls.get(name);
          if (!input) continue;
          if (input.multiple) {
            input.replaceChildren(...value.map(([v, t]) => new Option(t, v, true, true)));
          } else {
            if (
              input.tagName === "SELECT" &&
              value[0] &&
              ![...input.options].some((o) => o.value === value[0])
            )
              input.add(new Option(value[1] || value[0], value[0]));
            input.value = value[0];
          }
        }
        for (const [slot, file] of Object.entries(held.uploads)) {
          const transfer = new DataTransfer();
          transfer.items.add(file);
          view.controls.get(slot).files = transfer.files;
        }
        initial.clear();
        for (const entry of held.initial) initial.set(...entry);
        draft?.restore(held.geometry);
        gps?.restoreSuspended(held.gps);
        axis = held.axis;
        editedGeometry = held.editedGeometry;
        signature = held.signature;
        linkChanges.push(...held.links);
        editor.dirty = true;
        editor.uncertain = held.uncertain;
        view.sync({ uncertain: editor.uncertain });
        view.setStatus(
          editor.uncertain
            ? "Résultat à vérifier pour la fiche " + (state?.id || creationId)
            : "Saisie de cet onglet retrouvée. Vérifiez-la avant enregistrement.",
        );
        api.forget(owner, "carte", held);
      }
      parent?.bind(view.controls, held && Object.hasOwn(held.values, parent.field.name));
      async function save(event) {
        event.preventDefault();
        if (!live() || editor.pending || editor.uncertain || !view.form.reportValidity()) return;
        const changes = {},
          extras = state ? {} : { creation_id: creationId };
        try {
          for (const field of inputs) {
            const input = view.controls.get(field.name);
            if (input.value !== initial.get(field.name) || (!state && input.value !== ""))
              changes[field.name] = api.value(field, input);
          }
          if (editor.positionRequest || draft?.isDrawing() || gps?.isActive())
            throw new Error("Terminez ou annulez le relevé en cours.");
          if (draft?.isChanged()) {
            const g = draft.draftGeometry();
            const multi =
              geom.types.every((t) => t.startsWith("Multi")) ||
              (key === "prestations" && view.controls.get("site_terrestre_id").value);
            changes[geom.name] = g && multi ? { type: "Multi" + g.type, coordinates: [g.coordinates] } : g;
          }
          if (editedGeometry !== undefined) changes[geom.name] = editedGeometry;
          if (axis) changes.geometry_reperage = axis;
          if (linkChanges.length) extras.liens = linkChanges;
          if (geom?.required && !state && !changes[geom.name])
            throw new Error("Renseignez la géométrie obligatoire.");
          if (firstRepere && !state) {
            extras.repere = { signature };
            for (const f of extra) {
              extras.repere[f.name] = changes[f.name];
              delete changes[f.name];
            }
          } else if (signature) extras.signature = signature;
          editor.pending = true;
          view.sync({ pending: true });
          if (!state || Object.keys(changes).length || extras.liens) {
            state = await api.mutation(key, state, changes, extras);
            if (!live()) return;
            for (const f of inputs) initial.set(f.name, view.controls.get(f.name).value);
            linkChanges.length = 0;
            axis = undefined;
            editedGeometry = undefined;
            if (draft?.isChanged()) draft.reset();
          }
          for (const slot of Object.keys(files)) {
            const input = view.controls.get(slot),
              file = input.files[0];
            if (!file) continue;
            state = await api.upload(key, state, slot, file);
            if (!live()) return;
            input.value = "";
          }
          editor.pending = editor.dirty = false;
          const saved = state.id;
          discard(true);
          onSave(key, saved);
        } catch (e) {
          if (!live()) return;
          const uncertain = editor.pending && EntityFormSession.failureState(e).uncertain;
          editor.uncertain = uncertain;
          editor.pending = false;
          view.sync({ pending: false, conflict: e.status === 409, uncertain });
          view.setStatus(
            uncertain
              ? "Résultat non confirmé. Conservez la saisie et vérifiez la fiche " +
                  (state?.id || creationId) +
                  " avant toute nouvelle tentative."
              : e.message,
            true,
          );
        }
      }
    }
    if (!api.local) addEventListener("gemapi:suspend-edition", () => current?.hold?.());
    return {
      open,
      discard,
      hold: () => current?.hold?.(),
      async resume() {
        const held = api.recover(api.owner(), "carte");
        if (!held) return false;
        const rights = api.capabilities.get(held.key);
        if (!(held.state ? rights?.edition : rights?.creation)) return false;
        await open(held.key, held.id, held);
        return true;
      },
    };
  }
  window.MapEditing = { mount };
})();
