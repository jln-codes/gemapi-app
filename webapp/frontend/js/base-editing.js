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
      const fields = spec.champs.filter(f => !f.types && !(key === "digues_reperes" && f.name === "digue_id") &&
        !Object.hasOwn(fixed,f.name) && !(parent && key === "observations" && api.capabilities.has(f.reference)));
      const controls = new Map(), initial = new Map();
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
      const parentSelector = api.parentSelector(fields);
      for (const field of fields) {
        if (field.parent_unique && !controls.has(parentSelector.field.name)) {
          const family = document.createElement("select");
          family.required = true;
          for (const [value,text] of parentSelector.field.options) family.add(new Option(text,value));
          controls.set(parentSelector.field.name,family);
          addField(parentSelector.field.name,parentSelector.field.label,family,"wide");
        }
        const value = record?.champs[field.name];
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
        const label = field.parent_unique ? "Objet patrimonial" : BaseDetailView.fieldLabel(field.name,field.label);
        const kind = field.type === "bool" ? "boolean" : descriptor.kind;
        addField(field.name,label,input,BaseDetailView.fieldSize(field.name,kind,field.reference || field.choices));
        if (field.reference) api.attachOptions(input,`/api/edition/${key}/options/${field.name}`,
          isCurrent,msg => { status.textContent = msg; },undefined,{compact:true,label});
      }
      let fileInput;
      if (key === "photos" && api.capabilities.get(key).edition) {
        fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = "image/jpeg,image/png,image/webp";
        addField("original","Fichier photographique",fileInput,"wide");
      }
      let signature;
      const river = controls.get("cours_eau_id") || controls.get("riviere_id");
      if (river) {
        river.addEventListener("change", () => { signature = null; });
        const riverHost = parentSelector ? river.closest(".base-editor-field") : form;
        controls.get("famille_patrimoniale")?.addEventListener("change", () => { signature = null; });
        riverHost.append(api.button("Vérifier la référence hydrographique",async () => {
          try {
            const id = river.value;
            const r = await api.send("/api/edition/reference/" + id + "/apercu");
            if (isCurrent() && id === river.value) {
              signature = r.signature;
              status.textContent = r.nom + " · référence vérifiée";
            }
          } catch (error) { if (isCurrent()) status.textContent = error.message; }
        }));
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
      actions.append(cancel,save);
      form.prepend(heading,grid);
      form.append(status,actions);
      host.replaceChildren(form);
      current.hold = () => {
        if (current.dirty || current.pending) api.preserve(owner,"base",{
          key,id,creationId,parent,contextLabel,fixed,original:record,committed:current.committed,
          uncertain:current.pending || current.uncertain, file:fileInput?.files[0],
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
      form.oninput = () => { current.dirty = true; };
      form.onsubmit = async event => {
        event.preventDefault();
        if (!isCurrent() || current.pending || current.uncertain) return;
        const changes = record ? {} : {...fixed};
        for (const field of fields) {
          const input = controls.get(field.name);
          if (record ? input.value !== initial.get(field.name) : input.value !== "")
            changes[field.name] = api.value(field,input);
        }
        const file = fileInput?.files[0];
        if (record && !Object.keys(changes).length && !file) {
          close(true);
          await onReturn({saved:current.committed});
          return;
        }
        current.pending = save.disabled = cancel.disabled = true;
        onStateChange();
        try {
          if (!record || Object.keys(changes).length) {
            const extra = record ? (signature ? {signature} : {}) : {creation_id:creationId};
            record = await api.mutation(key,record,changes,extra);
            if (!isCurrent()) return;
            current.committed = true;
            for (const [name,input] of controls) initial.set(name,input.value);
          }
          if (file) {
            record = await api.upload(key,record,"original",file);
            if (!isCurrent()) return;
            current.committed = true;
          }
          close(true);
          onMutationConfirmed?.({famille:key,id:record.id,parent});
          await onReturn({saved:true});
        } catch (error) {
          if (!isCurrent()) return;
          current.pending = false;
          current.uncertain = EntityFormSession.failureState(error).uncertain;
          save.disabled = Boolean(error.status === 409 || current.uncertain);
          cancel.disabled = false;
          status.textContent = current.committed ? `Fiche enregistrée. ${error.message}` : error.message;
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
