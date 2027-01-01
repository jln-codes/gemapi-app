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

function focusAssociations(host) {
  const section=host.querySelector('[data-entity-port="composition"] .business-controls');
  if (!section) return;
  section.scrollIntoView({block:"start"});
  section.querySelector("select,button")?.focus({preventScroll:true});
}

function statusLabel(value) {
  return ({Planifié:"Planifiée",Terminé:"Terminée",Annulé:"Annulée"})[value] || value;
}

function longDate(value) {
  if (typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const day=new Date(value+"T00:00:00Z");
  return Number.isFinite(+day) && day.toISOString().startsWith(value)
    ? day.toLocaleDateString("fr-FR",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}) : "";
}

function readTitle(family,fields,fallback) {
  const name=fields.designation?.trim();
  if (name) return name;
  if (!["observations","prestations","photos"].includes(family)) return fallback;
  const label=family==="photos" ? "Photographie" :
    family==="prestations" && fields.type_prestation?.trim() || families[family];
  const start=longDate(fields.date_observation || fields.date_photo || fields.date_debut);
  const end=longDate(fields.date_fin);
  if (!start) return end ? label+" au "+end : label;
  return label+" du "+start+(end && start!==end ? " au "+end : "");
}

function jobContext(context,open) {
  if (!context) return null;
  const {principal,cibles=[]}=context;
  if (!principal && !cibles.length) return null;
  const box=node("div",null,"job-context");
  const target=item=>photoLink(item.libelle,item.famille,item.id,open);
  if (principal) {
    const row=node("div","Rattachée à ");
    row.append(target(principal));
    box.append(row);
  }
  if (cibles.length) {
    const row=node("div","Concerne · ");
    const names=node("span");
    cibles.forEach((item,index)=>{
      if (index) names.append(" · ");
      names.append(target(item));
    });
    if (cibles.length>2) {
      const n=cibles.filter(item=>item.famille==="desordres").length;
      const count=(v,unit)=>v ? v+" "+unit+(v>1?"s":"") : "";
      const more=node("details");
      more.append(node("summary",[count(cibles.length-n,"composant"),count(n,"désordre")].filter(Boolean).join(" · ")),names);
      row.append(more);
    } else row.append(names);
    box.append(row);
  }
  return box;
}

// Les pages de relations restent celles du service. Le seuil ne s'applique
// qu'aux lignes du panneau, jamais aux propriétaires accessibles en galerie.
function jobProgress(group,limit=3) {
  const entries=[...group.querySelectorAll(":scope > [data-identity]")];
  const bar=group.querySelector(":scope > .job-progress") || node("div",null,"job-progress");
  function display(max) {
    const shown=Math.min(max,entries.length);
    group.dataset.limit=String(max);
    entries.forEach((entry,index)=>{entry.hidden=index>=shown;});
    if (entries.length<=3) return;
    const label=node("small",shown+" sur "+entries.length);
    label.setAttribute("aria-live","polite");
    bar.replaceChildren(label);
    function control(text,next) {
      const button=node("button",text);
      button.type="button";
      button.onclick=()=>{
        display(next);
        bar.lastElementChild.focus({preventScroll:true});
      };
      bar.append(button);
    }
    if (shown>3) control("Réduire",3);
    if (shown<entries.length) control("Voir "+Math.min(5,entries.length-shown)+" de plus",shown+5);
    group.append(bar);
  }
  display(limit);
}

function bindReadMenu(trigger,operations,grid,terrain=false) {
  const doc=grid.ownerDocument;
  const choice=operations.querySelector(".graphic-layout");
  const pref="gemapi.consultation.paysage";
  function arrange(value) {
    grid.dataset.layout=value;
    syncLayout();
    for (const button of choice.querySelectorAll("button"))
      button.setAttribute("aria-pressed",String(button.dataset.layout===value));
  }
  function syncLayout() {
    const wide=grid.clientWidth>=660 && Boolean(grid.querySelector("[data-section=desordres],[data-section=prestations]"));
    grid.toggleAttribute("data-split",wide);
    choice.hidden=!wide;
    const obs=grid.querySelector("[data-section=observations]");
    const parent=grid.querySelector(wide && grid.dataset.layout==="B" ? ".read-main" : ".read-context");
    if (obs && parent && obs.parentElement!==parent) parent.append(obs);
    refresh();
  }
  function refresh() {
    trigger.hidden=!operations.querySelector("button:not(.graphic-layout button)") && (!choice || choice.hidden);
  }
  if (terrain && choice) {
    let saved;
    try { saved=localStorage.getItem(pref); } catch {}
    arrange(saved==="B" ? "B" : "C2");
    choice.onclick=event=>{
      const value=event.target.dataset.layout;
      if (!value) return;
      arrange(value);
      try { localStorage.setItem(pref,value); } catch {}
    };
    new ResizeObserver(syncLayout).observe(grid);
    new MutationObserver(syncLayout).observe(grid,{subtree:true,childList:true});
  }
  operations.setAttribute("popover","auto");
  trigger.popoverTargetElement=operations;
  trigger.onclick=()=>{}; // Le bouton est géré nativement, y compris dans la revue.
  const opened=()=>operations.matches(":popover-open");
  const position=()=>{
    const rect=trigger.getBoundingClientRect();
    operations.style.right=Math.max(6,doc.documentElement.clientWidth-rect.right)+"px";
    operations.style.top=Math.max(4,Math.min(rect.bottom+4,innerHeight-operations.offsetHeight-6))+"px";
  };
  operations.addEventListener("toggle",()=>{
    trigger.setAttribute("aria-expanded",String(opened()));
    if (opened()) {
      position();
      [...operations.querySelectorAll("button:enabled")].find(el=>el.getClientRects().length)?.focus({preventScroll:true});
      window.addEventListener("resize",position);
    } else window.removeEventListener("resize",position);
  });
  operations.addEventListener("click",event=>{
    if (opened() && event.target.closest("button")) operations.hidePopover();
  });
  new MutationObserver(refresh).observe(operations,{childList:true});
  refresh();
}

function readMenu(operations,grid,terrain=false) {
  const doc=grid.ownerDocument;
  operations.classList.add("graphic-menu");
  const trigger=node("button","⋮","graphic-more",doc);
  trigger.type="button";
  trigger.setAttribute("aria-label","Autres actions");
  trigger.setAttribute("aria-expanded","false");
  trigger.title="Autres actions";
  if (terrain) {
    const choice=node("div",null,"graphic-layout",doc);
    choice.append(node("small","Disposition",null,doc));
    for (const [value,name] of [["C2","Sections"],["B","Colonnes"]]) {
      const button=node("button",name,null,doc);
      button.type="button";
      button.dataset.layout=value;
      choice.append(button);
    }
    operations.prepend(choice);
  }
  bindReadMenu(trigger,operations,grid,terrain);
  return trigger;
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

function backIcon(button) {
  const doc=button.ownerDocument;
  const ns="http://www.w3.org/2000/svg";
  const icon=doc.createElementNS(ns,"svg");
  icon.setAttribute("viewBox","0 0 20 20");
  icon.setAttribute("width","20");
  icon.setAttribute("height","20");
  icon.setAttribute("aria-hidden","true");
  const path=doc.createElementNS(ns,"path");
  path.setAttribute("d","M16 10H4m5-5-5 5 5 5");
  path.setAttribute("fill","none");
  path.setAttribute("stroke","currentColor");
  path.setAttribute("stroke-width","1.5");
  path.setAttribute("stroke-linecap","round");
  path.setAttribute("stroke-linejoin","round");
  icon.append(path);
  button.classList.add("graphic-back");
  button.replaceChildren(icon);
}

function readStates(family,fields,partial) {
  const values=[];
  if (fields.statut) values.push(statusLabel(fields.statut));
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

function sectionAddition(header,control) {
  control.dataset.section="create-children";
  header.append(control);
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
  if (status) labels.append(node("span",statusLabel(status),"followup-status"));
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
    link.textContent="Fiche de l’observation ↗";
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
  if (item.prestation_id) return {family:"prestations",id:item.prestation_id,label:item.prestation,date:item.date_fin_prestation,
    from:item.date_debut_prestation,to:item.date_fin_prestation,contexte:item.contexte};
}

function photoLink(label,family,id,open) {
  if (!open || !id) return node("span",label);
  const link=node("button",label,"graphic-photo-link");
  link.type="button";
  link.setAttribute("aria-label",family==="photos" ? "Ouvrir la fiche photographique — "+label :
    "Ouvrir "+(families[family]?.toLocaleLowerCase("fr") || "la fiche")+" — "+label);
  link.dataset.destination=family+":"+id;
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
    const dates=family==="desordres" ? null : period(record || owner) || date(when);
    const row=node("div");
    row.dataset.photoRelation=key;
    if (levels.length>1) row.append(node("strong",families[family])," ");
    if (dates && name) row.append(node("span",dates)," ");
    row.append(photoLink(name || dates || families[family],family,id,open));
    block.append(row);
    const extra=jobContext(record?.contexte || owner.contexte,open);
    if (family==="prestations" && extra) block.append(extra);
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
    main.dataset.photoId=photo.id;
    main.classList.add("graphic-preview");
    const caption=node("figcaption",null,"graphic-caption");
    caption.append(photoLink(photo.label?.trim() || (longDate(photo.date) ? readTitle("photos",{date_photo:photo.date}) : "Fiche photographique"),"photos",photo.id,photoSheet ? null : open));
    if (photo.date && photo.label?.trim()) {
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

function patrimonyDisclosure(group) {
  const summary = group.querySelector("summary");
  summary.textContent = "+ Rattachement";
  summary.classList.add("read-add");
  return group;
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
  top.insertBefore(tabs, top.querySelector(":scope > :is(.read-add,[data-section=create-children])"));
  select(showPhotos);
  return tabs;
}

return {focusAssociations,readMenu,bindReadMenu,readTitle,jobContext,jobProgress,statusLabel,appendReadItem,date,urgency,heading,backIcon,badges,readStates,observation,observationLink,sectionHeader,sectionAddition,followupEntry,
  photoFiliation,photoOwner,photoGallery,unavailable,emptyFollowup,followupCount,followupScope,followupModes,patrimonyDisclosure};
});
