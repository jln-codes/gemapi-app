(function (root, factory) {
  const heritagePanel = factory();
  if (typeof module === "object" && module.exports) module.exports = heritagePanel;
  root.HeritagePanel = heritagePanel;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function descendantTronconIds(kind, item) {
    if (kind === "Tronçon") return item?.id == null ? [] : [String(item.id)];
    if (kind === "Digue") return (item?.troncons || []).map((value) => String(value.id));
    if (kind === "Système d'endiguement") {
      return (item?.digues || []).flatMap((digue) => (
        (digue.troncons || []).map((value) => String(value.id))
      ));
    }
    return [];
  }

  function normalizeIdArray(values) {
    if (!Array.isArray(values)) return null;
    const normalized = [];
    const seen = new Set();
    for (const value of values) {
      if (typeof value !== "string" || !value.trim()) return null;
      const identifier = value.trim();
      if (!seen.has(identifier)) {
        seen.add(identifier);
        normalized.push(identifier);
      }
    }
    return normalized;
  }

  const equipment = [
    ["ouvrages_hydrauliques", "Ouvrage hydraulique"], ["ouvrages_particuliers", "Ouvrage particulier"],
    ["equipements_mesure", "Équipement de mesure"],
  ];
  const families = new Set(["systemes", "digues", "parties_physiques", "structures_constitutives", "troncons_virtuels", "ah", "ah_stockage",
    "ah_ouvrage", "ah_sections", "cours_eau", "sites_terrestres", "vegetation", "cheminements",
    ...equipment.map(([key]) => key)]);
  function breadcrumb(path, current, title, navigate) {
    const nav = document.createElement("nav");
    nav.className = "heritage-path";
    nav.setAttribute("aria-label", "Fil d’Ariane patrimonial");
    for (const row of path) {
      const link = document.createElement("button");
      link.type = "button";
      link.textContent = row.libelle;
      link.title = title(row.famille) + " · " + row.libelle;
      link.onclick = () => navigate(row.famille, row.id);
      nav.append(link);
    }
    const here = document.createElement("span");
    here.setAttribute("aria-current","page");
    here.textContent = current;
    nav.append(here);
    return nav;
  }
  function normalizeSelection(selection) {
    const groups = selection?.excluded;
    if (!groups || typeof groups !== "object" || Array.isArray(groups)) return null;
    const excluded = {};
    for (const [family, values] of Object.entries(groups)) {
      if (!families.has(family)) return null;
      const ids = normalizeIdArray(values);
      if (!ids || ids.length > 5000) return null;
      if (ids.length) excluded[family] = ids;
    }
    return {excluded};
  }

  async function defaultFetchJson(url, options = {}) {
    await globalThis.ResourceEventTransport?.bootstrap;
    const response = await (globalThis.OfflineRuntime?.fetch || globalThis.BusinessRuntime?.fetch || fetch)(url, options);
    let payload = null;
    try { payload = await response.json(); } catch (_error) { /* HTTP fallback. */ }
    if (!response.ok) {
      const detail = payload?.detail;
      throw new Error(typeof detail === "string" ? detail : detail?.message || "Requête impossible.");
    }
    return payload;
  }

  function createController({
    rootElement = document,
    fetchJson = defaultFetchJson,
    getShowUuid = () => false,
    canZoom = () => false,
    onZoom = () => {},
    navigationOnly = false,
    statisticsAction = () => null,
    onSelection = () => {},
    onScopeChange = () => {},
    onDataChange = () => {},
  } = {}) {
    const byId = (id) => rootElement.querySelector(`#${id}`);
    const panel = byId("heritage-panel");
    const toggleButton = byId("toggle-heritage");
    const closeButton = byId("close-heritage");
    const tree = byId("heritage-tree");
    const loading = byId("heritage-loading");
    const selectionSummary = byId("heritage-selection-summary");
    if ([panel, toggleButton, closeButton, tree, loading].some((element) => !element)) {
      throw new Error("Structure DOM du module Patrimoine incomplète.");
    }

    let data = { systemes: [] };
    let selected = null;
    let selectedButton = null;
    let selectSequence = 0;
    let excluded = new Set();
    const branchKeys = new WeakMap();
    let objectKeys = new Set();
    const selectionHandlers = new WeakMap();
    const selectionViews = new WeakMap();
    let pendingSelection = null;
    let controls = [];
    let loaded = false;
    let loadingPromise = null;
    let loadSequence = 0;
    let revision = 0, requestedRevision = -1, renderedRevision = -1;
    let selectionGeneration = 0;
    let closeTimer = null;
    const appRoot = panel.closest?.("main");
    function finishClose() {
      if (toggleButton.getAttribute("aria-expanded") === "false") panel.hidden = true;
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    appRoot?.addEventListener("transitionend", (event) => {
      if (event.target === appRoot && event.propertyName === "--heritage-shift") finishClose();
    });
    const label = (item, fallback = "Sans libellé") => (
      item?.libelle || item?.designation || (getShowUuid() ? item?.id : null) || fallback
    );
    function updateSelectionSummary() {
      if (!selectionSummary) return;
      if (navigationOnly) {
        selectionSummary.textContent = selected ? "Fiche · " + label(selected.item)
          : "Ouvrez une fiche, localisez un objet ou consultez ses statistiques.";
        return;
      }
      const scope = selected ? `Fiche · ${label(selected.item)}. ` : "";
      const count = [...objectKeys].filter(key => !excluded.has(key)).length;
      selectionSummary.textContent = `${scope}Carte · ${count} objets inclus sur ${objectKeys.size}.`;
    }
    function updateControls() {
      for (const {input, zoomButton, tronconIds, item, keys} of controls) {
        if (input) {
          const active = keys.reduce((n, key) => n + Number(!excluded.has(key)), 0);
          input.checked = active === keys.length;
          input.indeterminate = active > 0 && active < keys.length;
          input.setAttribute("aria-checked", input.indeterminate ? "mixed" : String(input.checked));
        }
        zoomButton.disabled = item.localisable === false || !canZoom(tronconIds, zoomButton.dataset.resource, zoomButton.dataset.id);
      }
      updateSelectionSummary();
    }
    function zoomIcon() {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("aria-hidden", "true");
      ["M6 2H2v4", "M10 2h4v4", "M14 10v4h-4", "M6 14H2v-4"].forEach((pathData) => {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", pathData);
        svg.append(path);
      });
      return svg;
    }
    function findSelectionButton(kind, identifier, parentId = null) {
      return Array.from(tree.querySelectorAll(".tree-name")).find(button =>
        button.dataset.objectKind === kind && button.dataset.objectId === String(identifier)
        && (!parentId || button.closest(".tree-node").dataset.pathKey.endsWith(`:${parentId}`)));
    }
    async function select(kind, item, parent, button, resource, consultation, notify = true) {
      const generation = ++selectSequence;
      let selection = { kind, item, parent, resource };
      if (notify) pendingSelection = generation;
      try {
        if (await onSelection(selection, { origin: notify ? "user" : "restore" }) === false) return false;
        if (generation !== selectSequence) return false;
        const currentButton = findSelectionButton(kind, item.id, parent?.id);
        if (!currentButton) return false;
        if (currentButton !== button) {
          button = currentButton;
          selection = selectionViews.get(button);
          consultation = button.closest(".tree-node").querySelector(":scope > .tree-consultation");
          if (await onSelection(selection, { origin: "restore" }) === false || generation !== selectSequence) return false;
        }
      } catch (error) {
        if (generation === selectSequence) loading.textContent = error.message;
        return false;
      } finally {
        if (pendingSelection === generation) pendingSelection = null;
      }
      selectedButton?.classList.remove("selected");
      selectedButton?.removeAttribute("aria-current");
      tree.querySelectorAll(".tree-consultation").forEach(detail => { detail.hidden = true; });
      selectedButton = button;
      selectedButton.classList.add("selected");
      selectedButton.setAttribute("aria-current", "true");
      selected = selection;
      if (consultation) consultation.hidden = false;
      selectionGeneration += 1;
      updateSelectionSummary();
      return true;
    }
    function createNode(kind, item, parent, children, level, { showKindIcon = false, resource = null, typeLabel = null } = {}) {
      resource ||= { "Système d'endiguement": "systemes", Digue: "digues" }[kind];
      const node = document.createElement("div");
      node.className = "tree-node";
      node.dataset.pathKey = `${kind}:${item.id}:${parent?.id || ""}`;
      const row = document.createElement("div");
      row.className = "tree-row";
      row.setAttribute("role", "treeitem");
      row.setAttribute("aria-level", String(level));
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "tree-toggle";
      toggle.setAttribute("aria-label", `Déplier ${label(item)}`);
      toggle.textContent = "▸";
      const name = document.createElement("button");
      name.type = "button";
      name.className = "tree-name";
      name.dataset.objectKind = kind;
      name.dataset.objectId = String(item.id);
      name.dataset.objectResource = resource;
      name.textContent = label(item);
      name.title = "Consulter " + name.textContent;
      let consultation = null;
      if (showKindIcon) {
        const icon = document.createElement("span");
        icon.className = "tree-kind-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = kind === "Aménagement hydraulique" ? "◈" : kind === "Zone de stockage" ? "▱" : "〰";
        name.prepend(icon);
        name.setAttribute("aria-label", `${kind} : ${label(item)}`);
      }
      if (typeLabel) {
        const subtype = document.createElement("small");
        subtype.className = "tree-kind-label";
        subtype.textContent = typeLabel;
        name.append(subtype);
      }
      selectionViews.set(name, { kind, item, parent, resource });
      selectionHandlers.set(name, notify => select(kind, item, parent, name, resource, consultation, notify));
      name.addEventListener("click", () => void selectionHandlers.get(name)(true));
      const tronconIds = descendantTronconIds(kind, item);
      const actions = document.createElement("div");
      actions.className = "tree-row-actions";
      const key = resource + ":" + item.id;
      objectKeys.add(key);
      const keys = [...new Set([key, ...children.flatMap(child => branchKeys.get(child))])];
      branchKeys.set(node, keys);
      let visibility;
      if (!navigationOnly) {
        visibility = document.createElement("input");
        visibility.type = "checkbox";
        visibility.className = "tree-visibility";
        visibility.title = `Afficher sur la carte · ${label(item)}`;
        visibility.setAttribute("aria-label", visibility.title);
        visibility.addEventListener("click", (event) => {
          event.stopPropagation();
          for (const key of keys) {
            if (visibility.checked) excluded.delete(key);
            else excluded.add(key);
          }
          updateControls();
          onScopeChange(getSelection(), {origin:"user"});
        });
        actions.append(visibility);
      }
      const zoom = document.createElement("button");
      zoom.type = "button";
      zoom.dataset.resource = resource; zoom.dataset.id = item.id;
      zoom.className = "tree-zoom";
      zoom.title = `Cadrer sur ${label(item)}`;
      zoom.setAttribute("aria-label", zoom.title);
      zoom.append(zoomIcon());
      zoom.addEventListener("click", (event) => {
        event.stopPropagation();
        onZoom(kind, item, tronconIds, resource);
      });
      actions.append(zoom);
      const openStatistics = statisticsAction(resource, item, label(item));
      if (openStatistics) {
        const statistics = document.createElement("button");
        statistics.type = "button";
        statistics.className = "tree-statistics";
        statistics.textContent = "Stat.";
        statistics.title = `Statistiques de ${label(item)}`;
        statistics.setAttribute("aria-label", statistics.title);
        statistics.addEventListener("click", openStatistics);
        actions.append(statistics);
      }
      controls.push({ input: visibility, zoomButton: zoom, tronconIds, item, keys });
      row.append(toggle, name);
      row.append(actions);
      node.append(row);
      if (consultation) node.append(consultation);
      if (!children.length) {
        toggle.classList.add("empty");
        toggle.disabled = true;
        return node;
      }
      const childContainer = document.createElement("div");
      childContainer.className = "tree-node-children";
      childContainer.setAttribute("role", "group");
      childContainer.hidden = true;
      children.forEach((child) => childContainer.append(child));
      node.append(childContainer);
      toggle.setAttribute("aria-expanded", "false");
      toggle.addEventListener("click", () => {
        const expanded = toggle.getAttribute("aria-expanded") === "true";
        toggle.setAttribute("aria-expanded", String(!expanded));
        toggle.textContent = expanded ? "▸" : "▾";
        toggle.setAttribute("aria-label", `${expanded ? "Déplier" : "Replier"} ${label(item)}`);
        childContainer.hidden = expanded;
      });
      return node;
    }
    function render(nextData, lookupRevision = revision) {
      const expanded = new Set([...tree.querySelectorAll('.tree-toggle[aria-expanded="true"]')]
        .map(toggle => toggle.closest(".tree-node").dataset.pathKey));
      data = nextData;
      loaded = true;
      renderedRevision = lookupRevision;
      const previousKeys = objectKeys;
      controls = []; objectKeys = new Set();
      tree.replaceChildren();
      const branch = (title) => {
        const section = document.createElement("section");
        section.className = "heritage-branch"; section.setAttribute("role", "group");
        section.setAttribute("aria-label", title);
        const heading = document.createElement("h3"); heading.textContent = title;
        section.append(heading); tree.append(section); return section;
      };
      const elementNodes = (parent, level) => [
        ["vegetation", "Végétation"], ["parties_physiques", "Partie physique"], ["structures_constitutives", "Structure constitutive"], ["cheminements", "Cheminement"], ...equipment,
      ].flatMap(([resource, label]) => (parent[resource] || []).map(item =>
        createNode(label, item, parent, [], level, {showKindIcon: true, resource})));
      const systemsBranch = branch("Systèmes d'endiguement");
      data.systemes.forEach((systeme) => {
        const digues = systeme.digues.map((digue) => {
          const virtuals = (digue.troncons_virtuels || []).map(row =>
            createNode("Tronçons virtuels", row, digue, [], 3, {resource:"troncons_virtuels"}));
          return createNode("Digue", digue, systeme, [...elementNodes(digue, 3), ...virtuals], 2);
        });
        systemsBranch.append(createNode("Système d'endiguement", systeme, null, digues, 1));
      });
      const ahBranch = branch("Aménagements hydrauliques");
      for (const ah of data.amenagements_hydrauliques || []) {
        const children = [
          ...(ah.zones_stockage || []).map(zone => createNode("Zone de stockage", zone, ah, elementNodes(zone, 3), 2,
            { showKindIcon: true, resource: "ah_stockage", typeLabel: "Zone" })),
          ...(ah.ouvrages || []).map(o => createNode("Ouvrage d’aménagement",o,ah,elementNodes(o, 3),2,{showKindIcon:true,resource:"ah_ouvrage"})),
          ...(ah.sections || []).map(o => createNode("Section",o,ah,elementNodes(o, 3),2,{showKindIcon:true,resource:"ah_sections"})),
        ];
        ahBranch.append(createNode("Aménagement hydraulique", ah, null, children, 1,
          { showKindIcon: true, resource: "ah" }));
      }
      for (const [key,title,kind,children] of [
        ["cours_eau","Hydrographie","Cours d’eau",navigationOnly ? [] : [["digues","Digue","digues"],["ah","Aménagement hydraulique","ah"]]],
        ["sites_terrestres","Sites terrestres","Site terrestre",[]]
      ]) {
        if (!data[key]) continue;
        const group=branch(title);
        for (const row of data[key]) {
          const nodes=children.flatMap(([slot,label,resource]) => (row[slot] || []).map(child =>
            createNode(label,child,row,elementNodes(child, 3),2,{showKindIcon:true,resource})));
          nodes.push(...elementNodes(row, 2));
          group.append(createNode(kind,row,null,nodes,1,{showKindIcon:true,resource:key}));
        }
      }
      if (!Array.isArray(data.amenagements_hydrauliques)) {
        const unavailable = document.createElement("p"); unavailable.className = "field-help";
        unavailable.textContent = "Navigation AH indisponible dans cet état local."; ahBranch.append(unavailable);
      }
      tree.querySelectorAll(".tree-node").forEach(node => {
        if (expanded.has(node.dataset.pathKey)) node.querySelector(':scope > .tree-row > .tree-toggle[aria-expanded="false"]')?.click();
      });
      if (selected) {
        selectedButton = findSelectionButton(selected.kind, selected.item.id, selected.parent?.id);
        selectedButton?.classList.add("selected"); selectedButton?.setAttribute("aria-current", "true");
      }
      loading.textContent = navigationOnly ? "" : data.systemes.length
        ? `${data.systemes.length} système(s) chargé(s).`
        : "Aucun système d’endiguement disponible.";
      // Un nouvel enfant hérite du retrait de sa branche lors d'une actualisation.
      let scopeChanged = false;
      for (const {keys} of controls) {
        if (!previousKeys.has(keys[0]) || !excluded.has(keys[0])) continue;
        for (const key of keys) {
          if (!previousKeys.has(key) && !excluded.has(key)) {
            excluded.add(key); scopeChanged = true;
          }
        }
      }
      const removed = [...excluded].filter(key => !objectKeys.has(key));
      for (const key of removed) excluded.delete(key);
      updateControls();
      if (scopeChanged || removed.length) onScopeChange(getSelection(), {origin:"refresh"});
      onDataChange(data);
    }
    function requestHierarchy({ preserveSelection = false, propagateError = false } = {}) {
      const selectedIdentity = preserveSelection && selected
        ? { kind: selected.kind, id: String(selected.item.id), parentId: selected.parent?.id } : null;
      const selectionGenerationStart = selectionGeneration;
      const generation = ++loadSequence;
      const lookupRevision = requestedRevision = revision;
      loading.textContent = preserveSelection
        ? "Actualisation du patrimoine…" : "Chargement du patrimoine…";
      const request = fetchJson("/api/systemes-endiguement")
        .then((payload) => {
          if (!Array.isArray(payload.systemes)) throw new Error("Réponse hiérarchique invalide.");
          if (generation !== loadSequence) return false;
          const selectionChangedDuringReload = preserveSelection
            && selectionGeneration !== selectionGenerationStart;
          const identityToRestore = selectionChangedDuringReload && selected
            ? { kind: selected.kind, id: String(selected.item.id), parentId: selected.parent?.id }
            : selectedIdentity;
          render(payload, lookupRevision);
          if (pendingSelection === null) {
            selected = null; selectedButton = null;
            if (identityToRestore) selectById(identityToRestore.kind, identityToRestore.id, identityToRestore.parentId, { notify: false });
          }
          updateSelectionSummary();
          return true;
        })
        .catch((error) => {
          if (generation !== loadSequence) return false;
          console.error("Chargement du patrimoine impossible", error);
          loading.textContent = error.message;
          if (propagateError) throw error;
          return false;
        })
        .finally(() => {
          if (generation === loadSequence && loadingPromise === request) {
            loadingPromise = null;
          }
        });
      loadingPromise = request;
      return request;
    }
    async function load() {
      if (loaded && renderedRevision === revision) return true;
      if (!loadingPromise || requestedRevision !== revision) requestHierarchy({preserveSelection:loaded});
      return loadingPromise;
    }
    function invalidate() {
      revision++;
      return toggleButton.getAttribute("aria-expanded") === "true" ? load() : Promise.resolve(false);
    }
    async function reload({ propagateError = false } = {}) {
      if (!loaded && !loadingPromise && !propagateError) return load();
      return requestHierarchy({ preserveSelection: loaded, propagateError });
    }
    function getSelection() {
      const groups = {};
      for (const key of excluded) {
        const [family, id] = key.split(":");
        (groups[family] ||= []).push(id);
      }
      return {excluded: groups};
    }
    function applySelection(selection, { origin = "remote" } = {}) {
      const normalized = normalizeSelection(selection);
      if (!normalized) return false;
      const next = new Set(Object.entries(normalized.excluded).flatMap(([family, ids]) =>
        ids.map(id => family + ":" + id)));
      if (next.size === excluded.size && [...next].every(key => excluded.has(key))) return true;
      excluded = next;
      updateControls();
      onScopeChange(normalized, {origin});
      return true;
    }
    function setOpen(open, {loadTree = true} = {}) {
      clearTimeout(closeTimer);
      closeTimer = null;
      if (open) {
        panel.hidden = false;
        panel.inert = false;
        // Establish the offscreen position before TopNavigation changes the shared shift.
        panel.getBoundingClientRect();
      } else {
        panel.inert = true;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) panel.hidden = true;
        else closeTimer = setTimeout(finishClose, 240);
      }
      toggleButton.setAttribute("aria-expanded", String(open));
      toggleButton.setAttribute("aria-label", `${open ? "Fermer" : "Ouvrir"} le patrimoine`);
      toggleButton.title = `${open ? "Fermer" : "Ouvrir"} le patrimoine`;
      if (open && loadTree) load();
    }
    function selectById(kind, identifier, parentId = null, { notify = true } = {}) {
      const button = findSelectionButton(kind, identifier, parentId);
      return button ? selectionHandlers.get(button)(notify) : false;
    }
    tree.addEventListener("keydown", (event) => {
      const button = event.target.closest(".tree-name, .tree-toggle");
      if (!button) return;
      const node = button.closest(".tree-node");
      const name = node.querySelector(":scope > .tree-row > .tree-name");
      const toggle = node.querySelector(":scope > .tree-row > .tree-toggle");
      const names = [...tree.querySelectorAll(".tree-name")].filter(item => item.getClientRects().length);
      const index = names.indexOf(name);
      let target = null;
      if (event.key === "ArrowDown") target = names[Math.min(index + 1, names.length - 1)];
      else if (event.key === "ArrowUp") target = names[Math.max(index - 1, 0)];
      else if (event.key === "Home") target = names[0];
      else if (event.key === "End") target = names.at(-1);
      else if (event.key === "ArrowRight") {
        if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
        else target = node.querySelector(".tree-node-children .tree-name");
      } else if (event.key === "ArrowLeft") {
        if (toggle.getAttribute("aria-expanded") === "true") toggle.click();
        else target = node.parentElement.closest(".tree-node")?.querySelector(":scope > .tree-row > .tree-name");
      } else return;
      event.preventDefault(); target?.focus();
    });
    return {
      reset() {
        ++loadSequence; ++selectSequence; loadingPromise=null; loaded=false; selected=null;
        selectedButton=null; controls=[]; data={systemes:[]}; excluded.clear(); objectKeys.clear();
        tree.replaceChildren(); selectionSummary?.replaceChildren(); loading.textContent="";
      },
      focusResource(resource, id) {
        const match = button => button.dataset.objectResource === resource
          && button.dataset.objectId === String(id);
        if (selectedButton?.isConnected && match(selectedButton)) return;
        const button = [...tree.querySelectorAll(".tree-name")].find(match);
        if (button) this.focusObject(button);
        else {
          selectedButton?.classList.remove("selected");
          selectedButton?.removeAttribute("aria-current");
          selectedButton = selected = null;
          updateSelectionSummary();
        }
      },
      focusObject(button) {
        const next = selectionViews.get(button);
        if (!next) return;
        selectedButton?.classList.remove("selected");
        selectedButton?.removeAttribute("aria-current");
        selected = next; selectedButton = button;
        button.classList.add("selected"); button.setAttribute("aria-current","true");
        for (let parent=button.closest(".tree-node-children"); parent; parent=parent.parentElement.closest(".tree-node-children")) {
          if (parent.hidden) parent.parentElement.querySelector(":scope > .tree-row > .tree-toggle")?.click();
        }
        updateSelectionSummary();
      },
      closeButton,
      applySelection,
      get data() { return data; },
      get selected() { return selected; },
      getSelection,
      getSelectedTronconIds() {
        return [...objectKeys].filter(key => key.startsWith("troncons:") && !excluded.has(key))
          .map(key => key.slice("troncons:".length));
      },
      invalidate,
      load,
      reload,
      panel,
      render,
      selectById,
      setOpen,
      toggleButton,
      updateControls,
    };
  }

  return {
    breadcrumb,
    isPatrimony:key => families.has(key),
    createController,
    descendantTronconIds,
    normalizeSelection,
  };
});
