/* Édition de rapports depuis Base et Carte Web, dans la session connectée. */
(() => {
  "use strict";

  const endpoint = family => `/api/base/rapports-${family}`;
  const businessCriteria = [
    ["annee", "Années"], ["commune", "Communes"],
    ["technicien", "Techniciens"], ["prestataire", "Prestataires"],
    ["type", "Types de prestation"], ["statut", "Statuts"], ["achevement", "Achèvement"],
  ];
  const heritageCriteria = [
    ["cours_eau", "Cours d’eau"], ["systemes", "Systèmes d’endiguement"], ["digues", "Digues"],
    ["troncons_virtuels", "Tronçons"], ["ah", "Aménagements hydrauliques"],
    ["ah_ouvrage", "Ouvrages AH"], ["ah_sections", "Cours d’eau AH"],
    ["ah_stockage", "Zones de stockage AH"], ["milieux_naturels", "Milieux naturels"],
  ];
  const prestationCriteria = [...businessCriteria, ...heritageCriteria];
  const structural = new Set(heritageCriteria.map(([key]) => key));
  const chains = [
    ["systemes", "digues", "troncons_virtuels"],
    ["ah", "ah_ouvrage"], ["ah", "ah_sections"], ["ah", "ah_stockage"],
  ];
  const format = new Intl.NumberFormat("fr-FR");
  const normalize = value => String(value).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr");
  const isActive = job => ["attente", "encours"].includes(job?.etat);
  const groupingError = "Choisissez des niveaux distincts et compatibles dans l’ordre du patrimoine.";
  const pageSize = 60;

  function validGroups(run, groups) {
    if (run.family === "desordres") {
      const heritage = groups.filter(group => group in run.ancestry);
      return new Set(groups).size === groups.length &&
        heritage.every((group, i) => !i || run.ancestry[group].includes(heritage[i - 1]));
    }
    if (new Set(groups).size !== groups.length) return false;
    const heritage = groups.filter(group => structural.has(group));
    return heritage.length < 2 || chains.some(chain =>
      heritage.every((group, index) => chain.includes(group) &&
        (!index || chain.indexOf(heritage[index - 1]) < chain.indexOf(group))));
  }

  function reportDialog(host) {
    const template = host.ownerDocument.createElement("template");
    template.innerHTML = `<dialog id="prestation-report" class="app-modal-dialog prestation-report" aria-labelledby="prestation-report-title">
      <header class="app-modal-header">
        <h2 id="prestation-report-title">Éditer un rapport</h2>
        <button type="button" class="app-modal-close" data-report-close aria-label="Fermer l’éditeur" autofocus>×</button>
      </header>
      <label class="prestation-report-family">Famille
        <select data-report-family><option value="prestations">Prestations</option><option value="desordres">Désordres</option></select>
      </label>
      <fieldset class="prestation-report-settings" data-report-settings aria-label="Configuration du rapport" disabled>
        <div class="prestation-report-configuration">
          <label>Type de rapport
            <select data-report-type>
              <option value="fiches">Rapport détaillé</option>
              <option value="synthese">Rapport synthétique</option>
            </select>
          </label>
          <label data-report-map-option hidden>Cartographie
            <select data-report-map><option value="avec">Avec carte</option><option value="sans">Sans carte</option></select>
          </label>
          <label>Fond cartographique
            <select data-report-background>
              <option value="epure">IGN Plan Épuré</option>
              <option value="orthophoto">IGN Orthophotographies</option>
              <option value="sans">Sans fond</option>
            </select>
          </label>
        </div>
        <div class="prestation-report-configuration" data-report-photos hidden>
          <label>Photographies <select data-report-photo-mode></select></label>
          <label data-report-photo-quantity hidden>Nombre par fiche
            <input data-report-photo-count type="number" min="2" max="600" step="2" value="4" required>
          </label>
          <p data-report-photo-warning hidden>Plus de deux photographies peuvent produire une fiche sur plusieurs pages.</p>
        </div>
        <fieldset class="prestation-report-groups" data-report-groups hidden>
          <legend>Regroupements</legend>
          <div class="prestation-report-configuration">
            <label>Niveau 1 <select data-report-group></select></label>
            <label>Niveau 2 <select data-report-group></select></label>
            <label>Niveau 3 <select data-report-group></select></label>
          </div>
        </fieldset>
        <div class="prestation-report-filter-title">
          <h3>Présélection</h3>
          <button type="button" data-report-clear>Réinitialiser les filtres</button>
        </div>
        <p class="prestation-report-note" data-report-filter-help></p>
        <div class="prestation-report-filters" data-report-filters></div>
      </fieldset>
      <footer class="prestation-report-footer">
        <div>
          <strong data-report-count aria-live="polite"></strong>
          <p data-report-selection class="prestation-report-selection"></p>
          <p data-report-message role="status"></p>
          <progress data-report-progress aria-label="Progression de la génération" hidden></progress>
        </div>
        <div class="app-modal-actions prestation-report-actions">
          <button type="button" class="secondary" data-report-retry hidden>Réessayer</button>
          <button type="button" class="secondary" data-report-cancel hidden>Annuler la génération</button>
          <button type="button" data-report-generate disabled>Générer le PDF</button>
          <button type="button" data-report-download hidden>Télécharger le PDF</button>
        </div>
      </footer>
    </dialog>`;
    const dialog = template.content.firstElementChild;
    host.append(dialog);
    return dialog;
  }

  function mount({host, button, request, getContext, closeMenu, returnFocus, onCommand}) {
    const dialog = reportDialog(host);
    const control = key => dialog.querySelector(`[data-report-${key}]`);
    const settings = control("settings");
    const filters = control("filters");
    const type = control("type");
    const family = control("family");
    const photoOption = control("photos");
    const photos = control("photo-mode");
    const photoCount = control("photo-count");
    const photoQuantity = control("photo-quantity");
    const filterHelp = control("filter-help");
    const background = control("background");
    const mapOption = control("map-option");
    const map = control("map");
    const photoWarning = control("photo-warning");
    const grouping = control("groups");
    const levels = [...dialog.querySelectorAll("[data-report-group]")];
    const countLabel = control("count");
    const selection = control("selection");
    const message = control("message");
    const progress = control("progress");
    const generate = control("generate");
    const cancel = control("cancel");
    const download = control("download");
    const retry = control("retry");
    let editor = null;

    function setAxes(run, axes) {
      for (const select of levels) {
        select.replaceChildren(new Option("Aucun regroupement", ""));
        for (const [key,label] of axes) select.add(new Option(label,key));
      }
      configureGroups(run);
    }

    const current = run => editor === run && dialog.open && getContext() === run.context;
    const jobPath = (run,id) => `${run.api}/taches/${encodeURIComponent(id)}`;

    function notify(run, text = "", error = false, onRetry = null) {
      if (!current(run)) return;
      DisorderReports.setStatus(message, text, error);
      run.retry = onRetry;
      retry.hidden = !onRetry;
    }

    function update(run) {
      const active = isActive(run.job);
      family.disabled = run.starting || active;
      photoOption.hidden = type.value !== "fiches";
      photoQuantity.hidden = photos.value !== "custom";
      photoWarning.hidden = photoOption.hidden || !(photos.value === "all" || photos.value === "custom" && photoCount.valueAsNumber > 2);
      mapOption.hidden = type.value !== "synthese";
      background.disabled = !mapOption.hidden && map.value === "sans";
      settings.disabled = !run.options || run.starting || active;
      generate.disabled = !run.count?.effectif || run.starting || active || run.downloading ||
        (!photoOption.hidden && !photoQuantity.hidden && !photoCount.validity.valid);
      cancel.hidden = !active;
      cancel.disabled = run.cancelling;
      download.hidden = run.job?.etat !== "termine";
      download.disabled = run.downloading;
      progress.hidden = !active;
      if (active && Number(run.job.total) > 0) {
        progress.max = Number(run.job.total);
        progress.value = Number(run.job.faits) || 0;
      } else {
        progress.removeAttribute("value");
      }
      if (run.count) {
        const n = run.count.effectif;
        const noun = run.family === "desordres" ? "désordre sélectionné" : "prestation sélectionnée";
        countLabel.textContent = `${format.format(n)} ${n > 1 ? noun.replace(" ", "s ") + "s" : noun}`;
      } else {
        countLabel.textContent = run.counting ? "Comptage en cours…" : "";
      }
      selection.textContent = run.criteria.flatMap(([key, title]) => {
        const n = run.selected.get(key).size;
        return n ? [`${title} (${format.format(n)})`] : [];
      }).join(" · ");
    }

    async function read(url, options) {
      const response = await request(url, options);
      if (response.ok) return response;
      const body = await response.json().catch(() => ({}));
      const detail = body.detail;
      const text = typeof detail === "string" ? detail : detail?.message;
      throw Object.assign(new Error(text || "Rapport indisponible."), {code: detail?.code, status: response.status});
    }

    async function json(url, options) {
      const response = await read(url, options);
      return response.json();
    }

    function post(payload, signal) {
      return {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload), signal};
    }

    function selectedGroups() {
      return type.value === "synthese" ? levels.map(level => level.value).filter(Boolean) : [];
    }

    function configureGroups(run) {
      levels.forEach((select, position) => {
        select.disabled = position > 0 && !levels[position - 1].value;
        for (const option of select.options) {
          if (!option.value) continue;
          const proposed = levels.map((level, index) => index === position ? option.value : level.value);
          option.disabled = !validGroups(run, proposed.filter(Boolean));
        }
      });
    }

    function payload(run) {
      const filtres = {};
      for (const [key, selected] of run.selected) {
        if (selected.size) filtres[key] = [...selected];
      }
      if (run.family === "desordres") filtres.etat = [...run.selected.get("etat")];
      return {filtres, regroupements:selectedGroups()};
    }

    function segmentInScope(run, segment) {
      const systems = run.selected.get("systemes");
      const dikes = run.selected.get("digues");
      return (!systems.size || systems.has(String(segment.systeme_id))) &&
        (!dikes.size || dikes.has(String(segment.digue_id)));
    }

    function displayChoices(run, picker, restoreFocus = false) {
      const {key, list, search, picked, more} = picker;
      const selected = run.selected.get(key);
      const query = normalize(search?.value.trim() || "");
      const options = run.options[key] || [];
      const visible = [];
      const retained = [];
      for (const option of options) {
        const compatible = key !== "troncons_virtuels" || segmentInScope(run, option);
        if (selected.has(option.id)) retained.push({option, compatible});
        else if (compatible && normalize(option.label).includes(query)) visible.push({option, compatible});
      }
      const focus = restoreFocus && list.contains(document.activeElement) ? document.activeElement.value : null;
      const nodes = [...retained, ...visible.slice(0, picker.limit)].map(({option, compatible}) => {
        const label = document.createElement("label");
        const box = document.createElement("input");
        const caption = document.createElement("span");
        box.type = "checkbox";
        box.value = option.id;
        box.checked = selected.has(option.id);
        caption.textContent = option.label;
        label.append(box, caption);
        if (!compatible) {
          const note = document.createElement("small");
          note.textContent = "Hors des SE ou digues sélectionnés";
          caption.append(note);
        }
        box.addEventListener("change", () => {
          if (box.checked) selected.add(option.id);
          else selected.delete(option.id);
          picked.textContent = selected.size ? `(${format.format(selected.size)})` : "";
          if (key === "troncons_virtuels" && (!compatible || !normalize(option.label).includes(query)))
            displayChoices(run, picker, true);
          if (run.pickers.has("troncons_virtuels") && (key === "systemes" || key === "digues"))
            displayChoices(run, run.pickers.get("troncons_virtuels"));
          scheduleCount(run);
        });
        return label;
      });
      if (!nodes.length) {
        const empty = document.createElement("p");
        empty.textContent = "Aucun choix";
        list.replaceChildren(empty);
      } else {
        list.replaceChildren(...nodes);
      }
      picked.textContent = selected.size ? `(${format.format(selected.size)})` : "";
      more.hidden = visible.length <= picker.limit;
      if (focus) {
        const control = [...list.querySelectorAll("input")].find(input => input.value === focus) || search || list;
        control.focus();
      }
    }

    function makePicker(run, key, title) {
      const field = document.createElement("fieldset");
      field.className = "prestation-report-picker";
      field.dataset.reportCriterion = key;
      const legend = document.createElement("legend");
      const picked = document.createElement("span");
      legend.textContent = title;
      legend.append(" ", picked);
      const list = document.createElement("div");
      list.className = "prestation-report-picker-choices";
      list.tabIndex = 0;
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", `Valeurs · ${title}`);
      const more = document.createElement("button");
      more.type = "button";
      more.textContent = "Afficher plus de choix";
      more.setAttribute("aria-label", `Afficher plus de choix · ${title}`);
      const search = (run.options[key]?.length || 0) > 6 ? document.createElement("input") : null;
      const picker = {key, search, list, picked, more, limit:pageSize};
      field.append(legend);
      if (search) {
        search.type = "search";
        search.placeholder = "Rechercher…";
        search.setAttribute("aria-label", `Rechercher · ${title}`);
        search.addEventListener("input", () => {
          picker.limit = pageSize;
          displayChoices(run, picker);
          list.scrollTop = 0;
        });
        field.append(search);
      }
      more.addEventListener("click", () => {
        const displayed = list.querySelectorAll("input").length;
        picker.limit += pageSize;
        displayChoices(run, picker);
        const firstNew = list.querySelectorAll("input")[displayed];
        if (more.hidden) firstNew?.focus();
      });
      field.append(list, more);
      run.pickers.set(key, picker);
      displayChoices(run, picker);
      return field;
    }

    async function loadOptions(run) {
      notify(run, "Chargement des critères…");
      try {
        const {options, axes, ascendance} = await json(run.api + "/options", {signal:run.abort.signal});
        if (!current(run)) return;
        const context = run.target;
        if (context?.key === "objet") options.objet = [{id:context.id, label:context.label}];
        run.criteria = run.family === "prestations" ? [...prestationCriteria] : Object.entries(axes);
        if (options.objet) run.criteria.unshift(["objet", "Objet présélectionné"]);
        run.ancestry = ascendance || {};
        run.selected = new Map(run.criteria.map(([key]) => [key, new Set()]));
        if (run.family === "desordres" && context?.key !== "objet") run.selected.get("etat").add("actif");
        if (context && run.selected.has(context.key)) run.selected.get(context.key).add(context.id);
        else if (context) filterHelp.textContent += " Le patrimoine précédent ne constitue pas un critère de cette famille.";

        setAxes(run, run.family === "prestations" ? prestationCriteria.filter(([key]) => key !== "achevement") : Object.entries(axes));
        run.options = Object.fromEntries(run.criteria.map(([key]) => [key, (options[key] || []).map(option =>
          ({...option, id: key === "annee" ? Number(option.id) : String(option.id)}))]));
        filters.replaceChildren(...run.criteria.map(([key, title]) => makePicker(run, key, title)));
        scheduleCount(run, {immediate:true});
      } catch (error) {
        if (error.name !== "AbortError")
          notify(run, DisorderReports.reportErrorMessage(error), true, () => loadOptions(run));
      }
    }

    async function count(run, signal, notice) {
      try {
        const result = await json(run.api + "/compter", post(payload(run), signal));
        if (!current(run) || signal.aborted) return;
        run.count = result;
        notify(run, notice || (result.effectif ? "" : "Aucun résultat pour ces critères."));
      } catch (error) {
        if (error.name !== "AbortError")
          notify(run, DisorderReports.reportErrorMessage(error), true, () => scheduleCount(run, {immediate:true}));
      } finally {
        if (current(run) && !signal.aborted) {
          run.counting = false;
          update(run);
        }
      }
    }

    function discardResult(run) {
      if (run.job && !isActive(run.job)) run.job = null;
    }

    function scheduleCount(run, {immediate = false, notice = ""} = {}) {
      if (!current(run)) return;
      clearTimeout(run.timer);
      run.countAbort?.abort();
      run.count = null;
      discardResult(run);
      const valid = validGroups(run, selectedGroups());
      run.counting = valid;
      notify(run, valid ? notice : groupingError, !valid);
      update(run);
      if (!valid) return;
      run.countAbort = new AbortController();
      const signal = AbortSignal.any([run.abort.signal, run.countAbort.signal]);
      if (immediate) void count(run, signal, notice);
      else run.timer = setTimeout(() => void count(run, signal, notice), 250);
    }

    function reportJob(run, job) {
      run.job = job;
      update(run);
      if (job.etat === "termine") notify(run, "Le PDF est prêt à être téléchargé.");
      else if (job.etat === "annule") notify(run, "Génération annulée.");
      else if (job.etat === "echec") notify(run, job.message || "La génération a échoué.", true);
      else notify(run, job.etape || (job.etat === "attente" ? "Génération en attente…" : "Génération en cours…"));
    }

    async function poll(run) {
      if (run.polling) return;
      run.polling = true;
      try {
        while (current(run) && isActive(run.job)) {
          await new Promise(resolve => setTimeout(resolve, 600));
          if (!current(run) || !isActive(run.job) || run.cancelling) return;
          const id = run.job.id;
          try {
            const job = await json(jobPath(run,id), {signal:run.abort.signal});
            if (!current(run) || run.job.id !== id || !isActive(run.job)) return;
            if (!run.cancelling) reportJob(run, job);
          } catch (error) {
            if (current(run) && error.status === 404) {
              run.job = null;
              update(run);
              notify(run, error.message, true);
              return;
            }
            if (error.name !== "AbortError")
              notify(run, DisorderReports.reportErrorMessage(error), true, () => poll(run));
            return;
          }
        }
      } finally {
        run.polling = false;
      }
    }

    function abandon(run,id) {
      if (run.context === getContext()) void read(jobPath(run,id), {method:"DELETE"}).catch(() => {});
    }

    async function generateReport(run) {
      if (!current(run) || !run.count?.effectif || run.starting || isActive(run.job)) return;
      run.starting = true;
      discardResult(run);
      update(run);
      notify(run, "Préparation des données…");
      try {
        const job = await json(run.api + "/taches", post({
          ...payload(run), type:type.value, fond:background.value, revision:run.count.revision,
          include_maps:type.value === "fiches" || map.value === "avec",
          photo_count:type.value !== "fiches" || photos.value === "2" ? 2 : photos.value === "all" ? null : photoCount.valueAsNumber,
        }));
        if (!current(run)) {
          if (isActive(job)) abandon(run,job.id);
          return;
        }
        reportJob(run, job);
        void poll(run);
      } catch (error) {
        if (!current(run) || error.name === "AbortError") return;
        if (error.code === "revision_obsolete") {
          scheduleCount(run, {immediate:true, notice:"Le périmètre a changé. Vérifiez le nouvel effectif."});
        } else {
          notify(run, DisorderReports.reportErrorMessage(error), true);
        }
      } finally {
        if (current(run)) {
          run.starting = false;
          update(run);
        }
      }
    }

    async function cancelReport(run) {
      if (!current(run) || !isActive(run.job) || run.cancelling) return;
      run.cancelling = true;
      update(run);
      notify(run, "Annulation en cours…");
      try {
        const job = await json(jobPath(run,run.job.id), {method:"DELETE", signal:run.abort.signal});
        if (current(run)) reportJob(run, job);
      } catch (error) {
        if (current(run) && error.status === 404) run.job = null;
        if (error.name !== "AbortError") notify(run, DisorderReports.reportErrorMessage(error), true);
      } finally {
        if (current(run)) {
          run.cancelling = false;
          update(run);
          if (isActive(run.job)) void poll(run);
        }
      }
    }

    async function downloadReport(run) {
      if (!current(run) || run.job?.etat !== "termine" || run.downloading) return;
      run.downloading = true;
      update(run);
      const job = run.job;
      try {
        const response = await read(jobPath(run,job.id) + "/pdf", {
          signal:run.abort.signal, headers:{Accept:"application/pdf"},
        });
        await DisorderReports.downloadResponse(response, {
          fallback:type.value === "fiches" ? "fiches-prestations.pdf" : "rapport-synthetique.pdf",
          isCurrent:() => current(run) && run.job === job,
        });
        if (run.job === job) notify(run, "Le PDF a été téléchargé.");
      } catch (error) {
        if (error.code === "revision_obsolete") {
          scheduleCount(run, {immediate:true, notice:"Le périmètre a changé. Vérifiez le nouvel effectif."});
        } else if (error.name !== "AbortError") {
          if (current(run) && error.status === 404) discardResult(run);
          notify(run, DisorderReports.reportErrorMessage(error), true);
        }
      } finally {
        if (current(run)) {
          run.downloading = false;
          update(run);
        }
      }
    }

    function dismiss(restoreFocus = false) {
      const run = editor;
      if (!run) return;
      editor = null;
      clearTimeout(run.timer);
      run.abort.abort();
      if (isActive(run.job)) abandon(run,run.job.id);
      dialog.close();
      filters.replaceChildren();
      if (restoreFocus && getContext() === run.context) (run.trigger?.isConnected ? run.trigger : returnFocus).focus();
    }

    function init(familyKey, context, target, trigger) {
      editor = {context, family:familyKey, api:endpoint(familyKey), target, trigger, abort:new AbortController(),
        count:null, options:null, criteria:[], ancestry:{}, selected:new Map(), pickers:new Map()};
      family.value = familyKey;
      const modes = [["2","Deux photographies"],["custom","Nombre personnalisé"],["all","Toutes les photographies"]];
      photos.replaceChildren(...modes.map(([value,label]) => new Option(label,value)));
      photos.value = "2";
      photoCount.value = "4";
      grouping.hidden = type.value !== "synthese";
      filterHelp.textContent = familyKey === "desordres"
        ? "Les choix d’un même critère s’ajoutent. Les critères différents se croisent. Sans état coché, tous les désordres sont retenus."
        : "Les choix d’un même critère s’ajoutent. Les critères différents se croisent. Seul le statut « Terminé » indique une prestation achevée.";
      setAxes(editor, []);
      update(editor);
      void loadOptions(editor);
    }

    function open(familyKey = "prestations", target = null, trigger = returnFocus) {
      const context = getContext();
      if (!context || editor) return;
      closeMenu();
      type.value = "fiches";
      background.value = "epure";
      map.value = "avec";
      dialog.showModal();
      init(familyKey, context, target, trigger);
    }

    family.addEventListener("change", () => {
      const run = editor;
      if (!run) return;
      clearTimeout(run.timer);
      run.abort.abort();
      filters.replaceChildren();
      init(family.value, run.context, run.target?.key === "objet" ? null : run.target, run.trigger);
    });
    function photoSettingsChanged() {
      discardResult(editor);
      notify(editor);
      update(editor);
    }
    photos.addEventListener("change", photoSettingsChanged);
    map.addEventListener("change", photoSettingsChanged);
    photoCount.addEventListener("input", photoSettingsChanged);
    control("close").addEventListener("click", () => dismiss(true));
    dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(true); });
    control("clear").addEventListener("click", () => {
      for (const set of editor.selected.values()) set.clear();
      editor.selected.get("etat")?.add("actif");
      for (const picker of editor.pickers.values()) {
        if (picker.search) picker.search.value = "";
        picker.limit = pageSize;
        displayChoices(editor, picker);
      }
      scheduleCount(editor);
    });
    grouping.addEventListener("change", () => {
      const missing = levels.findIndex(level => !level.value);
      if (missing >= 0) levels.slice(missing + 1).forEach(level => { level.value = ""; });
      configureGroups(editor);
      scheduleCount(editor);
    });
    type.addEventListener("change", () => {
      grouping.hidden = type.value !== "synthese";
      scheduleCount(editor);
    });
    background.addEventListener("change", () => {
      discardResult(editor);
      notify(editor);
      update(editor);
    });
    retry.addEventListener("click", () => editor.retry?.());
    generate.addEventListener("click", () => void generateReport(editor));
    cancel.addEventListener("click", () => void cancelReport(editor));
    download.addEventListener("click", () => void downloadReport(editor));
    button.addEventListener("click", () => onCommand ? onCommand() : open());
    return {open, reset:dismiss};
  }

  window.PrestationReports = {mount};
})();
