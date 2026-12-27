/* Éditeur commun Carte, Base et dossier terrain. Les originaux restent séparés du brouillon JSON. */
(() => {
  "use strict";
  const metadata = [
    ["designation", "Désignation", "text"],
    ["commentaire", "Commentaire", "textarea"], ["date_photo", "Date de prise de vue", "date"],
    ["valid", "Validée", "checkbox"],
  ];
  function create(api, host, family, parent, held, changed, {mobile = false} = {}) {
    const rights = api.capabilities.get("photos");
    if (!["observations", "prestations"].includes(family)) return;
    const canCreate = api.allowedPhoto(rights, family, "INSERT");
    const edit = api.allowedPhoto(rights, family, "UPDATE");
    const remove = api.allowedPhoto(rights, family, "DELETE");
    if (!canCreate && !edit && !remove && !held?.gallery?.length) return;
    const link = family === "observations" ? "observation_id" : "prestation_id";
    const block = document.createElement("fieldset");
    block.className = "photo-editor";
    const heading = document.createElement("legend");
    heading.textContent = "Photographies";
    const list = document.createElement("div");
    block.append(heading, list);
    host.append(block);
    const rows = [];
    function updatePreview(row) {
      if (!row.preview) return;
      if (row.previewUrl) URL.revokeObjectURL(row.previewUrl);
      row.preview.removeAttribute("src");
      row.previewUrl = null;
      row.preview.hidden = true;
      if (!row.removed && ["image/jpeg","image/png","image/webp"].includes(row.file?.type)) {
        row.previewUrl = URL.createObjectURL(row.file);
        row.preview.src = row.previewUrl;
        row.preview.hidden = false;
      }
    }
    let committed = false;
    function add({ id = crypto.randomUUID(), original, fields, removed = false, file }) {
      const row = { id, original, removed, inputs: {}, file: file || held?.uploads?.["photo-" + id] };
      rows.push(row);
      const group = document.createElement("fieldset");
      group.hidden = removed;
      const title = document.createElement(mobile ? "summary" : "legend");
      title.textContent = original?.libelle || row.file?.name || "Nouvelle photographie";
      const fieldsHost = mobile ? document.createElement("details") : group;
      fieldsHost.append(title);
      if (mobile) {
        const image = document.createElement("img");
        image.className = "terrain-sheet__draft-photo";
        image.alt = "";
        row.preview = image;
        group.append(image,fieldsHost);
        updatePreview(row);
      }
      list.append(group);
      function control(label, type) {
        const input = document.createElement(type === "textarea" ? type : "input");
        if (type !== "textarea") input.type = type;
        const caption = document.createElement("label");
        caption.append(label, input);
        fieldsHost.append(caption);
        return input;
      }
      for (const [name, label, type] of metadata) {
        const input = row.inputs[name] = control(label, type);
        input.dataset.photoField = name;
        const value = (fields || original?.champs)?.[name];
        if (type === "checkbox") {
          input.checked = value ?? !original;
          input.indeterminate = Boolean(original && value == null);
        }
        else input.value = value ?? "";
      }
      const upload = control(original?.reference_fichier ? "Remplacer l’original" : "Original", "file");
      upload.accept = "image/jpeg,image/png,image/webp";
      if (api.saisie === "terrain") upload.setAttribute("capture","environment");
      const fileName = document.createElement("span");
      row.fileName = fileName;
      fileName.textContent = row.file?.name || "";
      upload.onchange = () => {
        row.file = upload.files[0];
        updatePreview(row);
        if (row.file && original?.reference_fichier) {
          row.inputs.valid.indeterminate = false;
          row.inputs.valid.checked = false;
        }
        fileName.textContent = row.file?.name || "";
        upload.setCustomValidity(row.file?.size > 16 * 1024 * 1024 ? "Taille maximale de 16 Mio." : "");
        changed();
      };
      fieldsHost.append(fileName);
      if (!original || remove) fieldsHost.append(api.button("Retirer la photographie", () => {
        if (row.original && !confirm("Retirer la fiche à l’enregistrement ? Son fichier sera conservé.")) return;
        row.removed = group.hidden = group.disabled = true;
        updatePreview(row);
        changed();
      }));
      if (original && !edit) for (const input of Object.values(row.inputs)) input.disabled = true;
      upload.disabled = !edit;
      group.disabled = removed;
    }
    for (const entry of held?.gallery || (parent?.photos || []).map(original => ({id:original.id, original})))
      add(entry);
    if (mobile && canCreate && edit) {
      const pickers = document.createElement("div");
      pickers.className = "terrain-sheet__choices";
      for (const [label, camera] of [["Photographier",true],["Galerie",false]]) {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/jpeg,image/png,image/webp";
        input.hidden = true;
        if (camera) input.capture = "environment";
        else input.multiple = true;
        input.setAttribute("aria-label",label);
        input.onchange = () => {
          for (const file of input.files) add({fields:{},file});
          input.value = "";
          changed();
        };
        pickers.append(api.button(label,() => input.click()),input);
      }
      block.insertBefore(pickers,list);
    } else if (canCreate) block.append(api.button("Ajouter une photographie", () => {
      add({fields:{}});
      rows.at(-1).inputs.designation.focus();
      changed();
    }));
    function values(row) {
      return Object.fromEntries(metadata.map(([name, , type]) => {
        const input = row.inputs[name];
        return [name, type === "checkbox" ? (input.indeterminate ? null : input.checked) : input.value || (row.original?.champs[name] === "" ? "" : null)];
      }));
    }
    function snapshot(uploads) {
      return rows.filter(r => !r.removed || r.original).map(row => {
        if (row.file) uploads["photo-" + row.id] = row.file;
        return {id:row.id, original:row.original, fields:values(row), removed:row.removed};
      });
    }
    function changes(parentId, context) {
      const result = [];
      for (const row of rows) {
        if (row.removed) {
          if (row.original) {
            if (!remove) throw new Error("Droit de retrait photographique requis. Conservez la saisie.");
            result.push({row, remove:true});
          }
          continue;
        }
        const fields = values(row);
        if (!row.original) fields[link] = parentId;
        else for (const name in fields) {
          if (fields[name] === (row.original.champs[name] ?? null)) delete fields[name];
        }
        if (context === "terrain") {
          if (row.original) delete fields.valid;
          else fields.valid = false;
        }
        if (row.file && (!row.file.size || row.file.size > 16 * 1024 * 1024 ||
            !["image/jpeg","image/png","image/webp"].includes(row.file.type)))
          throw new Error("Original JPEG, PNG ou WebP de 16 Mio au plus attendu.");
        if (Object.keys(fields).length || row.file) {
          if ((row.original ? !edit : !canCreate) || (row.file && !edit))
            throw new Error("Droits photographiques insuffisants. Conservez la saisie.");
          result.push({row, fields});
        }
      }
      return result;
    }
    function creation(batch) {
      return (batch || []).map(({row,fields,remove}) => {
        if (row.original || remove) throw new Error("Une création composite exige de nouvelles photographies.");
        const { [link]: parentId, ...champs } = fields;
        return {creation_id:row.id,champs};
      });
    }
    async function finalize(receipt, live, contexte) {
      for (const row of rows.filter(row => !row.removed)) {
        if (!live()) return;
        row.original ||= receipt.enfants?.[row.id];
        if (!row.original) throw new Error("Référence photographique non confirmée.");
        committed = true;
        if (row.file) {
          try {
            row.original = await api.upload("photos",row.original,"original",row.file,contexte);
          } catch (error) {
            error.photoId = row.id;
            throw error;
          }
          row.file = null;
        }
      }
    }
    function repair(host, error) {
      if (![400,413,415,422].includes(error.status)) return;
      const row = rows.find(row=>row.id === error.photoId && row.file);
      if (!row) return;
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/png,image/webp";
      label.append("Remplacer l’original refusé",input);
      input.onchange = () => {
        const file = input.files[0];
        if (!file) return;
        if (!file.size || file.size > 16 * 1024 * 1024 || !["image/jpeg","image/png","image/webp"].includes(file.type)) {
          input.setCustomValidity("Original JPEG, PNG ou WebP de 16 Mio au plus attendu.");
          input.reportValidity();
          return;
        }
        row.file = file;
        row.fileName.textContent = file.name;
        label.remove();
        changed();
      };
      host.append(label);
      return label;
    }
    async function save(batch, live, contexte) {
      for (const {row, fields, remove} of batch) {
        if (!live()) return;
        if (remove) {
          await api.removePhoto(row.original);
          committed = true;
          row.original = null;
          continue;
        }
        if (Object.keys(fields).length) {
          row.original = await api.mutation("photos", row.original, fields, {contexte,...(row.original ? {} : {creation_id:row.id})});
          committed = true;
        }
        if (row.file && live()) {
          row.original = await api.upload("photos", row.original, "original", row.file,contexte);
          committed = true;
          row.file = null;
        }
      }
    }
    return {snapshot, changes, creation, finalize, repair, save, mountInto(target) { target.append(block); },
      dispose() { for (const row of rows) if (row.previewUrl) URL.revokeObjectURL(row.previewUrl); },
      get committed() { return committed; }, busy(value) { block.disabled = value; }};
  }
  window.PhotoCollection = {create};
})();
