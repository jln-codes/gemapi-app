/* Adaptation autonome du comparateur 02A. Les contrôles gardent leur provenance DOM. */
const get = id=>document.getElementById(id);
const selectors = Object.fromEntries(["family","object","mode","interface","layout"].map(id=>[id,get(id)]));
const modes = {creation:"Création",consultation:"Consultation",edition:"Édition"};
const {interfaces,cells,issues} = reviewData;
const configurations = Object.values({...issues,...cells});
const dialog = get("demo-dialog");
const comparison = get("comparison");
const selections = new Map();

function node(tag,text,className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function show(title,...contents) {
  get("demo-title").textContent=title;
  get("demo-content").replaceChildren(...contents);
  if (!dialog.open) dialog.showModal();
}

function date(value) {
  return typeof value==="string" && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0,10).split("-").reverse().join("/") : value;
}

function showPhoto(photo) {
  const item = node("div");
  if (photo.src) {
    const image=node("img",null,"snapshot-photo-full");
    image.src=photo.src; image.alt=photo.label ?? "";
    item.append(image);
  }
  for(const value of [date(photo.date),photo.commentaire]) if(value!=null) item.append(node("p",value));
  show(photo.label || "Photographie",item);
}

function showHistory(label,rows) {
  const list=node("div",null,"snapshot-history");
  for (const row of rows) {
    const entry=node("details");
    entry.append(node("summary",[date(row.date),row.label,row.urgence].filter(value=>value!=null).join(" · ")));
    for (const value of [row.commentaire,row.suite]) if(value!=null) entry.append(node("p",value));
    for (const photo of row.photos) {
      const button=node("button",photo.label || "Photographie");
      button.type="button"; button.disabled=!photo.src;
      button.onclick=()=>showPhoto(photo);
      entry.append(button);
    }
    list.append(entry);
  }
  if (!rows.length) list.append(node("p","Sans observation"));
  show(label,list);
}

function mapPreview(map) {
  if (!map) return node("p","Aperçu cartographique indisponible","small");
  const frame=node("figure",null,"snapshot-map");
  const image=node("img"); image.src=map.src; image.alt="Aperçu cartographique";
  image.width=map.width; image.height=map.height;
  frame.append(image);
  return frame;
}

function excluded(action,cell) {
  return cell.mode==="consultation" && cell.interface!=="base" &&
    consultationPolicy.locationLabels.includes(action.label);
}

function fromSource(value,cell,prefix) {
  if (typeof value==="string") return document.createTextNode(value);
  if (Object.hasOwn(value,"map")) {
    if (cell.mode==="consultation" && !consultationPolicy.mapHosts.includes(cell.interface)) return null;
    return mapPreview(value.map);
  }
  const actionId = value.attr["data-source-command"];
  const action = cell.source.actions[actionId];
  if (action && excluded(action,cell)) return null;
  const tag = value.tag==="a" ? "button" : value.tag;
  const el=node(tag);
  for (const [key,attr] of Object.entries(value.attr)) {
    if (attr==null) continue;
    if (["id","for","name"].includes(key)) el.setAttribute(key,prefix+attr);
    else el.setAttribute(key,attr);
  }
  if (el.matches("button")) el.type="button";
  if (el.matches("form")) el.onsubmit=event=>event.preventDefault();
  el.append(...value.children.map(part=>fromSource(part,cell,prefix)).filter(part=>part!==null));
  if (action && el.matches("button")) el.addEventListener("click",event=>{
    if (event.defaultPrevented) return;
    if (el.onclick) return;
    const method=cell.source.readouts[actionId];
    if (method==="history") return showHistory(action.label,cell.source.readings.history);
    if (method==="balance") {
      const block=node("section",null,"block grouped");
      block.append(node("h4","Bilan des prestations et tronçons"),
        ...cell.source.readings.balance.map(line=>node("p",line)));
      el.after(block); el.disabled=true;
      return;
    }
    const photo=el.querySelector("img[src]");
    if (photo) return showPhoto({src:photo.getAttribute("src"),label:action.label||photo.alt});
    show(action.label||"Commande",node("p","Commande de l’application représentée pour la revue."));
  });
  return el;
}

function galleries(source,cell) {
  for (const host of source.querySelectorAll("[data-gallery-for], [data-section=suivi] .base-followup__carousel")) {
    const photos=cell.source.galleries[host.dataset.galleryFor || "direct"];
    if (!photos?.length) continue;
    const figure=host.querySelector(".base-followup__slide");
    if (!figure) continue;
    const picture=figure.querySelector("button");
    const previous=host.querySelector('[aria-label="Photo précédente"]');
    const next=host.querySelector('[aria-label="Photo suivante"]');
    const counter=host.querySelector(".base-followup__navigation span");
    const thumbnails=[...host.querySelectorAll('[aria-label^="Sélectionner ·"]')];
    const label=figure.querySelector("figcaption > strong");
    const timestamp=figure.querySelector("figcaption > time");
    const annotation=figure.querySelector("figcaption > span");
    const originalButtons=figure.querySelector(".base-followup__actions");
    let index=0;
    function select(position) {
      index=position;
      const photo=photos[index];
      if (label) label.textContent=photo.label ?? "";
      if (timestamp) timestamp.textContent=date(photo.date) ?? "";
      if (annotation) annotation.textContent=photo.commentaire ?? "";
      if (originalButtons) originalButtons.hidden=index!==0;
      if (counter) counter.textContent=(index+1)+" / "+photos.length;
      if (previous) previous.disabled=index===0;
      if (next) next.disabled=index===photos.length-1;
      if (!picture) return;
      picture.disabled=!photo.src;
      const image=node("img",null,"photo"); image.alt=photo.label ?? "";
      if (photo.src) image.src=photo.src;
      picture.replaceChildren(photo.src ? image : node("span","Original indisponible"));
    }
    if (picture) picture.onclick=()=>showPhoto(photos[index]);
    if (previous) previous.onclick=()=>select(index-1);
    if (next) next.onclick=()=>select(index+1);
    for (const thumbnail of thumbnails) {
      const position=photos.findIndex(photo=>"Sélectionner · "+photo.label===thumbnail.getAttribute("aria-label"));
      if (position<0) continue;
      thumbnail.onclick=()=>select(position);
      if (photos[position].src && !thumbnail.querySelector("img")) {
        const image=node("img");
        image.alt=photos[position].label;
        image.src=photos[position].src;
        thumbnail.replaceChildren(image);
      }
    }
    select(0);
  }
  for (const modes of source.querySelectorAll(".base-followup__modes")) {
    const tabs=[...modes.querySelectorAll("button[aria-pressed]")];
    const carousel=modes.parentElement.querySelector(".base-followup__carousel");
    const timeline=modes.parentElement.querySelector(".base-followup__timeline");
    if (!carousel) continue;
    const readings=timeline || carousel.nextElementSibling;
    if (!readings) continue;
    const latest=readings.querySelector(".base-followup__observation");
    if (latest) latest.open=true;
    carousel.hidden=!tabs.some(tab=>tab.textContent.trim()==="Carrousel" && tab.getAttribute("aria-pressed")==="true");
    readings.hidden=!carousel.hidden;
    tabs.forEach(tab=>tab.onclick=()=>{
      tabs.forEach(button=>button.setAttribute("aria-pressed",String(button===tab)));
      carousel.hidden=tab.textContent.trim()!=="Carrousel";
      readings.hidden=!carousel.hidden;
    });
  }
}

function markGroup(section) {
  section.classList.add("block","grouped");
}

function arrangeBase(source,cell) {
  const title=source.querySelector(".base-detail__identity h1");
  if (title && title.textContent.endsWith(" — "+cell.source.witness.label)) {
    const kind=title.textContent.slice(0,-cell.source.witness.label.length-3);
    title.before(node("span",kind,"kind"));
    title.textContent=cell.source.witness.label;
  }
  const subtitle=source.querySelector(".base-detail__subtitle");
  if (subtitle && (subtitle.textContent==="Consultation" || subtitle.textContent.split(" · ")[0]===cell.group))
    subtitle.textContent=subtitle.textContent.split(" · ").slice(1).join(" · ");
  const main=source.querySelector(".base-detail__object");
  const side=source.querySelector(".base-detail__children");
  if (!main) return;
  const summary=main.querySelector('[data-section="summary"]');
  const create=main.querySelector('[data-section="create-children"]');
  const operations=main.querySelector('[data-action-zone="operations"]');
  const path=main.querySelector(".heritage-path");
  const actions=main.querySelector(".base-detail__column > button");
  if (actions?.textContent.trim()==="Ouvrir dans Vues")
    source.querySelector(".base-detail__actions .entity-actions")?.append(actions);
  if (path) main.closest(".base-detail__grid").before(path);
  const related=main.querySelector('[data-entity-port="relations"]');
  if (related?.querySelector(".base-detail__section")) related.classList.remove("block","grouped");
  const hasContext=side?.querySelector("button,img,.entity-relation-row") || related?.querySelector("button");
  if (side && hasContext) {
    side.parentElement.classList.add("columns");
    if (related && !side.querySelector(".base-followup__observation") &&
        (!summary || !side.querySelector("img"))) side.append(related);
    if (summary && side.querySelector("img") && !related?.querySelector("button")) side.prepend(summary);
    if (create) side.prepend(create);
  } else {
    if (create) main.prepend(create);
    const geometry=main.querySelector("[data-section=geometry]");
    if (geometry?.querySelector(".snapshot-map") && main.querySelector("[data-section=characteristics]"))
      geometry.parentElement.classList.add("overview");
    if (side) main.append(...side.children);
  }
  if (operations) main.append(operations);
  for (const section of source.querySelectorAll(".base-detail__section")) {
    if (section.querySelector(".base-followup__status") && !section.querySelector("button,img"))
      section.classList.add("empty-note");
  }
  for(const metric of source.querySelectorAll(".heritage-metrics button")){
    const count=metric.lastElementChild;
    if(count) count.classList.add("count");
  }
}

function arrangeCompact(source) {
  const body=source.querySelector(".terrain-sheet__content");
  const context=source.querySelector('[data-section="create-children"]');
  const toolbar=source.querySelector(".entity-form__command-bar");
  if (toolbar && context) toolbar.after(context);
  const validation=source.querySelector(".entity-form__subtitle")?.textContent;
  for (const section of source.querySelectorAll("[data-section=characteristics]")) {
    const missing=[];
    for (const field of section.querySelectorAll(":scope > .entity-form__field")) {
      if (field.querySelector("button")) continue;
      const label=field.querySelector(".entity-form__label")?.textContent;
      const value=field.querySelector(".entity-form__control")?.textContent;
      if (label==="Validé" && validation && validation===({
        "Oui":"Validé", "Non":"À vérifier", "Non renseigné":"Validation non renseignée"
      })[value]) field.hidden=true;
      else if (value==="Non renseigné") missing.push(field);
    }
    if (missing.length>1) {
      const details=node("details",null,"missing");
      const fields=node("div",null,"missing-fields");
      fields.append(...missing);
      details.append(node("summary","Champs non renseignés · "+missing.length),fields);
      section.append(details);
    }
  }
  if (!body) return;
  const heading=body.querySelector(":scope > h1");
  const kind=body.querySelector(".terrain-sheet__kind");
  if (kind?.textContent===source.querySelector("header h2")?.textContent) kind?.remove();
  // Déplier les caractéristiques et conserver les relations dans leur accordéon.
  for (const details of body.querySelectorAll(":scope > details")){
    if (details.querySelector(".entity-form__section")) {
      const blocks=details.querySelectorAll(".entity-form__section");
      details.replaceWith(...blocks);
    } else {
      markGroup(details);
      const count=details.querySelectorAll(".entity-relation-row").length;
      if (count) details.querySelector("summary")?.append(node("span",String(count),"count"));
    }
  }
  const state=body.querySelector(":scope > .terrain-sheet__state");
  const description=body.querySelector(":scope > .terrain-sheet__text");
  const facts=body.querySelector(":scope > .terrain-sheet__facts");
  const repeated=new Map([["Description",description],["Type de prestation",kind],
    ["Statut",state?.querySelector(".terrain-sheet__status")]]);
  for (const fact of facts?.children || []) {
    const label=fact.querySelector("small")?.textContent;
    if (label) repeated.set(label,fact.querySelector("strong"));
  }
  for (const field of body.querySelectorAll(".entity-form__field")){
    const value=field.querySelector(".entity-form__control")?.textContent.trim();
    const label=field.querySelector(".entity-form__label")?.textContent.replace(/ mesurée$/,"");
    if (value && repeated.get(label)?.textContent.trim()===value && !field.querySelector("button")) field.hidden=true;
  }
  const measures=[...body.querySelectorAll(".entity-form__field")].filter(field=>
    ["Quantité déclarée","Unité"].includes(field.querySelector(".entity-form__label")?.textContent));
  const measured=measures.map(field=>field.querySelector(".entity-form__control")?.textContent).join(" ");
  if (measures.length===2 && [...state?.children||[]].some(item=>item.textContent===measured))
    measures.forEach(field=>field.hidden=true);
  if (context && heading) (facts || state || heading).after(context);
  const photoTray=body.querySelector(":scope > .terrain-sheet__photos");
  if (photoTray) {
    const block=node("section");
    const title=photoTray.previousElementSibling;
    photoTray.before(block);
    if(title?.matches("h3"))block.append(title);
    block.append(photoTray);
    markGroup(block);
  }
  const related=[...body.children].filter(section=>section.matches(
    ".terrain-sheet__last,.terrain-sheet__row,.grouped:not([data-section=create-children]),[data-entity-port=relations]"));
  if (!related.length && body.querySelector(":scope > [data-section=characteristics]")) {
    const geometry=body.querySelector(":scope > [data-section=geometry]");
    if (geometry) related.push(geometry);
  }
  if (related.some(section=>section.querySelector("button,img") || section.matches("button,[data-section=geometry]"))) {
    const grid=node("div",null,"columns");
    const primary=node("div"),secondary=node("div");
    for (const section of [...body.children]) (related.includes(section)?secondary:primary).append(section);
    grid.append(primary,secondary);
    body.append(grid);
  }
}

// Le volet terrain peut être détaché avant le remplissage différé des coordonnées.
// Reprendre uniquement les couples libellé/valeur de la même lecture Carte.
function completeCoordinates(source,cell) {
  const empty=source.querySelector("[data-spatial-read] details > div:empty");
  if (!empty || !cell.interface.startsWith("pwa-")) return;
  const desktop=cells[[cell.family,cell.id,cell.mode,"carte"].join(":")]?.source;
  function rows(item,spatial=false) {
    if (!item?.attr) return;
    if (spatial && item.tag==="dl") return item.children;
    for (const part of item.children) {
      const match=rows(part,spatial || Object.hasOwn(item.attr,"data-spatial-read"));
      if (match) return match;
    }
  }
  const fields=node("dl");
  if (desktop?.detail && JSON.stringify(desktop.detail)===JSON.stringify(cell.source.detail)
      && JSON.stringify(desktop.capabilities)===JSON.stringify(cell.source.capabilities)) {
    for (const pair of rows(desktop.tree) || []) {
      const [term,value]=pair.children || [];
      if (term?.tag!=="dt" || value?.tag!=="dd") continue;
      const row=node("div");
      row.append(node("dt",term.children.join("")),node("dd",value.children.join("")));
      fields.append(row);
    }
  }
  if (fields.childElementCount) {
    fields.dataset.origin="carte";
    empty.append(fields);
  } else empty.textContent="Coordonnées indisponibles dans cet extrait.";
}

function decorate(source,cell) {
  for(const control of source.querySelectorAll('[data-command-role="primary"]'))control.classList.add("primary");
  if (cell.mode!=="consultation") return [];
  completeCoordinates(source,cell);
  const subtitle=source.querySelector(".entity-form__subtitle");
  if (subtitle) subtitle.textContent=subtitle.textContent.replace(/^Consultation( · )?/,"");
  for (const title of source.querySelectorAll("[data-section=geometry] > h2"))
    title.textContent="Localisation";
  for (const value of source.querySelectorAll("[data-section=geometry] :is(dd,.entity-form__control)")) {
    if (value.textContent==="Géométrie propre, indépendante du parent") value.textContent="Dessin propre";
    if (value.textContent==="Emprise patrimoniale déclarée") value.textContent="Emprise déclarée";
  }
  const terminal = consultationPolicy.technicalLast ? [...source.querySelectorAll("details")].filter(el=>
    el.dataset.section==="technical" || el.querySelector(":scope > summary")?.textContent.trim()==="Informations techniques") : [];
  terminal.forEach(el=>{el.classList.add("technical"); el.open=false; el.remove();});
  for (const item of source.querySelectorAll(".heritage-path > span:last-child")) {
    if (item.textContent.trim()===cell.source.witness.label) item.remove();
  }
  for(const section of source.querySelectorAll("[data-section],.terrain-sheet__last,[data-action-zone=operations],[data-entity-port=relations]")) {
    section.classList.add("block");
    if(!section.matches('[data-section=characteristics],[data-section=geometry],[data-section=identification]'))
      section.classList.add("grouped");
  }
  for(const group of source.querySelectorAll(".entity-relation-group")){
    const count=group.querySelectorAll(":scope > .entity-relation-row").length;
    if (count) group.querySelector("h4")?.append(node("span",String(count),"count"));
  }
  for(const label of source.querySelectorAll(".entity-form__label,dt")){
    if (label.textContent==="Localisation" && label.closest("[data-section=geometry]")) label.textContent="Origine";
    if (label.textContent==="Type geometrie") label.textContent="Type de géométrie";
    if (label.textContent==="Surface km2") label.textContent="Surface en km²";
    if (label.textContent==="Surface ha") label.textContent="Surface en ha";
    if (label.textContent==="Population protegee") label.textContent="Population protégée";
    if (label.textContent==="Insee") label.textContent="Code INSEE";
    if (label.textContent==="Categorie") label.textContent="Catégorie";
    if (label.textContent==="Unite") label.textContent="Unité";
  }
  if (cell.interface==="base") arrangeBase(source,cell);
  else arrangeCompact(source);
  for (const section of source.querySelectorAll(".entity-form__section:not(details)")) {
    if (section.querySelector(".entity-form__field[hidden]") && !section.querySelector(".entity-form__field:not([hidden]),button,details,[data-spatial-read],img,p"))
      section.hidden=true;
  }
  for (const block of source.querySelectorAll(".block,details,.entity-actions,.entity-form__command-bar,.heritage-path")){
    if (!block.textContent.trim() && !block.querySelector("button,img")) block.hidden=true;
  }
  for (const details of terminal) {
    if (!details.querySelector("button,dd,.entity-form__control,img") && details.children.length===1) details.hidden=true;
  }
  return terminal;
}

function build(cell,variant) {
  const view=interfaces[cell.interface];
  const content=node("article",null,"variant "+variant.id);
  content.dataset.variant=variant.id;
  content.append(node("h2",variant.label,"variant-title"));
  const frame=node("div",null,"frame "+view.className);
  const source=fromSource(cell.source.tree,cell,variant.id+"-");
  const terminal=decorate(source,cell);
  galleries(source,cell);
  const header=source.querySelector(":scope > header");
  const footer=source.querySelector(":scope > footer");
  if(header){
    header.classList.add(cell.interface.startsWith("pwa-")?"shell":"identity");
    frame.append(header);
  }
  footer?.remove();
  const scroll=node("div",null,"sheet-scroll snapshot");
  scroll.tabIndex=0;
  scroll.setAttribute("role","region");
  scroll.setAttribute("aria-label","Fiche · "+variant.label);
  scroll.append(source,...terminal);
  frame.append(scroll);
  if(footer){
    footer.classList.add("footer");
    frame.append(footer);
  }
  content.append(frame);
  return content;
}

function fill(select,options) {
  const previous=select.value;
  select.replaceChildren(...options.map(([value,label])=>new Option(label,value)));
  if (options.some(([value])=>value===previous)) select.value=previous;
}

function showMetadata(cell) {
  const view=interfaces[cell.interface];
  const metadata={
    family:cell.family, id:cell.id, mode:cell.mode, interface:cell.interface,
    width:view.width, height:view.height ?? null, theme:document.documentElement.dataset.theme || "light",
    revision:reviewData.generation.revision, dirty:reviewData.generation.dirty,
    extraction:cell.generation.revision, extractedAt:cell.generation.date,
    proposals:[...comparison.children].map(article=>({
      variant:article.dataset.variant,
      scrollTop:article.querySelector(".sheet-scroll").scrollTop,
      coordinates:article.querySelector("[data-origin]")?.dataset.origin,
      tabs:[...article.querySelectorAll('[aria-pressed="true"]')].map(tab=>tab.textContent.trim()),
      sections:[...article.querySelectorAll("details:not([hidden])")].map(el=>({
        name:el.querySelector("summary")?.textContent.trim(),open:el.open
      }))
    }))
  };
  show("Fiche de revue",node("p","Propositions en attente d’arbitrage"),node("pre",JSON.stringify(metadata,null,2)));
}

function refresh() {
  const {family,object,mode,interface:host,layout} = selectors;
  const unique = (rows,key,label) => [...new Map(rows.map(row=>[key(row),label(row)]))];
  fill(family,unique(configurations,row=>row.family,row=>row.label));
  const records = configurations.filter(row=>row.family===family.value);
  fill(mode,unique(records,row=>row.mode,row=>modes[row.mode]));
  const recordsInMode=records.filter(row=>row.mode===mode.value);
  const name = row=>row.source?.witness?.label || (row.mode==="creation" && !row.id ? "Nouvelle fiche" : row.id||row.label);
  fill(object,unique(recordsInMode,row=>row.id??"",name));
  const key=[family.value,object.value||"nouveau",mode.value].join(":")+":";
  const hosts=Object.keys(interfaces).filter(id=>cells[key+id]||issues[key+id]);
  fill(host,hosts.map(id=>[id,interfaces[id].label]));
  const view=interfaces[host.value];
  const cell=cells[key+host.value];
  const issue=issues[key+host.value];
  const choices=variants.map(variant=>[variant.id,variant.label]);
  if(view?.compare) choices.unshift(["trio","Comparer les variantes"]);
  fill(layout,choices);
  const selected=selections.get(host.value);
  if(choices.some(([id])=>id===selected))layout.value=selected;
  else layout.value=choices[0][0];
  const ref=get("reference");
  ref.hidden=!cell?.reference;
  if(cell?.reference)ref.href=cell.reference;
  else ref.removeAttribute("href");
  get("dimensions").textContent=view ? [view.width,view.height].filter(Boolean).join(" × ")+" px" : "";
  get("metadata").disabled=!cell;
  get("metadata").onclick=()=>showMetadata(cell);
  get("observations").textContent=[issue?.message,issue && cell && "Dernière extraction valide conservée.",
    ...(cell?.source.notes||[])].filter(Boolean).join(" · ");
  if(!cell){comparison.replaceChildren();return;}
  comparison.style.setProperty("--target-width",view.width+"px");
  comparison.style.setProperty("--target-height",view.height ? view.height+"px" : "auto");
  const visible=layout.value==="trio" ? variants : variants.filter(variant=>variant.id===layout.value);
  comparison.replaceChildren(...visible.map(variant=>build(cell,variant)));
}

Object.values(selectors).forEach(select=>select.addEventListener("change",()=>{
  if (select===selectors.layout) {
    selections.set(selectors.interface.value,select.value);
    const variant=variants.find(item=>item.id===select.value);
    if (variant && comparison.children.length===1) {
      // En affichage individuel, le changement de traitement graphique
      // conserve les ouvertures, le défilement et la photographie consultée.
      const article=comparison.firstElementChild;
      article.classList.replace(article.dataset.variant,variant.id);
      article.dataset.variant=variant.id;
      article.querySelector(".variant-title").textContent=variant.label;
      article.querySelector(".sheet-scroll").setAttribute("aria-label","Fiche · "+variant.label);
      return;
    }
  }
  refresh();
}));
get("dark").addEventListener("change",event=>document.documentElement.dataset.theme=event.target.checked?"dark":"light");
refresh();
