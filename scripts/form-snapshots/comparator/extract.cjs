const {settle} = require("../catalogue.cjs");
const {waitForMapPreviews} = require("../map-preview.cjs");
const browserConfig = require("../catalogue.config.cjs");

const mapSelector = ".business-preview.leaflet-container,.terrain-sheet__map.leaflet-container";
const mapContainers = ".business-preview,.terrain-sheet__overview";

async function paginate(page, panel) {
  const more = panel.getByRole("button", {name:/^(Afficher la suite|Autres objets liés|Observations suivantes)$/});
  for (let i=0; await more.count(); i++) {
    if (i===100) throw Error("Pagination de la fiche incomplète.");
    await more.first().click();
    await settle(page,panel,{deferredMedia:true});
  }
  await panel.locator("details").evaluateAll(nodes => nodes.forEach(el => {el.open=true;}));
  await settle(page,panel,{deferredMedia:true});
}

async function extractMaps(page, panel, asset, warnings, consultation) {
  const maps = await panel.locator(mapSelector).all();
  const result = {};
  if (!maps.length) {
    if (await panel.locator(mapContainers).count()) warnings.push("Conteneur d’aperçu sans instance Leaflet.");
    return result;
  }
  try {
    // Redimensionner la carte réelle avant le recadrage par son ResizeObserver.
    if (consultation) for (const map of maps) await map.evaluate(el => {
      for (const [name,value] of Object.entries({width:"100%", "max-width":"760px",
        height:"auto","max-height":"none","aspect-ratio":"1.9","margin-inline":"auto"}))
        el.style.setProperty(name,value,"important");
    });
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await waitForMapPreviews(page,panel,browserConfig);
    for (const [index,map] of maps.entries()) {
      if (!await map.isVisible()) continue;
      await map.scrollIntoViewIfNeeded();
      const bounds = await map.boundingBox();
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) throw Error("Aperçu Leaflet sans dimensions.");
      const image = await map.screenshot({animations:"disabled", timeout:15000,
        style:".leaflet-attribution-flag { display:none !important }"});
      result[index] = {src:asset(image,"png"), width:image.readUInt32BE(16), height:image.readUInt32BE(20),
        sourceBox:{x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height}};
    }
  } catch (error) {
    warnings.push(error.message.split("Call log:")[0].trim());
  }
  return result;
}

// Exécuté dans le navigateur, sous la session de démonstration.
async function readPanel(root, {key,id,mode,interfaceName,profile,maps,mapSelector,mapContainers}) {
  const base = interfaceName==="base";
  const send = url => GemapiEditing.send(url);
  const localMaps = [...root.querySelectorAll(mapSelector)];
  const actions = [];
  const notes = [];
  const transformations = [];
  const readouts = {};
  const elements = [];
  const catalog = await send("/api/consultation/catalogue-carte");
  const definition = catalog.find(entry=>entry.famille===key);
  const detail = id && mode!=="creation" && definition ? await send(definition.fiche+id) : null;
  if (detail && detail.id!==id) throw Error("Le service a renvoyé un autre témoin.");

  async function rows(url) {
    const items = [];
    let offset = 0;
    for (let i=0; offset!==null; i++) {
      if (i===100) throw Error("Pagination incomplète : "+url);
      const response = await send(url+(url.includes("?")?"&":"?")+"offset="+offset);
      items.push(...response.items);
      offset = response.suite ?? (response.total>items.length ? items.length : null);
    }
    return items;
  }
  const relations = detail ? await rows("/api/consultation/"+key+"/"+id+"/relations?chronologie=true") : [];
  const following = new Set(["desordres","observations","prestations"]);
  const followup = {};
  function remember(family,record) {
    const fields = record.champs;
    if (!Object.hasOwn(fields,"designation")) throw Error("Désignation brute indisponible : "+record.id);
    followup[family+":"+record.id] = {
      designation:fields.designation,contexte:fields.contexte,
      from:fields.date_observation ?? fields.date_debut ?? null,
      to:fields.date_fin ?? null,
      urgency:fields.urgence ?? fields.urgence_recente ?? null,
      status:fields.statut ?? null,
      archived:family==="desordres" && Boolean(fields.date_fin),
    };
  }
  if (mode==="consultation" && detail) {
    if (following.has(key)) remember(key,detail);
    for (const {famille,id,suivi} of relations.filter(row=>following.has(row.famille) &&
      !row.liens.includes("Parent direct"))) {
      if (followup[famille+":"+id]) continue;
      const record = suivi ? {id,champs:suivi} : await send(catalog.find(entry=>entry.famille===famille).fiche+id);
      remember(famille,record);
    }
  }

  async function imageData(url) {
    if (!url) return null;
    const source = new URL(url,location.href);
    if (source.origin!==location.origin ||
        !(source.protocol==="blob:" || source.pathname.startsWith("/api/photos/"))) return null;
    const response = source.protocol==="blob:" ? await fetch(source) : await BaseAccess.request(source.href);
    if (!response.ok) return null;
    const image = await response.blob();
    if (!/^image\/(jpeg|png|webp)$/.test(image.type) || image.size>8_000_000) return null;
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(image);
    });
  }

  async function photo(row) {
    const recorded = (row.reference_fichier ?? row.media)!==false;
    let src = null;
    if (recorded) {
      src = await imageData("/api/photos/"+row.id+"/content?variant=preview");
      if (!src) notes.push("Aperçu photographique indisponible : "+row.id);
    }
    return {id:row.id, label:(row.champs || row).designation ?? null, src,
      owner:EntityGraphics.photoOwner(row) || null,
      date:row.champs?.date_photo ?? row.date_photo ?? null,
      commentaire:row.champs?.commentaire ?? row.commentaire ?? null};
  }

  const allowedTags = new Set("article section header footer nav aside div p h1 h2 h3 h4 h5 h6 small strong span dl dt dd details summary ul ol li table thead tbody tr th td figure figcaption img button a time code br form fieldset legend output label input select option optgroup textarea".split(" "));
  const ignoredTags = new Set("script style iframe object embed svg canvas dialog noscript".split(" "));
  const attributes = ["class","id","for","name","aria-label","aria-pressed","aria-expanded","role","title","data-section",
    "data-command-role","data-action-zone","data-entity-port","data-gallery-for","data-spatial-read","datetime","type","placeholder",
    "required","disabled","readonly","multiple","min","max","step","rows","colspan","rowspan","data-photo-index","data-entity-form"];
  if (mode==="consultation") attributes.push("data-identity","data-association","data-observation-id","data-field",
    "data-validation-field","data-layout","data-followup","data-destination","data-role","data-presentation",
    "data-photo-count","data-mode","data-entity-view","data-active-photo","data-owner","data-limit");
  function visit(el) {
    if (el.nodeType===3) return el.textContent || null;
    if (el.nodeType!==1 || ignoredTags.has(el.localName) || el.matches("input[type=hidden],input[type=password]")) return null;
    if (el.matches(".job-progress")) return null;
    const alternate = el.matches(".graphic-more,.graphic-menu,.graphic-layout,.read-links > [data-identity],.followup-gallery") ||
      el.matches(".base-followup__carousel") && el.querySelector(".base-followup__slide:not([hidden])");
    if (!alternate && !el.matches(".entity-relation-row > small") && (el.hidden || getComputedStyle(el).display==="none")) return null;
    // Les albums sont reconstruits depuis leurs enregistrements complets.
    // Ne pas importer les commandes transitoires de la première diapositive.
    if (el.matches(".graphic-media")) return null;
    if (el.matches(mapContainers)) {
      const map = el.matches(mapSelector) ? el : el.querySelector(mapSelector);
      const image = maps[localMaps.indexOf(map)];
      const controls = [...el.querySelectorAll("button")].map(button=>button.getAttribute("aria-label")||button.textContent.trim());
      transformations.push({kind:"apercu-dom", controls, target:interfaceName, image:Boolean(image)});
      return {map:image || null};
    }
    if (el.matches(".leaflet-container")) return null;
    const tag = allowedTags.has(el.localName) ? el.localName : "div";
    const attr = Object.fromEntries(attributes.flatMap(name => el.hasAttribute(name) ? [[name,el.getAttribute(name)]] : []));
    const item = {tag,attr,children:[]};
    if (tag==="img") {
      item.image = elements.push(el.currentSrc||el.src)-1;
      item.attr.alt = el.alt || "";
    }
    if (["input","select","textarea","option"].includes(tag)) {
      const name = el.type==="file" ? "file" : el.type;
      if (name!=="file" && tag!=="select") attr.value = el.value;
      if (el.checked) attr.checked = "";
      if (el.selected) attr.selected = "";
    }
    if (el.disabled) attr.disabled = "";
    if (alternate && el.hidden && !el.matches("[data-identity]")) attr.hidden = "";
    if (["button","a"].includes(tag)) {
      const label = (el.getAttribute("aria-label")||el.textContent).replace(/\s+/g," ").trim();
      const zone = el.closest("[data-action-zone]")?.dataset.actionZone ?? null;
      const action = {label, zone};
      if (el.closest("[data-section=geometry],[data-entity-port=geometry]")) action.geometry = true;
      if (el.closest(mapContainers)) action.map = true;
      attr["data-source-command"] = String(actions.push(action)-1);
      if (label==="Calculer le bilan") readouts[attr["data-source-command"]] = "balance";
      if (/^(Historique des observations|Observations directes)/.test(label) && !base)
        readouts[attr["data-source-command"]] = "history";
    }
    item.children = [...el.childNodes].map(visit).filter(part=>part!==null);
    return item;
  }
  const tree = visit(root);
  async function attach(item) {
    if (!item || typeof item!=="object" || Object.hasOwn(item,"map")) return;
    if (item.tag==="img") {
      item.attr.src = await imageData(elements[item.image]).catch(()=>null);
      delete item.image;
    }
    for (const child of item.children) await attach(child);
  }
  await attach(tree);

  const readings = {};
  // Le contenu de suivi ne dépend plus de la présence d’un bouton dans le DOM.
  const compact = mode==="consultation" && !base && detail;
  const methods = new Set(Object.values(readouts));
  if (mode==="consultation" && relations.some(row=>row.famille==="observations" && row.liens.includes("Enfant direct")))
    methods.add("history");
  for (const method of methods) {
    if (method==="balance") {
      const data = await send("/api/base/digues/"+id+"/bilan-troncons-virtuels");
      const measure = (field,value) => EntityFormView.readMeasure(field,value);
      readings.balance = [[data.count+" fiches",data.parties+" parties",data.points+" points",
        measure("longueur_m",data.longueur),data.surface.toLocaleString("fr-FR")+" m²",
        ...Object.entries(data.quantites).map(([unit,value])=>value+" "+unit)].join(" · "),
        ...data.secteurs.map(section=>measure("debut_m",section.debut)+" – "+measure("fin_m",section.fin)+" · "+section.count+" fiches · "+
          measure("longueur_m",section.longueur)+" d’intersection · "+section.points+" points")];
    } else {
      const observations = catalog.find(entry=>entry.famille==="observations");
      readings.history = [];
      for (const row of relations.filter(row=>row.famille==="observations" && row.liens.includes("Enfant direct"))) {
        const observation = await send(observations.fiche+row.id);
        const {date_observation,urgence,commentaire,suite_apporter} = observation.champs;
        const photos = [];
        for (const media of observation.photos || [])
          photos.push({...await photo(media),owner:{family:"observations",id:row.id,label:observation.champs.designation,date:date_observation}});
        readings.history.push({id:row.id,label:observation.libelle,date:date_observation,urgence,commentaire,suite:suite_apporter,photos});
      }
    }
  }
  if (compact) {
    // Mêmes périmètres et mêmes droits de lecture que les galeries de Base.
    // Les albums du comparateur sont distincts des galeries présentes dans le DOM.
    // Les champs optionnels masqués par la présentation terrain restent lisibles
    // dans le descripteur existant, sans inventer des libellés de famille.
    readings.compactFields = [...root.querySelectorAll(
      ":is([data-section=characteristics],[data-section=geometry]) :is(dt,.entity-form__label)"
    )].filter(label=>!label.closest("[data-spatial-read]"))
      .map(label=>({label:label.textContent.trim(),value:label.nextElementSibling?.textContent.trim()}));
    const albums = readings.compactAlbums = {};
    if (Array.isArray(detail.photos)) {
      albums.photos = [];
      for (const media of detail.photos)
        albums.photos.push({...await photo(media),owner:{family:key,id,label:detail.libelle}});
    }
    const patrimony = HeritagePanel.isPatrimony(key) && key!=="troncons_virtuels";
    if ((patrimony || key==="desordres") && !detail.historique_partiel) for (const group of (key==="desordres"?["prestations"]:["desordres","prestations"])) {
      try {
        const entries=await rows("/api/base/suivi/"+key+"/"+id+"?photographies=true&galerie="+group);
        const album=[];
        for (const row of entries) album.push(await photo(row));
        albums[group]=album;
      } catch (error) {
        notes.push("Galerie "+group+" non extraite : "+error.message);
      }
    }
  }
  const galleries = {};
  if (base && detail) {
    for (const host of root.querySelectorAll("[data-gallery-for], [data-section=suivi] .base-followup__carousel")) {
      const target = host.dataset.galleryFor || "direct";
      const category = ["desordres","observations","prestations"].includes(target) ? target : null;
      const nested = !category && target!=="direct" && target!==id;
      const family = nested ? "observations" : key;
      const group = category || (target==="direct" && HeritagePanel.isPatrimony(key) && key!=="troncons_virtuels" ? "observations" : null);
      const url = "/api/base/suivi/"+family+"/"+(nested ? target : id)+"?photographies=true"+(group?"&galerie="+group:"");
      galleries[target] = [];
      for (const row of await rows(url)) galleries[target].push(await photo(row));
    }
  }
  return {tree,actions,readings,readouts,galleries,notes,transformations,
    composition:mode==="consultation" ? "03D" : undefined,
    ...(mode==="consultation" ? {followup} : {}),
    witness:detail ? {id:detail.id,label:EntityGraphics.readTitle(key,detail.champs,detail.libelle)} : null,
    detail, relations, capabilities:GemapiEditing.capabilities.get(key),
    children:BusinessEditing.children(GemapiEditing,key).map(row=>row.family)};
}

async function revealPhotos(page,panel) {
  for (const button of await panel.locator("button[data-photo-index]").all()) {
    if (!await button.isVisible() || await button.locator("img").count()) continue;
    await button.scrollIntoViewIfNeeded();
    const handle = await button.elementHandle();
    try {
      await page.waitForFunction(element=>element.querySelector("img")?.complete ||
        element.classList.contains("photo-missing"),handle,{timeout:2500});
    } catch (error) {
      if (error.name!=="TimeoutError") throw error;
    } finally { await handle.dispose(); }
  }
}

async function extract(page, panel, context, asset) {
  await settle(page,panel,{deferredMedia:true});
  if (context.mode==="consultation") {
    if (context.interfaceName==="base") {
      for (const list of await panel.locator(".base-followup__modes").getByRole("button",{name:"Liste",exact:true}).all())
        if (await list.isVisible()) await list.click();
    }
    await paginate(page,panel);
    // Inclure également les lignes masquées par la progression locale.
    await panel.locator(".read-links[data-limit]").evaluateAll(groups=>groups.forEach(group=>{
      for (const row of group.querySelectorAll("[data-identity]")) row.hidden=false;
    }));
    await revealPhotos(page,panel);
  }
  const warnings = [];
  const captureMap = context.interfaceName!=="carte" || context.mode!=="consultation";
  const maps = captureMap ? await extractMaps(page,panel,asset,warnings,context.mode==="consultation" && !context.nativeMap) : {};
  const result = await panel.evaluate(readPanel,{...context,maps,mapSelector,mapContainers});
  return {...result,notes:[...warnings,...result.notes]};
}

module.exports = {extract};
