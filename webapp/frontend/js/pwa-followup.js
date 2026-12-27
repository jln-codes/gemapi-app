/* Présentation du suivi terrain. Les lectures, formulaires et mutations restent ceux de Carte. */
(() => {
  "use strict";
  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }
  function button(text, action, className) {
    const element = node("button", className, text);
    element.type = "button";
    element.onclick = action;
    return element;
  }
  function toolbar(title, back, signal, modify) {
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
  function disclosure(title, ...children) {
    const details = node("details", "terrain-sheet__disclosure");
    details.append(node("summary", null, title), ...children);
    return details;
  }
  function urgency(id, label) {
    const level = DisorderUrgencyStyle.resolve(id);
    const chip = node("span", "terrain-sheet__urgency", label || level.label);
    chip.style.setProperty("--urgency-color", level.color);
    return chip;
  }
  function statusMark(element, id, code) {
    element.dataset.status = code;
    const symbol = CartographicStyle.symbol("prestations","Point",{statut_id:id});
    element.style.setProperty("--terrain-status-color",symbol.parts.find(part => part.kind === "marker")?.fill.rgb);
  }
  function whenVisible(element, signal, action) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (!signal.aborted && element.isConnected) action();
    });
    observer.observe(element);
    signal.addEventListener("abort", () => observer.disconnect(), {once:true});
  }
  function overview(data, createBasemap, map, signal) {
    if (!data.geometry) return node("p", "terrain-sheet__quiet", "Localisation indisponible");
    const block = node("div", "terrain-sheet__overview");
    const surface = node("div", "terrain-sheet__map");
    surface.setAttribute("aria-hidden", "true");
    const expand = button("Agrandir la carte", () => {
      const expanded = block.classList.toggle("expanded");
      expand.setAttribute("aria-expanded", String(expanded));
      expand.textContent = expanded ? "Réduire la carte" : "Agrandir la carte";
    });
    expand.setAttribute("aria-expanded", "false");
    block.append(surface, expand);
    whenVisible(surface, signal, () => {
      const preview = L.map(surface,{zoomControl:false, keyboard:false, dragging:false, scrollWheelZoom:false,
        touchZoom:false, doubleClickZoom:false, boxZoom:false, zoomAnimation:false, attributionControl:true});
      preview.attributionControl.setPrefix(false);
      LeafletLayerOrder.install(preview);
      const layer = MapLayerControls.businessLayer(L, data.famille,
        {type:"Feature", id:data.id, geometry:data.geometry, properties:data.champs},
        {interactive:false, labels:false}).addTo(preview);
      const notice = node("small", "terrain-sheet__map-note", "Fond indisponible");
      block.append(notice);
      let tiles;
      const updateBasemap = () => {
        tiles?.remove();
        tiles = createBasemap();
        notice.hidden = Boolean(tiles);
        tiles?.on("tileerror", () => { notice.hidden = false; });
        tiles?.on("tileload", () => { notice.hidden = true; });
        tiles?.addTo(preview);
      };
      updateBasemap();
      map.on("gemapi:cartographic-background",updateBasemap);
      const resize = new ResizeObserver(() => {
        preview.invalidateSize();
        const bounds = layer.getBounds();
        if (bounds.isValid()) preview.fitBounds(bounds,{maxZoom:17,padding:[18,18],animate:false});
      });
      resize.observe(surface);
      signal.addEventListener("abort", () => {
        map.off("gemapi:cartographic-background",updateBasemap);
        resize.disconnect(); preview.remove();
      }, {once:true});
    });
    return block;
  }
  function readEntity({data, view, signal, read, readObservation, open, onBack, onModify, onAdd, onPhoto,
    onAssociate, otherActions, photo, createBasemap, map, history, familyLabel, onLocate}) {
    const key = data.famille;
    const prestation = key === "prestations";
    const disorder = key === "desordres";
    const component = CartographicStyle.componentFamilies.has(key);
    const existingFooter = disorder || prestation || component;
    const title = prestation ? "Prestation" : disorder ? "Désordre" : component
      ? "Patrimoine" : familyLabel(key) || "Patrimoine";
    const sheet = node("article", "terrain-sheet");
    sheet.id = view.element.id;
    const scroll = node("div", "terrain-sheet__scroll");
    const header = toolbar(history ? "Historique" : title, button("Retour", onBack), signal,
      !history && onModify ? button("Modifier", onModify) : null);
    header.querySelector("button").dataset.role = "close";
    sheet.append(header, scroll);
    const footer = node("footer", "terrain-sheet__footer");
    if (onAdd && existingFooter) {
      const addObservation = button(disorder ? "＋ Ajouter une observation" : "＋ Observation", onAdd, "terrain-sheet__primary");
      addObservation.setAttribute("aria-label","Ajouter une observation");
      footer.append(addObservation);
    }
    if (onPhoto && existingFooter) footer.append(button("＋ Ajouter une photo", onPhoto, "terrain-sheet__primary"));
    if (onAssociate) footer.append(button("Associer",onAssociate,"terrain-sheet__outline"));
    const contextualActions = [...(otherActions || [])];
    if (!existingFooter) {
      if (onAdd) contextualActions.unshift(button("Observation",onAdd));
      if (onPhoto) contextualActions.push(button("Photographie",onPhoto));
    }
    const additions = contextualActions.length && !history
      ? disclosure("Ajouter à cette fiche", node("div","terrain-sheet__addition-list")) : null;
    additions?.lastElementChild.append(...contextualActions);
    if (footer.childElementCount) sheet.append(footer);
    if (!history) scroll.append(overview(data, createBasemap, map, signal));
    const content = node("div", "terrain-sheet__content");
    const breadcrumb = node("nav", "terrain-sheet__path");
    breadcrumb.setAttribute("aria-label","Rattachement patrimonial");
    content.append(breadcrumb);
    if (!disorder) content.append(node("p","terrain-sheet__kind",
      prestation ? data.champs.type_prestation : familyLabel(key)));
    content.append(node("h1", null, data.libelle));
    if (onLocate && !history) content.append(button("Localiser sur la carte", onLocate, "terrain-sheet__row"));
    scroll.append(content);
    const latest = data.derniere_observation;
    const partial = data.historique_partiel;
    const incomplete = "Historique incomplet dans ce dossier terrain.";
    const observations = node("div", history ? "terrain-sheet__timeline" : "terrain-sheet__last");
    const summary = node("p", "terrain-sheet__state");
    const associated = node("div","terrain-sheet__related");
    if (!history && disorder) {
      summary.append(urgency(DisorderUrgencyStyle.featureKey({properties:data.champs}),
        partial ? "Urgence actuelle indisponible" : null));
      if (data.champs.date_debut) summary.append(node("span", null, "Depuis le " + DisplayDate.format(data.champs.date_debut)));
      if (data.champs.date_fin) summary.append(node("span", null, "Archivé le " + DisplayDate.format(data.champs.date_fin)));
      appendValidation(summary, data.champs);
      content.append(summary, observations);
    } else if (history) {
      content.append(observations);
    } else {
      if (prestation) {
        const status = CartographicStyle.charter.prestations.statuts.find(item => item.id === data.champs.statut_id);
        if (status) {
          const badge = node("strong","terrain-sheet__status",status.label);
          statusMark(badge,status.id,status.code);
          summary.append(badge);
        }
        const quantity = view.controls.get("quantite")?.textContent;
        if (quantity && quantity !== "Non renseigné") summary.append(node("span",null,
          [quantity,data.champs.unite].filter(Boolean).join(" ")));
      }
      const facts = node("div","terrain-sheet__facts");
      const type = Object.keys(data.champs).find(name => name.startsWith("type_") && !name.endsWith("_id") && data.champs[name]);
      const rows = prestation ? [["date_debut","Début"],["date_fin","Fin"]]
        : [[type,"Type"],["longueur_m","Longueur"],["date_debut","Début"],["date_fin","Fin"]];
      for (const [field,label] of rows) {
        const value = view.controls.get(field)?.textContent;
        if (!value || value === "Non renseigné") continue;
        const fact = node("div");
        fact.append(node("small",null,label),node("strong",null,value));
        facts.append(fact);
      }
      appendValidation(summary, data.champs);
      if (summary.childElementCount) content.append(summary);
      if (facts.childElementCount) content.append(facts);
      if (data.champs.commentaire || data.champs.description)
        content.append(node("p","terrain-sheet__text",data.champs.description || data.champs.commentaire));
      if (prestation && data.photos?.length) {
        content.append(node("h3",null,`Photographies · ${data.photos.length}`));
        const photos = node("div","terrain-sheet__photos");
        photos.append(...data.photos.map(item => photo(item,signal)));
        content.append(photos);
      }
      if (prestation) content.append(disclosure("Objets associés",view.extensions,associated));
      else content.append(observations);
    }
    if (partial && !prestation) content.insertBefore(node("p", "terrain-sheet__quiet", incomplete), observations);

    function observation(target, identifier, lazy) {
      const entry = node("article", "terrain-sheet__visit");
      const loading = node("p", "terrain-sheet__quiet", "Chargement de l’observation…");
      entry.append(loading);
      target.append(entry);
      const load = async () => {
        try {
          const item = await readObservation(identifier, signal);
          if (signal.aborted) return;
          const fields = item.champs;
          const heading = node("div", "terrain-sheet__state");
          heading.append(node("strong", null, DisplayDate.format(fields.date_observation)));
          if (history) heading.append(urgency(fields.urgence_id ?? "urgence-invalide"));
          entry.replaceChildren(heading, button(item.libelle || "Voir l’observation",
            () => open("observations", identifier), "terrain-sheet__visit-link"));
          if (fields.commentaire) entry.append(node("p", null, fields.commentaire));
          const next = node("p", "terrain-sheet__quiet", "Suite à apporter · ");
          next.append(node("strong", null, fields.suite_apporter ?? "Non renseignée"));
          entry.append(next);
          if (item.photos?.length) {
            const photos = node("div", "terrain-sheet__photos");
            for (const media of item.photos) photos.append(photo(media, signal));
            entry.append(photos);
          }
        } catch {
          if (!signal.aborted) loading.textContent = "Observation indisponible.";
        }
      };
      if (lazy) whenVisible(entry, signal, load);
      else void load();
    }
    const empty = node("p", "terrain-sheet__quiet", partial ? "Aucune observation disponible dans le dossier." : "Sans observation");
    const historyLink = button(disorder ? "Historique des observations" : "Observations directes", () => open(key, data.id, true), "terrain-sheet__row");
    const linked = !disorder && !prestation ? disclosure("Objets liés",associated) : null;
    if (linked) linked.hidden = true;
    if (!disorder && !prestation && !history && !onAdd && !latest) observations.hidden = historyLink.hidden = true;
    if (!history) {
      compactRead(view, data.champs);
      if (!prestation) {
        observations.append(node("h3", null, partial ? "Dernière observation disponible" : "Dernière observation"));
        if (latest) observation(observations, latest.id, false);
        else if (disorder) observations.append(empty);
        content.append(historyLink);
        if (linked) content.append(linked);
      }
      const remaining = node("div");
      for (const name of ["identification","classification","characteristics","geometry"]) {
        const section = view.sections.get(name);
        if (!section) continue;
        for (const name of ["date_debut","date_fin","urgence_recente","valid","valide"]) view.fieldGroups.get(name)?.remove();
        if (section.querySelector(".entity-form__field:not([hidden])")) remaining.append(section);
      }
      if (remaining.childElementCount) content.append(disclosure(prestation ? "Intervenants et localisation" : "Caractéristiques",remaining));
      if (additions) content.append(additions);
      if (!prestation) content.append(view.extensions);
      const technical = view.sections.get("technical");
      if (technical) {
        const fields = node("div","terrain-sheet__technical");
        fields.append(...Array.from(technical.children).filter(child => child.tagName !== "SUMMARY"));
        content.append(disclosure("Informations techniques",fields));
      }
    }
    let count = 0;
    async function relations(offset) {
      const page = await read("/api/consultation/"+key+"/"+data.id+"/relations?chronologie=true&offset="+offset,signal);
      if (signal.aborted) return;
      if (!offset) {
        for (const item of page.chemin || [])
          breadcrumb.append(button(item.libelle, () => open(item.famille,item.id)));
      }
      for (const item of page.items.filter(row => row.famille === "observations" &&
          row.liens.some(link => link === "Enfant direct" || link === "Rattachement direct"))) {
        count++;
        if (history) observation(observations,item.id,true);
        else if (count === 1 && !disorder && !prestation) {
          observations.hidden = historyLink.hidden = false;
          observation(observations,item.id,false);
        }
      }
      if (!history && !offset && page.suite === null && !partial && count)
        historyLink.append(node("span", "terrain-sheet__count", String(count)));
      if (!history && !disorder) for (const item of page.items) {
        if (["photos","observations"].includes(item.famille) || item.liens.includes("Parent direct")) continue;
        associated.append(button(item.libelle,() => open(item.famille,item.id),"terrain-sheet__row"));
        if (linked) linked.hidden = false;
      }
      if (!history && (disorder || prestation)) return;
      if (page.suite !== null) {
        const more = button(history ? "Observations suivantes" : "Autres objets liés", async () => {
          more.disabled = true;
          try { await relations(page.suite); more.remove(); }
          catch { more.disabled = false; more.textContent = "Réessayer le chargement"; }
        }, "terrain-sheet__row");
        (history ? observations : associated).append(more);
        if (linked) linked.hidden = false;
      } else if (!count) observations.append(empty);
    }
    function start() {
      void relations(0).catch(() => {
        if (!signal.aborted) observations.append(node("p", "terrain-sheet__quiet", "Historique indisponible."));
      });
    }
    return {element:sheet, start};
  }
  function appendValidation(target, values) {
    for (const name of ["valid","valide"]) {
      if (!Object.hasOwn(values,name)) continue;
      const value = values[name];
      const label = value == null ? "Validation non renseignée" : value ? "Validé" : "À vérifier";
      target.append(node("span",null,name === "valide" ? "Géométrie · " + label : label));
    }
  }

  function compactRead(view, values) {
    for (const [name, group] of view.fieldGroups) {
      const value = values[name];
      if ((value == null || value === "") && !["valid","valide","geometry"].includes(name) &&
          view.controls.get(name)?.textContent === "Non renseigné") group.hidden = true;
    }
  }

  function readStandard(view, title, signal, back) {
    const element = view.element;
    const old = element.querySelector(".entity-form__header");
    const action = button("Retour",back);
    const modify = view.context.querySelector(".entity-form__primary-action");
    const toolbarElement = toolbar(title,action,signal,modify);
    toolbarElement.querySelector("h2").id = element.getAttribute("aria-labelledby");
    element.classList.add("terrain-sheet");
    const scroll = node("div","terrain-sheet__scroll terrain-sheet__content");
    old.remove();
    scroll.append(...element.children);
    element.append(toolbarElement,scroll);
    if (view.context.childElementCount) {
      const footer = node("footer","terrain-sheet__footer");
      footer.append(view.context);
      element.append(footer);
    }
    compactRead(view, {});
    action.focus({preventScroll:true});
  }

  function hideLockedValidation(view) {
    for (const name of ["valid","valide"]) {
      if (view.controls.get(name)?.disabled || view.controls.get(name)?.readOnly)
        view.fieldGroups.get(name).hidden = true;
    }
  }

  function editShell(view,title,signal) {
    const element = view.element;
    element.classList.add("terrain-sheet","terrain-sheet--edit");
    const oldHeader = element.querySelector(".entity-form__header");
    element.prepend(toolbar(title,view.close,signal));
    oldHeader.hidden = true;
    const scroll = node("div", "terrain-sheet__scroll");
    scroll.append(element.querySelector(".entity-form__messages"),view.general);
    element.insertBefore(scroll,view.actions);
    view.actions.classList.add("terrain-sheet__footer");
    view.save.classList.add("terrain-sheet__primary");
  }

  function editObservation(view, {title, contextLabel, linked, localNotice, gallery, signal}) {
    editShell(view,title,signal);
    const element = view.element;
    const fields = node("div", "terrain-sheet__fields");
    const attachments = view.sections.get("attachments");
    if (contextLabel || attachments) {
      const context = node("div", "terrain-sheet__attachment");
      if (contextLabel) context.append(node("strong",null,contextLabel));
      if (attachments) context.append(attachments);
      fields.append(context);
    }
    const add = name => {
      const field = view.fieldGroups.get(name);
      if (field) fields.append(field);
      if (name === "suite_apporter_id" && field) {
        field.querySelector(".entity-form__label").textContent = "Suite à apporter";
        const empty = [...view.controls.get(name).options].find(option => option.value === "");
        if (empty) empty.textContent = "Non renseignée";
      }
    };
    add("date_observation");
    gallery?.mountInto(fields);
    const input = view.controls.get("urgence_id");
    if (input) {
      const options = node("div", "terrain-sheet__choices");
      options.setAttribute("role","group");
      options.setAttribute("aria-label","Urgence");
      const control = node("div", "terrain-sheet__urgent-field");
      control.append(node("strong",null,"Urgence"),options);
      const values = ["RefUrgence:99","RefUrgence:1","RefUrgence:3","RefUrgence:4"];
      const choices = values.map(value => {
        const action = button("", () => {
          if (!linked() || input.disabled) return;
          input.value = value;
          input.dispatchEvent(new Event("change",{bubbles:true}));
        });
        action.append(urgency(value));
        options.append(action);
        return action;
      });
      let requested = false;
      const refresh = () => {
        control.hidden = !linked();
        if (!control.hidden && !requested) {
          requested = true;
          input.dispatchEvent(new Event("options-refresh"));
        }
        if (!linked() && input.value !== "RefUrgence:99" && [...input.options].some(option => option.value === "RefUrgence:99")) {
          input.value = "RefUrgence:99";
          input.dispatchEvent(new Event("input",{bubbles:true}));
        }
        choices.forEach((action, i) => {
          action.setAttribute("aria-pressed",String(input.value === values[i]));
          action.disabled = input.disabled || ![...input.options].some(option => option.value === values[i]);
        });
      };
      // Le sélecteur conserve sa valeur, ses options et la validation.
      view.fieldGroups.get("urgence_id").classList.add("terrain-sheet__source-select");
      fields.append(control);
      const optionsObserver = new MutationObserver(refresh);
      optionsObserver.observe(input,{childList:true,attributes:true,subtree:true});
      signal.addEventListener("abort", () => optionsObserver.disconnect(), {once:true});
      view.form.addEventListener("change",refresh);
      refresh();
    }
    for (const name of ["designation","commentaire","suite_apporter_id"]) add(name);
    if (localNotice) fields.append(localNotice);
    if (view.geometry) fields.append(view.geometry.block);
    const validation = view.controls.get("valid");
    if (validation?.disabled && element.dataset.mode === "create") {
      view.fieldGroups.get("valid").hidden = true;
      fields.append(node("p","terrain-sheet__quiet","Terrain · À vérifier après enregistrement"));
    } else add("valid");
    hideLockedValidation(view);
    for (const section of view.sections.values()) {
      if (section !== view.actions && section !== attachments && section.matches(".entity-form__section") &&
          !section.querySelector(".entity-form__field,.geometry-entry")) section.hidden = true;
    }
    view.fieldset.prepend(fields);
  }

  function editEntity(view, {title, signal, key, gallery, business, associates}) {
    editShell(view,title,signal);
    if (gallery) {
      const photos = disclosure("Photographies");
      gallery.mountInto(photos);
      view.extensions.prepend(photos);
    }
    const mainFields = node("div","terrain-sheet__fields");
    const add = (names, paired = false) => {
      const fields = names.map(name => view.fieldGroups.get(name)).filter(Boolean);
      if (!fields.length) return;
      if (paired && fields.length > 1) {
        const pair = node("div","terrain-sheet__pair");
        pair.append(...fields);
        mainFields.append(pair);
      } else mainFields.append(...fields);
    };
    add(["designation"]);
    if (key === "prestations") {
      add(["type_prestation_id","statut_id"]);
      add(["date_debut","date_fin"],true);
      add(["description"]);
      add(["quantite","unite"],true);
    } else {
      add([...view.fieldGroups.keys()].filter(name => /^type_/.test(name)));
      add(["date_debut","date_fin"],true);
      add(["cote_id","position_id"],true);
      add(["commentaire"]);
    }
    hideLockedValidation(view);
    view.fieldset.prepend(mainFields);
    for (const section of view.sections.values()) {
      if (section !== view.actions && section.matches(".entity-form__section") &&
          !section.querySelector(".entity-form__field,.geometry-entry")) section.hidden = true;
    }
    if (key !== "prestations") return;
    const mode = business.associationMode;
    if (mode) {
      const modes = {ASSOCIATIONS:"Associations",PARENT:"Parent",PROPRE:"Dessin propre"};
      selectChoices(mode, Object.entries(modes).map(([id,label]) => ({id,label})),
        "Localisation de la prestation", signal).classList.add("terrain-sheet__choices--modes");
    }
    const associations = disclosure("Objets associés",business.controls);
    view.extensions.prepend(associations);
    if (associates) {
      associations.open = true;
      requestAnimationFrame(() => associations.scrollIntoView({block:"start"}));
    }
    const status = view.controls.get("statut_id");
    if (status) selectChoices(status,CartographicStyle.charter.prestations.statuts,"Statut",signal);
  }

  function selectChoices(input, choices, label, signal) {
    const group = node("div","terrain-sheet__choices");
    group.setAttribute("role","group");
    group.setAttribute("aria-label",label);
    const row = input.closest("label,.entity-form__field");
    row.classList.add("terrain-sheet__source-select");
    row.after(group);
    const buttons = choices.map(({id,label,code}) => {
      const action = button(label,() => {
        input.value = id;
        input.dispatchEvent(new Event("change",{bubbles:true}));
      });
      if (code) statusMark(action,id,code);
      group.append(action);
      return action;
    });
    const refresh = () => buttons.forEach((action,index) => {
      const id = choices[index].id;
      action.disabled = input.disabled || ![...input.options].some(option => option.value === id);
      action.setAttribute("aria-pressed",String(input.value === id));
    });
    const observer = new MutationObserver(refresh);
    observer.observe(input,{childList:true,subtree:true,attributes:true});
    signal.addEventListener("abort",() => observer.disconnect(),{once:true});
    input.addEventListener("change",refresh,{signal});
    input.dispatchEvent(new Event("options-refresh"));
    refresh();
    return group;
  }

  window.PwaFollowup = {readEntity,editEntity,editObservation,readStandard,whenVisible};
})();
