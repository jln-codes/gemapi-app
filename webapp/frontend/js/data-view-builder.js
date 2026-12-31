(function (root, factory) {
  const displayDate = typeof module === "object" && module.exports
    ? require("./display-date.js") : root.DisplayDate;
  const dataViewBuilder = factory(displayDate);
  if (typeof module === "object" && module.exports) module.exports = dataViewBuilder;
  root.DataViewBuilder = dataViewBuilder;
})(typeof globalThis !== "undefined" ? globalThis : this, function (DisplayDate) {
  "use strict";

  const MIN_BUILDER_HEIGHT = 88;
  const MIN_RESULT_HEIGHT = 120;
  const RESIZER_HEIGHT = 8;
  const SCROLL_LOAD_THRESHOLD = 160;

  function displayValue(value, column) {
    if (value == null || value === "") return "—";
    if (DisplayDate.isField(column?.source_field) && typeof value === "string")
      return value.split(" · ").map(date => DisplayDate.format(date)).join(" · ");
    const measure = globalThis.EntityFormView?.readMeasure(column?.source_field, value);
    if (measure !== undefined) return measure;
    if (typeof value === "boolean") return value ? "Oui" : "Non";
    if (column?.source_field === "quantite") return String(globalThis.EntityFormView?.readNumber(value) ?? value);
    return String(globalThis.EntityFormView?.readMode(column?.source_field, value) ?? value);
  }

  function clampBuilderHeight(
    proposedHeight,
    workspaceHeight,
    minBuilderHeight = MIN_BUILDER_HEIGHT,
    minResultHeight = MIN_RESULT_HEIGHT,
    resizerHeight = RESIZER_HEIGHT,
  ) {
    const available = Math.max(0, workspaceHeight - resizerHeight);
    const effectiveBuilderMinimum = Math.min(minBuilderHeight, available / 2);
    const effectiveResultMinimum = Math.min(
      minResultHeight,
      Math.max(0, available - effectiveBuilderMinimum),
    );
    const maximum = Math.max(
      effectiveBuilderMinimum,
      available - effectiveResultMinimum,
    );
    return Math.min(maximum, Math.max(effectiveBuilderMinimum, proposedHeight));
  }

  function normalizeCatalog(payload) {
    if (!Array.isArray(payload?.roots) || !payload.roots.length
      || !Array.isArray(payload?.tables)) {
      throw new Error("Catalogue de vues invalide.");
    }
    const roots = payload.roots.map((item) => ({
      id: String(item.id), label: String(item.label), selectable:item.selectable !== false, axes:item.axes || [], defaultFields:item.default_fields || [], ...(item.group ? {group:item.group} : {}),
    }));
    const rootIds = new Set(roots.map((item) => item.id));
    const defaultRoot = String(payload.default_root || "");
    if (!rootIds.has(defaultRoot)) throw new Error("Catalogue de vues invalide.");
    const catalog = {
      defaultRoot,
      localOnly: payload.local_only === true,
      roots,
      relations: Array.isArray(payload.relations) ? payload.relations : [],
      tables: payload.tables.map((table) => ({
        id: String(table.id),
        label: String(table.label), association:Boolean(table.association), descendantRoots:table.descendant_roots || [],
        compatibleRoots: Array.isArray(table.compatible_roots)
          ? table.compatible_roots.map(String) : [],
        fields: Array.isArray(table.fields) ? table.fields.map((field) => ({
          id: String(field.id),
          label: String(field.label), aggregate:field.aggregate, summaryLabel:field.summary_label,
          type: String(field.type || "text"),
          sourceClass: String(field.source_class || table.id),
          sourceField: String(field.source_field || field.id),
          navigable: Boolean(field.navigable), technical:Boolean(field.technical),
        })) : [],
      })),
    };
    if (payload.default_view) {
      const preset = payload.default_view;
      if (!rootIds.has(preset.root) || !Array.isArray(preset.fields) || !preset.fields.length
          || new Set(preset.fields.map(item => `${item.table}.${item.field}`)).size !== preset.fields.length
          || !preset.fields.every(selection => {
            const table = catalog.tables.find(item => item.id === selection.table);
            return table && (!table.compatibleRoots.length || table.compatibleRoots.includes(preset.root))
              && table.fields.some(field => field.id === selection.field);
          })) throw new Error("Configuration initiale absente du catalogue de vues.");
      catalog.defaultView = { root: preset.root, fields: preset.fields.map(item => ({ ...item })) };
    }
    return catalog;
  }

  function tablesForRoot(catalog, root) {
    return (catalog.tables || []).filter((table) => (
      !table.compatibleRoots.length || table.compatibleRoots.includes(root)
    ));
  }

  function addSelectedField(selectedFields, table, field) {
    const key = `${table}.${field}`;
    if (selectedFields.some((selection) => `${selection.table}.${selection.field}` === key)) {
      return [...selectedFields];
    }
    return [...selectedFields, { table, field }];
  }

  function removeSelectedField(selectedFields, index) {
    return selectedFields.filter((_selection, selectionIndex) => selectionIndex !== index);
  }

  function availableFields(catalog, table, selectedFields) {
    const selectedKeys = new Set(
      selectedFields.map((selection) => `${selection.table}.${selection.field}`),
    );
    return ((catalog.tables || []).find((item) => item.id === table)?.fields || []).filter((field) => (
      !selectedKeys.has(`${table}.${field.id}`)
    ));
  }

  async function defaultFetchJson(url, options = {}) {
    const response = await fetch(url, options);
    let payload = null;
    try { payload = await response.json(); } catch (_error) { /* HTTP fallback. */ }
    if (!response.ok) {
      const detail = payload?.detail;
      throw new Error(typeof detail === "string" ? detail : "Chargement impossible.");
    }
    return payload;
  }

  function createController({
    rootElement = document,
    fetchJson = defaultFetchJson,
    onOpenEntity = () => {},
    onDatasetChange = () => {},
    preference,
  } = {}) {
    const byId = (identifier) => rootElement.querySelector(`#${identifier}`);
    const workspace = byId("data-view-builder-workspace");
    const builder = rootElement.querySelector(".data-view-builder");
    const rootSelect = byId("data-view-root");
    const addButton = byId("data-view-add-field");
    const fieldList = byId("data-view-field-list");
    const resizer = byId("data-view-resizer");
    const table = byId("data-view-result-table");
    const tableHead = byId("data-view-result-head");
    const tableBody = byId("data-view-result-body");
    const empty = byId("data-view-result-empty");
    const status = byId("data-view-result-status");
    const exportBar = byId("data-view-export-bar");
    const scrollContainer = rootElement.querySelector(".data-view-result-scroll");
    if ([workspace, builder, rootSelect, addButton, fieldList,
      resizer, table, tableHead, tableBody, empty, status, exportBar,
      scrollContainer].some((item) => !item)) {
      throw new Error("Structure DOM du constructeur de vues incomplète.");
    }

    const documentTarget = rootElement.ownerDocument || document;
    let heritageExclusions = {};
    let catalog = { defaultRoot: "", roots: [], relations: [], tables: [] };
    let catalogPromise = null;
    let selectedFields = [];
    let result = { columns: [], rows: [] };
    let requestSequence = 0;
    let loadingRequest = null;
    let nextOffset = 0;
    let loaded = false;
    let activeDefinition = null;
    let open = false;
    let initialized = false;
    let needsRefresh = false;
    let catalogStale = false;
    const filters = byId("view-filters");
    const filterLabels = new Map();
    let chosenRoot = "", sort = null, descending = false;
    let criteria = {}, picked = new Set(), catalogVersion = 0;
    let patrimoine = null, patrimoineLabel = "";
    const perimeter = byId("data-view-perimeter");
    const perimeterLabel = byId("data-view-perimeter-label");
    function renderPerimeter() {
      if (!perimeter) return;
      const filtered=Object.keys(heritageExclusions).length>0;
      perimeter.hidden = !patrimoine && !filtered;
      perimeterLabel.textContent = [patrimoineLabel,filtered && "Sélection patrimoniale figée"].filter(Boolean).join(" · ");
    }
    function currentRoot() {
      return chosenRoot || catalog.defaultRoot;
    }

    const axisControls = Array.from(byId("view-axes")?.querySelectorAll("select") || []);
    let axes = [];
    const definition = id => catalog.tables.find(t => t.id === id);
    const descendingTable = table => table?.descendantRoots.includes(currentRoot());
    function usable(table, field) {
      if (!field) return false;
      if (!axes.length) return !descendingTable(table) || field.aggregate;
      return field.aggregate && !(table.id === currentRoot() && (field.id === "effectif" || axes.includes(field.id)));
    }
    function effectiveFields() {
      return selectedFields.filter(f => {
        const table = definition(f.table);
        return usable(table, table?.fields.find(c => c.id === f.field));
      });
    }
    function fieldTitle(table, field) {
      return ((axes.length || descendingTable(table)) && field.summaryLabel) || field.label;
    }
    function renderAxes() {
      const options = catalog.roots.find(r => r.id === currentRoot())?.axes || [];
      axisControls.forEach((select, i) => {
        select.replaceChildren(new Option(i ? "Ajouter un niveau…" : "Aucun", ""));
        for (const axis of options) {
          if (!axes.slice(0,i).some(id => axis.incompatible.includes(id))) select.add(new Option(axis.label,axis.id));
        }
        select.value = axes[i] || "";
        select.disabled = i > axes.length;
      });
      byId("view-axes").hidden = !axes.length;
      for (const button of byId("view-mode").querySelectorAll("button")) {
        button.setAttribute("aria-pressed", String((button.dataset.mode === "summary") === Boolean(axes.length)));
        button.disabled = button.dataset.mode === "summary" && !options.length;
      }
      const grain = byId("view-grain");
      if (grain) grain.textContent = axes.length ? "Une ligne par groupe · effectif inclus" : "Une ligne par objet";
    }
    axisControls.forEach((select, i) => select.addEventListener("change", () => {
      const options = catalog.roots.find(r => r.id === currentRoot()).axes;
      const next = axes.slice(0,i);
      if (select.value) next.push(select.value);
      for (const id of axes.slice(i+1)) {
        const axis = options.find(a => a.id === id);
        if (!next.some(k => axis.incompatible.includes(k))) next.push(id);
      }
      axes = next;
      picked.clear(); sort = null; descending = false;
      renderSelectedFields(); void query();
    }));

    function defaults(root) {
      const preset = catalog.roots.find(r => r.id === root)?.defaultFields;
      return (preset?.length ? preset : definition(root)?.fields.filter(f => !f.technical).slice(0,4)
        .map(f => ({table:root,field:f.id})) || []).map(f => ({...f}));
    }

    function relationRole(table) {
      return table.association ? "Associations" : table.id === currentRoot() ? "Famille principale" :
        descendingTable(table) ? "Descendants" : "Parents";
    }

    function element(tag, text, className) {
      const node = documentTarget.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      return node;
    }
    function action(text, label, callback) {
      const button = element("button",text);
      button.type = "button";
      if (label) { button.setAttribute("aria-label",label); button.title = label; }
      button.onclick = callback;
      return button;
    }
    function filterKey(item) { return [item.table,item.field,item.value].join("\u0000"); }
    function filterText(item) {
      const field = definition(item.table)?.fields.find(f => f.id === item.field);
      if (item.field === "id") return filterLabels.get(filterKey(item)) || "Objet sélectionné";
      return filterLabels.get(filterKey(item)) || (field?.type === "boolean" ? item.value === "true" ? "Oui" : "Non" :
        ["debut_m","fin_m","longueur_m"].includes(item.field) ? (globalThis.EntityFormView?.readNumber(item.value) ?? item.value) :
        displayValue(item.value,{source_field:item.field}));
    }
    function refreshCriteria() {
      picked.clear(); renderFilters(); void query();
    }
    function renderFilters() {
      const active = byId("view-active");
      active.replaceChildren();
      const chip = (text, edit, clear) => {
        const box = element("span",null,"view-filter-chip");
        box.append(action(text,"Modifier le filtre " + text,edit),action("×","Retirer le filtre " + text,() => {
          clear(); refreshCriteria();
        }));
        active.append(box);
      };
      for (const [name,label] of [["archive","État des désordres"],["commune","Commune"]]) {
        if (criteria[name] && criteria[name] !== "tous") {
          const item = {table:"$scope",field:name,value:criteria[name]};
          chip(label + " · " + (name === "archive" ? archiveLabels[item.value] : filterText(item)),
            () => showPicker("filter",item), () => delete criteria[name]);
        }
      }
      (criteria.filters || []).forEach((item,index) => {
        const table = definition(item.table);
        const field = table?.fields.find(f => f.id === item.field);
        if (!field) return;
        chip(`${table.label} · ${field.id === "id" ? "Objet précis" : field.label} = ${filterText(item)}`, () => showPicker("filter",item,index), () => {
          criteria.filters = criteria.filters.filter((_,i) => i !== index);
        });
      });
      if (!active.childElementCount) active.append(element("span","Aucun filtre","field-help"));
      const related = (criteria.filters || []).some(item => descendingTable(definition(item.table)));
      byId("view-filter-scope").hidden = !related;
      byId("view-scope-help").hidden = !related;
      byId("view-scope").value = criteria.filter_scope || "associated";
      byId("view-scope-help").textContent = criteria.filter_scope === "primary" ?
        "Chaque objet principal doit avoir une relation correspondante." : "Les objets principaux sans relation correspondante restent affichés.";
      byId("view-clear-filters").hidden = !(criteria.filters?.length || criteria.commune || (criteria.archive && criteria.archive !== "tous") || criteria.search);
      byId("view-add-filter").disabled = !initialized;
    }

    const picker = byId("view-field-dialog"), pickerSearch = byId("view-picker-search"),
      pickerFields = byId("view-picker-fields"), pickerApply = byId("view-picker-apply"),
      filterEditor = byId("view-filter-editor"), filterValue = byId("view-filter-value"),
      filterError = byId("view-filter-error");
    const archiveLabels = {tous:"Tous",actifs:"Actifs",archives:"Archivés"};
    let pickerMode, pendingFields = [], editingFilter, editIndex, currentField, valueControl;
    let optionGeneration = 0;
    const normalizeSearch = value => String(value).normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase();
    const sameField = (a,b) => a.table === b.table && a.field === b.field;
    const keyOf = f => `${f.table}.${f.field}`;
    function updateApply() {
      pickerApply.disabled = pickerMode === "columns" ? !pendingFields.length : !currentField;
      pickerApply.textContent = pickerMode === "columns" ? `Ajouter${pendingFields.length ? ` (${pendingFields.length})` : ""}` : editingFilter ? "Appliquer" : "Ajouter le filtre";
    }
    function fieldGroup(parent, table, fields, searching) {
      const group = element("details",null,"view-picker-family");
      group.dataset.family = table.id;
      group.open = searching || table.id === currentRoot();
      group.append(element("summary",table.label));
      const regular = element("div",null,"view-picker-list");
      const tech = element("details",null,"view-picker-technical");
      tech.append(element("summary","Champs techniques"));
      const technical = element("div",null,"view-picker-list");
      for (const field of fields) {
        const item = {table:table.id,field:field.id};
        const title = pickerMode === "columns" ? fieldTitle(table,field) : field.id === "id" ? "Objet précis" : field.label;
        const label = element("label",null,"view-picker-option"), input = element("input");
        input.type = pickerMode === "columns" ? "checkbox" : "radio";
        input.name = pickerMode === "columns" ? "view-columns" : "view-filter-field";
        input.value = keyOf(item);
        input.checked = pendingFields.some(f => sameField(f,item));
        label.append(input,element("span",title));
        input.onchange = () => {
          if (pickerMode === "columns") {
            if (input.checked && selectedFields.length + pendingFields.length >= 100) { input.checked = false; return; }
            pendingFields = input.checked ? [...pendingFields,item] : pendingFields.filter(f => !sameField(f,item));
            updateApply();
          } else chooseFilter(item,field);
        };
        (field.technical && !(pickerMode === "filter" && field.id === "id") ? technical : regular).append(label);
      }
      group.append(regular);
      if (technical.childElementCount) { tech.open = searching && !regular.childElementCount; tech.append(technical); group.append(tech); }
      parent.append(group);
    }
    function renderPicker() {
      pickerFields.replaceChildren();
      const search = normalizeSearch(pickerSearch.value.trim());
      const families = tablesForRoot(catalog,currentRoot());
      for (const role of ["Famille principale","Parents","Descendants","Associations"]) {
        const section = element("section",null,"view-picker-section");
        section.append(element("h3",role));
        for (const table of families.filter(t => relationRole(t) === role)) {
          const available = pickerMode === "columns" ? availableFields(catalog,table.id,selectedFields) : table.fields;
          const fields = available.filter(f => (pickerMode === "columns" ? usable(table,f) : f.id !== "effectif") &&
            (!search || normalizeSearch(`${table.label} ${f.label} ${fieldTitle(table,f)}`).includes(search)));
          if (fields.length) fieldGroup(section,table,fields,Boolean(search));
        }
        if (section.childElementCount > 1) pickerFields.append(section);
      }
      if (pickerMode === "filter") {
        const scope = {id:"$scope", label:"Territoire et état"};
        const fields = [{id:"commune",label:"Commune",type:"commune"}];
        if (currentRoot() === "desordres") fields.push({id:"archive",label:"État du désordre",type:"archive"});
        const matching = fields.filter(f => !search || normalizeSearch(scope.label + " " + f.label).includes(search));
        if (matching.length) fieldGroup(pickerFields,scope,matching,true);
      }
      if (!pickerFields.childElementCount) pickerFields.append(element("p","Aucun champ correspondant.","field-help"));
      updateApply();
    }
    function showPicker(mode,item,index) {
      pickerMode = mode; pendingFields = []; editingFilter = item; editIndex = index; currentField = null;
      pickerSearch.value = ""; pickerFields.hidden = false; byId("view-picker-search-label").hidden = false;
      filterEditor.hidden = true;
      byId("view-field-dialog-title").textContent = mode === "columns" ? "Ajouter des colonnes" : item ? "Modifier un filtre" : "Ajouter un filtre";
      renderPicker(); picker.showModal();
      if (item) {
        const field = item.table === "$scope" ? {id:item.field,label:item.field === "commune" ? "Commune" : "État du désordre",type:item.field} :
          definition(item.table).fields.find(f => f.id === item.field);
        chooseFilter(item,field);
      } else pickerSearch.focus();
    }
    function chooseFilter(item,field) {
      currentField = {table:item.table,field:item.field};
      const generation = ++optionGeneration;
      pickerFields.hidden = true; byId("view-picker-search-label").hidden = true; filterEditor.hidden = false;
      filterError.textContent = ""; filterValue.replaceChildren();
      const oldValue = editingFilter && sameField(editingFilter,item) ? editingFilter.value : "";
      byId("view-filter-subject").textContent = `${definition(item.table)?.label || "Périmètre"} · ${field.id === "id" ? "Objet précis" : field.label}`;
      const choices = ["choice","boolean","archive","commune"].includes(field.type);
      valueControl = element(choices ? "select" : "input");
      valueControl.name = "value"; valueControl.required = true;
      valueControl.setAttribute("aria-label","Valeur du filtre");
      if (choices) {
        valueControl.add(new Option("Choisir…",""));
        if (field.type === "boolean") for (const [v,l] of [["true","Oui"],["false","Non"]]) valueControl.add(new Option(l,v));
        else if (field.type === "archive") for (const [v,l] of Object.entries(archiveLabels)) valueControl.add(new Option(l,v));
        else {
          if (oldValue) {
            valueControl.add(new Option(filterText(editingFilter),oldValue));
            valueControl.value = oldValue;
          }
          const url = field.type === "commune" ? "/api/territoire-administratif" :
            `/api/data/view-options/${currentRoot()}/${item.table}/${item.field}`;
          const category = field.id === "type_desordre" || field.id === "type_desordre_id" ?
            (criteria.filters || []).find(f => f.table === item.table && ["categorie_desordre","categorie_desordre_id"].includes(f.field)) : null;
          if (category) valueControl.dataset.categorie = category.value;
          const read = async url => {
            const result = await fetchJson(url);
            if (field.type !== "commune") return result;
            const params = new URL(url,location.href).searchParams;
            const offset = Number(params.get("offset") || 0);
            if (params.get("id")) return {items:[],suite:null};
            return {items:result.map(row => ({id:row.insee,label:`${row.nom} (${row.insee})`})),suite:result.length === 100 ? offset + 100 : null};
          };
          filterValue.append(valueControl);
          globalThis.GemapiEditing.attachOptions(valueControl,url,() => picker.open && generation === optionGeneration,
            message => { filterError.textContent = message; },read,{searchable:field.type === "commune" || ["id","designation","rattachement"].includes(field.id),label:field.label});
          valueControl.dispatchEvent(new Event("options-refresh"));
        }
      } else {
        valueControl.type = field.type === "date" ? "date" : field.type === "number" ? "number" : "text";
        valueControl.maxLength = 128;
        if (field.type === "number") valueControl.step = "any";
      }
      if (!valueControl.parentNode) filterValue.append(valueControl);
      valueControl.value = oldValue;
      updateApply(); valueControl.focus();
    }
    function applyPicker() {
      if (pickerMode === "columns") {
        if (!pendingFields.length) return;
        for (const field of pendingFields) selectedFields = addSelectedField(selectedFields,field.table,field.field);
        picker.close(); renderSelectedFields(); void query(); return;
      }
      if (!currentField || !valueControl.reportValidity()) return;
      const value = valueControl.value;
      const item = {...currentField,value};
      if (valueControl.tagName === "SELECT") filterLabels.set(filterKey(item),valueControl.selectedOptions[0]?.textContent || value);
      const items = [...(criteria.filters || [])];
      if (editIndex !== undefined) items.splice(editIndex,1);
      if (item.table !== "$scope" && items.length >= 8) { filterError.textContent = "Retirez un filtre avant d’en ajouter un autre."; return; }
      if (editingFilter?.table === "$scope") delete criteria[editingFilter.field];
      if (item.table === "$scope") criteria[item.field] = value;
      else items.splice(editIndex ?? items.length,0,item);
      criteria.filters = items;
      picker.close(); refreshCriteria();
    }
    pickerSearch.addEventListener("input",renderPicker);
    pickerApply.onclick = applyPicker;
    filterEditor.addEventListener("submit",event => {event.preventDefault(); applyPicker();});
    byId("view-picker-cancel").onclick = byId("view-picker-back").onclick = () => picker.close();
    byId("view-filter-change-field").onclick = () => {
      ++optionGeneration; currentField = null; filterEditor.hidden = true; pickerFields.hidden = false;
      byId("view-picker-search-label").hidden = false; pickerSearch.focus(); updateApply();
    };
    byId("view-add-filter").onclick = () => showPicker("filter");
    byId("view-clear-filters").onclick = () => { criteria = {}; filterLabels.clear(); filters.reset(); refreshCriteria(); };
    byId("view-scope").onchange = e => { criteria.filter_scope = e.target.value; refreshCriteria(); };
    addButton.onclick = () => showPicker("columns");

    function reorderField(from,to,direction = null) {
      if (from === to || to < 0 || to >= selectedFields.length) return;
      const [moved] = selectedFields.splice(from,1); selectedFields.splice(to,0,moved);
      sort = null; descending = false; renderSelectedFields();
      if (direction) {
        const chip = fieldList.children[to];
        const control = chip?.querySelector(`[data-move-column="${direction}"]:not(:disabled)`) ||
          chip?.querySelector("[data-move-column]:not(:disabled)");
        control?.focus();
      }
      void query();
    }
    function renderSelectedFields() {
      fieldList.replaceChildren(); renderAxes(); renderFilters();
      addButton.disabled = !initialized || selectedFields.length >= 100;
      selectedFields.forEach((selection,index) => {
        const table = definition(selection.table), field = table?.fields.find(f => f.id === selection.field);
        if (!field) return;
        const displayed = usable(table,field);
        const title = `${table.id === currentRoot() ? "" : table.label + " · "}${displayed ? fieldTitle(table,field) : field.label + " (hors synthèse)"}`;
        const chip = element("span",null,"data-view-field-chip");
        chip.dataset.field = keyOf(selection);
        chip.draggable = true;
        chip.classList.toggle("view-chip-inactive",!displayed);
        chip.addEventListener("dragstart",e => {e.dataTransfer.setData("text/plain",String(index)); e.dataTransfer.effectAllowed="move";});
        chip.addEventListener("dragover",e => e.preventDefault());
        chip.addEventListener("drop",e => {e.preventDefault(); const source=e.dataTransfer.getData("text/plain"); const from=Number(source); if (source !== "" && Number.isInteger(from) && selectedFields[from]) reorderField(from,index);});
        chip.setAttribute("role","group");
        chip.setAttribute("aria-label",`Colonne ${index + 1} : ${title}`);
        const left = action("‹",`Déplacer la colonne « ${title} » d’un rang à gauche`,() => reorderField(index,index-1,"left"));
        left.dataset.moveColumn = "left"; left.disabled = !index;
        const right = action("›",`Déplacer la colonne « ${title} » d’un rang à droite`,() => reorderField(index,index+1,"right"));
        right.dataset.moveColumn = "right"; right.disabled = index === selectedFields.length-1;
        chip.append(left,element("span",title),right,action("×",`Retirer ${title}`,() => {
          sort = null; descending = false; selectedFields = removeSelectedField(selectedFields,index); renderSelectedFields(); void query();
        }));
        fieldList.append(chip);
      });
    }

    let previousAxes = [];
    for (const button of byId("view-mode").querySelectorAll("button")) button.onclick = () => {
      if (button.dataset.mode === "summary" && !axes.length) {
        const choices = catalog.roots.find(r => r.id === currentRoot())?.axes || [];
        axes = previousAxes.length ? previousAxes : choices.length ? [choices[0].id] : [];
      } else if (button.dataset.mode === "detail" && axes.length) { previousAxes = axes; axes = []; }
      else return;
      sort = null; descending = false; picked.clear(); renderSelectedFields(); void query();
    };

    function renderResult() {
      const rows = result.rows || [];
      tableHead.replaceChildren();
      if (!axes.length) tableHead.append(documentTarget.createElement("th"));
      (result.columns || []).forEach((column,index) => {
        const heading = documentTarget.createElement("th");
        heading.scope = "col";
        const familyLabel = catalog.roots.find(r => r.id === currentRoot())?.label;
        const headingText = column.key?.startsWith(currentRoot() + ".") && column.label.startsWith(familyLabel + " · ") ?
          column.label.slice(familyLabel.length + 3) : column.label;
        heading.textContent = headingText;
        {
          const button = documentTarget.createElement("button");
          button.type = "button"; button.textContent = headingText;
          heading.setAttribute("aria-sort",sort === index ? descending ? "descending" : "ascending" : "none");
          button.addEventListener("click", () => { descending = sort === index && !descending; sort = index; void query(); });
          heading.replaceChildren(button);
        }
        if (column.navigable) heading.className = "data-entity-column";
        tableHead.append(heading);
      });
      tableBody.replaceChildren();
      rows.forEach((row) => {
        const tableRow = documentTarget.createElement("tr");
        if (!axes.length) {
          const cell = documentTarget.createElement("td");
          const checkbox = documentTarget.createElement("input");
          checkbox.type = "checkbox"; checkbox.checked = picked.has(row.id);
          checkbox.setAttribute("aria-label", "Sélectionner la ligne " + displayValue(row.values[0] ?? row.id, result.columns?.[0]));
          checkbox.onchange = () => { if (checkbox.checked) picked.add(row.id); else picked.delete(row.id); publishDataset(); };
          const link = documentTarget.createElement("button");
          link.type = "button"; link.className = "data-entity-link"; link.textContent = "Fiche";
          link.dataset.entityId = row.id; link.onclick = () => onOpenEntity(currentRoot(),row.id);
          cell.append(checkbox,link); tableRow.append(cell);
        }
        (row.values || []).forEach((value, index) => {
          const cell = documentTarget.createElement("td");
          const column = result.columns?.[index];
          const label = displayValue(value, column);
          if (globalThis.EntityFormView?.longText(column?.source_field)) cell.classList.add("view-long-value");
          const matchingEntities = (row.entities || []).filter((entity) => (
            column?.navigable && entity.relation === column.relation &&
            (column.relation === "rattachement" || entity?.class === column.source_class)
          ));
          if (matchingEntities.length) {
            matchingEntities.forEach((entity, entityIndex) => {
              if (entityIndex) {
                const separator = documentTarget.createElement("span");
                separator.textContent = " · ";
                cell.append(separator);
              }
              const openButton = documentTarget.createElement("button");
              openButton.type = "button";
              openButton.className = "data-entity-link";
              openButton.dataset.entityClass = entity.class;
              openButton.dataset.entityId = String(entity.id);
              const entityValue = entity.attributes?.[column.source_field];
              openButton.textContent = entityValue == null || entityValue === ""
                ? label : displayValue(entityValue, column);
              openButton.addEventListener("click", () => onOpenEntity(
                entity.class, String(entity.id), row.entities, row.id,
              ));
              cell.append(openButton);
            });
          } else {
            cell.textContent = label;
          }
          tableRow.append(cell);
        });
        tableBody.append(tableRow);
      });
      const hasFields = axes.length || effectiveFields().length;
      const hasRows = rows.length > 0;
      table.hidden = !hasFields || !hasRows;
      empty.hidden = hasFields && hasRows;
      empty.textContent = hasFields
        ? "Aucune ligne pour ces critères."
        : "Ajoutez un champ pour construire la vue.";
      exportBar.hidden = !hasFields;
      const total = Number(result.total || 0);
      status.textContent = hasFields
        ? `${rows.length} ${rows.length === 1 ? "ligne chargée" : "lignes chargées"} sur ${total}` : "";
      publishDataset();
      return rows;
    }

    function publishDataset() {
      const entityClasses = new Set((result.columns || []).map(column => column.source_class));
      if (result.granularity) entityClasses.add(result.granularity);
      onDatasetChange({
        selection: { ...criteria, axes, sort, descending, selected_ids: [...picked],
          ...(patrimoine && {patrimoine}) },
        root: currentRoot(),
        fields: effectiveFields(),
        heritageExclusions,
        columns: result.columns || [],
        exportFormat: result.export_format || null,
        entityClasses: [...entityClasses],
      });
    }

    async function loadNextBatch(generation = requestSequence, propagateError = false) {
      if (!open) return null;
      if (generation !== requestSequence || !activeDefinition) return null;
      if (loadingRequest?.generation === generation) return loadingRequest.promise;
      if (loaded && !result.has_next) return null;
      const requestedOffset = nextOffset;
      status.textContent = result.rows.length
        ? `${result.rows.length} ligne(s) chargée(s) — chargement en cours…`
        : "Construction de la vue…";
      const promise = fetchJson("/api/data/view-query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          root: activeDefinition.root,
          fields: activeDefinition.fields,
          heritage_exclusions:activeDefinition.heritageExclusions,
          ...(activeDefinition.patrimoine && {patrimoine:activeDefinition.patrimoine}),
          offset: requestedOffset,
          ...criteria, axes, sort, descending,
          page_size: 100,
        }),
      })
        .then((payload) => {
          if (generation !== requestSequence) return null;
          if (!Array.isArray(payload?.columns) || !Array.isArray(payload?.rows)) {
            throw new Error("Résultat de vue invalide.");
          }
          const accumulatedRows = [...result.rows, ...payload.rows];
          result = {
            ...payload,
            rows: accumulatedRows,
            has_next: Boolean(payload.has_next) && payload.rows.length > 0,
          };
          nextOffset = Number(payload.offset || requestedOffset) + payload.rows.length;
          loaded = true;
          return renderResult();
        })
        .catch((error) => {
          if (generation !== requestSequence) return null;
          needsRefresh = true;
          if (result.rows.length) {
            status.textContent = `${result.rows.length} ligne(s) chargée(s) — ${error.message}`;
          } else {
            result = { columns: [], rows: [] };
            table.hidden = true;
            empty.hidden = false;
            empty.textContent = error.message;
            status.textContent = "Vue indisponible";
            onDatasetChange({ fields: [], entityClasses: [] });
          }
          if (propagateError) throw error;
          return null;
        });
      loadingRequest = { generation, promise };
      await promise;
      if (loadingRequest?.generation === generation
          && loadingRequest.promise === promise) {
        loadingRequest = null;
      }
      return promise;
    }

    async function query(propagateError = false) {
      needsRefresh = true;
      if (!open || !initialized) return;
      needsRefresh = false;
      requestSequence += 1;
      const generation = requestSequence;
      onDatasetChange({fields:[],entityClasses:[]});
      if (initialized && catalog.roots.some(r => r.id === currentRoot()))
        preference?.save({root:currentRoot(),fields:selectedFields,axes});
      result = { columns: [], rows: [] };
      nextOffset = 0;
      loaded = false;
      activeDefinition = null;
      loadingRequest = null;
      tableBody.replaceChildren();
      scrollContainer.scrollTop = 0;
      if (!axes.length && !effectiveFields().length) {
        renderResult();
        return;
      }
      const root = currentRoot();
      if (!root) {
        result = { columns: [], rows: [] };
        table.hidden = true;
        empty.hidden = false;
        empty.textContent = "La sélection de tables est incompatible.";
        status.textContent = "Vue indisponible";
        onDatasetChange({ fields: [], entityClasses: [] });
        return;
      }
      activeDefinition = {
        root,
        fields: effectiveFields().map((field) => ({ ...field })),
        heritageExclusions,
        patrimoine,
      };
      return loadNextBatch(generation, propagateError === true);
    }

    async function refresh() {
      if (!open || !initialized) { needsRefresh = true; return; }
      const rowCount = result.rows.length;
      const scrollTop = scrollContainer.scrollTop;
      await query(true);
      while (open && result.has_next && result.rows.length < rowCount) await loadNextBatch(requestSequence, true);
      scrollContainer.scrollTop = scrollTop;
    }

    async function loadCatalog(force = false) {
      if (force) catalogPromise = null;
      if (!catalogPromise) {
        rootSelect.disabled = true;
        addButton.disabled = true;
        const version = ++catalogVersion;
        catalogPromise = fetchJson("/api/data/view-catalog")
          .then((payload) => {
            if (version !== catalogVersion) return;
            catalog = normalizeCatalog(payload);
            catalogStale = false;
            rootSelect.replaceChildren();
            const groups = new Map();
            catalog.roots.forEach((rootDefinition) => {
              const option = documentTarget.createElement("option");
              option.value = rootDefinition.id;
              option.textContent = rootDefinition.label;
              if (!rootDefinition.group) rootSelect.append(option);
              else {
                if (!groups.has(rootDefinition.group)) {
                  const group = documentTarget.createElement("optgroup");
                  group.label = rootDefinition.group; groups.set(group.label,group); rootSelect.append(group);
                }
                groups.get(rootDefinition.group).append(option);
              }
            });
            rootSelect.disabled = false;
            if (!initialized) {
              // Apply once, never restore an intentionally emptied selection.
              selectedFields = defaults(catalog.defaultRoot);
              {
                chosenRoot = catalog.defaultRoot;
                const saved = preference?.load();
                if (catalog.roots.some(r => r.id === saved?.root && r.selectable) && Array.isArray(saved.fields)
                    && saved.fields.every(f => tablesForRoot(catalog,saved.root).some(t => t.id === f.table && t.fields.some(col => col.id === f.field)))) {
                  chosenRoot = saved.root;
                  const options = catalog.roots.find(r => r.id === chosenRoot).axes;
                  for (const id of Array.isArray(saved.axes) ? saved.axes.slice(0,3) : []) {
                    const axis = options.find(a => a.id === id);
                    if (axis && !axes.some(k => axis.incompatible.includes(k))) axes.push(id);
                  }
                  selectedFields = saved.fields.filter(f => !descendingTable(definition(f.table))
                    || definition(f.table).fields.find(c => c.id === f.field).aggregate);
                }
              }
              initialized = true;
              needsRefresh = true;
              renderSelectedFields();
            }
            rootSelect.value = currentRoot();
            renderSelectedFields();
            if (force) needsRefresh = true;
            if (open && needsRefresh) void query();
            return catalog;
          })
          .catch((error) => {
            if (version !== catalogVersion) return;
            catalogPromise = null;
            empty.textContent = error.message;
            status.textContent = "Catalogue indisponible";
            return { defaultRoot: "", roots: [], relations: [], tables: [] };
          });
      }
      return catalogPromise;
    }

    function setOpen(nextOpen) {
      if (open === nextOpen) return;
      open = nextOpen;
      workspace.hidden = !open;
      if (!open) {
        if (loadingRequest) needsRefresh = true;
        return;
      }
      if (!initialized || catalogStale) return loadCatalog(catalogStale);
      if (needsRefresh) return refresh();
    }

    function setBuilderHeight(height) {
      const value = clampBuilderHeight(height, workspace.clientHeight);
      workspace.style.setProperty("--data-view-builder-height", `${value}px`);
      resizer.setAttribute("aria-valuenow", String(Math.round(value)));
      return value;
    }

    function resetCriteria() {
      filters.reset(); axes = []; previousAxes = []; criteria = {}; filterLabels.clear();
      sort = null; descending = false; picked.clear();
    }
    byId("data-view-perimeter-clear")?.addEventListener("click", () => {
      heritageExclusions = {}; patrimoine = null; patrimoineLabel = ""; picked.clear(); renderPerimeter(); void query();
    });
    filters.addEventListener("submit", event => {
      event.preventDefault(); criteria.search = filters.elements.search.value.trim(); refreshCriteria();
    });
    filters.elements.search.addEventListener("search", () => {
      if (!filters.elements.search.value) { delete criteria.search; refreshCriteria(); }
    });
    rootSelect.addEventListener("change", () => {
      heritageExclusions = {}; patrimoine = null; patrimoineLabel = ""; renderPerimeter();
      chosenRoot = rootSelect.value; resetCriteria(); selectedFields = defaults(chosenRoot);
      renderSelectedFields(); void query();
    });
    scrollContainer.addEventListener("scroll", () => {
      const remaining = scrollContainer.scrollHeight
        - scrollContainer.scrollTop - scrollContainer.clientHeight;
      if (remaining <= SCROLL_LOAD_THRESHOLD) loadNextBatch();
    });

    let drag = null;
    resizer.addEventListener("pointerdown", (event) => {
      drag = { startY: event.clientY, startHeight: builder.getBoundingClientRect().height };
      resizer.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    resizer.addEventListener("pointermove", (event) => {
      if (!drag) return;
      setBuilderHeight(drag.startHeight + event.clientY - drag.startY);
    });
    function stopResize(event) {
      if (!drag) return;
      drag = null;
      resizer.releasePointerCapture?.(event.pointerId);
    }
    resizer.addEventListener("pointerup", stopResize);
    resizer.addEventListener("pointercancel", stopResize);
    resizer.addEventListener("keydown", (event) => {
      if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
      const direction = event.key === "ArrowUp" ? -1 : 1;
      setBuilderHeight(builder.getBoundingClientRect().height + direction * 16);
      event.preventDefault();
    });

    globalThis.addEventListener?.("gemapi-dev:backend-reconnected", () => {
      if (!catalog.localOnly) return;
      catalogStale = true;
      if (open) void loadCatalog(true);
    });

    renderResult();
    return {
      snapshot() {
        return {root:currentRoot(), fields:selectedFields, axes, criteria, sort, descending,
          picked:[...picked], loaded:result.rows.length, scroll:scrollContainer.scrollTop, heritageExclusions, patrimoine, patrimoineLabel};
      },
      async restore(saved) {
        if (!saved) return;
        await loadCatalog();
        if (!catalog.roots.some(r => r.id === saved.root) || !Array.isArray(saved.fields) ||
            !saved.fields.every(f => tablesForRoot(catalog,saved.root).some(t => t.id === f.table && t.fields.some(col => col.id === f.field)))) return;
        chosenRoot=saved.root; selectedFields=saved.fields; axes=saved.axes || []; criteria=saved.criteria || {};
        sort=saved.sort; descending=saved.descending; picked=new Set(saved.picked);
        heritageExclusions=saved.heritageExclusions || {};
        patrimoine=saved.patrimoine || null; patrimoineLabel=saved.patrimoineLabel || "";
        renderPerimeter();
        rootSelect.value=chosenRoot; renderSelectedFields();
        filters.elements.search.value=criteria.search || "";
        await query(true);
        while (open && result.has_next && result.rows.length < saved.loaded) await loadNextBatch(requestSequence,true);
        scrollContainer.scrollTop=saved.scroll;
      },
      async prepareStatisticsView({root, archive, patrimoine:scope, patrimoineLabel:label, exclusions={}}, isCurrent) {
        const pending = loadCatalog();
        const loadedVersion = catalogVersion;
        await pending;
        if (!isCurrent() || catalogVersion !== loadedVersion || !initialized ||
            !catalog.roots.some(item => item.id === root)) return false;
        const table = catalog.tables.find(item => item.id === root);
        if (!table?.fields.length) return false;
        chosenRoot = root;
        selectedFields = defaults(root);
        resetCriteria();
        criteria = {archive};
        heritageExclusions = structuredClone(exclusions);
        patrimoine = scope;
        patrimoineLabel = label;
        renderPerimeter();
        renderSelectedFields();
        rootSelect.value = root;
        needsRefresh = true;
        return true;
      },
      reset() {
        ++requestSequence; ++catalogVersion; catalogPromise = null; initialized = false; open = false;
        selectedFields = []; chosenRoot = ""; result = {columns:[],rows:[]}; resetCriteria();
        catalog = {roots:[],tables:[]}; activeDefinition = null; loadingRequest = null; heritageExclusions = {};
        patrimoine = null; patrimoineLabel = ""; renderPerimeter();
        workspace.hidden = true; rootSelect.replaceChildren(); if (picker.open) picker.close(); renderSelectedFields(); renderResult();
      },
      loadCatalog,
      loadNextBatch,
      query,
      refresh,
      setBuilderHeight,
      setOpen,
    };
  }

  return {
    addSelectedField,
    availableFields,
    clampBuilderHeight,
    createController,
    normalizeCatalog,
    removeSelectedField,
    tablesForRoot,
  };
});
