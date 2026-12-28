/* Adaptateur des formulaires. La session et les contrôles SQL restent au serveur. */
(() => {
  "use strict";
  let identity, lifetime, owner;
  const capabilities = new Map();
  // Brouillons de l’onglet en mémoire. Le serveur rattache la reprise à un rôle PostgreSQL authentifié.
  const drafts = new Map();
  // Intentions connectées de cet onglet. La file durable terrain garde son propre cycle de vie.
  const unconfirmed = new Map();
  function preserve(owner, surface, snapshot) {
    if (!owner || !snapshot) return;
    const key = [owner, surface, snapshot.key, snapshot.creationId || snapshot.id].join(":");
    drafts.set(key, { owner, surface, snapshot });
  }
  function recover(owner, surface, key, id, matches = () => true) {
    for (const entry of drafts.values()) {
      if (
        entry.owner === owner &&
        entry.surface === surface &&
        (!key || (entry.snapshot.key === key && entry.snapshot.id === id)) &&
        matches(entry.snapshot)
      )
        return entry.snapshot;
    }
  }
  function forget(owner, surface, snapshot) {
    drafts.delete([owner, surface, snapshot.key, snapshot.creationId || snapshot.id].join(":"));
  }
  addEventListener("beforeunload", (event) => {
    if ([...drafts.values()].some(entry=>entry.owner===owner) ||
        [...unconfirmed.keys()].some(scope=>JSON.parse(scope)[0]===owner)) event.preventDefault();
  });
  const stop = () => new DOMException("Contexte de saisie fermé.", "AbortError");
  function reset(account) {
    lifetime?.abort();
    identity = account;
    owner = null;
    lifetime = new AbortController();
    capabilities.clear();
  }
  let readQueue = Promise.resolve();
  function send(url, options = {}) {
    const account = identity;
    if (options.method && options.method !== "GET") return request(url, options);
    const run = readQueue.then(async () => {
      for (const delay of [0, 250, 700]) {
        if (delay) await new Promise(done => setTimeout(done, delay));
        if (account !== identity) throw stop();
        try { return await request(url, options); }
        catch (error) {
          if (delay === 700 || error.status !== 503 || !error.message.startsWith("Capacité de connexion")) throw error;
        }
      }
    });
    readQueue = run.catch(() => {});
    return run;
  }
  async function request(url, { method = "GET", headers = {}, body, json } = {}) {
    const account = identity;
    if (!account) throw stop();
    const h = new Headers(headers);
    h.set("X-Gemapi-Context", account.context);
    if (method !== "GET") h.set("X-Gemapi-CSRF", "1");
    if (json !== undefined) {
      body = JSON.stringify(json);
      h.set("Content-Type", "application/json");
    }
    const response = await fetch(url, {
      method,
      body,
      headers: h,
      credentials: "same-origin",
      cache: "no-store",
      signal: lifetime.signal,
    });
    // Une passerelle HTTP indisponible peut renvoyer du HTML ou un corps vide.
    const result = await response.json().catch(error => {
      if (![502,503,504].includes(response.status)) throw error;
      return {detail:"Serveur indisponible."};
    });
    if (account !== identity) throw stop();
    if (!response.ok) {
      if (response.status === 401 || result.detail === "La session a changé.")
        dispatchEvent(new Event("gemapi:access-lost"));
      throw Object.assign(
        new Error(typeof result.detail === "string" ? result.detail : "Vérifiez les champs du formulaire."),
        { status: response.status },
      );
    }
    return result;
  }
  async function permissions() {
    owner = (await send("/api/edition/brouillons/proprietaire")).proprietaire;
    const rows = await send("/api/edition/capacites");
    for (const [key, row] of Object.entries(rows)) capabilities.set(key, row);
    return capabilities;
  }
  const button = (text, action) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = text;
    el.addEventListener("click", action);
    return el;
  };
  function compareLink(family, id) {
    const link = document.createElement("a");
    link.href = "/base?" + new URLSearchParams({entity:family, id});
    link.target = "_blank";
    link.rel = "noopener";
    link.className = "entity-form__button";
    link.dataset.commandRole = "secondary";
    link.textContent = "Voir dans Base ↗";
    link.setAttribute("aria-label","Voir dans Base (nouvel onglet)");
    return link;
  }
  const numeric = new Set(["numeric", "int4", "int8", "float8"]);
  function localCivilDate(now = new Date()) {
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
  }
  const datedOnCreation = new Set([
    "systemes","digues","ah","ah_ouvrage","ah_stockage","ah_sections","milieux_naturels",
    "parties_physiques","structures_constitutives","ouvrages_hydrauliques","ouvrages_particuliers",
    "reseaux_equipements","equipements_mesure","cheminements","vegetation","desordres",
  ]);
  function initialFieldValue(family, field, record, today) {
    if (record) return record.champs[field.name];
    if ((family === "observations" && field.name === "date_observation") ||
        (datedOnCreation.has(family) && field.name === "date_debut"))
      return today;
    return field.default;
  }
  function descriptor(field, value) {
    const kind =
      field.reference || field.choices || field.type === "bool"
        ? "select"
        : field.type === "date"
          ? "date"
          : numeric.has(field.type) && field.name !== "quantite"
            ? "number"
            : ["commentaire", "description"].includes(field.name)
              ? "textarea"
              : "text";
    const choices =
      field.choices?.map((x) => [x, x]) ||
      (field.type === "bool"
        ? [
            ["true", "Oui"],
            ["false", "Non"],
          ]
        : []);
    const options = field.default === undefined ? [["", "—"], ...choices] : [[field.default, field.default_label], ...choices];
    if (field.reference && value != null && value !== "" && value !== field.default) options.push([value, "Chargement du libellé…"]);
    return {
      name: field.name,
      label: field.label,
      kind,
      required: field.required,
      ...(kind === "number" ? { step: field.type === "int4" ? "1" : "any" } : {}),
      ...(kind === "select" ? { options } : {}),
    };
  }
  // La valeur du sélecteur de famille est le nom de la FK dans le descripteur SQL.
  function allowedPhoto(rights, family, operation) {
    return Boolean(rights?.parents_par_operation?.[operation]?.includes(family));
  }
  function canEdit(key, fields) {
    if (!capabilities.get(key)?.edition) return false;
    return key !== "photos" || allowedPhoto(capabilities.get(key),
      fields?.prestation_id ? "prestations" : "observations", "UPDATE");
  }
  function parentSelector(fields, key, rights, editing) {
    const parents = fields.filter(f => f.parent_unique);
    if (!parents.length) return null;
    const visible = key === "photos" && rights
      ? parents.filter(f => allowedPhoto(rights, f.reference, editing ? "UPDATE" : "INSERT"))
      : parents;
    const field = {
      name: "famille_patrimoniale", kind: "select", label: key === "photos" ? "Famille de rattachement" : "Famille patrimoniale", required: true,
      options: [["", "—"], ...visible.map(f => [f.name, f.label])],
    };
    function bind(controls, restored) {
      const family = controls.get(field.name);
      if (!restored) family.value = parents.find(f => controls.get(f.name).value)?.name || "";
      const bank = controls.get("rive_id");
      const urgency = key === "observations" ? controls.get("urgence_id") : null;
      function updateUrgency() {
        if (!urgency) return;
        const direct = family.value && family.value !== "desordre_id";
        urgency.closest(".entity-form__field, label").hidden = Boolean(direct && urgency.value === "RefUrgence:99");
      }
      function select() {
        updateUrgency();
        if (bank) {
          const enabled = family.value === "cours_eau_id";
          bank.closest(".entity-form__field, label").hidden = !enabled;
          bank.disabled = !enabled;
          if (!enabled) bank.value = "RefRive:99";
        }
        for (const f of parents) {
          const object = controls.get(f.name);
          const active = f.name === family.value;
          object.closest(".entity-form__field, label").hidden = !active;
          object.disabled = !active;
          object.required = active;
          if (!active) object.value = "";
        }
      }
      select();
      urgency?.addEventListener("change", updateUrgency);
      family.addEventListener("input", select);
      family.addEventListener("change", select);
    }
    return {field, bind};
  }
  function attachOptions(input, url, isCurrent, onError, read = send, {compact = false, searchable = !compact, label, proximity = false, integrated = false} = {}) {
    const search = document.createElement("input");
    search.type = "search";
    search.className = "entity-form__control";
    search.placeholder = integrated ? "Rechercher dans les choix" : "Filtrer les choix";
    search.setAttribute("aria-label", "Filtrer " + (label || input.getAttribute("aria-label") || input.getAttribute("aria-labelledby") || "les choix"));
    search.hidden = !searchable;
    search.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); }
    });
    const more = integrated
      ? EntityFormView.command(document, "secondary", "Suite des choix", () => load(offset))
      : button("Suite des choix", () => load(offset));
    const nearControls = document.createElement("div");
    const near = proximity && globalThis.PwaGeolocation?.isStandalone() && globalThis.FieldProximity
      ? FieldProximity.mount(nearControls, () => { void load(0); }) : null;
    const coverage = document.createElement("small");
    coverage.hidden = true;
    if (near) {
      coverage.setAttribute("role","status");
      nearControls.append(coverage);
      for (const event of ["input","change"]) nearControls.addEventListener(event,event=>event.stopPropagation());
    }
    if (integrated) {
      RelationSelector.optionPicker(input,{label,search,nearby:near ? nearControls : null,more,
        onOpen:() => { if (!generation) firstPage(); }});
    } else if (near) input.after(search,nearControls,more);
    else input.after(search,more);
    more.hidden = true;
    let generation = 0,
      offset = 0,
      timer;
    async function load(start) {
      const seq = ++generation;
      try {
        const position = await near?.params(start > 0);
        if (!isCurrent() || seq !== generation) return;
        const result = await read(url + "?" + new URLSearchParams({ q: search.value, offset: start,
          ...(input.dataset.categorie ? {categorie:input.dataset.categorie}: {}), ...position }));
        if (!isCurrent() || seq !== generation) return;
        const selected = [...input.selectedOptions].filter((o) => o.value);
        if (!start) {
          const empty = [...input.options].find(option => option.value === "");
          input.replaceChildren(...(empty ? [empty, ...selected] : selected));
        }
        coverage.textContent = [
          near?.enabled && result.partiel ? "Recherche limitée aux données du dossier terrain." : "",
          near?.enabled && !result.items.length && !start ? "Aucun choix dans ce rayon." : "",
        ].filter(Boolean).join(" ");
        coverage.hidden = !coverage.textContent;
        for (const item of result.items) {
          const text = item.label + (near ? FieldProximity.label(item.distance_m) : "");
          const prior = [...input.options].find((o) => o.value === item.id);
          if (prior) prior.textContent = text;
          else input.add(new Option(text, item.id));
        }
        offset = result.suite;
        if (result.suite !== null || search.value) search.hidden = false;
        more.hidden = offset === null;
      } catch (err) {
        if (!isCurrent() || seq !== generation) return;
        search.hidden = false;
        input.addEventListener("focus", firstPage, {once:true});
        onError(err.message);
      }
    }
    function firstPage() { void load(0); }
    input.addEventListener("focus", firstPage, {once:true});
    input.addEventListener("options-refresh", () => { search.value = ""; firstPage(); });
    search.oninput = () => {
      ++generation;
      clearTimeout(timer);
      timer = setTimeout(() => load(0), 180);
    };
    if (input.value)
      {
        const requested = input.value;
        const unresolved = () => {
          if (isCurrent() && input.value === requested && input.selectedOptions[0]?.textContent === "Chargement du libellé…")
            input.selectedOptions[0].textContent = "Référence non résolue";
        };
        read(url + "?" + new URLSearchParams({ id: requested }))
          .then(r => {
            if (isCurrent() && input.value === requested && r.items[0]?.id === requested)
              input.selectedOptions[0].textContent = r.items[0].label;
            else unresolved();
          })
          .catch(unresolved);
      }
  }
  async function loadForm(key, id) {
    return send("/api/edition/" + key + "/formulaire" + (id ? "?id=" + id : ""));
  }
  async function sendWithReceipt(url, options) {
    const account = identity;
    // Un nouvel envoi ne peut pas remplacer une intention ambiguë de la même fiche.
    const scope = JSON.stringify([owner, url.split("?")[0], options.json?.creation_id]);
    const frozen = JSON.stringify([url,options.method,options.headers,options.json]);
    const prior = unconfirmed.get(scope);
    if (prior && prior.frozen !== frozen)
      throw Object.assign(new Error("Une opération reste à vérifier sur cette fiche."),{status:409});
    const command = prior || {frozen, url, input:options, options:{...options,
      headers:{...options.headers,"Operation-Id":crypto.randomUUID()}}};
    if (command.pending) throw Object.assign(new Error("Confirmation en cours."),{status:409});
    unconfirmed.set(scope,command);
    command.pending = true;
    try {
      for (let attempt=0;;attempt++) {
        try {
          const result = await send(command.url,command.options);
          unconfirmed.delete(scope);
          return result;
        } catch (error) {
          if (error.status && error.status < 500 && error.status !== 408) {
            if (![401,403].includes(error.status) || (!prior && !attempt)) unconfirmed.delete(scope);
            throw error;
          }
          if (account!==identity || !account || error.name==="AbortError") throw error;
          if (attempt && !confirm("Réponse non reçue. Vérifier la même opération auprès du serveur ?"))
            throw error;
        }
      }
    } finally { command.pending = false; }
  }
  function pendingReceipt(key, creationId = null) {
    const root = capabilities.get(key)?.path;
    if (!root || !owner) return;
    for (const [scope,command] of unconfirmed) {
      const [account,path,created] = JSON.parse(scope);
      if (account!==owner || command.pending || (creationId && created!==creationId)) continue;
      if (path===root || path.startsWith(root+"/") || path.startsWith("/api/edition/"+key+"/")) {
        const originalOwner = owner;
        return () => {
          if (owner!==originalOwner || unconfirmed.get(scope)!==command) throw stop();
          return sendWithReceipt(command.url,command.input);
        };
      }
    }
  }
  async function division(api, state, changes) {
    if (state?.division) return state.division;
    const id = state?.champs.digue_id || changes.digue_id;
    if (!id) throw new Error("Choisissez une digue.");
    const {objet} = await api.loadForm("digues", id);
    if (!objet?.decoupage) throw new Error("Préparez le découpage de cette digue.");
    return {revision_trace:objet.revision, revision_troncons:objet.decoupage.revision};
  }
  function mutation(key, state, changes, extras = {}) {
    const submit = (!state && extras.creation_id) || (key === "prestations" && state) ||
      key === "photos" || key === "troncons_virtuels" || extras.revalider_decoupage ||
      (state && capabilities.get(key).transfert) ? sendWithReceipt : send;
    return submit(capabilities.get(key).path + (state ? "/" + state.id : ""), {
      method: state ? "PUT" : "POST",
      headers: state ? { "If-Match": '"' + state.revision + '"' } : {},
      json: { champs: changes, contexte:"bureau", ...extras },
    });
  }
  function removePhoto(state, {fileOnly = false} = {}) {
    const path = "/api/edition/photos/" + state.id;
    return sendWithReceipt(fileOnly ? path + "/medias/original" : path, {
      method:"DELETE", headers:{"If-Match": '"' + state.revision + '"'},
    });
  }
  async function upload(key, state, slot, file, context = "bureau") {
    const account = identity;
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    if (!account || identity !== account) throw stop();
    return sendWithReceipt("/api/edition/" + key + "/" + state.id + "/medias/" + slot, {
      method: "PUT",
      body: file,
      headers: {
        "If-Match": '"' + state.revision + '"',
        "X-Gemapi-Saisie": context,
        "X-Content-Sha256": Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join(
          "",
        ),
        "Content-Type": file.type,
      },
    });
  }
  function value(field, input) {
    if (!input.value) return null;
    if (field.type === "bool") return input.value === "true";
    return input.value;
  }
  function changedFields(fields, controls, initial, creating) {
    const changes = {};
    for (const field of fields) {
      const input = controls.get(field.name);
      if (creating ? input.value !== "" : input.value !== initial.get(field.name))
        changes[field.name] = value(field, input);
    }
    return changes;
  }
  addEventListener("gemapi:session", (event) => reset(event.detail));
  window.GemapiEditing = {
    division,
    compareLink,
    send,
    sendWithReceipt,
    pendingReceipt,
    permissions,
    capabilities,
    descriptor,
    localCivilDate,
    initialFieldValue,
    parentSelector,
    canEdit,
    allowedPhoto,
    attachOptions,
    loadForm,
    mutation,
    removePhoto,
    upload,
    value,
    changedFields,
    button,
    preserve,
    recover,
    forget,
    owner: () => owner,
    context: () => identity?.context,
  };
})();
