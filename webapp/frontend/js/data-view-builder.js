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
  const PAGE_SIZE = 500;
  const SCROLL_LOAD_THRESHOLD = 160;

  function displayValue(value, column) {
    if (value == null || value === "") return "—";
    if (DisplayDate.isField(column?.source_field) && typeof value === "string")
      return value.split(" · ").map(date => DisplayDate.format(date)).join(" · ");
    return String(value);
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
      id: String(item.id), label: String(item.label), selectable:item.selectable !== false, axes:item.axes || [], ...(item.group ? {group:item.group} : {}),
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
        label: String(table.label), descendantRoots:table.descendant_roots || [],
        compatibleRoots: Array.isArray(table.compatible_roots)
          ? table.compatible_roots.map(String) : [],
        fields: Array.isArray(table.fields) ? table.fields.map((field) => ({
          id: String(field.id),
          label: String(field.label), aggregate:field.aggregate, summaryLabel:field.summary_label,
          type: String(field.type || "text"),
          sourceClass: String(field.source_class || table.id),
          sourceField: String(field.source_field || field.id),
          navigable: Boolean(field.navigable),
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

  function inferRoot(catalog, selectedFields) {
    const selectedTables = [
      ...new Set(selectedFields.map((selection) => selection.table)),
    ];

    if (!selectedTables.length) return "";

    const selectedTableIds = new Set(selectedTables);

    const roots = [...(catalog.roots || [])];
    // Prefer the catalogue's initial root only while it remains represented
    // and compatible; removing its fields restores the normal inference.
    roots.sort((a, b) => Number(b.id === catalog.defaultView?.root)
      - Number(a.id === catalog.defaultView?.root));
    const root = roots.find((rootDefinition) => (
      selectedTableIds.has(rootDefinition.id)
      && selectedTables.every((tableId) => {
        const table = (catalog.tables || []).find((item) => item.id === tableId);
        return table && (
          !table.compatibleRoots.length
          || table.compatibleRoots.includes(rootDefinition.id)
        );
      })
    ));

    return root?.id || "";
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
    await globalThis.ResourceEventTransport?.bootstrap;
    const response = await (globalThis.OfflineRuntime?.fetch || globalThis.BusinessRuntime?.fetch || fetch)(url, options);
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
    const tableSelect = byId("data-view-table");
    const fieldSelect = byId("data-view-field");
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
    if ([workspace, builder, rootSelect, tableSelect, fieldSelect, addButton, fieldList,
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
    let chosenRoot = "", sort = null, descending = false;
    let criteria = {}, picked = new Set(), catalogVersion = 0;
    let patrimoine = null, patrimoineLabel = "";
    const perimeter = byId("data-view-perimeter");
    const perimeterLabel = byId("data-view-perimeter-label");
    function renderPerimeter() {
      if (!perimeter) return;
      perimeter.hidden = !patrimoine;
      perimeterLabel.textContent = patrimoineLabel;
    }
    function currentRoot() {
      return chosenRoot || inferRoot(catalog, selectedFields);
    }

    const axisControls = Array.from(byId("view-axes")?.querySelectorAll("select") || []);
    let axes = [];
    const definition = id => catalog.tables.find(t => t.id === id);
    const descendingTable = table => table?.descendantRoots.includes(currentRoot());
    function usable(table, field) {
      if (!field) return false;
      if (!filters) return true;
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
      renderSelectedFields(); fillFieldSelect(); void query();
    }));

    function fillFilterFields() {
      filters.elements.value.setCustomValidity("");
      const select = filters.elements.column;
      const table = definition(filters.elements.family.value);
      const previous = select.value;
      select.replaceChildren(new Option("Choisir…",""));
      for (const field of table?.fields || []) {
        if (field.id !== "effectif") select.add(new Option(field.label,field.id));
      }
      if ([...select.options].some(o => o.value === previous)) select.value = previous;
      filters.elements.value.placeholder = select.value.startsWith("date_") ? "AAAA-MM-JJ" : "";
    }
    function renderFilters() {
      const family = filters.elements.family;
      const previous = family.value;
      family.replaceChildren();
      for (const table of tablesForRoot(catalog,currentRoot())) {
        const role = descendingTable(table) ? "Descendants" : table.id === currentRoot() ? "Principal" : "Parent";
        family.add(new Option(role + " · " + table.label,table.id));
      }
      family.value = [...family.options].some(o => o.value === previous) ? previous : currentRoot();
      fillFilterFields();
      filters.elements.archive.closest("label").hidden = currentRoot() !== "desordres";
      const active = byId("view-active");
      active.replaceChildren();
      function chip(text, clear) {
        const button = documentTarget.createElement("button");
        button.type = "button";
        button.textContent = text + " ×";
        button.setAttribute("aria-label","Retirer le filtre " + text);
        button.onclick = () => { clear(); picked.clear(); renderFilters(); void query(); };
        active.append(button);
      }
      for (const [name,label] of [["archive","Désordres"],["commune","Commune"],["search","Résultat"]]) {
        if (criteria[name] && !(name === "archive" && criteria[name] === "tous")) {
          chip(label + " · " + criteria[name], () => {
            criteria = {...criteria, [name]:name === "archive" ? "tous" : ""};
            filters.elements[name].value = criteria[name];
          });
        }
      }
      (criteria.filters || []).forEach((item,index) => {
        const table = definition(item.table);
        const label = table.fields.find(f => f.id === item.field).label;
        const scope = descendingTable(table) ? "Descendants seuls" : "Objets principaux";
        chip([scope,table.label,label + " = " + item.value].join(" · "), () => {
          criteria = {...criteria,filters:criteria.filters.filter((_,i) => i !== index)};
        });
      });
    }
    filters?.elements.family.addEventListener("change", () => {
      filters.elements.column.value = ""; fillFilterFields();
    });
    filters?.elements.column.addEventListener("change", fillFilterFields);
    filters?.elements.value.addEventListener("input", () => filters.elements.value.setCustomValidity(""));

    function fillFieldSelect() {
      fieldSelect.replaceChildren();
      availableFields(catalog, tableSelect.value, selectedFields).forEach((field) => {
        const table = definition(tableSelect.value);
        if (!usable(table,field)) return;
        const option = documentTarget.createElement("option");
        option.value = field.id;
        option.textContent = fieldTitle(table,field);
        fieldSelect.append(option);
      });
      addButton.disabled = fieldSelect.children.length === 0 || selectedFields.length >= 100;
    }

    function fillTableSelect(preferredTable = tableSelect.value) {
      const root = currentRoot();
      const contextual = catalog.roots.find(r => r.id === root && !r.selectable);
      if (filters) {
        rootSelect.querySelector("[data-counter]")?.remove();
        if (contextual) {
          const option = new Option(contextual.label + " · compteur", "");
          option.disabled = true; option.hidden = true; option.dataset.counter = "";
          rootSelect.prepend(option);
        }
      }
      rootSelect.value = contextual ? "" : root;

      const tables = root
        ? tablesForRoot(catalog, root)
        : (catalog.tables || []);

      tableSelect.replaceChildren();
      tables.forEach((tableDefinition) => {
        const option = documentTarget.createElement("option");
        option.value = tableDefinition.id;
        option.textContent = tableDefinition.label;
        tableSelect.append(option);
      });

      if (tables.some((table) => table.id === preferredTable)) {
        tableSelect.value = preferredTable;
      }

      tableSelect.disabled = tables.length === 0;
      fieldSelect.disabled = tables.length === 0;
      fillFieldSelect();
    }

    function renderSelectedFields() {
      fieldList.replaceChildren();
      if (filters) { renderAxes(); renderFilters(); }
      selectedFields.forEach((selection, index) => {
        const tableDefinition = catalog.tables.find((item) => item.id === selection.table);
        const field = tableDefinition?.fields.find((item) => item.id === selection.field);
        const chip = documentTarget.createElement("span");
        chip.className = "data-view-field-chip";
        const displayed = usable(tableDefinition,field);
        chip.textContent = [tableDefinition?.label || selection.table,
          displayed ? fieldTitle(tableDefinition,field) : (field?.label || selection.field) + " (hors synthèse)"].join(" — ");
        const remove = documentTarget.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Retirer ${chip.textContent}`);
        remove.addEventListener("click", () => {
          sort = null; descending = false;
          selectedFields = removeSelectedField(selectedFields, index);
          renderSelectedFields();
          fillTableSelect();
          query();
        });
        chip.append(remove);
        fieldList.append(chip);
      });
    }

    function renderResult() {
      const rows = result.rows || [];
      tableHead.replaceChildren();
      if (filters && !axes.length) tableHead.append(documentTarget.createElement("th"));
      (result.columns || []).forEach((column,index) => {
        const heading = documentTarget.createElement("th");
        heading.scope = "col";
        heading.textContent = column.label;
        if (filters) {
          const button = documentTarget.createElement("button");
          button.type = "button"; button.textContent = column.label;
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
        if (filters && !axes.length) {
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
          const matchingEntities = (row.entities || []).filter((entity) => (
            column?.navigable && entity?.class === column.source_class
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
              openButton.dataset.entityClass = column.source_class;
              openButton.dataset.entityId = String(entity.id);
              const entityValue = entity.attributes?.[column.source_field];
              openButton.textContent = entityValue == null || entityValue === ""
                ? label : displayValue(entityValue, column);
              openButton.addEventListener("click", () => onOpenEntity(
                column.source_class, String(entity.id), row.entities, row.id,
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
        ? `${rows.length} ligne(s) chargée(s) sur ${total}` : "";
      publishDataset();
      return rows;
    }

    function publishDataset() {
      const entityClasses = new Set((result.columns || []).map(column => column.source_class));
      if (result.granularity) entityClasses.add(result.granularity);
      onDatasetChange({
        selection: filters ? { ...criteria, axes, sort, descending, selected_ids: [...picked],
          ...(patrimoine && {patrimoine}) } : null,
        root: currentRoot(),
        fields: effectiveFields(),
        heritageExclusions,
        columns: result.columns || [],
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
          ...(filters && {heritage_exclusions:activeDefinition.heritageExclusions}),
          ...(activeDefinition.patrimoine && {patrimoine:activeDefinition.patrimoine}),
          offset: requestedOffset,
          ...(filters ? {...criteria, axes, sort, descending} : {}),
          page_size: filters ? 100 : PAGE_SIZE,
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
      if (filters && initialized && catalog.roots.some(r => r.id === currentRoot() && r.selectable))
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
        tableSelect.disabled = true;
        rootSelect.disabled = true;
        fieldSelect.disabled = true;
        addButton.disabled = true;
        const version = ++catalogVersion;
        catalogPromise = fetchJson("/api/data/view-catalog")
          .then((payload) => {
            if (version !== catalogVersion) return;
            catalog = normalizeCatalog(payload);
            catalogStale = false;
            rootSelect.replaceChildren();
            const groups = new Map();
            catalog.roots.filter(r => r.selectable).forEach((rootDefinition) => {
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
            rootSelect.disabled = !filters;
            if (!initialized) {
              // Apply once, never restore an intentionally emptied selection.
              if (!selectedFields.length && catalog.defaultView) {
                selectedFields = catalog.defaultView.fields.map(field => ({ ...field }));
              }
              if (filters) {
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
            fillTableSelect();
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
      filters?.reset(); axes = []; criteria = {};
      if (filters) {
        filters.elements.family.value = ""; filters.elements.column.value = "";
        filters.elements.value.setCustomValidity("");
      }
      sort = null; descending = false; picked.clear();
    }
    byId("data-view-perimeter-clear")?.addEventListener("click", () => {
      patrimoine = null; patrimoineLabel = ""; picked.clear(); renderPerimeter();
      void query();
    });
    filters?.addEventListener("submit", event => {
      event.preventDefault(); picked.clear();
      const field = filters.elements.column.value;
      const value = filters.elements.value.value;
      const items = [...(criteria.filters || [])];
      const message = (field && !value) || (value && !field) ? "Choisissez un champ et sa valeur."
        : field && items.length >= 8 ? "Retirez un filtre avant d’en ajouter un autre." : "";
      filters.elements.value.setCustomValidity(message);
      if (message) { filters.reportValidity(); return; }
      if (field) items.push({table:filters.elements.family.value,field,value});
      criteria = {search:filters.elements.search.value.trim(), commune:filters.elements.commune.value.trim(),
        archive:currentRoot() === "desordres" ? filters.elements.archive.value : "tous", filters:items};
      filters.elements.column.value = ""; filters.elements.value.value = "";
      renderFilters();
      void query();
    });
    if (filters) rootSelect.addEventListener("change", () => {
      chosenRoot = rootSelect.value; resetCriteria();
      const table = catalog.tables.find(t => t.id === chosenRoot);
      selectedFields = table.fields.slice(0,4).map(f => ({table:chosenRoot,field:f.id}));
      renderSelectedFields(); fillTableSelect(chosenRoot); void query();
    });
    tableSelect.addEventListener("change", fillFieldSelect);
    addButton.addEventListener("click", () => {
      if (!tableSelect.value || !fieldSelect.value) return;
      selectedFields = addSelectedField(
        selectedFields, tableSelect.value, fieldSelect.value,
      );
      renderSelectedFields();
      fillTableSelect(tableSelect.value);
      query();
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
          picked:[...picked], loaded:result.rows.length, scroll:scrollContainer.scrollTop, patrimoine, patrimoineLabel};
      },
      async restore(saved) {
        if (!saved || !filters) return;
        await loadCatalog();
        if (!catalog.roots.some(r => r.id === saved.root) || !Array.isArray(saved.fields) ||
            !saved.fields.every(f => tablesForRoot(catalog,saved.root).some(t => t.id === f.table && t.fields.some(col => col.id === f.field)))) return;
        chosenRoot=saved.root; selectedFields=saved.fields; axes=saved.axes || []; criteria=saved.criteria || {};
        sort=saved.sort; descending=saved.descending; picked=new Set(saved.picked);
        patrimoine=saved.patrimoine || null; patrimoineLabel=saved.patrimoineLabel || "";
        renderPerimeter();
        renderSelectedFields(); fillTableSelect(chosenRoot);
        filters.elements.column.value="";
        filters.elements.search.value=criteria.search || ""; filters.elements.value.value="";
        filters.elements.commune.value=criteria.commune || "";
        filters.elements.archive.value=criteria.archive || "tous";
        await query(true);
        while (open && result.has_next && result.rows.length < saved.loaded) await loadNextBatch(requestSequence,true);
        scrollContainer.scrollTop=saved.scroll;
      },
      async prepareStatisticsView({root, archive, patrimoine:scope, patrimoineLabel:label}, isCurrent) {
        const pending = loadCatalog();
        const loadedVersion = catalogVersion;
        await pending;
        if (!isCurrent() || catalogVersion !== loadedVersion || !initialized ||
            !catalog.roots.some(item => item.id === root)) return false;
        const table = catalog.tables.find(item => item.id === root);
        if (!table?.fields.length) return false;
        chosenRoot = root;
        selectedFields = table.fields.slice(0, 4).map(field => ({table:root,field:field.id}));
        resetCriteria();
        criteria = {archive};
        patrimoine = scope;
        patrimoineLabel = label;
        renderPerimeter();
        renderSelectedFields();
        filters.elements.archive.value = archive;
        fillTableSelect(root);
        needsRefresh = true;
        return true;
      },
      reset() {
        ++requestSequence; ++catalogVersion; catalogPromise = null; initialized = false; open = false;
        selectedFields = []; chosenRoot = ""; result = {columns:[],rows:[]}; resetCriteria();
        catalog = {roots:[],tables:[]}; activeDefinition = null; loadingRequest = null; heritageExclusions = {};
        patrimoine = null; patrimoineLabel = ""; renderPerimeter();
        workspace.hidden = true; rootSelect.replaceChildren(); fillTableSelect(); renderSelectedFields(); renderResult();
      },
      loadCatalog,
      loadNextBatch,
      query,
      refresh,
      setBuilderHeight,
      setHeritageExclusions(excluded) {
        heritageExclusions = excluded;
        picked.clear();
        if (open) return query();
        needsRefresh = true;
      },
      setOpen,
    };
  }

  return {
    addSelectedField,
    availableFields,
    clampBuilderHeight,
    createController,
    inferRoot,
    normalizeCatalog,
    removeSelectedField,
    tablesForRoot,
  };
});
