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
  const from=date(record.from), to=date(record.to);
  const period=from && to && from!==to ? from+" – "+to : from || to;
  const line=node("span",null,"followup-line");
  line.dataset.followup=identity;
  const fields=node("span",null,"followup-fields");
  line.append(fields);
  if (period) fields.append(node("span",period,"followup-date"));
  if (name) fields.append(node("span",name,"followup-name"));
  else {
    const fallback=node("span",families[family]+" sans désignation","followup-fallback");
    // Sans date non plus, un libellé reste nécessaire pour identifier la commande.
    fallback.classList.toggle("has-date",Boolean(period));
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

function photoFiliation(owner,{records,disorderIdFallback,observationId}={}) {
  if (!owner) return null;
  const block=node("div",null,"photo-filiation");
  const add=(family,id,label,observedAt)=>{
    if (!id) return;
    const record=records?.[family+":"+id];
    const designation=record ? record.designation : label;
    const when=date(observedAt || (family==="observations" ? record?.from : null));
    const row=node("div");
    row.dataset.photoRelation=family+":"+id;
    row.append(node("strong",families[family]));
    const value=[designation,when].filter(Boolean).join(" · ");
    if (value) row.append(node("span",value));
    block.append(row);
  };
  if (owner.family==="observations") {
    const disorderId=owner.disorderId || disorderIdFallback;
    add("desordres",disorderId,owner.disorder);
  }
  if (owner.id!==observationId) add(owner.family,owner.id,owner.label,owner.date);
  return block.childElementCount ? block : null;
}

function photoOwner(item) {
  if (item.observation_id) return {family:"observations",id:item.observation_id,label:item.observation,
    date:item.date_observation,disorderId:item.desordre_id,disorder:item.desordre};
  if (item.prestation_id) return {family:"prestations",id:item.prestation_id,label:item.prestation};
}

function photoNavigation() {
  const nav=node("div",null,"graphic-photo-nav");
  const previous=node("button","‹"), next=node("button","›"), counter=node("span");
  previous.type=next.type="button";
  previous.setAttribute("aria-label","Photo précédente");
  next.setAttribute("aria-label","Photo suivante");
  counter.setAttribute("aria-live","polite");
  nav.append(previous,counter,next);
  function update(index,total) {
    counter.textContent=(index+1)+" / "+total;
    previous.disabled=index===0;
    next.disabled=index===total-1;
  }
  return {nav,previous,next,counter,update};
}

function photoCaption(caption,photo,relations) {
  caption.classList.add("graphic-caption");
  const title=node("strong",photo.label || "Photographie");
  caption.replaceChildren(title);
  if (photo.date) {
    const taken=node("time","Date de prise de vue · "+date(photo.date));
    taken.dateTime=photo.date;
    caption.append(taken);
  }
  if (photo.commentaire) caption.append(node("span",photo.commentaire));
  const links=photoFiliation(photo.owner,relations);
  if (links) caption.append(links);
  return caption;
}

// Les hôtes fournissent leurs boutons pour conserver identité, droits et provenance.
function followupModes(top,list,album,controls,showPhotos=false) {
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
    button.textContent=index ? "Photographies" : "Liste";
    button.onclick=()=>select(Boolean(index));
  });
  tabs.setAttribute("role","group");
  tabs.setAttribute("aria-label","Présentation du suivi");
  top.append(tabs);
  select(showPhotos);
  return tabs;
}

return {appendReadItem,date,urgency,heading,badges,readStates,photoNavigation,observation,sectionHeader,followupEntry,photoFiliation,photoCaption,photoOwner,followupModes};
});
