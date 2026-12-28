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
    if (el.closest(".base-followup__modes,[data-gallery-for]")) return;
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
      if (position>=0) thumbnail.onclick=()=>select(position);
    }
    select(0);
  }
  for (const modes of source.querySelectorAll(".base-followup__modes")) {
    const tabs=[...modes.querySelectorAll("button[aria-pressed]")];
    const carousel=modes.parentElement.querySelector(".base-followup__carousel");
    const timeline=modes.parentElement.querySelector(".base-followup__timeline");
    if (!carousel || !timeline) continue;
    tabs.forEach(tab=>tab.onclick=()=>{
      tabs.forEach(button=>button.setAttribute("aria-pressed",String(button===tab)));
      carousel.hidden=tab.textContent.trim()!=="Carrousel";
      timeline.hidden=!carousel.hidden;
    });
  }
}

function decorate(source,cell) {
  for(const section of source.querySelectorAll("[data-section],.terrain-sheet__last")) {
    section.classList.add("block");
    if (/suivi|photos|observations|galerie|relations|enfants|summary|synth|assoc|bilan/.test(section.dataset.section||"") ||
        section.matches(".terrain-sheet__last")) section.classList.add("grouped");
  }
  for(const control of source.querySelectorAll('[data-command-role="primary"]'))control.classList.add("primary");
  if (cell.mode!=="consultation") return [];
  const body=source.querySelector(".terrain-sheet__content");
  if (cell.interface==="pwa-paysage" && body) {
    const sections=[...body.children];
    const contextual=section=>section.matches(".terrain-sheet__last,.terrain-sheet__related,.terrain-sheet__photos,[data-section=create-children],[data-entity-port=relations]") ||
      section.matches("details") && ["Objets liés","Objets associés"].includes(section.querySelector("summary")?.textContent.trim());
    if (sections.some(section=>contextual(section) && section.textContent.trim())){
      const grid=node("div",null,"blocks");
      const main=node("div"), related=node("div");
      for(const section of sections){
        const galleryTitle=section.matches("h3") && section.nextElementSibling?.matches(".terrain-sheet__photos");
        (contextual(section)||galleryTitle?related:main).append(section);
      }
      grid.append(main,related);
      body.append(grid);
    }
  }
  const terminal = consultationPolicy.technicalLast ? [...source.querySelectorAll('details')].filter(el=>
    el.dataset.section==="technical" || el.querySelector(":scope > summary")?.textContent.trim()==="Informations techniques") : [];
  terminal.forEach(el=>{el.classList.add("technical"); el.remove();});
  return terminal;
}

function build(cell,variant) {
  const view=interfaces[cell.interface];
  const content=node("article",null,"variant "+variant.id);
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
  get("generation").textContent=cell ? cell.generation.revision.slice(0,12)+" · "+cell.generation.date : "";
  get("observations").textContent=[issue?.message,issue && cell && "Dernière extraction valide conservée.",
    ...(cell?.source.notes||[])].filter(Boolean).join(" · ");
  if(!cell){comparison.replaceChildren();return;}
  comparison.style.setProperty("--target-width",view.width+"px");
  comparison.style.setProperty("--target-height",view.height ? view.height+"px" : "auto");
  const visible=layout.value==="trio" ? variants : variants.filter(variant=>variant.id===layout.value);
  comparison.replaceChildren(...visible.map(variant=>build(cell,variant)));
}

Object.values(selectors).forEach(select=>select.addEventListener("change",()=>{
  if(select===selectors.layout) selections.set(selectors.interface.value,select.value);
  refresh();
}));
get("dark").addEventListener("change",event=>document.documentElement.dataset.theme=event.target.checked?"dark":"light");
refresh();
