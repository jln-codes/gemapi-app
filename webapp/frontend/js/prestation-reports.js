/* Édition de rapports depuis Base, dans le contexte de la session connectée. */
(() => {
  "use strict";

  const api = "/api/base/rapports-prestations";
  const businessCriteria = [
    ["annee", "Années"], ["commune", "Communes"],
    ["technicien", "Techniciens"], ["prestataire", "Prestataires"],
    ["type", "Types de prestation"], ["statut", "Statuts"], ["achevement", "Achèvement"],
  ];
  const heritageCriteria = [
    ["cours_eau", "Cours d’eau"], ["systemes", "Systèmes d’endiguement"], ["digues", "Digues"],
    ["troncons_virtuels", "Tronçons virtuels"], ["ah", "Aménagements hydrauliques"],
    ["ah_ouvrage", "Ouvrages constitutifs AH"], ["ah_sections", "Sections AH"],
    ["ah_stockage", "Stockages AH"], ["sites_terrestres", "Sites terrestres"],
  ];
  const criteria = [...businessCriteria, ...heritageCriteria];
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

  function validGroups(groups) {
    if (new Set(groups).size !== groups.length) return false;
    const heritage = groups.filter(group => structural.has(group));
    return heritage.length < 2 || chains.some(chain =>
      heritage.every((group, index) => chain.includes(group) &&
        (!index || chain.indexOf(heritage[index - 1]) < chain.indexOf(group))));
  }

  function mount({dialog, button, request, getContext, closeMenu, returnFocus}) {
    const control = key => dialog.querySelector(`[data-report-${key}]`);
    const settings = control("settings");
    const filters = control("filters");
    const type = control("type");
    const background = control("background");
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

    for (const select of levels) {
      select.add(new Option("Aucun regroupement", ""));
      const business = document.createElement("optgroup");
      const heritage = document.createElement("optgroup");
      business.label = "Critères métier";
      heritage.label = "Patrimoine structurant";
      for (const [key, label] of criteria) {
        if (key !== "achevement") (structural.has(key) ? heritage : business).append(new Option(label, key));
      }
      select.append(business, heritage);
    }

    const current = run => editor === run && dialog.open && getContext() === run.context;
    const jobPath = id => `${api}/taches/${encodeURIComponent(id)}`;

    function notify(run, text = "", error = false, onRetry = null) {
      if (!current(run)) return;
      DisorderReports.setStatus(message, text, error);
      run.retry = onRetry;
      retry.hidden = !onRetry;
    }

    function update(run) {
      const active = isActive(run.job);
      settings.disabled = !run.options || run.starting || active;
      generate.disabled = !run.count?.effectif || run.starting || active || run.downloading;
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
        countLabel.textContent = `${format.format(n)} prestation${n > 1 ? "s" : ""} sélectionnée${n > 1 ? "s" : ""}`;
      } else {
        countLabel.textContent = run.counting ? "Comptage en cours…" : "";
      }
      selection.textContent = criteria.flatMap(([key, title]) => {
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

    function configureGroups() {
      levels.forEach((select, position) => {
        select.disabled = position > 0 && !levels[position - 1].value;
        for (const option of select.options) {
          if (!option.value) continue;
          const proposed = levels.map((level, index) => index === position ? option.value : level.value);
          option.disabled = !validGroups(proposed.filter(Boolean));
        }
      });
    }

    function payload(run) {
      const filtres = {};
      for (const [key, selected] of run.selected) {
        if (selected.size) filtres[key] = [...selected];
      }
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
          if (key === "systemes" || key === "digues")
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
        const {options} = await json(api + "/options", {signal:run.abort.signal});
        if (!current(run)) return;
        run.options = Object.fromEntries(criteria.map(([key]) => [key, (options[key] || []).map(option =>
          ({...option, id: key === "annee" ? Number(option.id) : String(option.id)}))]));
        filters.replaceChildren(...criteria.map(([key, title]) => makePicker(run, key, title)));
        scheduleCount(run, {immediate:true});
      } catch (error) {
        if (error.name !== "AbortError")
          notify(run, DisorderReports.reportErrorMessage(error), true, () => loadOptions(run));
      }
    }

    async function count(run, signal, notice) {
      try {
        const result = await json(api + "/compter", post(payload(run), signal));
        if (!current(run) || signal.aborted) return;
        run.count = result;
        notify(run, notice || (result.effectif ? "" : "Aucune prestation ne correspond aux filtres."));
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
      const valid = validGroups(selectedGroups());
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
            const job = await json(jobPath(id), {signal:run.abort.signal});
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

    function abandon(id, context) {
      if (context === getContext()) void read(jobPath(id), {method:"DELETE"}).catch(() => {});
    }

    async function generateReport(run) {
      if (!current(run) || !run.count?.effectif || run.starting || isActive(run.job)) return;
      run.starting = true;
      discardResult(run);
      update(run);
      notify(run, "Préparation des données…");
      try {
        const job = await json(api + "/taches", post({
          ...payload(run), type:type.value, fond:background.value, revision:run.count.revision,
        }));
        if (!current(run)) {
          if (isActive(job)) abandon(job.id, run.context);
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
        const job = await json(jobPath(run.job.id), {method:"DELETE", signal:run.abort.signal});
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
        const response = await read(jobPath(job.id) + "/pdf", {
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
      if (isActive(run.job)) abandon(run.job.id, run.context);
      dialog.close();
      filters.replaceChildren();
      if (restoreFocus && getContext() === run.context) returnFocus.focus();
    }

    function open() {
      const context = getContext();
      if (!context || editor) return;
      closeMenu();
      editor = {
        context, abort:new AbortController(), count:null, options:null,
        selected:new Map(criteria.map(([key]) => [key, new Set()])), pickers:new Map(),
      };
      type.value = "fiches";
      background.value = "epure";
      grouping.hidden = true;
      levels.forEach(level => { level.value = ""; });
      configureGroups();
      dialog.showModal();
      update(editor);
      void loadOptions(editor);
    }

    control("close").addEventListener("click", () => dismiss(true));
    dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(true); });
    control("clear").addEventListener("click", () => {
      for (const set of editor.selected.values()) set.clear();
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
      configureGroups();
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
    button.addEventListener("click", open);
    return {reset:dismiss};
  }

  window.PrestationReports = {mount};
})();
