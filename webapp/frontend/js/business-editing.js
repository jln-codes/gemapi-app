/* Contrats d’édition communs à Base et Carte. Les plans et les mesures viennent de PostgreSQL. */
(() => {
  "use strict";
  const family = key => EntityFormView.familyLabel(key);
  const own = "PROPRE", parent = "PARENT", associated = "ASSOCIATIONS";
  const modeLabels = {[own]:"Prestation", [parent]:"Patrimoine de rattachement", [associated]:"Objets associés"};
  const targets = api => api.capabilities.get("prestations")?.cibles || [];
  const segments = "troncons_virtuels";
  const node = (tag, text) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    return element;
  };
  function field(host, caption, input) {
    const label = node("label",caption);
    label.append(input);
    host.append(label);
    return input;
  }
  function select(host, caption, choices) {
    const input = field(host,caption,node("select"));
    for (const [value,text] of choices) input.add(new Option(text,value));
    return input;
  }
  function check(host, caption, checked) {
    const box = field(host,caption,node("input"));
    box.type = "checkbox";
    box.checked = checked;
    return box;
  }
  function section(host, title) {
    const group = node("section");
    group.className = "business-controls";
    if (title) group.append(node("strong",title));
    host.append(group);
    return group;
  }
  function modal(title) {
    const dialog = node("dialog");
    dialog.className = "app-modal-dialog business-dialog";
    dialog.setAttribute("aria-label",title);
    const group = section(dialog,title);
    const status = node("div");
    status.setAttribute("role","status");
    const actions = node("footer");
    const close = () => dialog.close();
    actions.append(GemapiEditing.button("Annuler",close));
    dialog.append(status,actions);
    dialog.onclose = () => {
      removeEventListener("gemapi:session",close);
      dialog.remove();
    };
    addEventListener("gemapi:session",close);
    document.body.append(dialog);
    dialog.showModal();
    return {dialog,group,status,actions};
  }
  const problem = message => Object.assign(new Error(message), {status:422});
  function count(n, label, plural = label+"s") {
    return n+" "+(n>1 ? plural : label);
  }
  function measures(m) {
    return [["nombre_points","points"],["longueur_m","m"],["surface_m2","m²"]]
      .filter(([k]) => m?.[k] != null)
      .map(([k,u]) => k === "longueur_m" ? EntityFormView.readMeasure(k,m[k]) : Number(m[k]).toLocaleString("fr-FR")+" "+(u==="points" && m[k]===1?"point":u)).join(" · ");
  }
  function intervals(host, rows) {
    for (const row of rows) host.append(node("div",(row.designation ? row.designation+" · " : "")+
      [row.debut_m,row.fin_m].map(x => EntityFormView.readMeasure("debut_m",x)).join(" – ")+" · "+
      EntityFormView.readMeasure("longueur_m",row.longueur_m ?? row.fin_m-row.debut_m)));
  }
  // Une fiche localisable (par exemple une photo) n'est pas forcément
  // une couche de la charte. Représenter alors sa géométrie sans symbole métier.
  function previewLayer(feature, key = feature.properties?.famille) {
    if (key && CartographicStyle.charter.families.some(family => family.id === key))
      return MapLayerControls.businessLayer(L,key,feature,{interactive:false,labels:false});
    return L.geoJSON(feature,{interactive:false,pointToLayer:(_,p)=>L.circleMarker(p,{radius:5,color:"#ad4000",interactive:false}),
      style:f=>({color:/Polygon/.test(f.geometry.type)?"#478b77":"#173e88",weight:3})});
  }
  function previewShape(host, shape, {basemap = false, isCurrent = () => true} = {}) {
    if (!shape) return;
    const canvas = node("div");
    canvas.className = "business-preview";
    if (basemap) canvas.classList.add("base-detail__map-preview");
    canvas.setAttribute("aria-label", "Aperçu de la géométrie");
    host.append(canvas);
    const map = L.map(canvas,{attributionControl:basemap,zoomControl:false,dragging:false,
      scrollWheelZoom:false,keyboard:false,doubleClickZoom:false,maxZoom:18});
    if (basemap) map.attributionControl.setPrefix("Leaflet");
    LeafletLayerOrder.install(map);
    const features = shape.type === "FeatureCollection" ? shape.features : [shape];
    const layer = L.featureGroup(features.map(feature => previewLayer(feature))).addTo(map);
    let disposed = false;
    const fit = () => {
      if (!disposed && canvas.isConnected && canvas.clientWidth && layer.getBounds().isValid())
        map.invalidateSize().fitBounds(layer.getBounds(),{padding:[10,10],animate:false});
    };
    requestAnimationFrame(fit);
    const resize = basemap ? new ResizeObserver(fit) : null;
    resize?.observe(canvas);
    if (basemap) {
      const unavailable = () => {
        if (!disposed && isCurrent()) canvas.setAttribute("aria-label","Aperçu de la géométrie — fond indisponible");
      };
      window.BasemapSelector.previewSource(window).then(url=>window.Basemap.loadStrict(url)).then(tile => {
        if (!disposed && isCurrent()) L.tileLayer(tile.url,tile.options).on("tileerror",unavailable).addTo(map);
      }).catch(unavailable);
    }
    return () => { disposed = true; resize?.disconnect(); map.remove(); };
  }
  function capture(host, state, title) {
    const shape = state.geometry_effective ?? state.champs.geom;
    host.append(node("div",[title,modeLabels[state.mode_geometrique],state.origine_mesures,measures(state.mesures)].filter(Boolean).join(" · ")));
    return previewShape(host,shape);
  }
  async function planned(api,key,state,champs,extras,title) {
    if (api.local || state?.revision.startsWith("local:")) throw problem("Cette opération nécessite une fiche synchronisée et une connexion.");
    const json = {champs,...extras};
    const headers = state ? {"If-Match":'"'+state.revision+'"'} : {};
    const path = api.capabilities.get(key).path;
    const owner = api.owner();
    const result = await api.send("/api/edition/"+key+"/previsualisation"+(state?"?id="+state.id:""),
      {method:"POST",headers,json}).catch(e => { if (!e.status) throw problem("Prévisualisation indisponible."); throw e; });
    const {dialog,group,actions} = modal(title);
    let release;
    if (key === "prestations") {
      if (state) group.append(node("div",[modeLabels[state.mode_geometrique],state.origine_mesures,measures(state.mesures)].filter(Boolean).join(" · ")));
      release = capture(group,result,"Après confirmation");
      const links = result.associations.liens;
      group.append(node("div",count(links.length,"lien")+" · "+
        count(links.filter(l=>l.contribue_emprise).length,"contribution")));
    } else if (result.associations) {
      const outside = result.associations.filter(l=>l.hors_branche);
      group.append(node("div","Liens conservés hors branche · "+outside.length));
      for (const link of outside) group.append(node("small",link.designation+" · "+
        (link.contribue_emprise?"Contributeur":"Informatif")));
    } else {
      release = capture(group,result.digue || result,"Tracé");
      intervals(group,(result.digue || result).decoupage.troncons);
    }
    const accepted = await new Promise(resolve => {
      actions.append(api.button("Confirmer",()=>dialog.close("ok")));
      dialog.addEventListener("close",()=>resolve(dialog.returnValue === "ok"),{once:true});
    });
    release?.();
    if (!accepted || owner!==api.owner()) throw problem("Confirmation annulée.");
    return api.sendWithReceipt(path+(state?"/"+state.id:""),{
      method:state?"PUT":"POST",headers:{...headers,"If-Plan":result.plan},json,
    });
  }

  function hierarchy(api,key,controls,host,report,held) {
    const type = controls.get(key === "prestations" ? "type_prestation_id":"type_desordre_id");
    if (!type || (api.local && key === "prestations")) return;
    const category = key === "prestations" ? select(host,"Catégorie de prestation",[["","Toutes"]])
      : controls.get("categorie_desordre_id");
    if (!category) return;
    const refresh = () => {
      type.dataset.categorie = category.value;
      type.dispatchEvent(new Event("options-refresh"));
    };
    let edited = false;
    category.addEventListener("change",()=>{
      edited = true;
      if (![...type.options].some(option => option.value === "")) type.add(new Option("—", ""),0);
      type.value = "";
      refresh();
    });
    refresh();
    if (key === "prestations") {
      api.send("/api/edition/prestations/categories").then(rows => {
        for (const r of rows) category.add(new Option(r.libelle,r.id));
        if (!edited && held?.category) { category.value = held.category; refresh(); }
      }).catch(e=>report(e.message));
      return category;
    }
  }

  function associations(api,host,spec,state,controls,fixed,previous,changed,geometry) {
    const existing = previous?.existing || spec.objets || [];
    const selected = new Map((previous?.links || existing).map(link=>[link.famille+link.objet,{...link}]));
    const mode = select(host,"Origine de l’emprise",[own,parent,associated].map(s=>[s,modeLabels[s]]));
    mode.value = previous?.mode || state?.mode_geometrique || (geometry ? own : parent);
    const geometryNotice = node("p");
    geometryNotice.className = "entity-form__help";
    const historical = node("div");
    host.append(geometryNotice,historical);
    const recorded = state ? [modeLabels[state.mode_geometrique],state.origine_mesures,measures(state.mesures)].filter(Boolean).join(" · ") : "";
    const main = () => {
      const field = spec.champs.find(f=>f.parent_unique && (controls.get(f.name)?.value || fixed[f.name]));
      return [field?.name,field && (controls.get(field.name)?.value || fixed[field.name])];
    };
    const drawers = [];
    function render() {
      geometryNotice.textContent = EntityFormView.readMode("mode_geometrique",mode.value) + ".";
      if (geometry) geometry.hidden = mode.value !== own;
      if (!geometry && mode.value===own && state?.mode_geometrique!==own)
        historical.textContent = "Pour dessiner une emprise propre, ouvrez la prestation dans Carte.";
      else historical.replaceChildren(node("small",recorded));
      drawers.forEach(draw=>draw());
    }
    mode.onchange = () => { changed(); render(); };
    function group(disorders) {
      const title = disorders ? "Désordres":"Composants patrimoniaux";
      const chosen = section(host,title);
      const list = node("div"), details = node("details");
      details.append(node("summary","Ajouter · "+title));
      chosen.append(list,details);
      const kind = disorders ? null : select(details,"Famille",targets(api).filter(f=>f!=="desordres").map(f=>[f,family(f)]));
      const search = field(details,"Recherche",node("input"));
      search.type = "search";
      const dates = check(details,"Filtrer par date de début",disorders);
      const range = node("div");
      details.append(range);
      const bounds = ["debut","fin"].map((key,i)=>{
        const date = field(range,i?"Au":"Du",node("input"));
        date.type = "date";
        const source = controls.get("date_"+key);
        let manual = false;
        const update = () => {
          if (!manual && disorders) date.valueAsNumber = source.valueAsNumber + (i?7:-7)*86400000;
        };
        date.oninput = () => { manual = true; };
        source.addEventListener("change",update);
        update();
        return date;
      });
      const unknown = check(range,"Inclure les objets non datés",false);
      const results = node("div");
      details.append(results);
      let offset = 0, version = 0, timer;
      function draw() {
        list.replaceChildren();
        const [principal,id] = main();
        for (const [ref,item] of selected) {
          if ((item.famille==="desordres")!==disorders) continue;
          const outside = !disorders && item.rattachement?.[principal] !== id;
          const row = section(list,item.designation || family(item.famille));
          row.append(node("small",[family(item.famille),item.parent,outside?"Hors branche":""].filter(Boolean).join(" · ")));
          const role = select(row,"Rôle",[["info","Informatif"],["part","Contributeur"]]);
          role.value = item.contribue_emprise?"part":"info";
          role.onchange = () => { item.contribue_emprise = role.value==="part"; changed(); };
          row.append(api.button("Retirer",()=>{selected.delete(ref); changed(); draw(); void load();}));
        }
      }
      drawers.push(draw);
      async function load(start=offset) {
        const token = ++version;
        range.hidden = !dates.checked;
        if (!details.open) return;
        offset = start;
        results.replaceChildren();
        const f = kind?.value || "desordres";
        const params = new URLSearchParams({q:search.value,offset});
        if (!disorders) {
          const [principal,id] = main();
          if (!id) { results.textContent = "Choisissez le rattachement de la prestation."; return; }
          params.set("principal",principal);
          params.set("id",id);
        }
        if (dates.checked) {
          if (bounds[0].value) params.set("debut",bounds[0].value);
          if (bounds[1].value) params.set("fin",bounds[1].value);
          params.set("sans_date",unknown.checked);
        }
        try {
          const page = await (spec.terrain && api.terrainCandidates ? api.terrainCandidates : api.send)("/api/edition/prestations/candidats/"+f+"?"+params);
          if (token!==version) return;
          if (!page.items.length) results.textContent = "Aucun candidat.";
          for (const row of page.items) {
            const ref = f+row.objet;
            const button = api.button([row.designation || family(f),row.parent,row.date_debut].filter(Boolean).join(" · "),()=>{
              const prior = existing.find(link=>link.famille+link.objet===ref);
              selected.set(ref,{...prior || {...row,id:null,contribue_emprise:mode.value===associated}});
              button.disabled = true;
              changed(); draw();
            });
            button.disabled = selected.has(ref);
            results.append(button);
          }
          if (offset) results.append(api.button("Précédents",()=>load(offset-50)));
          if (page.suite != null) results.append(api.button("Suivants",()=>load(page.suite)));
        } catch(e) { if (token===version) results.textContent = e.message; }
      }
      details.ontoggle = () => load(0);
      details.onchange = event => { if (event.target !== search) void load(0); };
      search.oninput = () => {
        ++version;
        results.replaceChildren();
        clearTimeout(timer);
        timer=setTimeout(()=>load(0),200);
      };
      for (const f of spec.champs.filter(f=>f.parent_unique || ["date_debut","date_fin"].includes(f.name)))
        controls.get(f.name)?.addEventListener("change",()=>{draw();void load(0);});
    }
    group(false);
    group(true);
    render();
    function delta() {
      const roles = {}, retraits = [], ajouts = [];
      for (const item of existing) {
        const current = selected.get(item.famille+item.objet);
        if (!current) retraits.push(item.id);
        else if (current.contribue_emprise !== item.contribue_emprise) roles[item.id] = current.contribue_emprise;
      }
      for (const {id,famille,objet,contribue_emprise} of selected.values())
        if (!id) ajouts.push({famille,objet,contribue_emprise});
      const preuves = (api.local || spec.terrain) ? Object.assign({}, ...[...selected.values()].map(link=>link.preuves || {})) : undefined;
      return {origine:mode.value,revision:state?.associations?.revision,ajouts,retraits,roles,...(preuves && {preuves})};
    }
    function dirty() {
      const d = delta();
      return mode.value !== (state?.mode_geometrique || own) || !!(d.ajouts.length || d.retraits.length || Object.keys(d.roles).length);
    }
    let committed = false;
    return {delta,dirty:()=>!committed && dirty(),mode,acknowledge:()=>{committed=true; host.inert=true;},
      snapshot:()=>({existing,links:[...selected.values()],mode:mode.value})};
  }

  const contextFor = api => api.saisie || "bureau";
  function children(api, parent) {
    const result = [];
    for (const [family, rights] of api.capabilities) {
      if (!rights.creation || (family === "photos" && !api.allowedPhoto(rights,parent,"INSERT"))) continue;
      for (const [field, target] of Object.entries(rights.rattachements || {}))
        if (target === parent) result.push({family,field});
    }
    return result;
  }
  async function firstObservationSpec(api,key,id) {
    if (id) return null;
    const child = children(api,key).find(item => item.family === "observations");
    return child ? {child,spec:await api.loadForm("observations")} : null;
  }
  function firstObservation({api, view, key, held, changed, live, creationId, geometryFactory, observationSpec}) {
    if (!observationSpec || !live()) return null;
    const {child,spec} = observationSpec;
    const block = section(view.fieldset,"Première observation");
    block.classList.add("first-observation");
    const box = check(block,"Ajouter une première observation",Boolean(held?.firstObservation));
    const content = node("div");
    content.className = "first-observation__fields";
    content.hidden = !box.checked;
    block.append(content);
    let form, gallery, geometry, binding, initial, identifier, inputs;
    const context = held?.business?.context || contextFor(api);
    function open(draft) {
      identifier = draft?.id || crypto.randomUUID();
      const fixed = {[child.field]:creationId};
      inputs = EntityFormView.contextualFields(spec.champs.filter(f=>!f.types),fixed);
      const {fields} = EntityFormView.editingFields(api,inputs,"observations");
      const geom = spec.champs.find(f=>f.types);
      const descriptor = {family:"observations",fields};
      if (geometryFactory && key !== "desordres" && geom) descriptor.geometry = {
        types:[...new Set(geom.types.map(t=>t.replace("Multi","")))],
        editable:true,required:false,controls:"draft",coordinates:true,vertexCoordinates:true,
      };
      form = EntityFormView.create({descriptor,id:"first-observation",submitAction:false});
      form.sync({mode:"create"});
      content.append(form.fieldset,form.extensions);
      // The child contributes fields to the single outer form, with distinct names.
      for (const input of form.controls.values()) if (input.name) input.name = "first_" + input.name;
      if (form.geometry?.type) form.geometry.type.name = "first_geometry_type";
      initial = EntityFormView.bindEditingFields(api,inputs,"observations",null,draft,form,live,
        msg=>view.setStatus(msg,true));
      if (draft) for (const [name,value,label] of draft.values) {
        const input = form.controls.get(name);
        if (!input) continue;
        if (input.tagName === "SELECT" && value && ![...input.options].some(o=>o.value===value))
          input.add(new Option(label || value,value));
        input.value = value;
      }
      binding = bind({api,key:"observations",spec,state:null,controls:form.controls,host:form.extensions,
        fixed,held:draft,changed,report:msg=>view.setStatus(msg,true),embedded:true,contexte:context});
      if (draft) for (const [name,value] of draft.values) if (form.controls.has(name)) form.controls.get(name).value = value;
      gallery = PhotoCollection.create(api,form.extensions,"observations",null,
        draft && {...draft,uploads:held?.uploads},changed);
      if (descriptor.geometry) {
        geometry = geometryFactory(form,geom,spec.srid,()=>box.checked);
        if (draft?.drawing) geometry.restore(draft.drawing);
      } else {
        const note = node("p","Localisation héritée du parent.");
        note.className = "entity-form__help";
        content.prepend(note);
      }
    }
    if (box.checked) open(held.firstObservation);
    box.onchange = () => {
      if (!box.checked && form && !confirm("Abandonner la première observation et ses photographies ?")) {
        box.checked = true;
        return;
      }
      if (box.checked) open();
      else {
        geometry?.dispose();
        content.replaceChildren();
        form = gallery = geometry = binding = null;
      }
      content.hidden = !box.checked;
      changed();
    };
    return {
      get enabled() { return box.checked; },
      snapshot(uploads) {
        if (!box.checked || !form) return null;
        return {id:identifier, business:binding.snapshot(),gallery:gallery?.snapshot(uploads),
          values:[...form.controls].filter(([name])=>inputs.some(f=>f.name===name))
            .map(([name,input])=>[name,input.value,input.selectedOptions?.[0]?.textContent]),
          drawing:geometry?.capture()};
      },
      prepare() {
        if (!box.checked) return null;
        if (form.geometry?.coordinateEntry?.hasDraft?.()) throw problem("Confirmez les coordonnées de l’observation.");
        const champs = api.changedFields(inputs,form.controls,initial,true);
        if (geometry) Object.assign(champs,geometry.changes(false));
        const extra = {};
        binding.prepare(champs,extra);
        const photos = gallery?.changes(identifier,context) || [];
        return {observation:{creation_id:identifier,champs},photos,gallery};
      },
      finalize:(receipt,live,contexte) => gallery?.finalize(receipt,live,contexte),
      repair:(host,error) => gallery?.repair(host,error),
      busy(value) { content.inert = value; box.disabled = value; gallery?.busy(value); },
      dispose() { geometry?.dispose(); },
    };
  }
  function bind({api,key,spec,state,controls,host,fixed={},held,changed,report,geometry,embedded=false,contexte}) {
    const saved = held?.business;
    const group = section(host);
    host.prepend(group);
    if (!api.local && !embedded) recovery(group,api,key);
    const context = saved?.context || contexte || contextFor(api);
    const valid = controls.get("valid");
    if (valid && !state && !held) valid.value = "true";
    if (valid && context === "terrain") {
      valid.disabled = true;
      if (!state) valid.value = "false";
    }
    if (valid && state?.reference_fichier) (controls.get("original") || host.querySelector("[name=original]"))?.addEventListener("change", event => {
      if (event.target.files.length && context === "bureau") valid.value = "false";
    });
    (host.closest("form") || host).classList.toggle("field-collection",context === "terrain");
    host.closest(".entity-form")?.classList.toggle("field-collection",context === "terrain");
    for (const f of spec.champs) if (f.automatique && controls.has(f.name))
      controls.get(f.name).placeholder = "Automatique si vide";
    if (key === "observations" && Object.keys(fixed).length && !fixed.desordre_id) {
      const urgency = controls.get("urgence_id");
      if (urgency) {
        urgency.value = "RefUrgence:99";
        urgency.closest(".entity-form__field").hidden = true;
      }
    }
    const category = hierarchy(api,key,controls,group,report,saved);
    const composition = key==="prestations" &&
      (!state || state.associations && (api.local || spec.terrain || !state.revision.startsWith("local:")))
      ? associations(api,group,spec,state,controls,fixed,saved,changed,geometry) : null;
    const associatedOffline = key==="prestations" && !composition &&
      (state?.associations?.liens.length || state?.mode_geometrique===associated);
    let localParent;
    if (key==="prestations" && !composition) {
      if (associatedOffline && geometry) geometry.hidden = true;
      if (!associatedOffline) localParent = check(group,"Hériter du patrimoine de rattachement",saved?.localParent || false);
      group.append(node("small","La modification des associations nécessite une connexion et une fiche synchronisée."));
    }
    if (key===segments && state) group.append(node("small","Fin calculée · "+EntityFormView.readMeasure("fin_m",state.champs.fin_m)));
    function prepare(changes,extras) {
      extras.contexte = context;
      if (context==="terrain") delete changes.valid;
      if (category?.value) extras.categorie_prestation = category.value;
      if (associatedOffline && (changes.geom || spec.champs.some(f=>f.parent_unique && Object.hasOwn(changes,f.name))))
        throw problem("Le changement de rattachement ou d’emprise d’une prestation associée nécessite une connexion.");
      if (localParent?.checked) {
        if (changes.geom) throw problem("Choisissez le dessin propre ou le rattachement.");
        extras.heriter_parent = true;
        const support = spec.champs.find(f => f.parent_unique && (controls.get(f.name)?.value || fixed[f.name]));
        if (!support) throw problem("Choisissez le rattachement préparé.");
        changes[support.name] = fixed[support.name] || controls.get(support.name).value;
      }
      if (!composition || group.inert) return;
      const delta = composition.delta();
      if (delta.origine===parent && composition.snapshot().links.some(link=>link.contribue_emprise))
        throw problem("En mode Patrimoine de rattachement, rendez les liens contributeurs informatifs avant de confirmer.");
      const differentParent = spec.champs.some(f=>f.parent_unique && Object.hasOwn(changes,f.name));
      if (delta.origine!==own) delete changes.geom;
      const changed = Object.keys(changes).length > 0;
      if (composition.dirty() || (state && changed && differentParent)) {
        if (state && differentParent && state.associations.liens.some(link=>
          link.famille!=="desordres" && !delta.retraits.includes(link.id)))
          throw problem("Le nouveau patrimoine impose de retirer explicitement les liens de composants existants ou de rétablir le rattachement initial.");
        extras.composition = delta;
      }
    }
    return {
      controls:group, associationMode:composition?.mode,
      committed:()=>composition?.acknowledge(),
      calculated:()=>associatedOffline || localParent?.checked || (composition && composition.mode.value!==own),
      ownGeometry:()=>{ if (composition) { composition.mode.value = own; composition.mode.onchange(); } },
      dirty:()=>localParent?.checked || composition?.dirty(),
      snapshot:()=>({context,category:category?.value,localParent:localParent?.checked,...composition?.snapshot()}),
      prepare,
      save:(record,changes,extras,draftId) => {
        if (!api.local && !spec.terrain && (extras.composition || extras.revalider_decoupage || key===segments))
          return planned(api,key,record,changes,extras,extras.composition?"Emprise de la prestation":"Découpage proposé");
        return api.mutation(key,record,changes,extras,draftId);
      },
    };
  }

  async function reclassify(api,key,id,done) {
    const {dialog,group,actions,status} = modal("Reclasser au bureau");
    const path = "/api/edition/"+key+"/"+id+"/reclassement";
    const submit = node("button","Prévisualiser");
    actions.append(submit);
    submit.disabled = true;
    const error = e => { status.textContent = e.message; };
    try {
      const plan = await api.send(path);
      if (!dialog.open) return;
      const {dependances:d,objet,destinations} = plan;
      group.append(node("div",family(key)+" · "+objet.champs.designation));
      const target = select(group,"Famille cible",[["","Choisir une famille"],
        ...Object.keys(destinations).map(f=>[f,family(f)])]);
      const fields = node("div");
      group.append(fields);
      let token = 0;
      target.onchange = async () => {
        const seq = ++token;
        fields.replaceChildren();
        status.textContent = "";
        submit.disabled = true;
        const destination = target.value;
        const dest = destinations[destination];
        if (!dest) return;
        try {
          if (!dest.forme_compatible || !dest.parent_compatible)
            throw problem(!dest.forme_compatible?"Géométrie incompatible avec cette famille.":"Rattachement incompatible.");
          if (d.urgences) throw problem("Reclassement impossible. Une ou plusieurs observations comportent un niveau d’urgence défini, réservé aux désordres. Si cette urgence est erronée, corrigez-la en Indéfini avant de reclasser.");
          if (plan.collisions.length) throw problem("Cette identité existe déjà dans une autre famille.");
          const spec = await api.loadForm(destination);
          const parentField = spec.champs.find(f=>plan.parent[f.name]);
          const options = "/api/edition/"+destination+"/options/";
          const current = await api.send(options+parentField.name+"?id="+plan.parent[parentField.name]);
          const live = () => seq===token && dialog.open;
          if (!live()) return;
          fields.append(node("p","Rattachement imposé · "+parentField.label+" · "+current.items[0].label));
          const controls = [];
          for (const name of dest.qualification) {
            const f = spec.champs.find(i=>i.name===name);
            const desc = api.descriptor(f,null);
            const caption = name === "date_debut" ? "Début du suivi patrimonial" : f.label;
            const input = desc.kind==="select" ? select(fields,caption,[["","Choisir"],...desc.options.filter(([v])=>v)])
              : field(fields,caption,node("input"));
            if (desc.kind === "date") {
              input.type = "date";
              input.value = api.localCivilDate();
            }
            input.required = f.required;
            if (f.reference) GemapiEditing.attachOptions(input,options+name,live,
              m=>{status.textContent=m;},api.send,{compact:true,label:f.label});
            controls.push([f,input]);
          }
          const details = Object.entries(dest.specifiques);
          const sourceFields = details.length ? (await api.loadForm(key)).champs : [];
          const texts = await Promise.all(details.map(async ([name,value])=>{
            const caption = key === "desordres" && name === "date_debut" ? "Début du désordre" :
              key === "desordres" && name === "date_fin" ? "Fin du désordre" :
              sourceFields.find(f=>f.name===name)?.label || name.replace(/_id$/, "").replaceAll("_"," ");
            if (!name.endsWith("_id")) return caption+" · "+value;
            const source = await api.send("/api/edition/"+key+"/options/"+name+"?id="+encodeURIComponent(value));
            return caption+" · "+(source.items[0]?.label || value);
          }));
          if (!live()) return;
          const consent = details.length && check(fields,"Conserver dans le commentaire · "+
            texts.join(", "),false);
          const dependencies = [[d.observations,"observation"], [d.photos,"photo"], [d.desordres,"désordre"],
            [d.principales?.length,"prestation principale","prestations principales"], [plan.associations.length,"lien"]]
            .filter(([n])=>n).map(row=>count(...row));
          fields.append(node("p","Identité, géométrie, création, désignation, commentaire et captures conservés. Fiche à revalider."),
            node("div",dependencies.join(" · ") || "Aucune dépendance."));
          submit.disabled = false;
          submit.onclick = async () => {
            if (controls.some(([,input])=>!input.reportValidity())) return;
            const qualification = Object.fromEntries(controls.map(([f,input])=>[f.name,api.value(f,input)]));
            const json = {destination,qualification,conserver_details:Boolean(consent?.checked)};
            const lock = value => {
              submit.disabled = target.disabled = value;
              fields.inert = value;
            };
            lock(true);
            try {
              const preview = await api.send(path+"?action=previsualiser",{method:"POST",json});
              if (!live()) return;
              if (preview.avant.dependances.revision!==d.revision)
                throw Object.assign(new Error("Les dépendances ont changé. Rouvrez la fiche."),{status:409});
              status.textContent = "Confirmer le reclassement vers "+family(destination)+" ?";
              submit.textContent = "Confirmer le reclassement";
              submit.disabled = false;
              submit.onclick = async () => {
                submit.disabled = true;
                try {
                  const result = await api.sendWithReceipt(path+"?action=confirmer",
                    {method:"POST",json,headers:{"If-Plan":preview.plan}});
                  dialog.close();
                  done(result.famille,result.objet.id);
                } catch(e) { error(e); }
              };
            } catch(e) { error(e); if (e.status!==409) lock(false); }
          };
        } catch(e) { if (seq===token) error(e); }
      };
    } catch(e) { error(e); }
  }
  async function divide(api,id,done) {
    const {dialog,group,actions,status} = modal("Découpage de la digue");
    try {
      const {objet:axis} = await api.loadForm("digues",id);
      if (!dialog.open) return;
      const release = capture(group,axis,axis.champs.designation);
      dialog.addEventListener("close",()=>release?.());
      const rows = axis.decoupage.troncons;
      intervals(group,rows);
      const rights = api.capabilities.get(segments);
      const options = rows.map(r=>[r.id,r.designation]);
      if (rights.creation) options.unshift(["",rows.length?"Ajouter une séparation":"Créer le découpage"]);
      const selected = select(group,"Tronçon",options);
      const start = field(group,"Début (m)",node("input"));
      start.type = "number"; start.required = true; start.min = "0"; start.step = "any";
      const label = field(group,"Désignation",node("input"));
      label.placeholder = "Facultative";
      const versions = {revision_trace:axis.revision,revision_troncons:axis.decoupage.revision};
      const save = api.button("Prévisualiser",()=>run(false));
      const remove = api.button("Supprimer",()=>run(true));
      if (rows.length > 1 && rights.suppression)
        actions.append(api.button("Retirer le découpage",()=>run(true,true)));
      actions.append(remove,save);
      selected.onchange = () => {
        const row = rows.find(r=>r.id===selected.value);
        remove.hidden = !row || !rights.suppression;
        remove.textContent = rows.length===1?"Retirer le découpage":"Supprimer ce tronçon";
        save.hidden = row ? !rights.edition : !rights.creation;
        start.value = row?.debut_m ?? (rows.length?"":0);
        start.readOnly = !rows.length || row===rows[0];
        label.value = row?.designation || "";
      };
      selected.onchange();
      async function run(deleting, entire=false) {
        if (!deleting && (!start.reportValidity() || !label.reportValidity())) return;
        if (deleting && !confirm(entire || rows.length===1 ? "Retirer les "+rows.length+" tronçon(s) de cette digue ?" :
          "Supprimer « "+selected.selectedOptions[0].textContent+" » et conserver le découpage continu ?")) return;
        group.inert = actions.inert = true;
        dialog.oncancel = e=>e.preventDefault();
        try {
          const segment = entire ? rows[0].id : selected.value;
          const state = segment ? (await api.loadForm(segments,segment)).objet : null;
          if (deleting) {
            await api.sendWithReceipt("/api/edition/"+segments+"/"+state.id+(entire?"?portee=decoupage":""),{method:"DELETE",headers:{
              "If-Match":'"'+state.revision+'"',"If-Trace":axis.revision,"If-Troncons":axis.decoupage.revision,
            }});
          } else {
            const fields = {designation:label.value,debut_m:start.value};
            const extra = {...versions,contexte:contextFor(api)};
            if (!state) {
              if (!label.value) delete fields.designation;
              fields.digue_id = id;
              extra.creation_id = crypto.randomUUID();
            }
            await planned(api,segments,state,fields,extra,"Découpage proposé");
          }
          dialog.close();
          done("digues",id);
        } catch(e) {
          status.textContent = e.message;
          group.inert = e.status!==422;
          for (const command of actions.querySelectorAll("button:not(:first-child)")) command.disabled = group.inert;
          actions.inert = false;
          dialog.oncancel = null;
        }
      }
    } catch(e) { status.textContent = e.message; }
  }

  function recovery(host,api,key) {
    const resume = api.pendingReceipt(key);
    if (!resume) return;
    const message = node("div");
    const button = api.button("Vérifier l’opération en attente · "+family(key),async ()=>{
      button.disabled = true;
      try {
        await resume();
        message.textContent = "Opération confirmée. Relisez la fiche avant de poursuivre.";
      } catch(e) { message.textContent = e.message; button.disabled = false; }
    });
    host.prepend(button,message);
  }
  async function relations({related, operations, followup = related, readGeometry, setStatus, isCurrent = () => true},api,key,id,navigate,refresh,transfer) {
    const doc = related.ownerDocument;
    const operation = (label, run) => EntityFormView.command(doc,"secondary",label,run);
    const insert = button => operations.insertBefore(button,operations.querySelector("[data-command-role=destructive]"));
    if (transfer) insert(transfer);
    if (api.local || ![...targets(api),"prestations","digues",segments].includes(key)) return;
    recovery(operations,api,key);
    const done = (family,identifier) => {
      window.InterPageBus?.publish("edition-validee",{famille:key,id});
      window.InterPageBus?.publish("edition-validee",{famille:family,id:identifier});
      refresh(family);
      navigate(family,identifier);
    };
    try {
      const spec = await api.loadForm(key,id);
      if (!related.isConnected || !isCurrent() || api.local) return;
      function associate(group, family, identifier, label, contributes) {
        const role=contributes ? "Contributeur" : "Informatif";
        const identity=family+":"+identifier;
        const existing=related.closest(".read-context").querySelector('[data-identity="'+identity+'"]');
        if (existing) {
          existing.append(Object.assign(doc.createElement("small"), {textContent:role}));
          return;
        }
        const row=EntityFormView.relationRow(doc,label,()=>navigate(family,identifier),role);
        row.dataset.association=identity;
        group.append(row);
      }
      const state = spec.objet;
      if (state.revision.startsWith("local:")) return;
      if (api.capabilities.get(key)?.reclassement && contextFor(api)==="bureau")
        insert(operation("Reclasser",()=>reclassify(api,key,id,done)));
      if (key==="digues" || key===segments) {
        const axis = key==="digues"?id:state.champs.digue_id;
        const rights = api.capabilities.get(segments);
        if (rights?.creation || rights?.edition || rights?.suppression)
          insert(operation("Découpage de la digue",()=>divide(api,axis,done)));
        if (key===segments && state.longueur_m!=null) intervals(readGeometry,[{...state.champs,longueur_m:state.longueur_m}]);
      }
      if (key==="prestations") {
        for (const disorders of [false,true]) {
          const rows = spec.objets.filter(r=>(r.famille==="desordres")===disorders);
          if (!rows.length) continue;
          const target = disorders ? followup : related;
          const links = EntityFormView.relationGroup(doc,disorders?"Désordres associés":"Composants associés");
          for (const r of rows) associate(links,r.famille,r.objet,
            [r.designation,family(r.famille),r.parent].filter(Boolean).join(" · "),r.contribue_emprise);
          if (links.querySelector("button")) target.append(links);
        }
      } else if (spec.associations?.length) {
        followup.hidden = false;
        const links = EntityFormView.relationGroup(doc,"Prestations associées");
        for (const r of spec.associations) associate(links,"prestations",r.prestation_id,r.designation,r.contribue_emprise);
        if (links.querySelector("button")) followup.append(links);
      }
    } catch(e) { if (isCurrent() && related.isConnected) setStatus(e.message, true); }
  }
  window.BusinessEditing = {bind,relations,planned,contextFor,previewShape,previewLayer,children,firstObservationSpec,firstObservation};
})();
