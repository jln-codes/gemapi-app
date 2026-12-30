/* Composition des formulaires. Les sessions et mutations restent chez leurs propriétaires. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EntityFormView = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const SECTIONS = Object.freeze(["identification", "classification", "characteristics", "attachments", "geometry", "historical", "technical", "actions"]);
  const LABELS = Object.freeze({ identification: "Identification", classification: "Classification",
    characteristics: "Caractéristiques", attachments: "Rattachements", geometry: "Géométrie",
    historical: "Informations historiques complémentaires", technical: "Informations techniques", actions: "Actions" });
  const FAMILIES = Object.freeze({
    communes: ["Commune", "Nouvelle"], cours_eau: ["Cours d’eau", "Nouveau"],
    ah: ["Aménagement hydraulique", "Nouvel"], ah_stockage: ["Zone de stockage AH", "Nouvelle"],
    ah_ouvrage: ["Ouvrage AH", "Nouvel"], ah_sections: ["Cours d’eau AH", "Nouveau"],
    milieux_naturels: ["Milieu naturel", "Nouveau"],
    ouvrages_hydrauliques: ["Ouvrage hydraulique", "Nouvel"],
    systemes: ["Système d’endiguement", "Nouveau"], digues: ["Digue", "Nouvelle"],
    parties_physiques: ["Partie physique", "Nouvelle"], structures_constitutives: ["Structure constitutive", "Nouvelle"],
    troncons_virtuels: ["Tronçons", ""], desordres: ["Désordre", "Nouveau"],
    reseaux_equipements: ["Réseau ou équipement", "Nouveau"],
    equipements_mesure: ["Équipement de mesure", "Nouvel"], ouvrages_particuliers: ["Ouvrage particulier", "Nouvel"],
    cheminements: ["Cheminement", "Nouveau"], vegetation: ["Végétation", "Nouvelle"],
    prestations: ["Prestation", "Nouvelle"], observations: ["Observation", "Nouvelle"], photos: ["Photo", "Nouvelle"],
  });
  const CONTEXTS = Object.freeze({ "photo-localisation": "Localisation du photographe" });
  const CONTEXT_FAMILIES = Object.freeze({ "photo-localisation": "photos" });
  const MODES = Object.freeze({ map: "Retour au dessin", xy: "X/Y", lonlat: "Lat/Lon", vertices: "Sommets", bornage: "Bornage",
    point: "Carte ou coordonnées", pr: "PR", effacer: "Effacer la localisation" });
  const KINDS = new Set(["text", "textarea", "date", "number", "checkbox", "select", "relation", "file", "output", "image", "button", "hidden", "datetime-local"]);
  const RELATION_RESOURCES = Object.freeze({
    cours_eau_id: "cours_eau", systeme_endiguement_id: "systemes", digue_id: "digues",
    ah_id: "ah", ah_ouvrage_id: "ah_ouvrage", ah_section_id: "ah_sections", ah_stockage_id: "ah_stockage",
    partie_physique_id: "parties_physiques", structure_id: "structures_constitutives",
    ouvrage_hydraulique_id: "ouvrages_hydrauliques", ouvrage_particulier_id: "ouvrages_particuliers",
    milieu_naturel_id: "milieux_naturels", equipement_mesure_id: "equipements_mesure",
    reseau_equipement_id: "reseaux_equipements",
    cheminement_id: "cheminements", vegetation_id: "vegetation", desordre_id: "desordres", observation_id: "observations",
  });
  const measureUnits = {debut_m:"m",fin_m:"m",longueur_m:"m", surface_m2:"m²", surface_ha:"ha", surface_km2:"km²"};
  const geometryModes = {PROPRE:"Géométrie propre", PARENT:"Géométrie héritée du parent", ASSOCIATIONS:"Géométrie issue des objets associés"};
  function readMeasure(name, value) {
    if (!Object.hasOwn(measureUnits,name) || value == null || !Number.isFinite(Number(value))) return undefined;
    return Number(value).toLocaleString("fr-FR",{maximumFractionDigits:0}) + "\u00a0" + measureUnits[name];
  }
  function readNumber(value) {
    if (!/^[+-]?\d+(\.\d+)?$/.test(String(value))) return value;
    const [integer, decimal] = String(value).split(".");
    return integer.replace(/\B(?=(\d{3})+(?!\d))/g,"\u202f") + (decimal === undefined ? "" : `,${decimal}`);
  }
  function readMode(name,value) {
    return name === "mode_geometrique" ? geometryModes[value] || value : value;
  }
  const longText = name => ["commentaire","description","source"].includes(name);
  function geometryStatus({ drawing = false, geometry = null, count = 0, minimum = 1 } = {}) {
    if (drawing) return `${count} sommet(s) — ${minimum} minimum.`;
    return "";
  }
  function updateMetreStepBase(input) {
    const distance = input.valueAsNumber;
    // A one-metre step must also accept fractional distances from GPS and SQL.
    // The fractional part is the lowest nonnegative value on that step grid.
    input.min = distance > 0 && !Number.isInteger(distance)
      ? (distance < 1 ? String(distance) : `0.${String(distance).split(".")[1]}`)
      : "0";
  }
  function setMetreDistance(input, value) {
    input.value = value;
    updateMetreStepBase(input);
  }
  function keys(value, allowed, label) {
    if (!value || typeof value !== "object" || Array.isArray(value)
        || Object.keys(value).some(key => !allowed.includes(key))) {
      throw new TypeError(`Composition de formulaire invalide : ${label}.`);
    }
  }
  function validate(descriptor) {
    keys(descriptor, ["family", "context", "fields", "geometry", "observations", "children", "actions"], "descripteur");
    if (!Object.hasOwn(FAMILIES, descriptor.family)) {
      throw new TypeError("Identité du formulaire manquante.");
    }
    if (descriptor.context && CONTEXT_FAMILIES[descriptor.context] !== descriptor.family) {
      throw new TypeError("Contexte de formulaire inconnu.");
    }
    keys(descriptor.fields, SECTIONS.filter(key => key !== "actions"), "sections");
    if (descriptor.geometry && descriptor.fields.geometry?.length) throw new TypeError("Deux compositions géométriques concurrentes.");
    const names = new Set();
    for (const fields of [...Object.values(descriptor.fields), descriptor.geometry?.fields || []]) {
      if (!Array.isArray(fields)) throw new TypeError("Champs de section invalides.");
      for (const field of fields) {
        keys(field, ["name", "label", "kind", "required", "multiple", "size", "rows", "help", "options", "step", "min", "max", "readOnly", "inputMode", "id", "context", "hidden", "placeholder", "accept", "capture", "value", "group", "maxLength", "pattern", "autocomplete", "contexts", "technical", "numberControl"], "champ");
        if (!/^[a-z][a-z0-9_]*$/.test(field.name || "") || names.has(field.name)
            || typeof field.label !== "string" || !field.label || !KINDS.has(field.kind)) {
          throw new TypeError("Champ inconnu ou dupliqué.");
        }
        if (field.numberControl && (field.kind !== "number" || !["coordinate", "metres"].includes(field.numberControl))) {
          throw new TypeError("Contrôle numérique inconnu.");
        }
        names.add(field.name);
      }
    }
    if (descriptor.geometry) {
      keys(descriptor.geometry, ["types", "typeName", "required", "editable", "controls", "fields", "modes", "modeName", "operations", "groupLayouts", "coordinates", "vertexCoordinates", "reperageParent", "metricAxis"], "géométrie");
      if (descriptor.geometry.typeName && (!/^[a-z][a-z0-9_]*$/.test(descriptor.geometry.typeName)
          || names.has(descriptor.geometry.typeName))) throw new TypeError("Nom du contrôle géométrique invalide ou dupliqué.");
      if (!Array.isArray(descriptor.geometry.types) || !descriptor.geometry.types.length
          || descriptor.geometry.types.some(type => !["Point", "LineString", "Polygon"].includes(type))
          || typeof descriptor.geometry.required !== "boolean"
          || typeof descriptor.geometry.editable !== "boolean") throw new TypeError("Capacité géométrique invalide.");
      if (descriptor.geometry.modes && (!Array.isArray(descriptor.geometry.modes)
          || descriptor.geometry.modes.some(mode => !Object.hasOwn(MODES, mode))
          || !/^[a-z][a-z-]*$/.test(descriptor.geometry.modeName))) throw new TypeError("Modes de localisation invalides.");
      if (descriptor.geometry.operations?.some(name => !["position", "vertices", "mini-map"].includes(name))) {
        throw new TypeError("Opération géométrique inconnue.");
      }
      if (descriptor.geometry.groupLayouts && Object.entries(descriptor.geometry.groupLayouts)
        .some(([path, layout]) => !/^[a-z][a-z0-9-]*(\/[a-z][a-z0-9-]*)*$/.test(path)
          || !["coordinate-pair", "endpoints"].includes(layout))) {
        throw new TypeError("Disposition de coordonnées inconnue.");
      }
      if (descriptor.geometry.coordinates && (descriptor.geometry.modes || !descriptor.geometry.editable)) {
        throw new TypeError("Contrat de saisie de coordonnées invalide.");
      }
      if (descriptor.geometry.reperageParent && (!descriptor.geometry.coordinates
          || !descriptor.fields.attachments?.some(field => field.name === descriptor.geometry.reperageParent
            && (field.kind === "relation" || (descriptor.geometry.metricAxis && field.kind === "select"))))) throw new TypeError("Rattachement de bornage invalide.");
    }
    if (descriptor.observations) {
      keys(descriptor.observations, ["resource", "read", "create"], "observations");
      if (!descriptor.observations.resource || typeof descriptor.observations.read !== "boolean"
          || typeof descriptor.observations.create !== "boolean") throw new TypeError("Contrat Observation invalide.");
    }
    if (descriptor.children && (!Array.isArray(descriptor.children) || descriptor.children.some(name =>
      !["lit-characteristics", "lit-morphologies", "sous-objets", "photos", "media-preview", "details", "result"].includes(name)))) {
      throw new TypeError("Composant enfant inconnu.");
    }
    if (new Set(descriptor.children || []).size !== (descriptor.children || []).length) throw new TypeError("Composant enfant dupliqué.");
    const actionNames=new Set(["save","cancel","close","general-tab","observations-tab","create-observation"]);
    for(const action of descriptor.actions || []){
      keys(action,["name","label","hidden","requires"],"action");
      if(!/^[a-z][a-z0-9-]*$/.test(action.name || "") || !action.label || actionNames.has(action.name)) throw new TypeError("Action invalide ou dupliquée.");
      actionNames.add(action.name);
    }
    if(descriptor.geometry?.controls && !["point","draft","specialized"].includes(descriptor.geometry.controls)) throw new TypeError("Commandes géométriques inconnues.");
    return descriptor;
  }
  // Adapt existing explicitly declared business fields; never infer from SQL or HTML.
  function fromFields(profile, entries, { classification = [], attachments = [], overrides = {},
    geometry = null, observations = profile.observationResource, children = [] } = {}) {
    const fields = { identification: [], classification: [], attachments: [] };
    for (const [name, label, type, editable] of entries) {
      if (!editable) continue;
      const kind = type === "relations" || (type === "select" && attachments.includes(name)) ? "relation"
        : type === "tristate" ? "select" : type;
      const field = { name, label, kind,
        ...(kind === "textarea" ? { rows: 3 } : {}),
        ...(kind === "number" ? { step: "any" } : {}),
        ...(type === "relations" || kind === "relation" && name.endsWith("_ids") ? { multiple: true, size: 5 } : {}),
        ...(type === "tristate" ? { options: [["", "Non renseigné"], ["true", "Oui"], ["false", "Non"]] } : {}),
        ...overrides[name] };
      fields[attachments.includes(name) ? "attachments" : classification.includes(name) ? "classification" : "identification"].push(field);
    }
    return validate({ family: profile.classId, fields, geometry, children,
      ...(observations ? { observations: { resource: observations, read: true, create: true } } : {}) });
  }
  function contextualFields(inputs, fixed) {
    const lockedParent = inputs.some(f => f.parent_unique && Object.hasOwn(fixed,f.name));
    return inputs.filter(f => !Object.hasOwn(fixed,f.name) && !(lockedParent && f.parent_unique));
  }
  function editingFields(api, inputs, family, record) {
    const fields = { identification: [], classification: [], characteristics: [], attachments: [] };
    const parent = api.parentSelector(inputs, family, api.capabilities.get(family), !!record);
    for (const field of inputs) {
      const section = field.parent_unique ? "attachments"
        : ["designation", "nom", "libelle"].includes(field.name) ? "identification"
        : field.reference || field.choices ? "classification" : "characteristics";
      const definition = api.descriptor(field, record?.champs[field.name]);
      if (field.parent_unique) {
        if (!fields.attachments.includes(parent.field)) fields.attachments.push(parent.field);
        definition.label = family === "photos" ? "Fiche de rattachement" : "Objet patrimonial";
      }
      fields[section].push(definition);
    }
    return { fields, parent };
  }
  function bindEditingFields(api, inputs, family, record, held, view, live, report, options) {
    const initial = new Map();
    const today = !record && !held ? api.localCivilDate() : undefined;
    for (const field of inputs) {
      const input = view.controls.get(field.name);
      input.value = api.initialFieldValue(family, field, record, today) ?? "";
      initial.set(field.name, input.value);
      if (field.reference) {
        const patrimonial = api.capabilities.has(field.reference);
        const integrated = patrimonial || (family === "desordres" && field.name === "type_desordre_id");
        const label = view.fieldGroups.get(field.name)?.querySelector(".entity-form__label")?.textContent || field.label;
        api.attachOptions(input, "/api/edition/" + family + "/options/" + field.name,
          live, report, undefined, {...options, searchable:integrated, proximity:patrimonial, integrated,label});
      }
    }
    return initial;
  }
  const commandLabels = {
    primary: "Actions principales", navigation: "Navigation de la fiche",
    operations: "Opérations métier", destructive: "Suppression et détachement",
    submit: "Enregistrement", "contextual-create": "Ajouter à cette fiche",
  };
  function command(doc, role, label, action, id) {
    const control = doc.createElement("button");
    control.type = "button";
    control.className = "entity-form__button";
    control.dataset.commandRole = role;
    control.textContent = label;
    if (id) control.id = id;
    if (action) control.addEventListener("click", action);
    return control;
  }
  function disclosure(doc, label, ...children) {
    const details = doc.createElement("details");
    details.className = "entity-disclosure";
    const summary = doc.createElement("summary");
    summary.textContent = label;
    details.append(summary, ...children);
    return details;
  }
  function actionRegion(doc, role, element = doc.createElement("div")) {
    if (!Object.hasOwn(commandLabels, role)) throw new TypeError("Zone de commandes inconnue.");
    element.classList.add("entity-actions");
    element.dataset.actionZone = role;
    element.setAttribute("role", "group");
    element.setAttribute("aria-label", commandLabels[role]);
    if (role === "operations") {
      const heading = doc.createElement("h3");
      heading.className = "entity-actions__heading";
      heading.textContent = commandLabels[role];
      element.append(heading);
    }
    return element;
  }
  function contextualCreations(doc, actions) {
    if (!actions.length) return null;
    const list = actionRegion(doc, "contextual-create");
    list.classList.add("entity-command-list");
    for (const {label, run} of actions) list.append(command(doc, "list", label, run));
    const group = disclosure(doc, commandLabels["contextual-create"], list);
    group.dataset.section = "create-children";
    return group;
  }
  function relationGroup(doc, title) {
    const group = doc.createElement("section");
    group.className = "entity-relation-group";
    const heading = doc.createElement("h4");
    heading.textContent = title;
    group.append(heading);
    return group;
  }
  function relationRow(doc, label, run, roles) {
    const row = doc.createElement("div");
    row.className = "entity-relation-row";
    row.append(command(doc, "link", label, run));
    if (roles) {
      const qualification = doc.createElement("small");
      qualification.textContent = roles;
      row.append(qualification);
    }
    return row;
  }
  // Un lien d’association peut également être décrit par la lecture d’édition.
  // Conserver sa qualification sans créer deux entrées pour la même identité.
  function readRelation(block, group, item, run, readService) {
    const doc=block.ownerDocument;
    const identity=item.famille+":"+item.id;
    const context=block.closest(".read-context");
    const association=context?.querySelector('[data-association="'+identity+'"]');
    const row=relationRow(doc,item.libelle,run);
    row.dataset.identity=identity;
    const roles=item.liens.filter(link=>link!=="Enfant direct");
    if (item.famille==="prestations" && item.liens.includes("Enfant direct")) roles.unshift("Rattachement direct");
    if (association) {
      roles.push(association.querySelector("small").textContent);
      const parent=association.parentElement;
      association.remove();
      if (!parent.querySelector("button")) parent.remove();
    }
    if (roles.length) {
      const note=doc.createElement("small");
      note.textContent=roles.join(" · ");
      row.append(note);
    }
    appendReadItem(group, row);
    const heading=group.querySelector("h4") || block.querySelector("h2");
    let count=heading.querySelector(".read-count");
    if (!count) {
      count=doc.createElement("span");
      count.className="read-count";
      heading.append(count);
    }
    count.textContent=group.querySelectorAll("[data-identity]").length;
    // La page de liens ne contient pas les dates. Ne charger les compléments
    // que pour les lignes de prestation affichées, sous le même droit de lecture.
    if (item.famille==="prestations" && readService) {
      const observer=new IntersectionObserver(entries=>{
        if (!entries.some(entry=>entry.isIntersecting)) return;
        observer.disconnect();
        readService(item.id).then(result=>{
          if (!row.isConnected) return;
          const values=result.champs;
          const period=[values.date_debut,values.date_fin].filter(Boolean).map(date=>DisplayDate.format(date));
          if (!period.length) return;
          const line=doc.createElement("small");
          line.textContent=period.join(" – ");
          row.firstChild.append(line);
        }).catch(()=>{}); // Le lien reste utilisable même en l’absence du détail local.
      });
      observer.observe(row);
    }
    return row;
  }
  function port(doc, name) {
    const element = doc.createElement("div");
    element.dataset.entityPort = name;
    return element;
  }
  function terrainHeader(title, back, signal, modify) {
    const doc = back.ownerDocument;
    const node = (tag, css, text) => {
      const element = doc.createElement(tag);
      if (css) element.className = css;
      if (text) element.textContent = text;
      return element;
    };
    const header = node("header", "terrain-sheet__bar");
    back.textContent = "←";
    back.dataset.role = "close";
    back.setAttribute("aria-label", "Retour");
    const connection = node("span", "terrain-sheet__connection");
    const network = document.querySelector("#network-status");
    function updateConnection() {
      const current = network?.querySelector("svg:not([hidden])");
      if (current) connection.replaceChildren(current.cloneNode(true));
      connection.setAttribute("role", "img");
      connection.setAttribute("aria-label", network?.getAttribute("aria-label") || "État du serveur inconnu");
    }
    updateConnection();
    if (network) {
      const observer = new MutationObserver(updateConnection);
      observer.observe(network, {attributes:true, subtree:true});
      signal.addEventListener("abort", () => observer.disconnect(), {once:true});
    }
    header.append(back, node("h2", null, title), connection);
    if (modify) header.append(modify);
    const viewport = window.visualViewport;
    if (viewport) {
      const resize = () => {
        const panel = header.closest(".editor-panel");
        if (!panel) return;
        panel.style.setProperty("--terrain-viewport-top", `${viewport.offsetTop}px`);
        panel.style.setProperty("--terrain-viewport-height", `${viewport.height}px`);
      };
      for (const event of ["resize","scroll"]) viewport.addEventListener(event,resize,{signal});
      requestAnimationFrame(resize);
    }
    return header;
  }
  function terrainReader(doc, id, title, back, signal, modify) {
    const sheet = doc.createElement("article");
    sheet.className = "terrain-sheet";
    sheet.id = id;
    sheet.dataset.entityView = "";
    sheet.dataset.presentation = "terrain";
    sheet.dataset.mode = "read";
    const scroll = doc.createElement("div");
    scroll.className = "terrain-sheet__scroll";
    const footer = actionRegion(doc,"primary",doc.createElement("footer"));
    footer.classList.add("terrain-sheet__footer");
    const header = terrainHeader(title,command(doc,"secondary","Retour",back),signal,
      modify ? command(doc,"primary","Modifier",modify) : null);
    sheet.append(header,scroll);
    return {sheet,scroll,footer};
  }
  function mountTerrainEditor(view, title, signal) {
    const {element, close, general, navigation, actions, messages} = view;
    element.dataset.presentation = "terrain";
    element.classList.add("terrain-sheet","terrain-sheet--edit");
    const old = element.querySelector(".entity-form__header");
    const header = terrainHeader(title,close,signal);
    header.querySelector("h2").id = old.querySelector("h2").id;
    old.remove();
    element.prepend(header);
    const scroll = element.ownerDocument.createElement("div");
    scroll.className = "terrain-sheet__scroll";
    scroll.append(navigation, messages, general);
    element.insertBefore(scroll,actions);
    actions.classList.add("terrain-sheet__footer");
  }
  function mountTerrainRead(view, title, signal, back) {
    const {element, context} = view;
    const doc = element.ownerDocument;
    const action = command(doc,"secondary","Retour",back);
    const modify = context.querySelector('[data-command-role="primary"]');
    const header = terrainHeader(title,action,signal,modify);
    header.querySelector("h2").id = element.getAttribute("aria-labelledby");
    element.querySelector(".entity-form__header").remove();
    element.classList.add("terrain-sheet");
    element.dataset.presentation = "terrain";
    const scroll = doc.createElement("div");
    scroll.className = "terrain-sheet__scroll terrain-sheet__content";
    scroll.append(...element.children);
    element.append(header,scroll);
    if (context.childElementCount) {
      const footer = doc.createElement("footer");
      footer.className = "terrain-sheet__footer";
      footer.append(context);
      element.append(footer);
    }
    return action;
  }
  function create({ root = globalThis, document = root.document, descriptor, id, titleId = `${id}-title`,
    contextActions = [], submitAction = true, presentation = "compact",
    onSubmit = () => {}, onCancel = () => {}, onClose = onCancel,
    canOpenRelation = (resource, identifier) => root.MapEntityNavigation?.canOpen(resource, identifier),
    onOpenRelation = (resource, identifier) => root.MapEntityNavigation.open(resource, identifier),
    onObservations = () => {}, onCreateObservation = () => {}, onTabChange = () => {}, canSelectTab = () => true }) {
    validate(descriptor);
    if (!document || !id) throw new TypeError("Hôte de formulaire manquant.");
    const node = (tag, className, text) => {
      const result = document.createElement(tag);
      if (className) result.className = `entity-form__${className}`;
      if (text !== undefined) result.textContent = text;
      return result;
    };
    const button = (role, text, handler) => {
      const result = command(document, role === "save" ? "primary" : "secondary", text, handler);
      result.dataset.role = role;
      return result;
    };
    const element = node("div"); element.className = "entity-form"; element.id = id; element.dataset.presentation = presentation;
    element.dataset.entityView = "";
    const header = node("header", "header");
    const identity = node("div", "identity");
    const title = node("h2", "title"); title.id = titleId;
    const kind = node("span", "kind");
    const subtitle = node("span", "subtitle");
    identity.append(kind, title, subtitle);
    const close = button("close", "×", onClose); close.setAttribute("aria-label", "Fermer");
    header.append(identity, close); element.append(header);
    element.setAttribute("aria-labelledby", title.id);
    const tabs = node("nav", "tabs"); tabs.setAttribute("role", "tablist");
    const generalTab = button("general-tab", "Fiche", () => show("general"));
    const observationsTab = descriptor.observations?.read
      ? button("observations-tab", "Observations", () => show("observations")) : null;
    const general = node("section", "body"); general.dataset.role = "general-section";
    const observations = observationsTab ? node("section", "body") : null;
    for (const [name, tab, panel] of [["general", generalTab, general], ["observations", observationsTab, observations]]) {
      if (!tab || !observationsTab) continue;
      tab.id = `${id}-${name}-tab`; panel.id = `${id}-${name}`;
      tab.setAttribute("role", "tab"); tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel"); panel.setAttribute("aria-labelledby", tab.id);
      tabs.append(tab);
    }
    const messages = node("div", "messages");
    const context = actionRegion(document, "primary", node("nav", "context-actions"));
    const navigation = actionRegion(document, "navigation");
    const operations = actionRegion(document, "operations");
    const destructive = actionRegion(document, "destructive");
    const readGeometry = port(document, "geometry");
    const related = port(document, "relations");
    const creations = port(document, "contextual-create");
    const media = port(document,"media");
    const composition = port(document,"composition");
    const recovery = port(document,"recovery");
    function setContextActions(controls) { context.replaceChildren(...controls); }
    setContextActions(contextActions);
    const status = node("p", "message"); status.dataset.role = "status";
    status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const error = node("p", "message"); error.classList.add("error"); error.setAttribute("role", "alert");
    messages.append(status, error);
    const form = node("form", "form"); form.id = `${id}-form`;
    form.dataset.entityForm = "";
    const fieldset = node("fieldset", "fields");
    const controls = new Map(); const sections = new Map(); const groups = new Map();
    function section(key) {
      const folded = key === "technical" && descriptor.fields.technical?.every(field => field.kind === "output");
      const block = node(folded ? "details" : "section", "section"); block.dataset.section = key;
      if (folded) block.classList.add("entity-disclosure");
      const heading = node(folded ? "summary" : "h2", "section-title", LABELS[key]); heading.id = `${id}-${key}-title`;
      block.setAttribute("aria-labelledby", heading.id); block.append(heading);
      sections.set(key, block); return block;
    }
    const fieldGroups = new Map();
    const relationLinks = [];
    function relationResource(name) {
      return RELATION_RESOURCES[name];
    }
    function relationTarget(field, input) {
      const resource = relationResource(field.name);
      const identifier = input.value;
      if (field.multiple || !resource || input.selectedOptions[0]?.dataset.missing === "true"
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier)
          || !can("business.read") || !canOpenRelation(resource, identifier)) return null;
      return { resource, identifier };
    }
    function refreshRelations() {
      for (const { field, input, open } of relationLinks) {
        const target = relationTarget(field, input);
        open.hidden = !target;
        if (target) open.href = root.EntityNavigation.mapUrl(target.resource, target.identifier);
        else open.removeAttribute("href");
        const blocked = state.pending || state.loading || state.uncertain || state.closed;
        open.setAttribute("aria-disabled", String(Boolean(blocked)));
        open.tabIndex = blocked ? -1 : 0;
      }
    }
    function representsRelation(item) {
      return Object.values(descriptor.fields).flat().some(field => field.kind === "relation"
        && relationResource(field.name) === item.resource
        && [...controls.get(field.name).selectedOptions].some(option => option.value === String(item.id)));
    }
    function fieldNode(field) {
        const label = node(["relation","select"].includes(field.kind) ? "div" : "label", "field");
        if (field.kind === "checkbox") label.classList.add("entity-form__field--checkbox");
        if (field.kind === "relation") label.classList.add("entity-form__relations");
        const labelText = node(field.kind === "select" ? "label" : "span", "label", field.label);
        labelText.id = `${id}-${field.name}-label`;
        const input = node(["select", "relation"].includes(field.kind) ? "select"
          : field.kind === "textarea" ? "textarea" : field.kind === "output" ? "output"
          : field.kind === "image" ? "img" : field.kind === "button" ? "button" : "input", "control");
        if (input.tagName === "INPUT") input.type = field.kind;
        if (field.kind === "output") input.setAttribute("role", "note");
        if (field.kind === "button") { input.type = "button"; input.textContent = field.label; labelText.hidden = true; }
        if (field.kind === "image") { input.alt = field.label; labelText.hidden = true; }
        for (const attribute of ["step", "min", "max", "inputMode", "placeholder", "accept", "capture", "maxLength", "pattern", "autocomplete"]) {
          if (field[attribute] !== undefined) input.setAttribute(attribute === "inputMode" ? "inputmode" : attribute, field[attribute]);
        }
        if (field.readOnly) input.readOnly = true;
        if (field.hidden || field.kind === "hidden") label.hidden = true;
        if (field.technical) label.classList.add("technical-identifier");
        if (longText(field.name)) label.classList.add("entity-form__field--wide");
        if (field.context) label.dataset.context = field.context;
        if (field.contexts) label.dataset.createTypes = field.contexts.join(" ");
        for (const [value, text] of field.options || []) {
          const option = node("option", null, text); option.value = value; input.append(option);
        }
        if (field.value !== undefined && field.kind !== "checkbox") input.value = field.value;
        if (field.numberControl === "coordinate") input.classList.add("entity-form__coordinate");
        if (field.numberControl === "metres") {
          input.step = "1";
          updateMetreStepBase(input);
          input.addEventListener("input", () => updateMetreStepBase(input));
          form.addEventListener("reset", () => queueMicrotask(() => updateMetreStepBase(input)));
        }
        input.name = field.name; input.id = field.id || `${id}-${field.name}`;
        if (field.kind === "select") labelText.htmlFor = input.id;
        input.setAttribute("aria-labelledby", labelText.id);
        if (field.kind === "checkbox") input.checked = field.value !== false;
        if (field.required) input.required = true;
        if (field.multiple) input.multiple = true;
        if (field.size) input.size = field.size;
        if (field.rows) input.rows = field.rows;
        label.append(labelText);
        if (field.kind === "relation" && !field.multiple) {
          const row = node("div", "relation-control");
          // A navigation link remains usable when the parent itself is locked
          // or the form is read-only. Saving/uncertain operations still block it.
          const open = node("a", "button", "↗");
          open.dataset.role = "open-relation";
          open.addEventListener("click", async event => {
            event.preventDefault();
            const target = relationTarget(field, input);
            if (!target || open.disabled || open.getAttribute("aria-disabled") === "true") return;
            open.disabled = true;
            try { await onOpenRelation(target.resource, target.identifier); }
            catch (failure) { if (element.isConnected) status.textContent = failure.message; }
            finally { open.disabled = false; }
          });
          open.setAttribute("aria-label", `Ouvrir la fiche — ${field.label}`);
          open.title = `Ouvrir la fiche — ${field.label}`;
          open.hidden = true;
          relationLinks.push({ field, input, open });
          row.append(input, open);
          label.append(row);
        } else label.append(input);
        if (field.help) {
          const help = node("span", "help", field.help); help.id = `${input.id}-help`;
          input.setAttribute("aria-describedby", help.id); label.append(help);
        }
        controls.set(field.name, input); fieldGroups.set(field.name, label); return label;
    }
    function appendFields(block, fields, layouts = {}) {
      for (let index = 0; index < fields.length; index++) {
        const field = fields[index];
        let target = block;
        if (field.group) {
          const path = field.group.split("/");
          if (path.some(name => !/^[a-z][a-z0-9-]*$/.test(name))) throw new TypeError("Groupe de champs invalide.");
          for (const [index] of path.entries()) {
            const name = path.slice(0, index + 1).join("/");
            if (!groups.has(name)) {
              const layout = Object.hasOwn(layouts, name) ? layouts[name] : null;
              const parent = path.slice(0, index).join("/");
              const endpoint = layouts[parent] === "endpoints"
                && (path[index] === "start" ? "Début" : path[index] === "end" ? "Fin" : null);
              const group = node(endpoint ? "fieldset" : "div", "group");
              group.dataset.group = name;
              if (layout) group.classList.add(`entity-form__${layout}`);
              if (endpoint) {
                group.classList.add("entity-form__endpoint");
                group.append(node("legend", "label", endpoint));
              }
              groups.set(name, group);
              target.append(group);
            }
            target = groups.get(name);
          }
        }
        const end = fields[index + 1];
        if (field.name === "date_debut" && field.kind === "date" && end?.name === "date_fin"
            && end.kind === "date" && end.group === field.group) {
          const range = node("div", "date-range");
          range.append(fieldNode(field), fieldNode(end));
          target.append(range);
          index++;
        } else {
          target.append(fieldNode(field));
        }
      }
    }
    for (const key of SECTIONS.slice(0, 4)) {
      const fields = descriptor.fields[key]; if (!fields || (!fields.length && key !== "characteristics")) continue;
      const block = section(key);
      appendFields(block, fields);
      fieldset.append(block);
    }
    let drawingActive = false;
    let calculatingCoordinates = false;
    let saveBlocked = true;
    function updateSaveButton() {
      save.disabled = saveBlocked || drawingActive || calculatingCoordinates;
    }
    let geometry = null;
    if (descriptor.fields.geometry?.length) {
      const block = section("geometry"); appendFields(block, descriptor.fields.geometry); fieldset.append(block);
    }
    if (descriptor.geometry) {
      const spec = descriptor.geometry;
      const block = section("geometry");
      block.classList.add("entity-form__geometry");

      const label = node("div", "field");
      const typeLabel = node("label", "label", "Type de dessin");
      typeLabel.id = `${id}-geometry-type-label`;
      const type = node("select", "control");
      type.name = spec.typeName || "geometry_type";
      type.id = `${id}-${type.name}`; typeLabel.htmlFor = type.id;
      type.setAttribute("aria-labelledby", typeLabel.id);
      label.append(typeLabel, type);
      block.append(label);
      const requirement = node("p", "help");
      requirement.dataset.role = "geometry-requirement";
      if (["systemes","ah"].includes(descriptor.family)) {
        block.firstElementChild.textContent = "Emprise (facultative)";
        requirement.hidden = true;
      } else if (descriptor.family === "digues") block.firstElementChild.textContent = "Tracé de la digue";
      block.append(requirement);

      const modeSelector = node("fieldset", "geometry-modes");
      modeSelector.append(node("legend", "label", "Mode de localisation"));
      const modeChoices = new Map();
      const modeOptions = node("div", "mode-options");
      const modes = spec.modes || (spec.coordinates
        ? ["map", "xy", "lonlat", ...(spec.vertexCoordinates ? ["vertices"] : []), ...(spec.metricAxis && spec.reperageParent === "digue_id" ? ["bornage"] : [])] : []);
      for (const [index, mode] of modes.entries()) {
        const choice = node("label", "mode-choice");
        const input = node("input");
        input.type = "radio";
        input.name = spec.modeName || `${id}-location-mode`;
        input.value = mode;
        input.defaultChecked = index === 0;
        choice.append(input, node("span", null, MODES[mode]));
        modeChoices.set(mode, { choice, input });
        modeOptions.append(choice);
      }
      modeSelector.append(modeOptions);
      const availableModes = new Set(modeChoices.keys());
      const modeStates = new Map([...modeChoices.keys()].map(mode => [mode, { visible: true, enabled: true }]));
      function setModeAvailability(availability, { locked = false } = {}) {
        const active = [...modeChoices].find(([, { input }]) => input.checked)?.[0];
        for (const [mode, available] of Object.entries(availability)) {
          if (!modeChoices.has(mode)) throw new TypeError("Mode de localisation inconnu.");
          const state = typeof available === "boolean" ? { visible: available, enabled: available } : available;
          if (!state || typeof state.visible !== "boolean" || typeof state.enabled !== "boolean") {
            throw new TypeError("Disponibilité de localisation invalide.");
          }
          modeStates.set(mode, state);
          if (state.visible && state.enabled) availableModes.add(mode);
          else availableModes.delete(mode);
        }
        for (const [mode, { choice, input }] of modeChoices) {
          choice.hidden = !modeStates.get(mode).visible;
          input.disabled = !availableModes.has(mode) || locked;
        }
        modeSelector.hidden = [...modeStates.values()].filter(state => state.visible).length <= 1;
        if (!active || availableModes.has(active)) return false;
        const next = availableModes.values().next().value;
        if (next) modeChoices.get(next).input.checked = true;
        return true;
      }

      const entry = node("div", "geometry-entry");
      const component = node("div", "geometry-component");
      appendFields(component, spec.fields || [], spec.groupLayouts);
      let coordinateEntry = null;
      if (spec.coordinates) {
        const panel = node("div", "geometry-commands");
        panel.hidden = true;
        const endpoints = ["start", "end"].map(endpoint =>
          [1, 2].map(axis => ({ name: `coordinate_${endpoint}_${axis}`, label: axis === 1 ? "X" : "Y",
            kind: "number", numberControl: "coordinate", step: "any", inputMode: "decimal", group: `coordinates/${endpoint}` })));
        appendFields(panel, endpoints.flat(), { coordinates: "endpoints" });
        let vertices = null;
        if (spec.vertexCoordinates) {
          vertices = node("textarea");
          vertices.rows = 5;
          const label = node("label", "field", "Sommets — longitude latitude, une ligne par sommet");
          label.append(vertices);
          panel.append(label);
        }
        const actions = node("div", "geometry-actions");
        const accept = button("confirm-coordinates", "Confirmer les coordonnées");
        const cancel = button("cancel-coordinates", "Annuler la saisie");
        const status = node("p", "help");
        status.setAttribute("role", "status");
        actions.append(accept, cancel);
        panel.append(actions);
        component.append(panel);
        let bornage = null;
        if (spec.metricAxis && spec.reperageParent === "digue_id") {
          const reference = fieldNode({ name: "bornage_reference", kind: "select", label: "Digue de référence" });
          reference.hidden = true;
          const panel = node("div", "geometry-commands");
          panel.hidden = true;
          for (const endpoint of ["start", "end"]) appendFields(panel, [
            { name: `bornage_${endpoint}_borne`, label: "Borne", kind: "select", group: `bornage/${endpoint}` },
            { name: `bornage_${endpoint}_distance`, label: "Distance (m)", kind: "number", numberControl: "metres",
              inputMode: "decimal", group: `bornage/${endpoint}` },
          ], { bornage: "endpoints" });
          const actions = node("div", "geometry-actions");
          const confirm = button("confirm-bornage", "Confirmer le bornage");
          const cancel = button("cancel-bornage", "Annuler la saisie");
          const preview = button("preview-bornage", "Prévisualiser le bornage");
          actions.append(preview);
          const notice = node("p", "help", "Distance le long de la digue depuis son début ou sa fin.");
          actions.append(confirm, cancel);
          panel.append(notice, actions);
          component.append(reference, panel);
          const retry = button("retry-bornage-axis", "Relire le tracé de la digue");
          retry.hidden = true;
          component.append(retry);
          bornage = { panel, confirm, cancel, preview, notice, retry, reference, referenceInput: controls.get("bornage_reference"),
            parent: controls.get(spec.reperageParent),
            start: groups.get("bornage/start"), end: groups.get("bornage/end"),
            endpoints: ["start", "end"].map(endpoint => ({
              borne: controls.get(`bornage_${endpoint}_borne`), distance: controls.get(`bornage_${endpoint}_distance`),
            })) };
        }
        // The same state message serves all methods of the local draft.
        component.append(status);
        coordinateEntry = { panel, actions, accept, cancel, status, vertices,
          bornage,
          endpoints: endpoints.map(fields => fields.map(({ name }) => ({
            input: controls.get(name), label: fieldGroups.get(name).firstElementChild,
          }))),
          start: groups.get("coordinates/start"), end: groups.get("coordinates/end") };
      }
      const canvas = node("div", "geometry-canvas");
      const commands = node("div", "geometry-commands");
      commands.classList.add("entity-form__geometry-toolbar");
      commands.dataset.geometryToolbar = "";
      const methods = node("div", "geometry-methods");
      const pointOnly = spec.controls === "point";
      const draw = button(pointOnly ? "place-point" : "draw", "Dessiner");
      draw.classList.add("geometry-method-button");
      methods.append(draw);
      const adjustments = node("div", "geometry-actions"); adjustments.dataset.geometryActions = "adjustments";
      const operationActions = node("div", "geometry-actions"); operationActions.dataset.geometryActions = "interaction";
      const confirm = button(pointOnly ? "confirm-geometry" : "confirm", "Terminer");
      const cancel = button("cancel-drawing", "Annuler le dessin");
      confirm.hidden = cancel.hidden = true;
      operationActions.append(cancel, confirm);
      commands.append(methods, adjustments, operationActions);
      canvas.append(commands);
      const operations = new Map();
      for (const name of spec.operations || []) {
        const miniMap = name === "mini-map";
        const panel = node("div", "geometry-commands");
        panel.hidden = true;
        const start = button(name, miniMap ? "Dessiner" : "Modifier");
        start.classList.add("geometry-method-button");
        const tools = node("div", "geometry-methods");
        const actions = node("div", "geometry-actions");
        const cancel = button("cancel-drawing", miniMap ? "Annuler" : "Annuler le dessin");
        const confirm = button("confirm-drawing", miniMap ? "Confirmer" : "Terminer");
        const status = node("p", "help");
        status.setAttribute("role", "status");
        const surface = miniMap ? node("div", "geometry-map") : null;
        if (surface) panel.append(surface);
        actions.append(cancel, confirm);
        tools.append(start);
        if (!miniMap) methods.append(tools);
        panel.append(actions, status);
        if (!miniMap) canvas.append(panel);
        operations.set(name, { panel, tools, start, actions, cancel, confirm, status, surface });
      }
      entry.append(canvas, component);
      block.append(entry);
      if (modeChoices.size > 1) {
        canvas.after(modeSelector);
        modeSelector.after(component);
      }

      const geometryStatus = node("p", "help");
      geometryStatus.dataset.role = spec.controls === "draft" ? "geometry-status" : "point-status";
      geometryStatus.setAttribute("role", "status");
      const contractStatus = node("p", "help");
      contractStatus.dataset.role = "geometry-contract-status";
      contractStatus.setAttribute("role", "status");
      const diagnostics = node("p", "help");
      diagnostics.dataset.role = "geometry-diagnostics";
      const details = node("div", "geometry-details");
      block.append(geometryStatus, contractStatus, diagnostics, details);

      function setTypes(types) {
        type.replaceChildren(...types.map(value => {
          const option = node("option", null, {Point:"Point",LineString:"Ligne",Polygon:"Surface"}[value]);
          option.value = value;
          return option;
        }));
        type.hidden = types.length < 2;
        label.hidden = types.length < 2;
      }
      function setRequirement(required, allowMissingWhenInvalid = false) {
        requirement.textContent = !required ? "Géométrie facultative"
          : allowMissingWhenInvalid ? "Géométrie obligatoire pour un objet valide" : "Géométrie obligatoire";
      }
      setTypes(spec.types);
      setRequirement(spec.required);
      geometry = { block, entry, component, canvas, methods, adjustments, operationActions, modeSelector, operations, coordinateEntry,
        modeChoices, setModeAvailability, hasMode: mode => availableModes.has(mode),
        details, cancel, diagnostics, status: geometryStatus, draw, confirm, commands, type, requirement,
        resolveGeometryError(value, ownerState) {
          const failure = ownerState?.error;
          if (!value || failure?.geometryCause !== "required" || status.textContent !== failure.message) return;
          ownerState.error = null;
          setStatus("");
          sync(ownerState);
        },
        setDrawingActive(active) {
          drawingActive = active;
          saveBlocked = save.hidden || state.pending || state.loading || state.uncertain || state.forbidden || state.conflict;
          updateSaveButton();
        },
        setCoordinateCalculation(active) {
          calculatingCoordinates = active;
          updateSaveButton();
        },
        contractStatus, setTypes, setRequirement };
      fieldset.append(block);
    }
    if (descriptor.fields.historical) {
      const block = section("historical");
      block.append(node("p", "help", "Ces valeurs renseignées sont conservées ; elles complètent les champs habituellement proposés pour ce sous-type."));
      appendFields(block, descriptor.fields.historical); fieldset.append(block);
    }
    if (descriptor.fields.technical?.length) {
      const block = section("technical");
      appendFields(block, descriptor.fields.technical);
      fieldset.append(block);
    }
    const actions = section("actions"); actions.classList.add("entity-form__actions");
    actionRegion(document,"submit",actions);
    const cancel = button("cancel", "Fermer", onCancel);
    const save = button("save", "Enregistrer"); save.type = "submit";
    const extraActions = new Map();
    for (const action of descriptor.actions || []) {
      keys(action, ["name", "label", "hidden", "requires"], "action");
      if (!/^[a-z][a-z0-9-]*$/.test(action.name)) throw new TypeError("Action invalide.");
      const control = button(action.name, action.label);
      control.hidden = Boolean(action.hidden); control.setAttribute(`data-${action.name}`, "");
      if (action.requires) control.dataset.requires = action.requires;
      extraActions.set(action.name, control); actions.append(control);
    }
    actions.append(cancel, save); form.append(fieldset); general.append(form);
    // The footer submits only this form; business children keep their own forms.
    function setFormId(value) { form.id = value; save.setAttribute("form", value); }
    setFormId(form.id);
    const extensions = port(document,"components"); extensions.className = "entity-form__extensions";
    if (presentation === "extended") fieldset.append(composition);
    general.append(readGeometry, operations, creations, related, ...(presentation === "extended" ? [] : [composition]),
      media, recovery, extensions, destructive);
    form.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target.matches('input[type="search"]')) event.preventDefault();
    });
    form.addEventListener("submit", onSubmit);
    let observationList = null, createObservation = null;
    if (observations) {
      observations.dataset.role = "observations-section";
      createObservation = button("create-observation", "+ Observation", onCreateObservation);
      observationList = node("div"); observationList.dataset.role = "observations";
      observations.append(createObservation, observationList);
    }
    const children = new Map();
    for (const name of descriptor.children || []) {
      const block = node("section", "children"); block.dataset.role = `${name}-section`;
      const content = node("div"); content.dataset.role = name; block.append(content);
      extensions.append(block); children.set(name, content);
    }
    if (observationsTab) element.append(tabs);
    const headerActions = node("div", "command-bar");
    headerActions.append(context, navigation);
    element.append(headerActions, messages, general);
    if (observations) element.append(observations);
    element.append(actions);
    let state = { mode: "read", objectId: null, pending: false, loading: false };
    let selected = "general";
    const can = permission => !root.BusinessRuntime || root.BusinessRuntime.can(permission);
    function show(name, notify = true) {
      if (!["general", "observations"].includes(name)) throw new TypeError("Onglet de formulaire inconnu.");
      if (name === "observations" && (!observationsTab || observationsTab.disabled)) return false;
      const changed = selected !== name;
      if(changed && notify && !canSelectTab(name))return false;
      selected = name;
      general.hidden = name !== "general";
      actions.hidden = name !== "general" || (!submitAction && !extraActions.size);
      if (observations) observations.hidden = name !== "observations";
      for (const [tab, active] of [[generalTab, name === "general"], [observationsTab, name === "observations"]]) {
        if (!tab) continue;
        tab.setAttribute("aria-selected", String(active)); tab.tabIndex = active ? 0 : -1;
      }
      if (changed && notify) onTabChange(name);
      if (changed && notify && name === "observations") onObservations();
      return true;
    }
    tabs.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const available = [generalTab, observationsTab].filter(tab => tab && !tab.disabled);
      const next = event.key === "Home" ? available[0] : event.key === "End" ? available.at(-1)
        : available[(available.indexOf(document.activeElement) + (event.key === "ArrowLeft" ? -1 : 1) + available.length) % available.length];
      event.preventDefault(); next.click(); next.focus();
    });
    let family = descriptor.family;
    let objectName = "";
    function setSubject(next = {}) {
      if (next.family) {
        if (!Object.hasOwn(FAMILIES, next.family)) throw new TypeError("Famille de formulaire inconnue.");
        family = next.family;
      }
      if (Object.hasOwn(next, "objectName")) objectName = String(next.objectName || "").trim();
      const [label, article] = FAMILIES[family];
      const subject = CONTEXTS[descriptor.context] || label;
      kind.textContent = objectName && objectName !== label ? subject : "";
      kind.hidden = !kind.textContent;
      title.textContent = state.mode === "create" ? `${article} ${label.toLocaleLowerCase("fr")}`
        : objectName || subject;
      tabs.setAttribute("aria-label", `Rubriques ${subject}`);
    }
    function sync(next = {}) {
      if (state.mode !== (next.mode ?? state.mode)
          || Object.hasOwn(next, "objectId") && next.objectId !== state.objectId || next.closed) {
        geometry?.coordinateEntry?.reset?.();
      }
      if (Object.hasOwn(next, "objectId") && next.objectId !== state.objectId) objectName = "";
      state = { ...state, ...next };
      setSubject();
      const busy = state.pending || state.loading;
      const writable = !state.closed && state.mode !== "read" && !state.forbidden && can(state.mode === "create" ? "business.create" : "business.update");
      const blocked = state.uncertain && !state.retryUncertain;
      const phase = state.closed ? "closed" : state.pending ? "saving" : state.loading ? "loading"
        : state.uncertain ? "uncertain" : state.forbidden ? "forbidden" : state.conflict ? "conflict"
        : state.error ? "error" : !writable ? "readonly" : state.dirty ? "dirty" : "ready";
      element.dataset.state = phase;
      element.dataset.mode = state.mode;
      element.setAttribute("aria-busy", String(busy)); fieldset.disabled = busy || state.uncertain || !writable;
      save.hidden = !writable || !submitAction;
      saveBlocked = save.hidden || busy || blocked;
      updateSaveButton();
      save.dataset.requires = state.mode === "create" ? "business.create" : "business.update";
      save.textContent = state.pending ? "Enregistrement…" : state.uncertain
        ? (state.retryUncertain ? "Réessayer l'enregistrement" : "Résultat non confirmé") : "Enregistrer";
      cancel.textContent = state.mode !== "read" && (writable || state.dirty || state.error) ? "Annuler" : "Fermer";
      close.disabled = state.pending || state.uncertain;
      cancel.disabled = state.closed || close.disabled;
      if (geometry) {
        geometry.commands.hidden = !descriptor.geometry.editable || !writable || descriptor.geometry.controls === "specialized";
        geometry.draw.disabled = busy || state.uncertain || !writable;
        geometry.draw.textContent = state.mode === "create" ? "Dessiner" : "Modifier";
        geometry.draw.dataset.requires = save.dataset.requires;
        geometry.coordinateEntry?.sync?.({ writable: descriptor.geometry.editable && writable, busy: busy || blocked });
      }
      if (observationsTab) observationsTab.disabled = state.mode === "create" || !state.objectId || busy || !can("business.read");
      if (createObservation) createObservation.hidden = state.mode === "create" || !state.objectId
        || !descriptor.observations.create || !can("business.create");
      if (createObservation) createObservation.dataset.requires = "business.create";
      if (!state.objectId || observationsTab?.disabled) show("general");
      refreshRelations();
      subtitle.textContent = state.pending ? "Enregistrement…" : state.loading ? "Chargement…"
        : state.closed ? "Fermé" : state.uncertain ? "Résultat non confirmé — saisie conservée"
        : state.forbidden ? "Accès refusé — saisie conservée"
        : state.conflict ? "Conflit — saisie conservée"
        : state.error ? "Erreur — saisie conservée"
        : state.mode === "create" ? "Brouillon local" : writable ? (state.dirty ? "Édition — modifications en cours" : "Édition") : "Consultation";
    }
    const sectionNotices = new Map();
    function setSectionNotice(section, text, { warning = false } = {}) {
      const target = sections.get(section);
      if (!target || section === "actions") throw new TypeError("Section de message inconnue.");
      let notice = sectionNotices.get(section);
      if (!notice) {
        notice = node("p", "help");
        notice.setAttribute("role", "status");
        target.append(notice);
        sectionNotices.set(section, notice);
      }
      notice.textContent = text;
      notice.classList.toggle("entity-form__warning", warning);
    }
    function setFieldNotice(name, text) {
      const target = fieldGroups.get(name), input = controls.get(name);
      if (!target || !input) throw new TypeError("Champ de message inconnu.");
      let notice = target.querySelector(".entity-form__help");
      if (!notice) {
        notice = node("span", "help");
        notice.id = `${input.id}-help`;
        input.setAttribute("aria-describedby", notice.id);
        target.append(notice);
      }
      notice.textContent = text;
    }
    form.addEventListener("submit", event => {
      if (!drawingActive && !calculatingCoordinates) return;
      event.preventDefault(); event.stopImmediatePropagation();
    }, true);
    function setStatus(message, failed = false) { status.textContent = message; status.classList.toggle("error", failed); }
    // Options are also filled programmatically by the adapters. Observe their
    // replacement without changing selections or emitting synthetic mutations.
    if (relationLinks.length && root.MutationObserver) {
      new root.MutationObserver(refreshRelations).observe(form, { childList: true, subtree: true });
      form.addEventListener("change", refreshRelations);
      form.addEventListener("reset", () => queueMicrotask(refreshRelations));
    }
    sync(); show("general");
    return { element, form, fieldset, controls, groups, fieldGroups, children, extraActions, general, tabs, context, navigation,
      operations, destructive, readGeometry, related, creations, composition, media, recovery, extensions, actions,
      sections, geometry, show, sync, setSubject, setStatus, setSectionNotice, setFieldNotice, setContextActions, setFormId,
      messages, status, error, save, cancel, close, observations, observationList, createObservation,
      generalTab, observationsTab, representsRelation };
  }
  // La lecture réutilise les valeurs formatées des descripteurs des hôtes.
  // Aucun élément de cette grille n’est un champ de mutation.
  const structural = {type_ecoulement:"Type d’écoulement",classement:"Classement",
    niveau_protection:"Niveau de protection",population_protegee:"Population protégée"};
  const readLabels = {...structural,insee:"Code INSEE",categorie:"Catégorie",unite:"Unité",
    cours_eau:"Cours d’eau",type_geometrie:"Type de géométrie",quantite:"Quantité déclarée",
    valid:"Validation de la fiche",valide:"Sens d’écoulement confirmé et tracé d’un seul tenant",
    date_debut:"Date de début",date_fin:"Date de fin"};
  function readArea(m2) {
    if (m2>0 && m2<.5) return "< 1 m²";
    const [scale,unit] = m2<10000 ? [1,"m²"] : m2<1000000 ? [10000,"ha"] : [1000000,"km²"];
    const digits = scale===1 ? 0 : 2;
    return (m2/scale).toLocaleString("fr-FR",{minimumFractionDigits:digits,maximumFractionDigits:digits})+" "+unit;
  }
  function readSection(doc, key, title, collapsed = false) {
    const block = collapsed ? disclosure(doc,title) : doc.createElement("section");
    block.classList.add("read-block");
    block.dataset.section = key;
    if (!collapsed) {
      const heading = doc.createElement("h2");
      heading.textContent = title;
      const header = doc.createElement("header");
      header.className = "read-section-header";
      header.append(heading);
      block.append(header);
    }
    return block;
  }
  const readListLimit = 5;
  function appendReadItem(list, item) {
    let remaining = list.querySelector(":scope > .read-list-remainder");
    const count = Number(list.dataset.readCount || 0) + 1;
    list.dataset.readCount = String(count);
    if (count <= readListLimit) {
      list.append(item);
      return;
    }
    if (!remaining) {
      remaining = disclosure(list.ownerDocument,"");
      remaining.classList.add("read-list-remainder");
      list.append(remaining);
    }
    const more = count - readListLimit;
    remaining.firstElementChild.textContent = more === 1
      ? "Voir 1 élément supplémentaire"
      : `Voir ${more} éléments supplémentaires`;
    remaining.append(item);
  }
  function reading(doc,detail,fields) {
    const make = (tag,text) => {
      const el=doc.createElement(tag);
      if (text!=null) el.textContent=text;
      return el;
    };
    const values=detail.champs, family=detail.famille;
    const blocks=new Map();
    function section(key,title) {
      if (!blocks.has(key)) blocks.set(key,readSection(doc,key,title,key==="technical"));
      return blocks.get(key);
    }
    const alerts=[];
    if (values.statut) alerts.push(values.statut);
    if (family==="desordres") alerts.push(values.date_fin ? "Archivé" : "Actif");
    if (detail.historique_partiel) alerts.push("Historique partiel");
    else if (values.urgence_recente) alerts.push("Urgence · "+values.urgence_recente);
    const visible=make("dl"), missing=make("dl"), technical=make("dl");
    const formatted=new Map(fields.map(field=>[field.name,field.text]));
    for (const {name,label,text,technical:internal} of fields) {
      const validation=["valid","valide"].includes(name);
      if (name==="valide" && family!=="cours_eau") continue;
      const origin=["localisation","geometry"].includes(name);
      const raw=values[name];
      if (["statut","urgence_recente"].includes(name) ||
          (["surface_ha","surface_km2"].includes(name) && Number.isFinite(values.surface_m2)) ||
          (name==="unite" && values.quantite!=null) || (name==="date_fin" && values.date_debut && raw)) continue;
      let title=readLabels[name] || label, value=text;
      if (origin && ["aucune","référence"].includes(detail.origine) && !["systemes","ah"].includes(family)) continue;
      if (origin && (detail.origine!=="propre" || ["systemes","ah"].includes(family)) && text) {
        const note=make("p",text);
        note.dataset.field=name;
        section("geometry","Localisation").append(note);
        continue;
      }
      const absent=!origin && Object.hasOwn(values,name) && (raw==null || raw==="");
      if (name==="valide") value=raw==null ? "Non renseigné" : raw ? "Oui" : "Non";
      else if (validation) value=raw==null ? "Non renseignée" : raw ? "Validée" : "À vérifier";
      else if (absent) value="Non renseigné";
      else if (name==="date_debut" && values.date_fin && raw) {
        title="Période";
        value=text+" – "+formatted.get("date_fin");
      } else if (name==="quantite") value=[readNumber(raw),values.unite].filter(Boolean).join(" ");
      else if (name==="longueur_m" || name==="surface_m2") {
        title=(name==="longueur_m" ? "Longueur" : "Superficie")+(family==="prestations" ? " historique" : "");
        if (name==="surface_m2" && Number.isFinite(raw)) value=readArea(raw);
      }
      const target=internal || origin || validation ? technical : absent && !structural[name] ? missing : visible;
      const row=make("div"), output=make("dd",value);
      output.dataset.field=name;
      if (validation) row.dataset.validationField=name;
      if (longText(name) || title==="Période" || name==="type_desordre" || String(value).length>54) row.className="read-wide";
      row.append(make("dt",title),output);
      if (validation || structural[name]) target.prepend(row);
      else target.append(row);
    }
    if (visible.childElementCount) section("characteristics","Caractéristiques").append(visible);
    if (missing.childElementCount) section("characteristics","Caractéristiques")
      .append(disclosure(doc,"Champs non renseignés · "+missing.childElementCount,missing));
    if (technical.childElementCount) section("technical","Informations techniques").append(technical);
    return {blocks,section,alerts};
  }
  function readLayout(grid,primary,context,technical) {
    grid.classList.add("read-columns");
    primary.classList.add("read-main");
    context.classList.add("read-context");
    grid.replaceChildren(primary,context);
    if (technical) grid.append(technical);
  }
  const followupTitles = {desordres:"Désordres",observations:"Observations directes",prestations:"Prestations",photos:"Photographies"};
  function consultationActions(doc,actions,slot) {
    const patrimony=[];
    for (const item of actions) {
      if (!followupTitles[item.family]) { patrimony.push(item); continue; }
      const block=slot(item.family,followupTitles[item.family]);
      const add=command(doc,"secondary","+ "+item.label,item.run);
      add.classList.add("read-add");
      add.setAttribute("aria-label",item.label);
      block.firstElementChild.append(add);
    }
    if (!patrimony.length) return;
    const parent=slot("enfants","Patrimoine rattaché");
    const group=patrimony.length===1 ? command(doc,"secondary","+ "+patrimony[0].label,patrimony[0].run)
      : contextualCreations(doc,patrimony);
    if (patrimony.length>1) group.querySelector("summary").textContent="Ajouter au patrimoine";
    group.dataset.section="create-children";
    parent.firstElementChild.after(group);
    return group;
  }
  const validationLabel = (name, family) => name === "valid" || name === "valide"
    ? (["observations", "photos"].includes(family) ? "Validée" : "Validé") : null;
  const validationValue = value => value == null ? "Non renseigné" : value ? "Oui" : "Non";
  return { readRelation, reading, readLayout, readSection, appendReadItem, consultationActions, readArea, followupTitles, create, command, actionRegion, disclosure, contextualCreations, relationGroup, relationRow, port,
    terrainReader, mountTerrainEditor, mountTerrainRead,
    validate, fromFields, readMeasure, readNumber, readMode, longText, contextualFields, editingFields, bindEditingFields, validationLabel, validationValue, geometryStatus, setMetreDistance, SECTIONS, familyLabel: family => FAMILIES[family]?.[0] };
});
