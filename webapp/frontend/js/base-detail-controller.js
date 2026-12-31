/* Consultation/navigation Base. L'édition et le suivi gardent leurs propriétaires. */
(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const api = factory(root, common ? require("./base-detail-view.js") : root.BaseDetailView);
  if (common) module.exports = api;
  root.BaseDetailController = api;
})(globalThis, function (root, View) {
  "use strict";
  function createController({ rootElement = root.document, eventTarget = rootElement.querySelector("main"),
    panel = rootElement.querySelector("#data-entity-detail"),
    getSource = () => "statistics", onShow = () => {}, onReady = () => {}, onClose = () => {},
    onMutationConfirmed = () => {}, createView = View.create, createEditor, canEditResource, definitions, onLocate,
    readExtensions, repository } = {}) {
    const document = panel.ownerDocument;
    let current = null, target = null, source = "statistics", generation = 0;
    let loading = false, editing = false, stale = false, originFocus = null, readScroll = 0;
    let currentRead = null, openingEditor = false, editContext = null;
    const stack = [];
    const live = (token = generation) => token === generation && !panel.hidden;
    const view = createView({panel, document, onBack:back, onClose:close, onEdit:startEditing, onMap:showMap});
    const editor = createEditor({host:view.editorHost, onMutationConfirmed,
      contextActions:[view.back, view.map], onClose:close, onReturn:returnFromEditor,
      onNavigate:(resource,id) => { editing = false; return navigate(resource,id); }, onStateChange:sync});
    function hasDraft() { return editor.hasDraft(); }
    function getState() {
      const editState = editing ? editor.getState() : {};
      return { open: !panel.hidden && Boolean(target), resource: target?.resource || null, id: target?.id || null,
        editing, creatingChild: Boolean(editing && editContext?.parent), loading,
        pending: Boolean(openingEditor || editState.pending), forbidden: Boolean(editState.forbidden),
        conflict: Boolean(editState.conflict), stale: stale || Boolean(editState.stale), baseVersion: editState.baseVersion ?? current?.values.version ?? null };
    }
    function sync() {
      const state = getState();
      view.sync({ loading, editing, pending: state.pending || editing && editor.isBlocked(),
        canEdit: Boolean(current) && (canEditResource(current.resource, current.values)),
        previousTitle:stack.at(-1)?.title, origin:source, canMap: canMap(), hasDetail: Boolean(current), parentContext: state.creatingChild ? editContext.label : null });
    }
    function canMap() { return Boolean(current?.map); }
    function allowLeave() {
      if (openingEditor || editing && editor.isBlocked() || !editor.close()) return false;
      editing = false;
      return true;
    }
    function followupState() {
      const rows = Array.from(view.children?.querySelectorAll?.("[data-observation-id]") || []);
      const carousel = view.children?.querySelector?.("[data-section=suivi] .base-followup__carousel");
      const albums = Array.from(view.children?.querySelectorAll?.("[data-gallery-for]") || []);
      const localIndices = Object.fromEntries(albums.map(album => [album.dataset.galleryFor, Number(album.dataset.photoIndex || 0)]));
      const photoMode = view.children?.querySelector?.("[data-section=suivi] .base-followup__modes:not([hidden]) > button:nth-child(2)");
      const modes=Array.from(view.children?.querySelectorAll?.("[data-gallery-for]") || [])
        .filter(album=>album.parentElement?.querySelector(".base-followup__modes > button:nth-child(2)[aria-pressed=true]"))
        .map(album=>album.dataset.galleryFor);
      const expanded=Array.from(view.grid.querySelectorAll?.("details[open]") || [])
        .filter(el=>!el.dataset.observationId).map(el=>[el.closest("[data-section]")?.dataset.section,el.firstElementChild?.textContent]);
      const limit=view.children?.querySelector?.(".read-links[data-limit]")?.dataset.limit;
      return { localIndices, modes, expanded, limit, observations: rows.filter(row => row.open).map(row => row.dataset.observationId), observationCount: rows.length,
        photosMode: photoMode ? photoMode.getAttribute("aria-pressed")==="true" : undefined, photoIndex: Number(carousel?.dataset.photoIndex || 0) };
    }
    function snapshot() { return target && { ...target, title:view.title.textContent, scroll: view.scroll.hidden || editContext?.parent ? readScroll : view.scroll.scrollTop,
      sections: [...view.slots].filter(([, section]) => section.open).map(([key]) => key),
      ...followupState() }; }
    async function load(options = {}) {
      const operation = performLoad(options);
      currentRead = operation;
      try { return await operation; }
      finally { if (currentRead === operation) currentRead = null; }
    }
    async function performLoad({ scroll = 0, focus = true, propagateError = false, sections = [],
      modes=[], expanded=[], limit, observations = [], observationCount = 0, localIndices = {}, photosMode, photoIndex = 0 } = {}) {
      const token = ++generation, selected = { ...target };
      const previous = current?.id === selected.id && current.resource === selected.resource ? current : null;
      loading = true; stale = false;
      current = null;
      view.grid.hidden = true; view.extensions.replaceChildren();
      view.title.textContent = definitions[selected.resource].label;
      view.status.textContent = `Chargement de la fiche ${definitions[selected.resource].label.toLocaleLowerCase("fr")}…`;
      view.error.textContent = ""; sync();
      function restoreRead(detail) {
        detail.followupState = { modes,limit,observations, observationCount, localIndices, scroll, photosMode, photoIndex };
        view.grid.hidden = false;
        view.render(detail);
        readExtensions?.(view, detail, navigate, () => live(token) && current === detail, createRelated);
        for (const key of sections) {
          const section = view.slots.get(key);
          if (section) section.open = true;
        }
        for (const el of view.grid.querySelectorAll?.("details") || []) {
          if (expanded.some(([key,label])=>key===el.closest("[data-section]")?.dataset.section &&
              label===el.firstElementChild?.textContent)) el.open=true;
        }
        view.scroll.scrollTop = scroll;
      }
      try {
        const detail = await repository.read(selected.resource, selected.id);
        if (!live(token)) return false;
        current = detail;
        restoreRead(detail);
        view.status.textContent = "";
        onReady({ entityClass: detail.resource, entityId: detail.id, entity: detail, payload: detail.payload });
        if (focus) (view.back.hidden ? view.close : view.back).focus({ preventScroll: true });
        return true;
      } catch (error) {
        if (!live(token)) return false;
        if (previous) {
          current = previous; stale = true;
          restoreRead(previous);
        }
        view.error.textContent = error.message;
        view.status.textContent = previous ? "Actualisation impossible. Les dernières données consultées sont conservées." : "Fiche indisponible.";
        if (propagateError) throw error;
        return false;
      } finally { if (live(token)) { loading = false; sync(); } }
    }
    async function open(resource, id, origin = getSource(), _entities = [], { internal = false, restore = null, historyBack = false } = {}) {
      const identifier = String(id ?? "").trim();
      if (!Object.hasOwn(definitions,resource) || !identifier || !allowLeave()) return false;
      if (panel.hidden) { originFocus = document.activeElement; source = ["statistics", "views"].includes(origin) ? origin : "statistics"; }
      else if (internal && target) stack.push(snapshot());
      if (historyBack) stack.pop();
      if (!internal && !restore) stack.length = 0;
      editContext = null;
      target = { resource, id: identifier }; panel.hidden = false;
      onShow({ source, entityClass: resource, entityId: identifier });
      return load(restore || {});
    }
    function navigate(resource, id) { return open(resource, id, source, [], { internal: true }); }
    function back() {
      if (!stack.length) return close();
      const previous = stack.at(-1);
      return open(previous.resource, previous.id, source, [], { restore: previous, historyBack: true });
    }
    function close({ force = false } = {}) {
      if (!force && !allowLeave()) return false;
      if (force) editor.close(true);
      view.clearPreview?.();
      generation++; stack.length = 0;
      current = target = editContext = null; openingEditor = loading = editing = stale = false; panel.hidden = true;
      onClose({ source });
      const previousFocus = originFocus; originFocus = null;
      queueMicrotask(() => { if (previousFocus?.isConnected && !previousFocus.closest?.("[hidden]")) previousFocus.focus({ preventScroll: true }); });
      return true;
    }
    async function startEditing() {
      if (!current || loading || !(canEditResource(current.resource, current.values)) || !allowLeave()) return false;
      return openEditor(current.resource, current.id);
    }
    function createRelated(resource, fixed, contextLabel = "") {
      if (!current || loading || editing || !allowLeave()) return false;
      return openEditor(resource, null, {fixed, contextLabel: contextLabel || current.title, parent: {key:current.resource,id:current.id}});
    }
    async function openEditor(resource, id, options) {
      const token = generation;
      readScroll = view.scroll.scrollTop; editing = openingEditor = true;
      editContext = {resource, parent: options?.parent, label: options?.contextLabel, focus: document.activeElement};
      view.error.textContent = view.status.textContent = "";
      sync();
      if (editContext.parent) view.scroll.scrollTop = 0;
      function restoreAfterFailure() {
        editing = false; sync(); view.scroll.scrollTop = readScroll;
        editContext?.focus?.focus({ preventScroll: true }); editContext = null;
      }
      try {
        const opened = await editor.open(resource, id, options);
        if (!live(token)) return false;
        if (!opened) {
          view.error.textContent = "La modification n’a pas pu être ouverte.";
          // Keep a failed editor visible if it owns an active draft/uncertain result.
          if (!editor.hasDraft() && editor.close()) restoreAfterFailure();
        }
        return opened;
      } catch (error) {
        if (live(token)) {
          view.error.textContent = error.message;
          if (!editor.hasDraft() && !editor.isBlocked() && editor.close()) restoreAfterFailure();
        }
        return false;
      } finally { if (live(token)) { openingEditor = false; sync(); } }
    }
    async function returnFromEditor(result) {
      if (!target) return false;
      const restore = { ...snapshot(), scroll: readScroll, focus: false };
      const opener = editContext?.focus;
      editing = false; editContext = null;
      if (result?.saved === false && !stale) {
        sync(); view.scroll.scrollTop = readScroll; opener?.focus({ preventScroll: true }); return true;
      }
      if (result?.created) return navigate(result.created.key,result.created.id);
      const loaded = await load(restore);
      if (loaded) (view.edit.hidden ? view.back : view.edit).focus({ preventScroll: true });
      return loaded;
    }
    function showMap() {
      if (!canMap() || !allowLeave()) return false;
      if (onLocate) return onLocate(current.resource, current.id);
      root.location.assign(root.EntityNavigation.mapUrl(current.resource, current.id)); return true;
    }
    function markStale() {
      stale = true;
      view.status.textContent = "Cette fiche a changé ailleurs. Votre saisie est conservée.";
      return true;
    }
    function isAffectedBy(families) {
      return Boolean(target && families.some(family => family === target.resource ||
        definitions[target.resource]?.dependencies?.includes(family) ||
        (editing && editContext?.resource === family)));
    }
    async function reloadCurrent({ propagateError = false } = {}) {
      if (!target) return false;
      if (editing || hasDraft()) return markStale() && false;
      return load({ ...snapshot(), focus: false, propagateError });
    }
    async function invalidate(families) {
      if (!isAffectedBy(families)) return false;
      if (loading && currentRead) {
        const token = generation;
        await currentRead;
        if (!live(token)) return false;
      }
      return reloadCurrent({propagateError:true});
    }
    eventTarget.addEventListener("gemapi-dev:open-entity", event => {
      void open(event.detail?.entityClass, event.detail?.entityId, event.detail?.source || getSource(), event.detail?.entities);
    });
    root.addEventListener?.("beforeunload", event => { if (hasDraft()) { event.preventDefault(); event.returnValue = ""; } });
    root.addEventListener?.("gemapi-dev:context-closed", () => { if (!panel.hidden) close({ force: true }); });
    return { open, close, back, navigate, startEditing, createRelated, reloadCurrent, invalidate, isAffectedBy, markStale, hasDraft, getState,
      historySnapshot: () => ({current:snapshot(), stack:[...stack], source}),
      resume({current, stack:previous, source:origin}) {
        if (!current || !definitions[current.resource]) return false;
        stack.splice(0, stack.length, ...previous.filter(item => definitions[item.resource]));
        return open(current.resource, current.id, origin, [], {restore:current});
      },
      getSource: () => source, getView: () => view };
  }
  return { createController };
});
