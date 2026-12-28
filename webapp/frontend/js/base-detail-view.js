/* Présentation de consultation Base ; aucun contrôle de formulaire métier. */
(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const api = factory(common ? require("./base-detail-repository.js") : root.BaseDetailRepository,
    common ? require("./display-date.js") : root.DisplayDate,
    common ? require("./entity-form-view.js") : root.EntityFormView);
  if (common) module.exports = api;
  root.BaseDetailView = api;
})(globalThis, function (Repository, DisplayDate, EntityFormView) {
  "use strict";
  const states = { notLoaded: "Non chargé", unset: "Non renseigné", empty: "Vide", unresolved: "Valeur non résolue", error: "Indisponible" };

  const labels = {urgence_id:"Urgence", suite_apporter_id:"Suite à apporter", type_id:"Type", cote_id:"Côté",
    position_id:"Position", source:"Origine de la donnée", prestataire_id:"Prestataire", technicien_id:"Technicien",
    systeme_endiguement_id:"Système d’endiguement", date_observation:"Date d’observation", date_photo:"Date de prise de vue",
    suite_apporter:"Suite à apporter",
    type_rive:"Type de rive", cote:"Côté", materiau:"Matériau", materiau_haut:"Matériau haut", materiau_bas:"Matériau bas"};
  function fieldLabel(name, fallback) {
    return labels[name] || (fallback?.match(/(?:\bid\b|^Identifiant du |^Identifiant de )/i) ? undefined : fallback)
      || name.replace(/_id$/, "").replaceAll("_", " ").replace(/^./, char => char.toLocaleUpperCase("fr"));
  }
  function fieldSize(name, kind, reference = false) {
    if (kind === "textarea" || kind === "relations" || kind === "file" || EntityFormView.longText(name)) return "wide";
    if (kind === "boolean" || kind === "date" || kind === "number") return "short";
    if (reference || kind === "reference") return "reference";
    return "text";
  }
  function format(spec, result) {
    if (result.state !== "value") return states[result.state] || "Non renseigné";
    let value = result.value;
    const measure = EntityFormView.readMeasure(spec.key,value);
    if (measure !== undefined) return measure;
    value = EntityFormView.readMode(spec.key,value);
    if (spec.format === "boolean") value = value ? "Oui" : "Non";
    else if (spec.format === "date" || DisplayDate.isField(spec.key)) value = DisplayDate.format(value);
    else if (spec.format === "number") value = EntityFormView.readNumber(value);
    else if (Array.isArray(value)) value = value.join(" · ");
    return `${value}${spec.unit ? ` ${spec.unit}` : ""}`;
  }
  function create({ panel, document: doc = panel.ownerDocument, onBack, onClose, onEdit, onMap }) {
    const node = (tag, className, text) => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const button = (label, action, id) => {
      const element = EntityFormView.command(doc,"secondary",label,action,id);
      element.classList.add("base-detail__button");
      return element;
    };
    panel.classList.add("base-detail");
    panel.dataset.entityView = "";
    panel.dataset.presentation = "extended";
    const header = node("header", "base-detail__header");
    const identity = node("div", "base-detail__identity");
    const title = node("h1"); title.id = "data-entity-detail-title";
    const subtitle = node("p", "base-detail__subtitle"); identity.append(title, subtitle);
    const actions = node("div", "base-detail__actions");
    const navigation = EntityFormView.actionRegion(doc,"navigation");
    const primaryActions = EntityFormView.actionRegion(doc,"primary");
    const back = button("Retour", onBack, "data-entity-detail-back");
    const map = button("Voir sur Carte", onMap, "data-entity-detail-map");
    const edit = EntityFormView.command(doc,"primary","Modifier",onEdit,"data-entity-detail-edit");
    edit.dataset.requires = "business.update";
    const close = button("×", onClose, "base-detail-close"); close.setAttribute("aria-label", "Fermer la fiche");
    navigation.append(back,map); primaryActions.append(edit,close);
    actions.append(navigation,primaryActions); header.append(identity, actions);
    const status = node("p", "base-detail__status"); status.id = "data-entity-detail-status";
    status.setAttribute("role", "status");
    const error = node("p", "base-detail__error"); error.id = "data-entity-detail-error"; error.setAttribute("role", "alert");
    const scroll = node("div", "base-detail__scroll"); scroll.id = "data-entity-detail-read";
    const grid = node("div", "base-detail__grid");
    const primary = node("div", "base-detail__column"), context = node("div", "base-detail__column");
    grid.append(primary, context);
    const extensions = node("div", "base-detail__extensions");
    const operations = EntityFormView.actionRegion(doc,"operations");
    const related = EntityFormView.port(doc,"relations");
    const readGeometry = EntityFormView.port(doc,"geometry");
    const creations = EntityFormView.port(doc,"contextual-create");
    const editorHost = node("div", "base-detail__editor-host");
    editorHost.hidden = true;
    const object = node("div", "base-detail__object");
    object.append(primary, editorHost, readGeometry, operations, creations, related, extensions);
    context.classList.add("base-detail__children");
    grid.classList.add("base-detail__object-layout");
    grid.replaceChildren(object, context);
    scroll.append(grid);
    panel.replaceChildren(header, status, error, scroll);
    const slots = new Map(), properties = new Map();
    let contextualSubtitle = "Consultation", childEditor = false, releasePreview = null;
    function section(key, titleText, parent = extensions, collapsed = false) {
      const element = node(collapsed ? "details" : "section", "base-detail__section");
      element.dataset.section = key;
      element.append(node(collapsed ? "summary" : "h2", "base-detail__section-title", titleText));
      if (collapsed) element.classList.add("entity-disclosure");
      parent.append(element); return element;
    }
    function renderValue(output, detail, spec) {
      output.replaceChildren();
      const result = Repository.value(detail, spec); output.dataset.valueState = result.state;
      output.textContent = format(spec, result);
    }
    function updateProperties(detail) {
      for (const { output, spec } of properties.values()) renderValue(output, detail, spec);
      title.textContent = `${detail.definition.label} — ${detail.title}`;
      const validation = Object.hasOwn(detail.values,"valid")
        ? detail.values.valid === true ? "Validé" : detail.values.valid === false ? "À vérifier" : "Validation non renseignée" : "";
      contextualSubtitle = [detail.subtitle,validation].filter(Boolean).join(" · ");
      subtitle.textContent = contextualSubtitle;
    }
    function clearPreview() {
      releasePreview?.();
      releasePreview = null;
    }
    function preview(geometry, isCurrent) {
      if (!geometry || !globalThis.BusinessEditing || !globalThis.L || !isCurrent()) return;
      clearPreview();
      const block = slot("geometry", "Géométrie et repérage");
      releasePreview = globalThis.BusinessEditing.previewShape(block,geometry,{basemap:true,isCurrent});
    }
    function render(detail) {
      clearPreview();
      for (const region of [primary,context,readGeometry,creations,related,extensions]) region.replaceChildren();
      operations.replaceChildren(operations.firstElementChild);
      context.hidden = !(detail.definition.observationParent || ["prestations","observations","photos"].includes(detail.resource) || detail.resource === "cours_eau");
      slots.clear(); properties.clear();
      const fields = detail.fields;
      for (const group of detail.definition.sections) {
        const entries = fields.filter(spec => spec.section === group.key && spec.key !== "valid" &&
          !(["designation","nom","libelle"].includes(spec.key) && detail.values[spec.key] === detail.title));
        if (!entries.length) continue;
        const block = section(group.key, group.title, group.key === "technical" ? extensions : primary, group.collapsed);
        const list = node("dl", "base-detail__properties");
        for (const spec of entries) {
          const row = node("div", "base-field--" + fieldSize(spec.key,spec.format,spec.reference)),
            term = node("dt", null, spec.label), output = node("dd");
          output.dataset.field = spec.key; row.append(term, output); list.append(row);
          properties.set(spec.key, { spec, output });
        }
        block.append(list); slots.set(group.key, block);
      }
      updateProperties(detail);
      error.textContent = "";
    }
    function slot(key, titleText, { collapsed = false, parent } = {}) {
      if (!slots.has(key)) slots.set(key, section(key, titleText, parent || extensions, collapsed));
      return slots.get(key);
    }
    function sync({ loading = false, editing = false, pending = false, canEdit = false, canMap = false,
      hasDetail = false, parentContext = null } = {}) {
      const creatingChild = editing && parentContext !== null;
      if (creatingChild !== childEditor) {
        childEditor = creatingChild;
        if (creatingChild) scroll.append(editorHost);
        else object.insertBefore(editorHost, extensions);
        grid.hidden = creatingChild || !hasDetail;
      }
      panel.setAttribute("aria-busy", String(loading || pending));
      panel.dataset.mode = editing ? "edit" : "read";
      actions.hidden = creatingChild;
      subtitle.textContent = creatingChild ? ["Contexte parental", parentContext].filter(Boolean).join(" · ")
        : loading ? "Chargement…" : editing ? "Édition" : contextualSubtitle;
      back.disabled = close.disabled = pending; map.disabled = pending || loading || editing;
      map.hidden = !canMap; edit.hidden = !canEdit; edit.disabled = loading || pending || editing;
      primary.hidden = editing; editorHost.hidden = !editing;
      operations.hidden = creations.hidden = editing;
    }
    return { node, button, preview, clearPreview, panel, header, actions, title, subtitle, status, error, back, close, map, edit,
      scroll, grid, primary, extensions, operations, related, readGeometry, creations, children: context, editorHost,
      slots, slot, render, updateProperties, sync,
      setStatus(message) { error.textContent = message; } };
  }
  return { create, format, fieldSize, fieldLabel };
});
