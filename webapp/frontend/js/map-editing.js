/* Les hôtes Carte, le formulaire à sections, le dessin Leaflet et le relevé GPS sont ceux du socle. */
(() => {
  "use strict";
  function mount({ map, host, panel, onReturn, onSave, api = GemapiEditing, formId = "terrain-edition" }) {
    let current = null,
      generation = 0, opening = null;
    function discard(force = false) {
      if (!force && MapGeometryEditor.busy(map)) return false;
      if (
        current &&
        !force &&
        !EntityFormSession.mayLeave({
          pending: current.pending || Boolean(current.compositeResult || current.uncertain && current.compositeIntent),
          dirty: current.dirty,
          confirm: () => confirm("Abandonner les modifications en cours ?"),
        })
      )
        return false;
      generation++;
      opening = null;
      if (!force) current?.forget?.();
      current?.dispose();
      current = null;
      return true;
    }
    async function open(key, id, held = null, context = held?.relation || {}) {
      if (!discard()) return;
      const seq = generation;
      opening = key;
      let spec, observationSpec;
      try {
        spec = await api.loadForm(key, id);
        observationSpec = await BusinessEditing.firstObservationSpec(api,key,id);
      }
      finally { if (seq === generation) opening = null; }
      if (seq !== generation || MapGeometryEditor.busy(map)) return;
      const owner = api.owner();
      const {fixed = {}, parent: returnTo, contextLabel} = context;
      const mobile = key === "observations" && AppHeader.isStandalone(window);
      const mobileEntity = AppHeader.isStandalone(window) && (key === "prestations" || PwaFollowup.secondary.has(key));
      const presentation = mobile || mobileEntity ? new AbortController() : null;
      let state = held?.state || spec.objet,
        geometryEditor = null, boundary = null, follow = null, gallery = null,
        boundaryProof = held?.boundaryProof,
        restoring = Boolean(held);
      const creationId = held?.creationId || id || crypto.randomUUID();
      const draftId = held?.draftId || crypto.randomUUID();
      const columns = spec.champs;
      const geom = (spec.terrain || PwaGeolocation.isStandalone()) && ["systemes","ah"].includes(key) ? null : columns.find((f) => f.types);
      const types = geom ? [...new Set(geom.types.map((t) => t.replace("Multi", "")))] : [];
      const inputs = EntityFormView.contextualFields(columns.filter(f => !f.types && !(state && f.parent_unique && HeritageTransfer.available(api,key))),fixed);
      const { fields, parent } = EntityFormView.editingFields(api, inputs, key, state);
      const files = {};
      for (const slot of key === "photos" ? ["original"] : []) {
        fields.characteristics.push({
          name: slot,
          label: "Photographie",
          kind: "file",
          accept: "image/jpeg,image/png,image/webp",
          capture: "environment",
        });
        files[slot] = null;
      }
      const descriptor = { family: key, fields };
      if (geom) descriptor.geometry = {
        types, editable: true, required: geom.required, controls: "draft",
        coordinates: geom.types.some(t => ["Point", "LineString"].includes(t)) &&
          (key !== "desordres" || !PwaGeolocation.isStandalone()),
        vertexCoordinates: Boolean(id),
      };
      if (descriptor.geometry?.coordinates && !PwaGeolocation.isStandalone() &&
          (fixed.digue_id || inputs.some(field => field.name === "digue_id"))) {
        if (fixed.digue_id) fields.attachments.push({name:"digue_id",label:"Digue de rattachement",kind:"select",
          hidden:true, options:[[fixed.digue_id,contextLabel || "Digue"]]});
        Object.assign(descriptor.geometry, {reperageParent:"digue_id", metricAxis:true});
      }
      const close = () => {
        if (discard()) {
          api.forget(owner,"carte",{key,id,creationId,draftId});
          onReturn(returnTo?.key || key, returnTo?.id || state?.id);
        }
      };
      const view = EntityFormView.create({
        descriptor,
        id: formId,
        onClose: close,
        onCancel: close,
        onSubmit: save,
      });
      const live = () => current === editor && seq === generation;
      let updateObservationGeometry = () => {};
      const changed = () => {
        if (!live() || restoring) return;
        updateObservationGeometry();
        editor.dirty = true;
        if (api.local || api.durable?.(key,id)) editor.hold?.();
      };
      const editor = {
        dirty: false,
        pending: false,
        compositeIntent:held?.compositeIntent, compositeResult:held?.compositeResult,
        forget:() => api.forget(owner,"carte",{key,id,creationId,draftId}),
        dispose() {
          presentation?.abort();
          gallery?.dispose();
          follow?.dispose();
          geometryEditor?.dispose();
          boundary?.dispose();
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
      const initial = EntityFormView.bindEditingFields(api, inputs, key, state, held, view, live,
        msg => view.setStatus(msg, true));
      view.setSubject({objectName: state?.libelle || state?.champs.designation});
      if (returnTo && !mobile) view.setSectionNotice("identification", "Rattachement · " + (contextLabel || EntityFormView.familyLabel(returnTo.key)));
      if (id && !api.local) view.extensions.append(api.compareLink(key, id));
      view.element.dataset.family = key;
      view.form.addEventListener("input", changed);
      view.form.addEventListener("change", changed);
      gallery = PhotoCollection.create(api, view.extensions, key, state, held, changed, {mobile});
      let locationNotice;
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
                state = await api.removePhoto(state, {fileOnly:true});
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
      }
      if (state && api.capabilities.get(key)?.suppression && (!api.local || key === "troncons_virtuels")) {
          view.extensions.append(
            api.button("Supprimer la fiche", async () => {
              if (editor.dirty || editor.pending || !confirm("Supprimer définitivement cette fiche ?"))
                return;
              editor.pending = true;
              try {
                const headers = { "If-Match": '"' + state.revision + '"' };
                if (key === "troncons_virtuels") {
                  const division = await api.division(api,state,{});
                  headers["If-Trace"] = division.revision_trace;
                  headers["If-Troncons"] = division.revision_troncons;
                }
                if (api.durable?.(key,state.id)) await api.remove(key,state,headers);
                else if (key === "photos") await api.removePhoto(state);
                else if (key === "troncons_virtuels")
                  await api.sendWithReceipt("/api/edition/"+key+"/"+state.id,{method:"DELETE",headers});
                else await api.send("/api/edition/" + key + "/" + state.id, {
                  method: "DELETE",
                  headers,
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
      const observationOwnAllowed = () => {
        if (key !== "observations") return true;
        if (returnTo && Object.keys(fixed).length) return returnTo.key !== "desordres";
        const family = view.controls.get("famille_patrimoniale")?.value;
        return Boolean(family && family !== "desordre_id" && !view.controls.get("desordre_id")?.value);
      };
      if (geom)
        geometryEditor = MapGeometryEditor.create({
          map,
          panel,
          view,
          field: geom,
          srid: spec.srid,
          request: api.send,
          types,
          key,
          button: api.button,
          original: () => key==="prestations" && state?.mode_geometrique!=="PROPRE" ? null : state?.champs[geom.name] || null,
          available: () => live() && !editor.pending && !editor.uncertain && observationOwnAllowed(),
          canErase: () => live() && !editor.pending && !editor.uncertain,
          changed,
        });
      follow = BusinessEditing.firstObservation({api,view,key,held,creationId,changed,live,observationSpec,
        geometryFactory:(child,field,srid,enabled) => MapGeometryEditor.create({
          map,panel,view:{...child,setStatus:view.setStatus},field,srid,request:api.send,types:[...new Set(field.types.map(t=>t.replace("Multi","")))],
          key:"observations",button:api.button,original:()=>null,
          available:()=>live() && enabled() && !editor.pending && !editor.uncertain,changed,
        })});
      editor.hold = () => {
        if (!editor.dirty && !editor.pending && !geometryEditor?.active()) return;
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
          draftId,
          creationId,
          relation:context,
          firstObservation:follow?.snapshot(uploads), compositeIntent:editor.compositeIntent,compositeResult:editor.compositeResult,
          state,
          values,
          gallery: gallery?.snapshot(uploads),
          uploads,
          initial: new Map(initial),
          business:business.snapshot(), boundaryProof,
          ...geometryEditor?.capture(),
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
          if (!view.controls.has(slot)) continue;
          const transfer = new DataTransfer();
          transfer.items.add(file);
          view.controls.get(slot).files = transfer.files;
        }
        initial.clear();
        for (const entry of held.initial) initial.set(...entry);
        geometryEditor?.restore(held);
        editor.dirty = true;
        editor.uncertain = held.uncertain;
        view.sync({ uncertain: editor.uncertain || Boolean(editor.compositeIntent), retryUncertain:Boolean(editor.compositeIntent) });
        if (editor.compositeIntent) {gallery?.busy(true); follow?.busy(true); if (editor.compositeResult) view.save.textContent = "Reprendre les photographies";}
        view.setStatus(
          editor.uncertain
            ? "Résultat à vérifier avant de poursuivre"
            : "Saisie de cet onglet retrouvée. Vérifiez-la avant enregistrement.",
        );
        if (!api.durable?.(key,id)) api.forget(owner, "carte", held);
      }
      restoring = false;
      parent?.bind(view.controls, held && Object.hasOwn(held.values, parent.field.name));
      if (key === "observations" && geometryEditor) {
        const notice = locationNotice = document.createElement("p");
        notice.className = "help";
        updateObservationGeometry = () => {
          const allowed = observationOwnAllowed();
          view.geometry.block.hidden = !allowed && !geometryEditor.hasGeometry();

          notice.textContent = allowed
            ? (geometryEditor.hasGeometry() ? "Localisation propre." : "Sans géométrie propre, la localisation est héritée du patrimoine.")
            : (geometryEditor.hasGeometry() ? "Retirez explicitement la géométrie propre avant de choisir un désordre." : "Localisation héritée du désordre.");
          geometryEditor.refresh();
        };
        view.geometry.block.after(notice);
        view.form.addEventListener("change", updateObservationGeometry);
        view.form.addEventListener("input", updateObservationGeometry);
        updateObservationGeometry();
      }
      if (key === "troncons_virtuels") {
        const start = view.controls.get("debut_m");
        const target = () => fixed.digue_id || state?.champs.digue_id || view.controls.get("digue_id")?.value;
        let loading = false;
        const choose = api.button("Choisir la borne sur la carte", async () => {
          if (!live() || editor.pending || editor.uncertain || loading || MapGeometryEditor.busy(map)) return;
          const parentId = target();
          if (!parentId) { view.setStatus("Choisissez la digue de rattachement.",true); return; }
          loading = true;
          choose.disabled = true;
          try {
            const {objet:axis} = await api.loadForm("digues",parentId);
            if (!live() || editor.pending || editor.uncertain || target() !== parentId) return;
            if (!axis?.decoupage) throw new Error("Préparez le découpage complet de la digue.");
            const proof = {revision_trace:axis.revision,revision_troncons:axis.decoupage.revision};
            if (state?.division && (state.division.revision_trace !== proof.revision_trace ||
                state.division.revision_troncons !== proof.revision_troncons))
              throw new Error("Le tracé ou le découpage a changé. Rouvrez la fiche avant de choisir la borne.");
            boundary = MapGeometryEditor.selectBoundary({map,panel,trigger:choose,axis,srid:spec.srid,
              identifier:state?.id || creationId,
              onAccept:metres => {
                boundaryProof = {parentId,...proof};
                start.value = String(metres);
                start.dispatchEvent(new Event("input",{bubbles:true}));
                view.setStatus("Borne reportée dans la saisie. Vérifiez le découpage puis enregistrez.");
              },onClose:() => {boundary = null;}});
          } catch(error) { if (live()) view.setStatus(error.message,true); }
          finally { loading = false; if (live()) choose.disabled = false; }
        });
        choose.classList.add("entity-form__button");
        start.after(choose);
        view.controls.get("digue_id")?.addEventListener("change",() => {
          if (boundaryProof?.parentId !== target()) boundaryProof = undefined;
        });
      }
      const business = BusinessEditing.bind({api,key,spec,state,controls:view.controls,host:view.extensions,held,fixed,
        changed,report:msg=>view.setStatus(msg,true),geometry:view.geometry?.block});
      if (geometryEditor && state && ["desordres","observations","prestations"].includes(key) &&
          !state.champs[geom.name] && state.geometry_effective && !state.champs.desordre_id &&
          (geom.types.includes(state.geometry_effective.type) || key === "prestations" && state.geometry_effective.type === "GeometryCollection")) {
        view.extensions.append(api.button("Copier la géométrie héritée", () => {
          if (!confirm("Créer un dessin propre indépendant à partir de la localisation actuelle ?")) return;
          business.ownGeometry();
          geometryEditor.copy(state.geometry_effective,{famille:key,id:state.id,geometry:state.geometry_effective});
        }));
      }
      if (mobile) {
        PwaFollowup.editObservation(view, {title:id ? "Modifier l’observation" : "Nouvelle observation",
          contextLabel, linked:() => Boolean(fixed.desordre_id || view.controls.get("desordre_id")?.value),
          localNotice:locationNotice, gallery, signal:presentation.signal});
        view.close.focus({preventScroll:true});
      } else if (mobileEntity) {
        const name = key === "prestations" ? "la prestation" : "le patrimoine";
        PwaFollowup.editEntity(view,{title:id ? "Modifier " + name : EntityFormView.familyLabel(key),
          signal:presentation.signal,key,gallery,business,associates:context.associates});
        if (!context.associates) view.close.focus({preventScroll:true});
      }

      async function save(event) {
        event.preventDefault();
        if (!live() || editor.pending || editor.uncertain && !editor.compositeIntent) return;
        if (MapGeometryEditor.busy(map)) {
          view.setStatus("Terminez ou annulez le relevé en cours.", true);
          return;
        }
        if (!view.form.reportValidity()) return;
        const extras = editor.compositeIntent?.extra || (state ? {} : { creation_id: creationId });
        try {
          const changes = editor.compositeIntent?.changes || api.changedFields(inputs, view.controls, initial, !state);
          let photos = [];
          if (!editor.compositeIntent) {
            if (!state) Object.assign(changes,fixed);
            if (geometryEditor && !business.calculated()) {
              const multi = geom.types.every(t => t.startsWith("Multi"));
              Object.assign(changes, geometryEditor.changes(multi));
              if (changes[geom.name] && geometryEditor.sourceProof()) extras.source_geometrique = geometryEditor.sourceProof();
            }
            if (key === "troncons_virtuels") {
              const parentId = state?.champs.digue_id || changes.digue_id;
              if (boundaryProof?.parentId === parentId) {
                const {revision_trace,revision_troncons} = boundaryProof;
                Object.assign(extras,{revision_trace,revision_troncons});
              } else Object.assign(extras, await api.division(api,state,changes));
            }
            if (key === "digues" && changes.geom && state?.decoupage?.troncons.length) {
              if ((api.local || spec.terrain) && !confirm("Conserver les bornes métriques existantes et demander leur revalidation à la synchronisation ?")) return;
              extras.revalider_decoupage = state.decoupage.revision;
            }
            business.prepare(changes,extras);
            if (geom?.required && !state && !business.calculated() && !changes[geom.name])
              throw new Error("Renseignez la géométrie obligatoire.");
            const first = follow?.prepare();
            photos = first ? first.photos : gallery?.changes(state?.id || creationId,extras.contexte) || [];
            if (!state && (first || photos.length)) {
              if (first) extras.observation_initiale = first.observation;
              extras.photographies = (first?.gallery || gallery)?.creation(photos) || [];
              editor.compositeIntent = {changes,extra:extras};
            }
          }
          editor.repair?.remove();
          editor.pending = true;
          view.sync({ pending: true });
          gallery?.busy(true); follow?.busy(true);
          const bundled = (gallery || editor.compositeIntent) &&
            (api.local || spec.terrain || (!extras.composition && api.durable?.(key,id)));
          const upload = key === "photos" && view.controls.get("original").files[0];
          if (upload && api.durable?.(key,id)) {
            state = await api.savePhoto(key,state,changes,extras,upload,draftId);
            if (!live()) return;
            view.controls.get("original").value = "";
          } else if (bundled) {
            state = await api.saveBundle(key, state, changes, extras, photos, draftId);
            if (!live()) return;
          } else if (editor.compositeIntent) {
            if (!editor.compositeResult) {
              const retry = api.pendingReceipt(key,creationId);
              editor.compositeResult = await (retry ? retry() : business.save(null,changes,extras,draftId));
            }
            if (!live()) return;
            state = editor.compositeResult;
            await follow?.finalize(state,live,extras.contexte);
            await gallery?.finalize(state,live,extras.contexte);
          } else if (!state || Object.keys(changes).length || extras.heriter_parent || business.dirty()) {
            state = await business.save(state, changes, extras, draftId);
            if (!live()) return;
            business.committed();
            for (const f of inputs) initial.set(f.name, view.controls.get(f.name).value);
            geometryEditor?.saved();
          }
          for (const slot of Object.keys(files)) {
            const input = view.controls.get(slot),
              file = input.files[0];
            if (!file) continue;
            state = await api.upload(key, state, slot, file,extras.contexte);
            if (!live()) return;
            input.value = "";
          }
          if (!bundled && !editor.compositeIntent) await gallery?.save(photos, live,extras.contexte);
          if (!live()) return;
          editor.pending = editor.dirty = false;
          api.forget(owner,"carte",{key,id,creationId,draftId});
          const saved = state.id;
          discard(true);
          await onSave(key, saved, ["observations","photos"].includes(key) ? returnTo : null);
        } catch (e) {
          if (!live()) return;
          const uncertain = editor.pending && (extras.composition || !api.durable?.(key,id)) &&
            (EntityFormSession.failureState(e).uncertain || Boolean(editor.compositeIntent && api.pendingReceipt(key,creationId)));
          gallery?.busy(false); follow?.busy(false);
          if (editor.compositeIntent && !editor.compositeResult && !uncertain) editor.compositeIntent = null;
          const frozen = Boolean(editor.compositeIntent);
          editor.uncertain = uncertain || frozen;
          editor.pending = false;
          view.sync({ pending: false, conflict: e.status === 409, uncertain:editor.uncertain,retryUncertain:frozen });
          if (frozen) {gallery?.busy(true); follow?.busy(true); if (editor.compositeResult) view.save.textContent = "Reprendre les photographies";}
          if (editor.compositeResult) editor.repair = follow?.repair(view.extensions,e) || gallery?.repair(view.extensions,e);
          view.setStatus(
            editor.compositeResult ? "Les fiches sont enregistrées. Les originaux restent à transmettre. " + e.message
              : uncertain
              ? "Résultat non confirmé. Conservez la saisie et vérifiez le reçu avant toute nouvelle tentative."
              : (gallery?.committed ? "Certaines écritures sont confirmées. " : "") + e.message,
            true,
          );
        }
      }
    }
    if (!api.local) addEventListener("gemapi:suspend-edition", () => current?.hold?.());
    return {
      open,
      isOpen: () => Boolean(opening || current),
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
