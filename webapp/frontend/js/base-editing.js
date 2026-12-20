/* Édition des attributs dans la fiche desktop, avec les mutations et médias communs. */
(() => {
  "use strict";
  const api = GemapiEditing;
  function create({ host, onReturn, onStateChange, onMutationConfirmed }) {
    let state = null, seq = 0;
    function close(force = false) {
      if (state && !force && !EntityFormSession.mayLeave({
        pending:state.pending, dirty:state.dirty,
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
      if (token !== seq) return false;
      const owner = api.owner();
      const held = api.recover(owner,"base",key,id,draft => {
        if (draft.parent?.key !== parent?.key || draft.parent?.id !== parent?.id) return false;
        const links = Object.entries(draft.fixed || {});
        return links.length === Object.keys(fixed).length && links.every(([name,value]) => fixed[name] === value);
      });
      let record = held ? held.original : spec.objet;
      const creationId = id ? null : held?.creationId || crypto.randomUUID();
      const current = {dirty:false,pending:false,committed:Boolean(held?.committed)};
      state = current;
      const isCurrent = () => state === current;
      const form = document.createElement("form");
      form.className = "base-detail-editor";
      const heading = document.createElement("h2");
      heading.textContent = (id ? "Modifier · " : "Ajouter · ") + EntityFormView.familyLabel(key);
      const grid = document.createElement("div");
      grid.className = "base-editor-fields";
      const fields = spec.champs.filter(f => !f.types &&
        !(record && f.parent_unique && HeritageTransfer.available(api,key)) &&
        !Object.hasOwn(fixed,f.name) && !(parent && key === "photos" && f.parent_unique) && !(parent && key === "observations" && api.capabilities.has(f.reference)));
      const controls = new Map(), initial = new Map();
      const today = !record && !held ? api.localCivilDate() : undefined;
      const status = document.createElement("p");
      status.className = "base-detail__editor-status";
      status.setAttribute("role", "status");
      function addField(name, label, input, size) {
        input.id = "base-edit-" + name;
        input.name = name;
        const group = document.createElement("div");
        group.className = "base-editor-field base-field--" + size;
        const caption = document.createElement("label");
        caption.htmlFor = input.id;
        caption.textContent = label;
        group.append(caption,input);
        grid.append(group);
      }
      const parentSelector = api.parentSelector(fields, key, api.capabilities.get(key), !!record);
      for (const field of fields) {
        if (field.parent_unique && !controls.has(parentSelector.field.name)) {
          const family = document.createElement("select");
          family.required = parentSelector.field.required;
          for (const [value,text] of parentSelector.field.options) family.add(new Option(text,value));
          controls.set(parentSelector.field.name,family);
          addField(parentSelector.field.name,parentSelector.field.label,family,"wide");
        }
        const value = api.initialFieldValue(key,field,record,today);
        const descriptor = api.descriptor(field,value);
        const input = document.createElement(["select", "textarea"].includes(descriptor.kind) ? descriptor.kind : "input");
        if (input.tagName === "INPUT") {
          input.type = descriptor.kind;
          if (descriptor.step) input.step = descriptor.step;
        }
        input.required = descriptor.required;
        for (const [v,text] of descriptor.options || []) input.add(new Option(text,v));
        input.value = value ?? "";
        initial.set(field.name,input.value);
        controls.set(field.name,input);
        const label = field.parent_unique ? (key === "photos" ? "Fiche de rattachement" : "Objet patrimonial") : BaseDetailView.fieldLabel(field.name,field.label);
        const kind = field.type === "bool" ? "boolean" : descriptor.kind;
        addField(field.name,label,input,BaseDetailView.fieldSize(field.name,kind,field.reference || field.choices));
        if (field.reference) api.attachOptions(input,`/api/edition/${key}/options/${field.name}`,
          isCurrent,msg => { status.textContent = msg; },undefined,{compact:true,label});
      }
      let removeGeometry;
      if (key === "observations") {
        const notice = document.createElement("p");
        notice.className = "help";
        notice.textContent = record?.champs.geometry ? "Localisation propre. Modifier le dessin dans Carte." :
          "Localisation héritée du rattachement. Pour ajouter une géométrie propre, utiliser Carte.";
        grid.append(notice);
        if (record?.champs.geometry) {
          removeGeometry = document.createElement("input");
          removeGeometry.type = "checkbox";
          removeGeometry.checked = Boolean(held?.removeGeometry);
          addField("retirer_geometrie", "Retirer la géométrie propre", removeGeometry, "wide");
        }
      }
      let fileInput;
      if (key === "photos" && api.capabilities.get(key).edition) {
        fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.name = "original";
        fileInput.accept = "image/jpeg,image/png,image/webp";
        addField("original","Fichier photographique",fileInput,"wide");
      }
      const actions = document.createElement("div");
      actions.className = "base-editor-actions";
      const save = document.createElement("button");
      save.type = "submit";
      save.textContent = "Enregistrer";
      const cancel = api.button("Annuler", () => {
        if (close()) void onReturn({saved:current.committed});
      });
      for (const button of [save,cancel]) button.className = "base-detail__button";
      if (id) actions.append(api.compareLink(key, id));
      actions.append(cancel,save);
      form.prepend(heading,grid);
      const gallery = PhotoCollection.create(api, form, key, record, held, () => {current.dirty = true;});
      form.append(status,actions);
      host.replaceChildren(form);
      current.hold = () => {
        const uploads = {};
        if (current.dirty || current.pending) api.preserve(owner,"base",{
          business:business.snapshot(), gallery:gallery?.snapshot(uploads), uploads,
          key,id,creationId,parent,contextLabel,fixed,original:record,committed:current.committed,
          uncertain:current.pending || current.uncertain, file:fileInput?.files[0],
          removeGeometry:removeGeometry?.checked,
          values:[...controls].map(([name,input]) => [name,input.value,input.selectedOptions?.[0]?.textContent]),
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
        save.disabled = held.uncertain;
        status.textContent = held.uncertain
          ? "Résultat à vérifier avant une nouvelle saisie." : "Saisie de cet onglet retrouvée.";
        api.forget(owner,"base",held);
      }
      parentSelector?.bind(controls, held?.values.some(([name]) => name === parentSelector.field.name));
      const business = BusinessEditing.bind({api,key,spec,state:record,controls,host:grid,fixed,held,
        changed:()=>{current.dirty=true;},report:msg=>{status.textContent=msg;}});
      form.oninput = () => { current.dirty = true; };
      form.onsubmit = async event => {
        event.preventDefault();
        if (!isCurrent() || current.pending || current.uncertain) return;
        const changes = api.changedFields(fields, controls, initial, !record);
        if (!record) Object.assign(changes, fixed);
        if (removeGeometry?.checked) changes.geometry = null;
        const file = fileInput?.files[0];
        try {
          const extra = record ? {} : {creation_id:creationId};
          business.prepare(changes,extra);
          const photos = gallery?.changes(record?.id || creationId,extra.contexte);
          if (record && !Object.keys(changes).length && !business.dirty() && !file && !photos?.length) {
            close(true);
            await onReturn({saved:current.committed});
            return;
          }
          current.pending = save.disabled = cancel.disabled = true;
          gallery?.busy(true);
          onStateChange();
          if (!record || Object.keys(changes).length || business.dirty()) {
            if (key === "troncons_virtuels") Object.assign(extra, await api.division(api,record,changes));
            record = await business.save(record,changes,extra);
            if (!isCurrent()) return;
            current.committed = true;
            business.committed();
            for (const [name,input] of controls) initial.set(name,input.value);
          }
          if (file) {
            record = await api.upload(key,record,"original",file,extra.contexte);
            if (!isCurrent()) return;
            current.committed = true;
          }
          await gallery?.save(photos, isCurrent,extra.contexte);
          if (!isCurrent()) return;
          close(true);
          onMutationConfirmed?.({famille:key,id:record.id,parent});
          await onReturn({saved:true});
        } catch (error) {
          if (!isCurrent()) return;
          gallery?.busy(false);
          if (gallery?.committed) current.committed = true;
          current.pending = false;
          current.uncertain = EntityFormSession.failureState(error).uncertain;
          save.disabled = Boolean(error.status === 409 || current.uncertain);
          cancel.disabled = false;
          status.textContent = current.committed ? `Certaines écritures sont confirmées. ${error.message}` : error.message;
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
