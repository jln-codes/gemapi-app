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
  function disclosure(title, ...children) {
    return EntityFormView.disclosure(document,title,...children);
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
      expand.setAttribute("aria-label", expanded ? "Réduire la carte" : "Agrandir la carte");
    });
    expand.setAttribute("aria-label","Agrandir la carte");
    const icon = node("span",null,"⤢");
    icon.setAttribute("aria-hidden","true");
    expand.replaceChildren(icon);
    expand.setAttribute("aria-expanded", "false");
    block.append(surface, expand);
    whenVisible(surface, signal, () => {
      const preview = L.map(surface,{zoomControl:false, keyboard:false, dragging:false, scrollWheelZoom:false,
        touchZoom:false, doubleClickZoom:false, boxZoom:false, zoomAnimation:false, attributionControl:true});
      preview.attributionControl.setPrefix(false);
      LeafletLayerOrder.install(preview);
      const layer = BusinessEditing.previewLayer(
        {type:"Feature", id:data.id, geometry:data.geometry, properties:data.champs},data.famille).addTo(preview);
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
  // Même lecture compacte pour le panneau de Carte et l’hôte plein écran terrain.
  function readEntity({data, view, signal, read, readObservation, open, onBack, onModify, onAssociate,
    actions, photo, createBasemap, map, familyLabel, groupLabel, terrain, offline, fields}) {
    const key=data.famille, disorder=key==="desordres";
    const title=familyLabel(key);
    const {sheet,scroll,footer}=terrain
      ? EntityFormView.terrainReader(document,view.element.id,title,onBack,signal,onModify)
      : {sheet:view.element,scroll:view.general};
    const command=(label,action,role="secondary")=>EntityFormView.command(document,role,label,action);
    const facts=EntityFormView.reading(document,data,fields);
    const breadcrumb=node("nav","terrain-sheet__path heritage-path");
    breadcrumb.setAttribute("aria-label","Rattachement patrimonial");
    sheet.classList.add("consultation");
    scroll.replaceChildren();
    if (terrain) {
      const header=sheet.querySelector("header");
      header.append(header.querySelector(".terrain-sheet__connection"));
      const heading=node("div","read-heading");
      const states=node("div");
      EntityGraphics.heading(heading,breadcrumb,node("h1",null,data.libelle),states);
      EntityGraphics.badges(states,facts.alerts);
      scroll.append(view.messages,heading);
    } else {
      const subject=sheet.querySelector(".entity-form__title");
      const states=sheet.querySelector(".entity-form__subtitle");
      EntityGraphics.heading(subject.parentElement,breadcrumb,subject,states);
      EntityGraphics.badges(states,facts.alerts);
      sheet.querySelector(".entity-form__kind").textContent=title;
      if (onModify) view.context.append(command("Modifier",onModify,"primary"));
    }
    const columns=node("div"), main=node("div"), context=node("div");
    const slot=(family,label=EntityFormView.followupTitles[family])=>{
      const section=facts.section(family,disorder && family==="observations"?"Observations du désordre":label);
      if (!section.parentElement) context.append(section);
      return section;
    };
    const observations=node("div","terrain-sheet__last");
    const direct=()=>slot("observations",disorder?"Observations du désordre":"Observations directes");
    scroll.append(columns);
    EntityFormView.readLayout(columns,main,context,facts.blocks.get("technical"));
    if (data.geometry || data.spatialNotice || data.reperage_metrique?.length)
      EntityGeometryDraft.mountReadDetail(facts.section("geometry","Localisation"),data,()=>sheet.isConnected);
    if (terrain && data.geometry) {
      const spatial=facts.section("geometry","Localisation");
      spatial.insertBefore(overview(data,createBasemap,map,signal), spatial.querySelector("[data-spatial-read]"));
    }
    for (const name of terrain ? ["geometry","characteristics"] : ["characteristics","geometry"])
      if (facts.blocks.has(name)) main.append(facts.blocks.get(name));
    main.append(view.readGeometry,view.operations);
    context.append(view.related);
    if (onAssociate) (footer || view.context).append(command("Associer",onAssociate));
    EntityFormView.consultationActions(document,actions.filter(item=>{
      if (!terrain || !["observations","photos"].includes(item.family) ||
          !(disorder || key==="prestations" || key==="observations" || CartographicStyle.componentFamilies.has(key))) return true;
      const add=command("+ "+item.label,item.run,"primary");
      add.setAttribute("aria-label",item.family==="observations"?"Ajouter une observation":"Ajouter une photo");
      footer.append(add);
      return false;
    }),slot);
    if (data.photos?.length) album(slot("photos"),data.photos);
    else if (Array.isArray(data.photos) && !offline && !data.historique_partiel && actions.some(item=>item.family==="photos"))
      slot("photos").append(node("small","read-empty","Aucune photographie."));
    if (key==="photos") album(slot("photos"),[data]);
    if (footer?.childElementCount) sheet.append(footer);

    function album(parent,images,observationId) {
      if (!images.length) return;
      const frame=node("div","read-album"), strip=node("div","terrain-sheet__photos");
      const current=node("figure","read-photo");
      const buttons=images.map((item,index)=>photo(item,signal,index===0));

      const {nav,previous,next,update}=EntityGraphics.photoNavigation();
      let observer;
      signal.addEventListener("abort",()=>observer?.disconnect(),{once:true});
      function show(index) {
        observer?.disconnect();
        update(index,images.length);
        previous.onclick=()=>show(index-1);
        next.onclick=()=>show(index+1);
        const item=images[index], meta=item.champs || item;
        frame.dataset.activePhoto=item.id;
        // La miniature peut rester dans un volet fermé pendant la navigation.
        buttons[index].loadPreview();
        const full=command(item.libelle || "Voir la photographie",()=>buttons[index].click());
        full.classList.add("read-preview");
        full.setAttribute("aria-label","Voir la photographie");
        full.classList.add("entity-photo-preview");
        function sync() {
          const image=buttons[index].querySelector("img");
          if (image) full.replaceChildren(image.cloneNode(true));
          else full.textContent=buttons[index].textContent;
        }
        sync();
        observer=new MutationObserver(sync);
        observer.observe(buttons[index],{childList:true,subtree:true});

        const caption=EntityGraphics.photoCaption(node("figcaption"),{
          label:item.libelle,date:meta.date_photo,commentaire:meta.commentaire,owner:EntityGraphics.photoOwner(item)
        },{observationId});
        current.replaceChildren(full,caption);
        if (!meta.date_photo && item.date_fin_prestation)
          caption.append(node("small",null,"Fin de prestation · "+DisplayDate.format(item.date_fin_prestation)));
        if (key!=="photos") caption.append(command("Fiche photographique",()=>open("photos",item.id),"link"));
        if (item.desordre_id && key!=="desordres") caption.append(command(item.desordre || "Désordre",()=>open("desordres",item.desordre_id),"link"));
        if (item.observation_id && item.observation_id!==observationId && key!=="observations")
          caption.append(command(item.observation || "Observation",()=>open("observations",item.observation_id),"link"));
        if (item.prestation_id && key!=="prestations") caption.append(command(item.prestation || "Prestation",()=>open("prestations",item.prestation_id),"link"));
        buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(index===i)));
      }
      for (const [i,b] of buttons.entries()) {
        strip.append(b);
        b.addEventListener("click",event=>{
          if (b.getAttribute("aria-pressed")==="true") return;
          event.stopImmediatePropagation();
          show(i);
        },true);
      }
      if (buttons.length===1) strip.hidden=true;
      frame.append(current);
      if (buttons.length>4) {
        frame.append(nav,disclosure("Miniatures",strip));
      } else frame.append(strip);
      parent.append(frame);
      show(0);
    }
    function observation(item,single) {
      const identifier=item.id;
      const line=EntityGraphics.followupEntry("observations:"+identifier,EntityFormView.followupRecord(item.suivi));
      const entry=EntityGraphics.observation(identifier,line,single);
      entry.classList.add("terrain-sheet__visit");
      const link=button("Fiche de l’observation",()=>open("observations",identifier),"terrain-sheet__visit-link");
      entry.append(link);
      EntityFormView.appendReadItem(observations,entry);
      async function load() {
        if (!single && !entry.open) return;
        entry.removeEventListener("toggle",load);
        entry.setAttribute("aria-busy","true");
        try {
          const record=await readObservation(identifier,signal);
          if (signal.aborted) return;
          const fields=record.champs;
          if (fields.commentaire) entry.append(node("p",null,fields.commentaire));
          if (fields.suite_apporter) entry.append(node("p",null,"Suite à apporter · "+fields.suite_apporter));
          if (record.photos?.length) album(entry,record.photos,identifier);
        } catch {
          if (!signal.aborted) entry.append(node("p","terrain-sheet__quiet","Observation indisponible."));
        } finally {
          entry.setAttribute("aria-busy","false");
        }
      }
      if (single) void load();
      else entry.addEventListener("toggle",load);
    }
    const visits=[];
    const groups=new Map(), seen=new Set();
    function related(item) {
      const family=item.famille, roles=item.liens;
      if (roles.length===1 && roles.includes("Parent direct") && breadcrumb.childElementCount) return;
      if (family==="observations" && (roles.includes("Enfant direct") || roles.includes("Rattachement direct"))) {
        visits.push(item);
        return;
      }
      if (family==="photos" && data.photos?.some(entry=>entry.id===item.id)) return;
      const tracked=EntityFormView.followupTitles[family];
      const child=roles.includes("Enfant direct");
      const block=tracked ? slot(family) : child ? slot("enfants","Patrimoine rattaché") : slot("relations","Relations");
      const groupKey=block.dataset.section+":"+family;
      if (!groups.has(groupKey)) {
        const group=tracked?node("div","read-links"):EntityFormView.relationGroup(document,groupLabel(family));
        block.append(group);
        groups.set(groupKey,group);
      }
      const line=EntityFormView.readRelation(block,groups.get(groupKey),item,()=>open(family,item.id));
      line.classList.add("map-read-relation");
      if (family==="photos") album(line,[item]);
    }
    async function relations(offset) {
      const page=await read("/api/consultation/"+key+"/"+data.id+"/relations?chronologie=true&offset="+offset,signal);
      if (signal.aborted) return;
      if (!offset) for (const item of page.chemin || [])
        breadcrumb.append(button(item.libelle,()=>open(item.famille,item.id)));
      const previous=visits.length;
      for (const item of page.items) {
        const identity=item.famille+":"+item.id;
        if (seen.has(identity)) continue;
        seen.add(identity);
        related(item);
      }
      if (page.suite==null && !offline && !data.historique_partiel) {
        for (const family of ["desordres","prestations"]) {
          const block=facts.blocks.get(family);
          if (block && !block.querySelector(".read-links"))
            block.append(node("small","read-empty","Aucun lien direct"));
        }
      }
      if (visits.length || disorder || actions.some(item=>item.family==="observations")) {
        if (!observations.parentElement) direct().append(observations);
        const single=visits.length===1 && page.suite==null;
        for (const item of visits.slice(previous)) observation(item,single);
        if (visits.length) {
          const heading=direct().querySelector("h2");
          const counter=heading.querySelector(".read-count") || node("span","read-count");
          counter.textContent=String(visits.length);
          heading.append(counter);
        }
      }
      if (page.suite!=null) {
        const more=command("Autres objets liés",async()=>{
          more.disabled=true;
          try { await relations(page.suite); more.remove(); }
          catch { more.disabled=false; more.textContent="Réessayer le chargement"; }
        });
        context.append(more);
      } else if (!visits.length && !observations.childElementCount) {
        observations.append(node("p","terrain-sheet__quiet",data.historique_partiel?"Aucune observation disponible dans ce dossier.":"Sans observation"));
      }
    }
    async function pictures(family) {
      const target=facts.blocks.get(family);
      const list=family==="observations"?observations:target.querySelector(".read-links");
      const container=node("div","followup-gallery");
      const add=images=>{
        if (!images.length) return;
        if (!container.parentElement) {
          target.append(container);
          if (list?.childElementCount) EntityGraphics.followupModes(target.firstElementChild,list,container);
        }
        album(container,images);
      };
      if (offline || data.historique_partiel) {
        // Les dossiers terrain ne garantissent que les observations effectivement embarquées.
        if (family==="observations") add(visits.flatMap(({id,suivi,photos})=>(photos||[]).map(photo=>({
          ...photo,observation_id:id,observation:suivi.designation,date_observation:suivi.date_observation,
          ...(disorder ? {desordre_id:data.id,desordre:data.champs.designation} : {})
        }))));
        return;
      }
      async function fetchPage(offset) {
        const category=disorder && family==="observations" ? "" : "&galerie="+family;
        const result=await read("/api/base/suivi/"+key+"/"+data.id+"?photographies=true"+category+"&offset="+offset,signal);
        if (signal.aborted || !result.items.length) return;
        add(result.items.map(row=>({...row,libelle:row.designation,media:undefined})));
        const next=offset+result.items.length;
        if (next<result.total) {
          const more=command("Photographies suivantes",async()=>{
            more.disabled=true;
            try { await fetchPage(next); more.remove(); }
            catch { more.disabled=false; more.textContent="Réessayer le chargement"; }
          });
          container.append(more);
        }
      }
      await fetchPage(0);
    }
    async function start() {
      if (offline || data.historique_partiel) context.prepend(node("small",null,"Suivi limité au dossier terrain."));
      try { await relations(0); }
      catch { if (!signal.aborted) scroll.append(node("p","terrain-sheet__quiet","Relations indisponibles.")); }
      if (!signal.aborted) {
        const families=HeritagePanel.isPatrimony(key) && key!=="troncons_virtuels" ? ["desordres","prestations"] : [];
        if (visits.length>1) families.push("observations");
        for (const family of families) {
          if (!facts.blocks.has(family)) continue;
          try { await pictures(family); }
          catch { if (!signal.aborted) slot(family).append(node("small",null,"Photographies indisponibles.")); }
        }
      }
    }
    return {element:sheet,start};
  }

  function hideLockedValidation(view) {
    for (const name of ["valid","valide"]) {
      if (view.controls.get(name)?.disabled || view.controls.get(name)?.readOnly)
        view.fieldGroups.get(name).hidden = true;
    }
  }

  function editObservation(view, {title, contextLabel, linked, localNotice, gallery, signal}) {
    EntityFormView.mountTerrainEditor(view,title,signal);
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
    EntityFormView.mountTerrainEditor(view,title,signal);
    if (gallery) {
      const photos = disclosure("Photographies");
      gallery.mountInto(photos);
      view.media.append(photos);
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
    view.composition.prepend(associations);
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

  window.PwaFollowup = {readEntity,editEntity,editObservation,whenVisible};
})();
