/* Édition des attributs dans la fiche desktop, avec les mutations et médias communs. */
(() => {
  "use strict";
  const api = GemapiEditing;
  function create({ host, onReturn, onStateChange, onMutationConfirmed }) {
    let state = null, seq = 0;
    function close(force = false) {
      if (state && !force && !EntityFormSession.mayLeave({
        pending:state.pending || Boolean(state.compositeResult || state.uncertain && state.compositeIntent), dirty:state.dirty,
        confirm:() => confirm("Abandonner les modifications de la fiche ?"),
      })) return false;
      ++seq;
      state = null;
      host.replaceChildren();
      return true;
    }
    addEventListener("gemapi:suspend-edition", () => state?.hold?.());
    addEventListener("beforeunload", event => {
      if (state?.dirty || state?.pending) event.preventDefault();
    });
    async function open(key, id, {fixed = {}, parent, contextLabel} = {}) {
      if (!api.capabilities.get(key)?.[id ? "edition" : "creation"]) return false;
      const token = ++seq;
      const spec = await api.loadForm(key,id);
      const observationSpec = await BusinessEditing.firstObservationSpec(api,key,id);
      if (token !== seq) return false;
      const owner = api.owner();
      const held = api.recover(owner,"base",key,id,draft => {
        if (draft.parent?.key !== parent?.key || draft.parent?.id !== parent?.id) return false;
        const links = Object.entries(draft.fixed || {});
        return links.length === Object.keys(fixed).length && links.every(([name,value]) => fixed[name] === value);
      });
      let record = held ? held.original : spec.objet;
      const creationId = id ? null : held?.creationId || crypto.randomUUID();
      const current = {dirty:false,pending:false,committed:Boolean(held?.committed),
        compositeIntent:held?.compositeIntent,compositeResult:held?.compositeResult};
      state = current;
      const isCurrent = () => state === current;
      const fields = EntityFormView.contextualFields(spec.champs.filter(f => !f.types &&
        !(record && f.parent_unique && HeritageTransfer.available(api,key))),fixed);
      const { fields: sections, parent: parentSelector } = EntityFormView.editingFields(api, fields, key, record);
      const rootExtent = ["systemes","ah"].includes(key);
      if (key === "observations" && record?.champs.geometry || rootExtent && record?.champs.geom)
        sections.geometry = [{name:"retirer_geometrie", label:rootExtent ? "Retirer l’emprise déclarée" : "Retirer la géométrie propre", kind:"checkbox", value:Boolean(held?.removeGeometry)}];
      if (key === "photos" && api.capabilities.get(key).edition)
        sections.characteristics.push({name:"original", label:"Fichier photographique", kind:"file", accept:"image/jpeg,image/png,image/webp"});
      const leave = () => {
        if (close()) { api.forget(owner,"base",{key,id,creationId}); void onReturn({saved:current.committed}); }
      };
      const view = EntityFormView.create({descriptor:{family:key,fields:sections}, id:"base-edit",
        presentation:"extended", onClose:leave, onCancel:leave});
      const { form, controls, save, cancel, status } = view;
      const grid = view.fieldset;
      view.element.classList.add("base-detail-editor");
      grid.classList.add("base-editor-fields");
      view.sync({mode:id ? "edit" : "create",objectId:id});
      view.setSubject({objectName:record?.libelle || record?.champs.designation});
      view.close.hidden = true;
      if (id) view.element.querySelector(".entity-form__header").hidden = true;
      if (!id) view.element.querySelector(".entity-form__title").textContent = "Ajouter · " + EntityFormView.familyLabel(key);
      const initial = EntityFormView.bindEditingFields(api, fields, key, record, held, view, isCurrent,
        msg => view.setStatus(msg, true), {compact:true});
      const removeGeometry = controls.get("retirer_geometrie");
      const fileInput = controls.get("original");
      if (key === "observations") {
        const notice = document.createElement("p");
        notice.className = "entity-form__help";
        notice.textContent = record?.champs.geometry ? "Localisation propre. Modifier le dessin dans Carte." :
          "Localisation héritée du rattachement. Pour ajouter une géométrie propre, utiliser Carte.";
        (view.sections.get("geometry") || view.readGeometry).append(notice);
      }
      if (rootExtent) {
        const notice = document.createElement("p");
        notice.className = "entity-form__help";
        notice.textContent = record?.champs.geom ? "Emprise déclarée. Modifier le dessin dans Carte." :
          "Emprise facultative. Pour la dessiner, utiliser Carte.";
        (view.sections.get("geometry") || view.readGeometry).append(notice);
      }
      if (id) view.navigation.append(api.compareLink(key, id));
      const gallery = PhotoCollection.create(api, view.media, key, record, held, () => {current.dirty = true;});
      const follow = BusinessEditing.firstObservation({api,view,key,held,creationId,observationSpec,
        changed:()=>{current.dirty=true;},live:isCurrent});
      if (!isCurrent()) return false;
      host.replaceChildren(view.element);
      current.hold = () => {
        const uploads = {};
        if (current.dirty || current.pending) api.preserve(owner,"base",{
          business:business.snapshot(), gallery:gallery?.snapshot(uploads), uploads,
          key,id,creationId,parent,contextLabel,fixed,original:record,committed:current.committed,
          firstObservation:follow?.snapshot(uploads), compositeIntent:current.compositeIntent, compositeResult:current.compositeResult,
          uncertain:current.pending || current.uncertain, file:fileInput?.files[0],
          removeGeometry:removeGeometry?.checked,
          values:[...controls].filter(([name]) => name !== "original" && name !== "retirer_geometrie").map(([name,input]) => [name,input.value,input.selectedOptions?.[0]?.textContent]),
        });
      };
      if (held) {
        for (const [name,value,label] of held.values) {
          const input = controls.get(name);
          if (!input) continue;
          if (input.tagName === "SELECT" && value && ![...input.options].some(o => o.value === value))
            input.add(new Option(label || value,value));
          input.value = value;
        }
        if (fileInput && held.file) {
          const transfer = new DataTransfer();
          transfer.items.add(held.file);
          fileInput.files = transfer.files;
        }
        current.dirty = true;
        current.uncertain = held.uncertain;
        if (current.compositeIntent) {view.fieldset.disabled=true; gallery?.busy(true); follow?.busy(true); cancel.disabled=true;}
        save.disabled = held.uncertain && !current.compositeIntent;
        if (current.compositeIntent) save.textContent = current.compositeResult ? "Reprendre les photographies" : "Vérifier et reprendre";
        status.textContent = held.uncertain
          ? "Résultat à vérifier avant une nouvelle saisie." : "Saisie de cet onglet retrouvée.";
        api.forget(owner,"base",held);
      }
      parentSelector?.bind(controls, held?.values.some(([name]) => name === parentSelector.field.name));
      const business = BusinessEditing.bind({api,key,spec,state:record,controls,host:view.composition,fixed,held,
        changed:()=>{current.dirty=true;},report:msg=>{status.textContent=msg;}});
      form.oninput = () => { current.dirty = true; };
      form.onsubmit = async event => {
        event.preventDefault();
        if (!isCurrent() || current.pending || current.uncertain && !current.compositeIntent) return;
        const changes = current.compositeIntent?.changes || api.changedFields(fields, controls, initial, !record);
        if (!record) Object.assign(changes, fixed);
        if (removeGeometry?.checked) changes[rootExtent ? "geom" : "geometry"] = null;
        const file = fileInput?.files[0];
        try {
          const extra = current.compositeIntent?.extra || (record ? {} : {creation_id:creationId});
          if (!current.compositeIntent) business.prepare(changes,extra);
          const first = !current.compositeIntent ? follow?.prepare() : null;
          const photos = !current.compositeIntent ? gallery?.changes(record?.id || creationId,extra.contexte) : [];
          if (!record && !current.compositeIntent && (first || photos?.length)) {
            if (first) extra.observation_initiale = first.observation;
            extra.photographies = first ? first.gallery?.creation(first.photos) || [] : gallery.creation(photos);
            current.compositeIntent = {changes,extra};
          }
          if (record && !current.compositeIntent && !Object.keys(changes).length && !business.dirty() && !file && !photos?.length) {
            close(true);
            await onReturn({saved:current.committed});
            return;
          }
          current.repair?.remove();
          current.pending = save.disabled = cancel.disabled = true;
          gallery?.busy(true); follow?.busy(true);
          onStateChange();
          if (current.compositeIntent) {
            if (!current.compositeResult) {
              const retry = api.pendingReceipt(key,creationId);
              current.compositeResult = await (retry ? retry() : business.save(null,changes,extra));
            }
            if (!isCurrent()) return;
            current.committed = true;
            record = current.compositeResult;
            follow?.busy(true);
            await follow?.finalize(record,isCurrent,extra.contexte);
            await gallery?.finalize(record,isCurrent,extra.contexte);
          } else if (!record || Object.keys(changes).length || business.dirty()) {
            if (key === "troncons_virtuels") Object.assign(extra, await api.division(api,record,changes));
            record = await business.save(record,changes,extra);
            if (!isCurrent()) return;
            current.committed = true;
            business.committed();
            for (const field of fields) initial.set(field.name,controls.get(field.name).value);
          }
          if (file) {
            record = await api.upload(key,record,"original",file,extra.contexte);
            if (!isCurrent()) return;
            current.committed = true;
          }
          if (!current.compositeIntent) await gallery?.save(photos, isCurrent,extra.contexte);
          if (!isCurrent()) return;
          api.forget(owner,"base",{key,id,creationId});
          close(true);
          onMutationConfirmed?.({famille:key,id:record.id,parent});
          await onReturn({saved:true,created:!id && !["observations","photos"].includes(key) ? {key,id:record.id} : null});
        } catch (error) {
          if (!isCurrent()) return;
          gallery?.busy(false); follow?.busy(false);
          if (gallery?.committed) current.committed = true;
          current.pending = false;
          current.uncertain = EntityFormSession.failureState(error).uncertain || Boolean(current.compositeIntent && api.pendingReceipt(key,creationId));
          if (current.compositeIntent && !current.compositeResult && !current.uncertain)
            current.compositeIntent = null;
          const frozen = Boolean(current.compositeIntent);
          view.fieldset.disabled = frozen;
          gallery?.busy(frozen); follow?.busy(frozen);
          save.disabled = !frozen && Boolean(error.status === 409 || current.uncertain);
          save.textContent = current.compositeResult ? "Reprendre les photographies" : frozen ? "Vérifier et reprendre" : "Enregistrer";
          cancel.disabled = frozen;
          if (current.compositeResult) current.repair = follow?.repair(view.recovery,error) || gallery?.repair(view.recovery,error);
          status.textContent = current.compositeResult ? `Les fiches sont enregistrées. Les originaux restent à transmettre. ${error.message}` : current.committed ? `Certaines écritures sont confirmées. ${error.message}` : error.message;
          onStateChange();
        }
      };
      grid.querySelector("input,select,textarea")?.focus();
      return true;
    }
    return { open, close, hasDraft:() => Boolean(state?.dirty), isBlocked:() => Boolean(state?.pending),
      getState:() => ({pending:Boolean(state?.pending)}), invalidate:() => false };
  }
  window.BaseEditing = {create};
})();
