/* Import SIG sur la connexion individuelle de Carte. */
(() => {
  "use strict";
  const api = "/api/import-sig";
  const territories = new Set(["communes","contour_administratif","bassin_hydrographique"]);
  const pendingKey = "gemapi:import-sig:operation";

  function mount({dialog, request, onImported}) {
    const get = name => dialog.querySelector("[data-sig-" + name + "]");
    const file = get("file"), layer = get("layer"), family = get("family");
    const mapping = get("mapping"), status = get("status"), preview = get("preview");
    const inspect = get("inspect"), validate = get("validate"), confirm = get("confirm");
    const recovered = get("recover"), fields = new Map();
    const zip = get("zip");
    let source, catalog, selection, operation, busy, changed = 0;

    function clearPlan() {
      operation = null;
      preview.replaceChildren();
      confirm.disabled = true;
    }

    async function read(path, options) {
      const response = await request(path, options);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = typeof data.detail === "string" ? data.detail : data.detail?.message;
        throw new Error(detail || "Requête SIG refusée (" + response.status + "). Vérifiez la source et les correspondances.");
      }
      return data;
    }

    function line(parent, tag, text) {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    }

    function transfer(enabled) {
      busy = enabled;
      for (const element of dialog.querySelectorAll("input,select,[data-sig-inspect],[data-sig-validate],[data-sig-recover]"))
        element.disabled = enabled;
      confirm.disabled = enabled || !operation;
      validate.disabled = enabled || !source || !family.value || (zip.hidden && !layer.value);
      recovered.hidden = !sessionStorage.getItem(pendingKey);
    }

    async function task(work) {
      if (busy) return;
      transfer(true);
      const sequence = changed;
      try {
        await work(() => sequence === changed);
      } catch (error) {
        if (sequence === changed) status.textContent = error.message;
      } finally {
        if (sequence === changed) transfer(false);
      }
    }

    function reset() {
      changed += 1;
      source = catalog = selection = null;
      clearPlan(); fields.clear(); mapping.replaceChildren();
      file.value = ""; layer.replaceChildren(); family.replaceChildren();
      layer.closest("label").hidden = false;
      get("zip-layer").value = "";
      get("couchestate").textContent = "";
      zip.hidden = true; status.textContent = "";
      transfer(false);
    }

    function setFamilyChoices() {
      const isZip = !zip.hidden;
      family.replaceChildren(new Option("Choisir la famille cible", ""));
      for (const candidate of catalog?.familles || []) {
        if (!candidate.autorise || (isZip && !territories.has(candidate.famille))) continue;
        family.add(new Option(candidate.etape + " · " + candidate.libelle,candidate.famille));
      }
    }

    async function open() {
      if (dialog.open) return;
      reset();
      dialog.showModal();
      await task(async current => {
        const data = await read(api + "/cibles");
        if (!current()) return;
        catalog = data;
        setFamilyChoices();
        status.textContent = "SCR de destination · EPSG:" + catalog.scr;
        if (!catalog.familles.some(candidate => candidate.autorise))
          status.textContent = "Le compte ne dispose d’aucun droit d’import.";
      });
    }

    function close() {
      dialog.close();
      reset();
    }

    function showMapping(descriptor) {
      const names = selection.champs;
      for (const field of descriptor.champs) {
        const name = field.name;
        const row = line(mapping,"tr","");
        const caption = line(row,"th",field.label + (field.required ? " *" : ""));
        caption.scope = "row";
        if (field.reference) line(caption,"small",field.reference);
        const mode = document.createElement("select");
        mode.setAttribute("aria-label","Source pour " + field.label);
        const keep = field.default !== undefined ? "Défaut · " + (field.default_label || field.default) : "Non mappé";
        mode.add(new Option(keep,""));
        for (const column of names)
          mode.add(new Option(column,"col:" + column));
        const matched = names.filter(column => column.toLowerCase()===name);
        if (matched.length === 1 && name !== "id") mode.value = "col:" + matched[0];
        line(row,"td","").append(mode);
        const details = line(row,"td","");
        const exact = document.createElement("input");
        exact.type = "checkbox";
        const resolution = document.createElement("label");
        resolution.append(exact," Résoudre par libellé exact");
        if (field.reference) details.append(resolution);
        const update = () => {
          resolution.hidden = !mode.value;
          clearPlan();
        };
        mode.addEventListener("change",update);
        details.addEventListener("input",clearPlan);
        fields.set(name,{mode,exact});
        update();
      }
    }

    function choose() {
      clearPlan(); fields.clear(); mapping.replaceChildren();
      selection = source?.couches.find(item => item.nom === layer.value);
      const info = get("couchestate");
      info.textContent = selection ? [
        selection.type, selection.scr ? "EPSG:" + selection.scr : selection.spatiale ? "SCR inconnu" : "",
        selection.effectif + " lignes",
      ].filter(Boolean).join(" · ") : "";
      if (!zip.hidden || !selection || !family.value) { transfer(false); return; }
      void task(async current => {
        const descriptor = await read(api + "/cibles/" + encodeURIComponent(family.value));
        if (!current()) return;
        status.textContent = (Boolean(descriptor.geometrie)===selection.spatiale || descriptor.geometrie_facultative && !selection.spatiale)
          ? "Vérifiez les correspondances. Les champs protégés sont gérés par PostgreSQL."
          : "Cette couche est incompatible avec la nature spatiale ou attributaire de la cible.";
        if (family.value === "troncons_virtuels" && selection.champs.some(column => ["date_debut", "date_fin"].includes(column.toLowerCase()))) {
          status.textContent += " Les dates de suivi de la source ne sont plus des champs des tronçons.";
        }
        showMapping(descriptor);
      });
    }

    file.addEventListener("change",() => {
      source = selection = null;
      layer.replaceChildren(); mapping.replaceChildren(); fields.clear();
      clearPlan();
      zip.hidden = !/\.zip$/i.test(file.files[0]?.name || "");
      layer.closest("label").hidden = !zip.hidden;
      get("couchestate").textContent = "";
      setFamilyChoices(); transfer(false);
    });
    inspect.onclick = () => void task(async current => {
      if (!file.files.length) throw new Error("Choisissez un fichier SIG.");
      status.textContent = "Lecture du catalogue…";
      const fileEntry = file.files[0];
      const data = await read(api + "/source?" + new URLSearchParams({fichier:fileEntry.name}), {
        method:"POST",body:fileEntry,headers:{"Content-Type":"application/octet-stream"},
      });
      if (!current()) return;
      source = data;
      layer.replaceChildren(new Option("Choisir explicitement une couche", ""));
      for (const item of data.couches)
        layer.add(new Option([item.nom,item.type,item.scr ? "EPSG:" + item.scr : "",item.effectif].filter(v => v!=="").join(" · "),item.nom));
      status.textContent = data.format === "zip" ? "Choisissez la famille territoriale. L’archive sera contrôlée à la prévalidation."
        : "Choisissez une couche et une famille.";
      clearPlan(); fields.clear(); mapping.replaceChildren();
    });
    layer.onchange = family.onchange = choose;
    get("zip-layer").oninput = clearPlan;

    function showPreview(data) {
      status.textContent = data.admissibles + (data.admissibles === 1 ? " ligne admissible sur " : " lignes admissibles sur ") +
        data.entites + (data.nombre_erreurs ? " · " + data.nombre_erreurs +
          (data.nombre_erreurs === 1 ? " erreur bloquante" : " erreurs bloquantes") : "");
      if (data.remplacement)
        line(preview,"p","Entités actuellement présentes dans la cible · " + data.remplacement.effectif);
      if (data.avertissements.length) {
        line(preview,"h3","Avertissements");
        const warnings = line(preview,"ul","");
        for (const {message,effectif} of data.avertissements)
          line(warnings,"li",message + " · " + effectif + (effectif === 1 ? " objet" : " objets"));
      }
      if (data.erreurs.length) {
        line(preview,"h3","Erreurs bloquantes");
        const errors = line(preview,"ul","");
        const groups = new Map();
        for (const {ligne,champ,message} of data.erreurs) {
          const diagnostic = [champ,message].filter(Boolean).join(" · ");
          if (!groups.has(diagnostic)) groups.set(diagnostic,[]);
          groups.get(diagnostic).push(ligne);
        }
        for (const [diagnostic,lines] of groups) {
          const location = (lines.length === 1 ? "Ligne " : "Lignes ") + lines.join(", ");
          line(errors,"li",location + " · " + diagnostic);
        }
        if (data.nombre_erreurs > data.erreurs.length)
          line(preview,"p","Seuls les " + data.erreurs.length + " premiers diagnostics sont affichés.");
      }
      const {colonnes,lignes} = data.apercu;
      if (lignes.length) {
        const details = line(preview,"details","");
        line(details,"summary","Aperçu des données");
        const scroll = line(details,"div","");
        scroll.className = "sig-preview-scroll";
        const table = line(scroll,"table","");
        table.className = "data-grid-table";
        const head = line(table.createTHead(),"tr","");
        for (const label of ["Ligne",...colonnes])
          line(head,"th",label).scope = "col";
        const body = table.createTBody();
        for (const {ligne,valeurs} of lignes) {
          const row = line(body,"tr","");
          line(row,"th",ligne).scope = "row";
          for (const value of valeurs)
            line(row,"td",value === "" ? "Vide" : value === null ? "Inconnu" :
              value === true ? "Oui" : value === false ? "Non" : value);
        }
      }
      preview.scrollIntoView({block:"nearest"});
    }

    validate.onclick = () => void task(async current => {
      clearPlan();
      status.textContent = "Prévalidation en cours…";
      const champs = {};
      for (const [name,{mode,exact}] of fields) {
        if (!mode.value) continue;
        champs[name] = {colonne:mode.value.slice(4),par_libelle:exact.checked};
      }
      const couche = zip.hidden ? layer.value : get("zip-layer").value.trim();
      const data = await read(api + "/source/" + source.source + "/prevalider", {
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({famille:family.value,couche,champs}),
      });
      if (!current()) return;
      operation = data.operation || null;
      showPreview(data);
    });

    function success(result) {
      sessionStorage.removeItem(pendingKey);
      clearPlan();
      status.textContent = result.effectif + " entités après import · " + result.operation;
      onImported(result.famille);
    }

    confirm.onclick = () => void task(async current => {
      if (!operation) return;
      if (!window.confirm("Confirmer cette importation et le bilan affiché ?")) return;
      sessionStorage.setItem(pendingKey,operation);
      const result = await read(api + "/operations/" + operation + "/confirmer",{method:"POST"});
      if (current()) success(result);
    });
    recovered.onclick = () => void task(async current => {
      const pending = sessionStorage.getItem(pendingKey);
      if (!pending) return;
      const result = await read(api + "/operations/" + encodeURIComponent(pending));
      if (current()) success(result);
    });
    get("close").onclick = close;
    dialog.addEventListener("cancel",event => {event.preventDefault(); close();});
    return {open,close};
  }

  window.SigImport = {mount};
})();
