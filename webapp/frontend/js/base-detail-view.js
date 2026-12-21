/* Présentation de consultation Base ; aucun contrôle de formulaire métier. */
(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const api = factory(common ? require("./base-detail-repository.js") : root.BaseDetailRepository,
    common ? require("./display-date.js") : root.DisplayDate);
  if (common) module.exports = api;
  root.BaseDetailView = api;
})(globalThis, function (Repository, DisplayDate) {
  "use strict";
  const states = { notLoaded: "Non chargé", unset: "Non renseigné", empty: "Vide", unresolved: "Valeur non résolue", error: "Indisponible" };
  const longText = /^(commentaire|description)$/;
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
    if (kind === "textarea" || kind === "relations" || kind === "file" || longText.test(name)) return "wide";
    if (kind === "boolean" || kind === "date" || kind === "number") return "short";
    if (reference || kind === "reference") return "reference";
    return "text";
  }
  function format(spec, result) {
    if (result.state !== "value") return states[result.state] || "Non renseigné";
    let value = result.value;
    if (spec.measure) return Number(value).toLocaleString("fr-FR", {maximumFractionDigits: 3});
    if (spec.format === "boolean") value = value ? "Oui" : "Non";
    else if (spec.format === "date" || DisplayDate.isField(spec.key)) value = DisplayDate.format(value);
    else if (spec.format === "number" && /^[+-]?\d+(\.\d+)?$/.test(String(value))) {
      // Format decimal strings without an IEEE-754 round trip (PR/numeric).
      const [integer, decimal] = String(value).split(".");
      value = integer.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f") + (decimal === undefined ? "" : `,${decimal}`);
    } else if (Array.isArray(value)) value = value.join(" · ");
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
      const element = node("button", "base-detail__button", label);
      element.type = "button"; if (id) element.id = id;
      element.addEventListener("click", () => void action()); return element;
    };
    panel.classList.add("base-detail");
    const header = node("header", "base-detail__header");
    const identity = node("div", "base-detail__identity");
    const title = node("h1"); title.id = "data-entity-detail-title";
    const subtitle = node("p", "base-detail__subtitle"); identity.append(title, subtitle);
    const actions = node("nav", "base-detail__actions"); actions.setAttribute("aria-label", "Actions de la fiche");
    const back = button("Retour", onBack, "data-entity-detail-back");
    const map = button("Voir sur Carte", onMap, "data-entity-detail-map");
    const edit = button("Modifier", onEdit, "data-entity-detail-edit");
    edit.dataset.requires = "business.update";
    const close = button("×", onClose, "base-detail-close"); close.setAttribute("aria-label", "Fermer la fiche");
    actions.append(back, map, edit, close); header.append(identity, actions);
    const status = node("p", "base-detail__status"); status.id = "data-entity-detail-status";
    status.setAttribute("role", "status");
    const error = node("p", "base-detail__error"); error.id = "data-entity-detail-error"; error.setAttribute("role", "alert");
    const scroll = node("div", "base-detail__scroll"); scroll.id = "data-entity-detail-read";
    const grid = node("div", "base-detail__grid");
    const primary = node("div", "base-detail__column"), context = node("div", "base-detail__column");
    grid.append(primary, context);
    const extensions = node("div", "base-detail__extensions");
    const editorHost = node("div", "base-detail__editor-host");
    editorHost.hidden = true;
    const object = node("div", "base-detail__object");
    object.append(primary, editorHost, extensions);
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
      primary.replaceChildren(); context.replaceChildren(); extensions.replaceChildren();
      context.hidden = detail.resource !== "photos" && !(detail.definition.hasChildren ??
        (detail.definition.observationParent || detail.resource === "observations" ||
          detail.links?.items.some(row => row.liens.includes("Enfant direct"))));
      slots.clear(); properties.clear();
      const fields = detail.fields;
      for (const group of detail.definition.sections) {
        const entries = fields.filter(spec => spec.section === group.key);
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
    }
    return { node, button, preview, clearPreview, panel, header, actions, title, subtitle, status, error, back, close, map, edit, scroll, grid, primary, extensions, children: context, editorHost, slots, slot, render, updateProperties, sync };
  }
  return { create, format, fieldSize, fieldLabel };
});
