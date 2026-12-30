/* Primitives de présentation sans accès aux services, aux droits ni au routage. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.EntityGraphics = api;
})(globalThis, function () {
"use strict";
const families={desordres:"Désordre", observations:"Observation", prestations:"Prestation"};

function node(tag,text,className,doc=document) {
  const el=doc.createElement(tag);
  if (text!=null) el.textContent=text;
  if (className) el.className=className;
  return el;
}

function date(value) {
  return typeof value==="string" && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0,10).split("-").reverse().join("/") : value;
}

function urgency(value) {
  if (value==="Sans observation") return value;
  return "Urgence "+(value==="Indéfini" ? "indéfinie" : value.toLocaleLowerCase("fr"));
}

function heading(container,path,title,states) {
  container.classList.add("graphic-heading");
  if (path) path.classList.add("graphic-path");
  title.classList.add("graphic-title");
  states.classList.add("graphic-states");
  container.append(...[path,title,states].filter(Boolean));
  return container;
}

function readStates(family,fields,partial) {
  const values=[];
  if (fields.statut) values.push(fields.statut);
  if (family==="desordres") values.push(fields.date_fin ? "Archivé" : "Actif");
  if (partial) values.push("Historique partiel");
  else if (fields.urgence_recente) values.push(urgency(fields.urgence_recente));
  return values;
}

function badges(container,values) {
  container.replaceChildren(...values.map(label=>node("span",label,null,container.ownerDocument)));
}

function sectionHeader(title,tag="h2",doc=document) {
  const top=node("header",null,"graphic-section-title",doc);
  top.append(node(tag,title,null,doc));
  return top;
}

function followupEntry(identity,record) {
  const family=identity.split(":")[0];
  const name=typeof record.designation==="string" ? record.designation.trim() : "";
  const dates=period(record);
  const line=node("span",null,"followup-line");
  line.dataset.followup=identity;
  const fields=node("span",null,"followup-fields");
  line.append(fields);
  if (dates) fields.append(node("span",dates,"followup-date"));
  if (name) fields.append(node("span",name,"followup-name"));
  else {
    const fallback=node("span",families[family]+" sans désignation","followup-fallback");
    // Sans date non plus, un libellé reste nécessaire pour identifier la commande.
    fallback.classList.toggle("has-date",Boolean(dates));
    fields.append(fallback);
  }
  const labels=node("span",null,"followup-states");
  if (record.urgency) labels.append(node("span",urgency(record.urgency),"followup-urgency"));
  const status=record.status || (family==="desordres" ? record.archived ? "Archivé" : "Actif" : null);
  if (status) labels.append(node("span",status,"followup-status"));
  if (labels.childElementCount) fields.append(labels);
  return line;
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
      remaining = node("details",null,"entity-disclosure read-list-remainder",list.ownerDocument);
      remaining.append(node("summary","",null,list.ownerDocument));
      list.append(remaining);
    }
    const more = count - readListLimit;
    remaining.firstElementChild.textContent = more === 1
      ? "Voir 1 élément supplémentaire"
      : `Voir ${more} éléments supplémentaires`;
    remaining.append(item);
  }

function observationLink(entry,link) {
  if (entry.matches("details")) {
    entry.append(link);
    return;
  }
  const line=entry.querySelector(".followup-line");
  link.setAttribute("aria-label","Ouvrir l’observation");
  link.classList.add("followup-link");
  line.replaceWith(link);
  link.replaceChildren(line);
}

function observation(id,identity,single) {
  const entry=node(single ? "div" : "details",null,single ? "compact-observation" : "base-followup__observation");
  entry.dataset.observationId=id;
  if (single) entry.append(identity);
  else {
    const summary=node("summary");
    summary.append(identity);
    entry.append(summary);
  }
  return entry;
}

function period(record) {
  const from=date(record?.from), to=date(record?.to);
  return from && to && from!==to ? from+" – "+to : from || to;
}

function photoOwner(item) {
  if (item.observation_id) return {family:"observations",id:item.observation_id,label:item.observation,
    date:item.date_observation,disorderId:item.desordre_id,disorder:item.desordre};
  if (item.prestation_id) return {family:"prestations",id:item.prestation_id,label:item.prestation,date:item.date_fin_prestation};
}

function photoLink(label,family,id,open) {
  if (!open || !id) return node("span",label);
  const link=node("button",label,"graphic-photo-link");
  link.type="button";
  link.setAttribute("aria-label",family==="photos" ? "Ouvrir la fiche photographique — "+label :
    "Ouvrir "+families[family].toLocaleLowerCase("fr")+" — "+label);
  link.append(node("span"," ↗"));
  link.onclick=()=>open(family,id);
  return link;
}

function photoFiliation(owner,{records,context=[],open}={}) {
  if (!owner || context.includes(owner.family+":"+owner.id)) return null;
  const block=node("div",null,"photo-filiation");
  const levels=[];
  if (owner.disorderId && !context.includes("desordres:"+owner.disorderId))
    levels.push({family:"desordres",id:owner.disorderId,label:owner.disorder});
  levels.push(owner);
  for (const {family,id,label,date:when} of levels) {
    const key=family+":"+id, record=records?.[key];
    const name=(record ? record.designation : label)?.trim();
    const dates=period(record) || date(when);
    const row=node("div");
    row.dataset.photoRelation=key;
    if (levels.length>1) row.append(node("strong",families[family]));
    if (dates && name) row.append(node("span",dates));
    row.append(photoLink(name || dates || families[family],family,id,open));
    block.append(row);
  }
  return block;
}

function unavailable(button,small) {
  button.classList.add("photo-missing");

  button.replaceChildren(node("span",small ? "Indisponible" : "Photographie indisponible"));
  button.firstChild.dataset.unavailable="true";
  if (!small) {
    button.disabled=true;
    button.append(node("small","Enregistrement conservé"));
  }
  button.setAttribute("aria-label",(button.getAttribute("aria-label") || "Photographie")+" · indisponible");
}

const galleryContext=new WeakMap();
// Les hôtes fournissent le chargement des aperçus et les accès autorisés.
// Les index sont absolus, y compris lorsqu'une seule page est chargée.
function photoGallery(host,{preview,select,open,dispose,records,context=[],photoSheet=false}) {
  host.classList.add("graphic-gallery");
  const layout=node("div",null,"graphic-media");
  const figure=node("figure",null,"base-followup__slide");
  const bottom=node("div",null,"graphic-controls");
  const strip=node("div",null,"graphic-thumbs");
  const nav=node("div",null,"graphic-photo-nav base-followup__navigation");
  const previous=node("button","‹"), next=node("button","›"), counter=node("span");
  previous.type=next.type="button";
  previous.setAttribute("aria-label","Photo précédente");
  next.setAttribute("aria-label","Photo suivante");
  counter.setAttribute("aria-live","polite");
  nav.append(previous,counter,next);
  bottom.append(strip,nav);
  layout.append(figure,bottom);
  host.append(layout);
  layout.hidden=nav.hidden=true;
  let index=0;
  previous.onclick=()=>select(index-1);
  next.onclick=()=>select(index+1);
  function clear() {
    if (dispose) for (const button of layout.querySelectorAll(".graphic-preview,.graphic-thumb")) dispose(button);
    layout.hidden=true;
    nav.hidden=true;
  }
  function update(items,position,first=0,total=items.length) {
    const focusThumb=strip.contains(document.activeElement);
    clear();
    index=position;
    const photo=items[index-first];
    host.dataset.activePhoto=photo.id;
    host.dataset.owner=photo.owner?.id || "";
    if (host.matches(".base-followup__album,.base-followup__carousel")) host.dataset.photoIndex=String(index);
    host.dataset.photoCount=String(total);
    function renderContext() {
      layout.querySelector(".photo-filiation")?.remove();
      const direct=host.dataset.adjacentOwner;
      const links=photoFiliation(photo.owner,{records,context:direct ? [...context,direct] : context,open});
      if (links) layout.prepend(links);
      layout.classList.toggle("solo",!links && total===1);
    }
    galleryContext.set(host,renderContext);
    renderContext();
    const main=preview(photo,false);
    main.classList.add("graphic-preview");
    const caption=node("figcaption",null,"graphic-caption");
    caption.append(photoLink(photo.label?.trim() || "Fiche photographique","photos",photo.id,photoSheet ? null : open));
    if (photo.date) {
      const taken=node("time",date(photo.date));
      taken.dateTime=photo.date;
      caption.append(taken);
    }
    figure.replaceChildren(main,caption);
    strip.replaceChildren();
    bottom.hidden=nav.hidden=total===1;
    if (total>1) {
      const start=Math.max(0,Math.min(index-first-1,items.length-3));
      for (let i=start;i<Math.min(items.length,start+3);i++) {
        const thumb=preview(items[i],true);
        thumb.classList.add("graphic-thumb");
        thumb.setAttribute("aria-pressed",String(first+i===index));
        thumb.dataset.photoId=items[i].id;
        thumb.onclick=()=>select(first+i);
        strip.append(thumb);
      }
    }
    counter.textContent=(index+1)+" / "+total;
    previous.disabled=index===0;
    next.disabled=index===total-1;
    layout.hidden=false;
    if (focusThumb) strip.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  }
  return {update,clear,previous,next};
}

function emptyFollowup(family) {
  return node("small",({desordres:"Aucun désordre",observations:"Aucune observation",
    prestations:"Aucune prestation",photos:"Aucune photographie"})[family]+".","read-empty");
}

function followupCount(top,total) {
  const title=top.matches("h2,h3,h4") ? top : top.querySelector("h2,h3");
  const count=title.querySelector(".read-count,.count") || node("span",null,"read-count",title.ownerDocument);
  count.textContent=String(total);
  count.hidden=Number(total)===0;
  title.append(count);
}

// Les notes restent attachées aux lignes pour restituer une page hétérogène.
function followupScope(top,group) {
  const rows=[...group.querySelectorAll(".entity-relation-row")];
  const notes=rows.map(row=>row.querySelector(":scope > small"));
  const shared=notes[0]?.textContent && notes.every(note=>note?.textContent===notes[0].textContent);
  for (const note of notes) if (note) note.hidden=Boolean(shared);
  top.parentElement.querySelector(":scope > .followup-scope")?.remove();
  if (shared) top.after(node("small",notes[0].textContent,"followup-scope"));
}

function followupModes(top,list,album,controls,showPhotos=false) {
  const count=Number(album.dataset.photoCount || album.querySelector("[data-photo-count]")?.dataset.photoCount);
  const entries=list.querySelectorAll("[data-identity],[data-observation-id]");
  // L'arrivée d'une page supplémentaire peut rendre le contexte nécessaire à nouveau.
  const gallery=album.matches(".graphic-gallery") ? album : album.querySelector(".graphic-gallery");
  if (gallery) {
    const row=entries.length===1 && entries[0].dataset;
    const adjacent=row && (row.identity || "observations:"+row.observationId);
    if (adjacent) gallery.dataset.adjacentOwner=adjacent;
    else delete gallery.dataset.adjacentOwner;
    galleryContext.get(gallery)?.();
  }
  if (!count || entries.length<2) {
    album.hidden=false;
    return;
  }
  const tabs=controls || node("div",null,"base-followup__modes");
  if (!controls) {
    for (const label of ["Liste","Photographies"]) {
      const button=node("button",label);
      button.type="button";
      tabs.append(button);
    }
  }
  const options=[...tabs.querySelectorAll("button")];
  const select=photos=>{
    options.forEach((button,index)=>button.setAttribute("aria-pressed",String(index===Number(photos))));
    list.hidden=photos;
    album.hidden=!photos;
  };
  options.forEach((button,index)=>{
    button.textContent=index ? "Photographies · "+count : "Liste";
    button.onclick=()=>select(Boolean(index));
  });
  tabs.setAttribute("role","group");
  tabs.setAttribute("aria-label","Présentation du suivi");
  top.append(tabs);
  select(showPhotos);
  return tabs;
}

return {appendReadItem,date,urgency,heading,badges,readStates,observation,observationLink,sectionHeader,followupEntry,
  photoFiliation,photoOwner,photoGallery,unavailable,emptyFollowup,followupCount,followupScope,followupModes};
});
