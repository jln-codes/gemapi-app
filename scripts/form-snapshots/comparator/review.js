/* Adaptation autonome du comparateur 02A. Les contrôles gardent leur provenance DOM. */
const get = id=>document.getElementById(id);
const selectors = Object.fromEntries(["family","object","mode","interface","layout"].map(id=>[id,get(id)]));
const modes = {creation:"Création",consultation:"Consultation",edition:"Édition"};
const {interfaces,cells,issues} = reviewData;
const followupReview = reviewData.profile==="followup";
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

function showPhoto(photo,cell) {
  const item = node("div");
  if (photo.src) {
    const image=node("img",null,"snapshot-photo-full");
    image.src=photo.src; image.alt=photo.label ?? "";
    item.append(image);
  }
  const taken=date(photo.date);
  for(const value of [cell && taken ? "Prise de vue · "+taken : taken,photo.commentaire])
    if(value!=null) item.append(node("p",value));
  const related=cell && photoFiliation(photo,cell);
  if (related) item.append(related);
  show(photo.label || "Photographie",item);
}

function showHistory(label,rows,cell,variant) {
  const list=node("div",null,"snapshot-history");
  if (variant && followupReview) list.classList.add(variant,"followup-review");
  for (const row of rows) {
    const entry=node("details");
    const summary=node("summary");
    const content=cell && followupEntry(cell,"observations:"+row.id);
    summary.append(content || [date(row.date),row.label,row.urgence].filter(value=>value!=null).join(" · "));
    entry.append(summary);
    for (const value of [row.commentaire,row.suite]) if(value!=null) entry.append(node("p",value));
    if (content && row.photos.length) entry.append(compactGallery(row.photos));
    for (const photo of content ? [] : row.photos) {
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

function mapPreview(map,origin) {
  if (!map) return node("p","Aperçu cartographique indisponible","small");
  const frame=node("figure",null,"snapshot-map");
  if (origin) frame.dataset.mapOrigin=origin;
  const image=node("img"); image.src=map.src; image.alt="Aperçu cartographique";
  image.width=map.width; image.height=map.height;
  frame.append(image);
  return frame;
}

function excluded(action,cell) {
  if (cell.mode!=="consultation") return null;
  if (cell.interface!=="base" && consultationPolicy.locationLabels.includes(action.label))
    return "Retour à la carte";
  if (cell.interface.startsWith("pwa-") && consultationPolicy.reportLabels.includes(action.label))
    return "Rapport réservé au Desktop";
  return null;
}

function fromSource(value,cell,prefix) {
  if (typeof value==="string") return document.createTextNode(value);
  if (Object.hasOwn(value,"map")) {
    if (cell.mode==="consultation" && !consultationPolicy.mapHosts.includes(cell.interface)) return null;
    return mapPreview(value.map,cell.interface);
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
    if (method==="history") return showHistory(action.label,cell.source.readings.history,
      followupReview ? cell : null,el.closest(".variant")?.dataset.variant);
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
    const caption=figure.querySelector("figcaption");
    const timestamp=caption.querySelector("time") || node("time");
    const annotation=caption.querySelector("span") || node("span");
    const originalButtons=caption.querySelector(".base-followup__actions");
    const filiation=followupReview ? node("div") : null;
    const commandRoles=["photo","owner","disorder"].filter(role=>{
      if (role==="photo") return true;
      const owner=photos[0].owner;
      if (role==="disorder") return owner?.disorderId && cell.family!=="desordres";
      if (owner?.family==="observations") return owner.id!==host.dataset.galleryFor && cell.family!=="observations";
      return owner?.family==="prestations" && cell.family!=="prestations";
    });
    caption.append(timestamp,annotation);
    if (filiation) caption.append(filiation);
    if (originalButtons) caption.append(originalButtons);
    let index=0;
    function select(position) {
      index=position;
      const photo=photos[index];
      host.dataset.activePhoto=photo.id;
      host.dataset.owner=photo.owner?.id || "";
      const title=photo.label || "Photographie";
      if (label) label.textContent=title;
      timestamp.textContent=photo.date ? (followupReview ? "Prise de vue · " : "")+date(photo.date) : "";
      annotation.textContent=photo.commentaire ?? "";
      const related=filiation && photoFiliation(photo,cell);
      if (filiation) filiation.replaceChildren(...(related ? [related] : []));
      for (const [i,action] of [...(originalButtons?.querySelectorAll("button") || [])].entries()) {
        const owner=action.getAttribute("aria-label")!=="Ouvrir la fiche photographique";
        const role=followupReview ? commandRoles[i] : owner ? "owner" : "photo";
        const target=role==="disorder" ? (photo.owner?.disorderId &&
          {id:photo.owner.disorderId,label:photo.owner.disorder}) : role==="owner" ? photo.owner : photo;
        action.hidden=!target;
        if (!target) continue;
        action.dataset.target=target.id;
        if (owner) action.textContent=(target.label || "Fiche d’origine")+" ↗";
        action.setAttribute("aria-label",owner ? "Ouvrir "+action.textContent : "Ouvrir la fiche photographique");
        if (followupReview && role==="owner" && !target.label && target.family==="observations")
          action.textContent="Fiche de l’observation";
        action.onclick=()=>show(followupReview ? action.getAttribute("aria-label") : action.textContent,
          node("p",target.label || title));
      }
      if (counter) counter.textContent=(index+1)+" / "+photos.length;
      if (previous) previous.disabled=index===0;
      if (next) next.disabled=index===photos.length-1;
      // Le service livre les miniatures des autres images dans l'ordre de la galerie.
      thumbnails.forEach((thumbnail,i)=>{
        const target=i<index ? i : i+1;
        const other=photos[target];
        if (!other) return;
        const image=node("img");
        image.alt=other.label || "Photographie";
        if (other.src) image.src=other.src;
        thumbnail.setAttribute("aria-label","Sélectionner · "+image.alt);
        thumbnail.onclick=()=>select(target);
        thumbnail.replaceChildren(other.src ? image : node("span","Indisponible"));
      });
      if (!picture) return;
      picture.disabled=!photo.src;
      picture.setAttribute("aria-label","Ouvrir en grand · "+title);
      const image=node("img",null,"photo"); image.alt=title;
      if (photo.src) image.src=photo.src;
      picture.replaceChildren(photo.src ? image : node("span","Original indisponible"));
    }
    if (picture) picture.onclick=()=>showPhoto(photos[index],followupReview ? cell : null);
    if (previous) previous.onclick=()=>select(index-1);
    if (next) next.onclick=()=>select(index+1);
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
      carousel.hidden=tab!==tabs.at(-1);
      readings.hidden=!carousel.hidden;
    });
  }
}

function sourceElement(tree,attribute,value) {
  if (tree?.attr?.[attribute]===value) return tree;
  for (const child of tree?.children || []) {
    const found=sourceElement(child,attribute,value);
    if (found) return found;
  }
}
const textOf=el=>el?.textContent.trim();
const all=(root,selector)=>[...root.querySelectorAll(selector)];
const fr=(value,digits=0)=>value.toLocaleString("fr-FR",{minimumFractionDigits:digits,maximumFractionDigits:digits});
function area(value) {
  const [scale,unit,digits]=value<10000 ? [1,"m²",0] : value<1000000 ? [10000,"ha",2] : [1000000,"km²",2];
  return (value>0 && value<0.5 ? "< 1" : fr(value/scale,digits))+" "+unit;
}

function section(key,title,grouped=true) {
  const block=node("section",null,grouped?"block grouped":"block");
  block.dataset.section=key;
  if (title) block.append(node("h3",title));
  return block;
}

function otherSource(cell,host) {
  const peer=cells[[cell.family,cell.id,cell.mode,host].join(":")]?.source;
  return peer && JSON.stringify(peer.detail)===JSON.stringify(cell.source.detail) &&
    JSON.stringify(peer.capabilities)===JSON.stringify(cell.source.capabilities) ? peer : null;
}

// Le champ de validation est une métadonnée de suivi, distincte du
// signalement opérationnel d’une fiche ou d’un tracé restant à vérifier.
const validationFields=[
  {key:"valid",label:"Validation de la fiche",alert:"À vérifier"},
  {key:"valide",label:"Validation du tracé",alert:"Géométrie à vérifier"},
];
const validationLabels=new Set(["Validé","Validée","Valide","Validation métier",
  "Validation de la fiche","Validation du tracé","Validation géométrique"]);
function validationStates(fields) {
  return validationFields.filter(({key})=>Object.hasOwn(fields,key)).map(({key,label,alert})=>({
    key,label,value:fields[key]===true ? "Validée" : fields[key]===false ? "À vérifier" : "Non renseignée",
    alert:fields[key]===false ? alert : null,
  }));
}

function identity(source,cell) {
  const {detail,witness}=cell.source;
  const fields=detail.champs;
  const head=source.querySelector("header");
  const path=source.querySelector(".heritage-path,.terrain-sheet__path");
  const mobile=cell.interface.startsWith("pwa-");
  const card=node("div",null,"heading");
  const kind=source.querySelector(".entity-form__kind") ||
    sourceElement(otherSource(cell,"carte")?.tree,"class","entity-form__kind");
  const family=kind?.textContent || kind?.children?.[0] || cell.label;
  if (mobile) {
    head.querySelector("h2").textContent=family;
    const connection=head.querySelector(".terrain-sheet__connection");
    if (connection) {
      connection.title=connection.getAttribute("aria-label");
      head.append(connection);
    }
  } else card.append(node("span",family,"kind"));
  if (path?.querySelector("button")) {
    if (textOf(path.lastElementChild)===witness.label && path.lastElementChild.matches("span")) path.lastElementChild.remove();
    card.append(path);
  }
  card.append(node("h1",witness.label));
  const badges=node("div",null,"states");
  function state(label,role) { badges.append(node("span",label,role)); }
  for (const validation of followupReview ? [] : validationStates(fields)) if (validation.alert)
    state(validation.alert,"validation");
  if (fields.statut) state(fields.statut,"status");
  const status=sourceElement(otherSource(cell,"base")?.tree,"data-section","disorder-current");
  const archive=status?.children.find(item=>item.tag==="p")?.children[0];
  if ((followupReview && cell.family==="desordres" && fields.date_fin) ||
      archive==="Archivé" || textOf(source.querySelector(".terrain-sheet__state"))?.includes("Archivé le"))
    state("Archivé","archived");
  if (detail.historique_partiel) state("Historique partiel","archived");
  else if (fields.urgence_recente) state(followupReview && fields.urgence_recente==="Sans observation" ?
    fields.urgence_recente : "Urgence · "+fields.urgence_recente,"urgency");
  if (badges.childElementCount) card.append(badges);
  if (mobile) return card;
  const actions=node("div",null,"entity-actions");
  const buttons=followupReview ? [...all(head,"button"),...all(source,".entity-form__command-bar button")]
    : all(source,"header button,.entity-form__command-bar button,.base-detail__column > button");
  const close=buttons.find(btn=>btn.getAttribute("aria-label")?.startsWith("Fermer"));
  actions.append(...buttons);
  if (close) actions.append(close);
  head.replaceChildren(card,actions);
}

// Qualifications de présentation complémentaires aux champs rendus par les descripteurs.
const structural={type_ecoulement:"Type d’écoulement",classement:"Classement",
  niveau_protection:"Niveau de protection",population_protegee:"Population protégée"};
const labels={"Type ecoulement":"Type d’écoulement","Niveau protection":"Niveau de protection",
  "Population protegee":"Population protégée",Insee:"Code INSEE",Categorie:"Catégorie",Unite:"Unité",
  "Type geometrie":"Type de géométrie","Cours eau":"Cours d’eau"};
function pair(label,value) {
  const field=node("div");
  field.append(node("dt",label),node("dd",value==null?"Non renseigné":String(value)));
  if (["Description","Commentaire","Période","Type de désordre"].includes(label) || String(value).length>54) field.className="wide";
  return field;
}

function characteristics(source,cell) {
  const fields=cell.source.detail.champs;
  const values=new Map();
  const grouped=new Set([...validationLabels,"Urgence actuelle","Statut","Date de début","Date de fin",
    "Unité","Quantité déclarée","Localisation"]);
  for (const [key,label] of Object.entries(structural))
    if (Object.hasOwn(fields,key)) values.set(label,fields[key]);
  const fieldsSelector=":is([data-section=characteristics],[data-section=geometry]) :is(dt,.entity-form__label)";
  const desktop=cell.interface.startsWith("pwa-") && otherSource(cell,"carte");
  const fieldRows=root=>all(root,fieldsSelector).filter(label=>!label.closest("[data-spatial-read]"))
    .map(label=>({label:textOf(label),value:textOf(label.nextElementSibling)}));
  const descriptorSource=desktop && !cell.source.readings.compactFields
    ? fromSource(desktop.tree,{...cell,source:desktop},"descriptors-") : null;
  for (const row of [...(descriptorSource ? fieldRows(descriptorSource) : []),
    ...(cell.source.readings.compactFields || []),...fieldRows(source)]) {
    const name=labels[row.label] || row.label;
    if (grouped.has(name) || /^(Surface |Longueur )/.test(name)) continue;
    values.set(name,row.value==="Non renseigné" ? null : row.value);
  }
  // Présentation terrain : un champ retiré du DOM peut être présent dans les
  // données métier. Les libellés sont communs, jamais liés à une famille témoin.
  if (cell.interface!=="base") for (const [field,label] of Object.entries({
      commentaire:"Commentaire",direction:"Direction",source:"Origine de la donnée"}))
    if (Object.hasOwn(fields,field) && fields[field]==null && !values.has(label)) values.set(label,null);
  if (fields.quantite!=null) {
    const quantity=fields.quantite.toLocaleString("fr-FR",{maximumFractionDigits:12});
    values.set("Quantité déclarée",[quantity,fields.unite].filter(Boolean).join(" "));
  }
  else if (fields.unite) values.set("Unité",fields.unite);
  if (fields.date_debut && fields.date_fin) values.set("Période",date(fields.date_debut)+" – "+date(fields.date_fin));
  else if (fields.date_debut || fields.date_fin)
    values.set(fields.date_debut ? "Date de début" : "Date de fin",date(fields.date_debut || fields.date_fin));
  const historic=cell.family==="prestations" ? " historique" : "";
  if (Number.isFinite(fields.longueur_m)) values.set("Longueur"+historic,fr(fields.longueur_m)+" m");
  if (Number.isFinite(fields.surface_m2)) values.set("Superficie"+historic,area(fields.surface_m2));
  const grid=node("dl");
  const missing=node("dl");
  for (const [label,value] of values) {
    const target=value==null && !Object.values(structural).includes(label) ? missing : grid;
    target.append(pair(label,value));
  }
  const block=section("characteristics","Caractéristiques",false);
  if (grid.childElementCount) block.append(grid);
  if (missing.childElementCount) {
    const optional=node("details",null,"missing");
    optional.append(node("summary","Champs non renseignés · "+missing.childElementCount),missing);
    block.append(optional);
  }
  if (block.childElementCount>1) return block;
}

// Un aperçu hérité réutilise le PNG IGN du même objet et de la même lecture.
// Pas de carte d’un autre témoin ni de géométrie reconstruite pour la maquette.
function sourceMap(tree) {
  if (!tree || typeof tree!=="object") return null;
  if (tree.map) return tree.map;
  for (const child of tree.children || []) {
    const map=sourceMap(child);
    if (map) return map;
  }
  return null;
}

function geography(source,cell) {
  const spatial=source.querySelector("[data-spatial-read]");
  let map=source.querySelector(".snapshot-map");
  const terrain=cell.interface.startsWith("pwa-");
  if (terrain && !map && cell.source.detail.geometry) {
    const preview=sourceMap(otherSource(cell,"base")?.tree);
    map=preview ? mapPreview(preview,"base") :
      node("p","Aperçu cartographique indisponible","map-unavailable");
  }
  const origin=all(source,"[data-section=geometry] :is(dt,.entity-form__label)").find(el=>textOf(el)==="Localisation");
  const value=textOf(origin?.nextElementSibling);
  const scope=value==="Emprise patrimoniale déclarée" ? "Emprise déclarée" :
    value==="Géométrie propre, indépendante du parent" ? "" : value;
  // L’extrait DOM peut contenir des centaines de sommets. La maquette ne
  // reprend que les positions calculées sur la géométrie réelle du témoin.
  const key=[cell.family,cell.id,cell.mode,cell.interface].join(":");
  const points=reviewData.coordinateSummaries?.[key] || [];
  const coords=points.length || cell.source.detail.geometry ? node("details",null,"coordinate-readout") : null;
  if (coords) {
    coords.append(node("summary","Coordonnées"));
    if (points.length) {
      const grid=node("div",null,"pairs");
      const {crs,xy}=points[0];
      grid.classList.toggle("geographic-only",!xy);
      grid.append(node("strong","Position"));
      if (xy) grid.append(node("strong","X / Y · "+crs));
      grid.append(node("strong","Lat. / Lon. · EPSG:4326"));
      for (const {label,lonlat,xy} of points) {
        const name=node("span",label);
        if (label==="Centre") name.title="Centre de l’emprise globale";
        name.dataset.coordinateLabel=label;
        grid.append(name);
        if (xy) grid.append(node("span",xy.map(n=>fr(n)).join(" / ")));
        grid.append(node("span",[fr(lonlat[1],5),fr(lonlat[0],5)].join(" / ")));
      }
      coords.dataset.origin="geometry";
      coords.append(grid);
    } else coords.append(node("p","Coordonnées indisponibles","small"));
  }
  const markers=spatial ? all(spatial,"p") : [];
  const block=section("geometry",markers.length ? "Repérage" : map && (coords || scope) ? "Localisation" : null,false);
  if (scope) block.append(node("strong",scope,"origin"));
  block.append(...markers);
  if (map) block.append(map);
  if (coords) block.append(coords);
  if (block.childElementCount===1 && !markers.length && !map) {
    block.className="single";
    if (coords && !scope) block.classList.add("coordinate-only");
  } else if (block.childElementCount===1 && !markers.length && !terrain) block.className="single";
  if (block.childElementCount) return block;
}

const followups={desordres:["Désordre","Désordres"],observations:["Observation","Observations directes"],
  prestations:["Prestation","Prestations"],photos:["Photo","Photographies"]};

function relationGroups(source,cell,sections) {
  const base=otherSource(cell,"base");
  const records=[...cell.source.relations];
  const groups=new Map();
  const used=new Map();
  const titles={enfants:"Patrimoine rattaché",relations:"Relations"};
  // Reprendre les noms de groupes Desktop également pour les listes plates terrain.
  const names=new Map();
  function readGroups(item) {
    if (base && item?.attr?.class==="entity-relation-group") {
      const title=item.children.find(child=>child.tag==="h4")?.children[0];
      for (const row of item.children.filter(child=>child.attr?.class?.includes("entity-relation-row"))) {
        const label=row.children.find(child=>child.tag==="button")?.children[0];
        const kinds=new Set(base.relations.filter(entry=>entry.libelle===label).map(entry=>entry.famille));
        if (kinds.size===1) names.set([...kinds][0],title);
      }
    } else item?.children?.forEach(readGroups);
  }
  readGroups(base?.tree);
  for (const row of all(source,".entity-relation-row")) {
    const button=row.querySelector("button");
    const headingNode=row.closest(".entity-relation-group")?.querySelector("h4");
    const labelHeading=followupReview ? headingNode?.cloneNode(true) : headingNode;
    if (followupReview) labelHeading?.querySelector(".read-count")?.remove();
    const heading=textOf(labelHeading);
    const index=records.findIndex(item=>!item.liens.includes("Parent direct") &&
      (row.dataset.identity ? row.dataset.identity===item.famille+":"+item.id : item.libelle===textOf(button)));
    const record=index<0 ? null : records.splice(index,1)[0];
    const kind=record?.famille;
    const direct=record?.liens.includes("Enfant direct");
    const isFollowup=followups[kind] && (!followupReview || kind!=="observations" || direct);
    const key=isFollowup ? kind : direct ? "enfants" : "relations";
    const name=heading || names.get(kind) || "Objets liés";
    const identity=record && kind+":"+record.id;
    if (identity) {
      if (used.has(identity)) {
        const first=used.get(identity);
        for (const detail of all(row,"small")) if (!first.textContent.includes(textOf(detail))) first.append(detail);
        omit(row,"Même famille et même identifiant dans la liste");
        continue;
      }
      used.set(identity,row);
      row.dataset.identity=identity;
      row.dataset.link=record.liens.join(" · ");
      const info=base?.relations.find(entry=>entry.id===record.id && entry.famille===kind);
      const latest=cell.source.detail.derniere_observation;
      if (followupReview) followupLink(button,cell,identity);
      else if (kind==="observations" && latest?.id===record.id && latest.date_observation)
        button.append(node("small",date(latest.date_observation)));
      if (!followupReview && info?.start) button.append(node("small",[date(info.start),date(info.end)].filter(Boolean).join(" – ")));
    }
    const groupId=key+":"+(kind||name);
    if (!groups.has(groupId)) {
      const group=node("div",null,"entity-relation-group");
      if (titles[key] && name) group.append(node("h4",name));
      groups.set(groupId,group);
      sections[key] ??=section(key,titles[key]);
      sections[key].append(group);
    }
    groups.get(groupId).append(row);
  }
  for (const group of groups.values()) group.querySelector("h4")?.append(node("span",String(group.querySelectorAll(".entity-relation-row").length),"count"));
}

function omit(container,reason) {
  for (const el of container.matches("button") ? [container] : all(container,"button")) el.dataset.omitted=reason;
  container.hidden=true;
}

// Les anciens extraits peuvent être complétés sans nouvelle capture, à identité,
// lecture, capacités et relations identiques. Les nouveaux extraits portent leurs
// albums et leurs historiques indépendamment du DOM de l’application.
function compactReadings(cell) {
  if (cell.mode!=="consultation" || cell.interface==="base") return null;
  const own=cell.source;
  const compatible=["carte","pwa-portrait","pwa-paysage","base"]
    .filter(host=>host!==cell.interface).map(host=>otherSource(cell,host))
    .filter(peer=>peer && JSON.stringify(peer.relations.map(({start,end,...row})=>row))===
      JSON.stringify(own.relations.map(({start,end,...row})=>row)));
  // Ne pas importer de médias d’un dossier partiel ou d’une autre lecture.
  const peers=own.detail.historique_partiel ? [] : compatible.filter(peer=>!peer.detail.historique_partiel);
  const sources=[own,...peers];
  const direct=own.relations.filter(row=>row.famille==="observations" && row.liens.includes("Enfant direct"));
  const historyRows=(sources.find(peer=>peer.readings.history?.length)?.readings.history || [])
    .map(row=>{
      const matches=direct.filter(link=>row.id ? link.id===row.id : link.libelle===row.label);
      if (matches.length!==1) return null;
      const owner={family:"observations",id:matches[0].id,
        label:followupReview ? own.followup?.["observations:"+matches[0].id]?.designation : row.label};
      return {...row,id:owner.id,photos:row.photos.map(photo=>({...photo,
        owner:followupReview ? {...photo.owner,...owner,date:row.date} : owner}))};
    }).filter(Boolean);
  const distinct=rows=>[...new Map(rows.map(row=>[row.id,row])).values()];
  const history=distinct(historyRows).sort((a,b)=>(b.date || "").localeCompare(a.date || "") || a.id.localeCompare(b.id));
  const media=sources.flatMap(peer=>[...Object.values(peer.galleries || {}).flat(),
    ...Object.values(peer.readings.compactAlbums || {}).flat()]);
  function fromAlbum(group) {
    const album=sources.find(peer=>Array.isArray(peer.readings.compactAlbums?.[group]))?.readings.compactAlbums[group] ??
      sources.find(peer=>Array.isArray(peer.galleries?.[group]))?.galleries[group];
    return album ? distinct(album) : [];
  }
  const photos=Array.isArray(own.detail.photos) ? own.detail.photos.map(photo=>{
    const preview=media.find(item=>item.id===photo.id && item.src);
    return {id:photo.id,label:photo.libelle,date:photo.champs?.date_photo,commentaire:photo.champs?.commentaire,
      src:preview?.src || null,owner:{family:cell.family,id:cell.id,label:own.detail.libelle}};
  }) : [];
  return {history,complete:history.length===direct.length && !own.detail.historique_partiel,
    albums:{photos,desordres:fromAlbum("desordres"),prestations:fromAlbum("prestations")}};
}

function compactGallery(photos,{owner=false,origin,cell,observationId}={}) {
  if (!photos.length) return null;
  const host=node("div",null,"compact-gallery");
  const links=all(origin || host,".read-photo button:not(.read-preview)");
  const picture=origin?.querySelector(".read-preview") || node("button");
  picture.type="button";
  picture.className="compact-picture";
  const caption=node("div",null,"compact-caption");
  const roles=photo=>[
    cell?.family!=="photos" && ["photo",photo],
    photo.owner?.disorderId && cell?.family!=="desordres" &&
      ["disorder",{id:photo.owner.disorderId,label:photo.owner.disorder}],
    photo.owner && photo.owner.id!==observationId &&
      cell?.family!==photo.owner.family && ["owner",photo.owner],
  ].filter(Boolean);
  const linkRoles=roles(photos[0]).map(([role])=>role);
  const originalThumbnails=all(origin || host,".terrain-sheet__photos button");
  const nav=node("div",null,"compact-nav");
  const previous=node("button","‹"), next=node("button","›"), counter=node("span");
  previous.type=next.type="button";
  previous.setAttribute("aria-label","Photo précédente");
  next.setAttribute("aria-label","Photo suivante");
  nav.append(previous,counter,next);
  const strip=node("div",null,"compact-thumbnails");
  const thumbnails=photos.length>1 && (photos.length<=4 || originalThumbnails.length) ? photos.map((photo,i)=>{
    const button=originalThumbnails[i] || node("button");
    button.type="button";
    button.dataset.photoId=photo.id;
    button.setAttribute("aria-label","Sélectionner · "+(photo.label || "Photographie"));
    const image=node("img");
    image.alt=photo.label || "Photographie";
    if (photo.src) image.src=photo.src;
    button.replaceChildren(photo.src ? image : node("span","Indisponible"));
    button.onclick=()=>select(i);
    strip.append(button);
    return button;
  }) : [];
  let index=0;
  function select(i) {
    index=i;
    const photo=photos[i], label=photo.label || "Photographie";
    host.dataset.activePhoto=photo.id;
    host.dataset.owner=photo.owner?.id || "";
    const image=node("img");
    image.alt=label;
    if (photo.src) image.src=photo.src;
    picture.replaceChildren(photo.src ? image : node("span","Aperçu indisponible"));
    picture.setAttribute("aria-label","Ouvrir en grand · "+label);
    picture.disabled=!photo.src;
    caption.replaceChildren(node("strong",label));
    if (photo.date) caption.append(node("small",(followupReview ? "Prise de vue · " : "")+date(photo.date)));
    if (followupReview && photo.commentaire) caption.append(node("small",photo.commentaire));
    if (followupReview) {
      const related=photoFiliation(photo,cell,observationId);
      if (related) caption.append(related);
    } else if (owner && !links.length && (photo.owner?.label || photo.owner?.disorder)) caption.append(node("small",
      [photo.owner.disorder,photo.owner.label].filter(Boolean).join(" · ")));
    if (!followupReview && photo.commentaire) caption.append(node("small",photo.commentaire));
    for (const [j,link] of links.entries()) {
      const role=linkRoles[j];
      const target=roles(photo).find(([kind])=>kind===role)?.[1];
      link.hidden=!target;
      if (target) {
        const label=role==="photo" ? "Fiche photographique" : target.label ||
          (role==="disorder" ? "Désordre" : followups[target.family]?.[0] || "Fiche d’origine");
        link.textContent=label;
        link.dataset.target=target.id;
        link.onclick=()=>show(label,node("p","Commande de l’application représentée pour la revue."));
      }
      caption.append(link);
    }
    counter.textContent=(index+1)+" / "+photos.length;
    thumbnails.forEach((button,j)=>button.setAttribute("aria-pressed",String(i===j)));
    previous.disabled=index===0;
    next.disabled=index===photos.length-1;
  }
  picture.onclick=()=>showPhoto(photos[index],cell);
  previous.onclick=()=>select(index-1);
  next.onclick=()=>select(index+1);
  host.append(picture,caption);
  if (thumbnails.length && photos.length<=4) host.append(strip);
  else if (photos.length>1) {
    host.append(nav);
    if (thumbnails.length) {
      const miniatures=node("details");
      miniatures.append(node("summary","Miniatures"),strip);
      host.append(miniatures);
    }
  }
  select(0);
  return host;
}

function compactObservation(panel,top,model,last,history,cell) {
  if (!model.history.length || !model.complete) return false;
  if (followupReview) {
    const visit=last?.querySelector(".terrain-sheet__visit-link");
    const photos=last?.querySelector(".read-album");
    const list=node("div",null,"followup-list compact-observation");
    const single=model.history.length===1;
    for (const [index,row] of model.history.entries()) {
      const entry=node(single ? "div" : "details",null,single ? "compact-observation" : "base-followup__observation");
      entry.dataset.observationId=row.id;
      const identity=followupEntry(cell,"observations:"+row.id);
      if (single) {
        entry.append(identity);
        if (visit) {
          visit.textContent="Fiche de l’observation";
          entry.append(visit);
        }
      } else {
        const summary=node("summary");
        summary.append(identity);
        entry.append(summary);
        if (index===0 && visit) {
          visit.textContent="Fiche de l’observation";
          entry.append(visit);
        }
      }
      if (row.commentaire) entry.append(node("p",row.commentaire));
      if (row.suite) entry.append(node("p","Suite à apporter · "+row.suite));
      const album=compactGallery(row.photos,{origin:index===0 ? photos : null,cell,observationId:row.id});
      if (album) entry.append(album);
      list.append(entry);
    }
    foldFollowup(list,[...list.children]);
    for (const group of all(panel,".entity-relation-group")) {
      omit(group,"Relations accessibles dans la liste des observations");
      group.remove();
    }
    if (history) omit(history,single ? "Observation présentée directement" : "Historique présenté dans la fiche");
    if (last) omit(last,"Observations présentées dans la liste commune");
    top.firstChild.append(node("span",String(model.history.length),"count"));
    panel.append(list);
    const album=!single && compactGallery(model.history.flatMap(row=>row.photos),{cell});
    if (album) {
      panel.append(album);
      followupModes(top,list,album);
    }
    return true;
  }
  const latest=model.history[0];
  const visit=last?.querySelector(".terrain-sheet__visit-link");
  const latestRow=panel.querySelector('[data-identity="observations:'+latest.id+'"]');
  const link=latestRow?.querySelector("button") || visit || node("button",latest.label);
  link.type="button";
  if (!link.hasAttribute("data-source-command"))
    link.onclick=()=>showHistory(latest.label,[latest]);
  link.classList.add("terrain-sheet__visit-link");
  link.textContent=latest.label;
  const current=node("div",null,"compact-observation");
  current.dataset.observation=latest.id;
  current.append(node("strong","Dernière observation"),node("small",date(latest.date)),link);
  for (const value of [latest.commentaire,latest.suite && "Suite à apporter · "+latest.suite])
    if (value) current.append(node("p",value));
  const gallery=compactGallery(latest.photos);
  if (gallery) current.append(gallery);
  for (const group of all(panel,".entity-relation-group")) {
    omit(group,"Relations accessibles dans l’historique commun");
    group.remove();
  }
  if (last) omit(last,"Dernière observation et galerie communes");
  const action=history || node("button");
  action.type="button";
  action.textContent="Historique · "+model.history.length;
  action.dataset.proposalCommand="history";
  action.onclick=()=>showHistory("Historique des observations",model.history);
  current.append(action);
  top.firstChild.append(node("span",String(model.history.length),"count"));
  panel.append(current);
  return true;
}

function followupSections(source,cell,context) {
  const sections={};
  const creations={};
  const compact=compactReadings(cell);
  const create=source.querySelector("[data-section=create-children]");
  const sectionCreates=followupReview ? [".read-section-header > .read-add",
    "[data-section=suivi] > header > .base-followup__command",
    "[data-section=photos-prestation] > header > .base-followup__command",
    "[data-section=photos] > header > .base-followup__command"] : [];
  for (const button of all(source,["[data-section=create-children] button",".base-followup__modes .base-followup__command",
    ...sectionCreates].join(","))) {
    const label=textOf(button).replace(/^\+ /,"");
    const key=Object.keys(followups).find(key=>followups[key][0]===label);
    if (!key) continue;
    button.textContent="+ "+label;
    creations[key]=button;
    button.remove();
  }
  relationGroups(source,cell,sections);
  const remaining=create && all(create,"button");
  if (remaining?.length===1) {
    remaining[0].textContent="+ "+textOf(remaining[0]);
    if (sections.enfants) sections.enfants.firstElementChild.after(remaining[0]);
    else context.append(remaining[0]);
  } else if (remaining?.length) {
    create.querySelector("summary").textContent="Ajouter au patrimoine";
    create.open=false;
    if (sections.enfants) sections.enfants.firstElementChild.after(create);
    else context.append(create);
  }
  const last=source.querySelector(".terrain-sheet__last");
  const history=followupReview ? all(source,"[data-section=observations] button[data-source-command]").find(button=>
    cell.source.readouts[button.dataset.sourceCommand]==="history") : source.querySelector(".terrain-sheet__row");
  const current=source.querySelector("[data-section=disorder-current] button");
  const timeline=source.querySelector(".base-followup__timeline");
  const photos=source.querySelector(".terrain-sheet__content > .terrain-sheet__photos");
  const blocks={desordres:"galerie-desordres",prestations:"galerie-prestations",observations:"suivi",photos:"photos-prestation"};
  for (const [key,[,title]] of Object.entries(followups)) {
    const original=source.querySelector('[data-section="'+blocks[key]+'"]');
    const compactOriginal=followupReview ? source.querySelector('[data-section="'+key+'"] > .read-album') : null;
    const emptyPhotos=followupReview && key==="photos" && source.querySelector("[data-section=photos] .read-empty");
    const historyHere=key==="observations" && (last || history || current);
    const album=compact?.albums[key];
    if (!original && !sections[key] && !creations[key] && !historyHere &&
        !(key==="photos" && photos) && !emptyPhotos && !album?.length) continue;
    const panel=sections[key] || section(key);
    const top=node("div",null,"category-title");
    top.append(node("h3",followupReview && key==="observations" && cell.family==="desordres" ? "Observations du désordre" : title));
    if (creations[key]) top.append(creations[key]);
    panel.prepend(top);
    if (emptyPhotos) panel.append(emptyPhotos);
    if (key==="observations" && compact && compactObservation(panel,top,compact,last,history,cell)) {
      context.append(panel);
      continue;
    }
    if (historyHere) {
      if (last?.querySelector(".terrain-sheet__visit")) panel.append(last);
      if (history) {
        if (!cell.source.readings.history?.length) {
          history.textContent="Aucune observation";
          if (!cell.source.readings.history) history.textContent="Historique non extrait";
        } else history.firstChild.textContent="Historique";
        panel.append(history);
      }
      if (current) {
        const owner=cell.source.galleries.direct?.[0]?.owner;
        const latest=cell.source.detail.derniere_observation?.id;
        const present=followupReview && latest && timeline?.querySelector('[data-observation-id="'+latest+'"] button');
        if (present || (owner?.id && owner.id===latest))
          omit(current,"Déjà accessible dans le suivi des observations");
        else panel.append(current);
      }
    }
    if (album?.length && key==="photos" && (album.some(photo=>photo.src) || !photos)) {
      // Les commandes de l’extrait restent traçables dans la fiche de revue.
      if (photos) omit(photos,"Galerie photographique commune");
      for (const group of all(panel,".entity-relation-group")) {
        omit(group,"Galerie photographique commune"); group.remove();
      }
    } else if (key==="photos" && photos) panel.append(photos);
    const rows=all(panel,".entity-relation-row");
    if (rows.length) {
      const indirect=rows.every(el=>all(el,":scope > small").some(note=>textOf(note)==="Rattachement indirect"));
      top.firstChild.append(node("span",String(rows.length),"count"));
      if (rows.every(el=>el.dataset.link==="Enfant direct") && key==="prestations") {
        top.after(node("p","Rattachement direct","scope"));
        if (followupReview) for (const row of rows)
          for (const label of all(row,":scope > small")) if (textOf(label)==="Rattachement direct") label.remove();
      }
      if (indirect) {
        top.after(node("p","Rattachements indirects","scope"));
        for (const row of rows) for (const label of all(row,"small")) if (textOf(label)==="Rattachement indirect") label.remove();
      }
    }
    let galleryView=null, galleryTabs=null;
    if (original) {
      const carousel=original.querySelector(".base-followup__carousel");
      const album=original.querySelector(".base-followup__album");
      const modes=original.querySelector(".base-followup__modes");
      const available=carousel?.querySelector(".base-followup__slide");
      const list=key==="observations" ? timeline : panel.querySelector(".entity-relation-group");
      const single=followupReview && key==="observations" && cell.source.readings.history?.length===1 &&
        timeline?.querySelector("[data-observation-id]");
      if (modes && !available) omit(modes,"Pas de galerie à parcourir");
      if (carousel && !available) {
        carousel.remove();
        if (rows.length || list?.querySelector("details")) panel.append(node("small","Aucune photographie dans cette galerie.","scope"));
        else if (!list && !top.querySelector("button")) continue;
      }
      if (modes && available && followupReview) galleryTabs=modes;
      else if (modes && available) {
        const tabs=all(modes,"button[aria-pressed]");
        tabs.forEach((tab,i)=>tab.textContent=i ? "Photographies" : "Liste");
        tabs.at(-1)?.click();
        top.append(modes);
      }
      if (key==="observations" && timeline?.querySelector("details")) {
        if (followupReview) {
          followupTimeline(timeline,cell,single);
          if (!top.querySelector(".count"))
            top.firstChild.append(node("span",String(all(timeline,"[data-observation-id]").length),"count"));
          for (const entry of all(panel,".entity-relation-row[data-identity]")) {
            const id=entry.dataset.identity.split(":")[1];
            if (timeline.querySelector('[data-observation-id="'+id+'"]')) {
              omit(entry,"Fiche accessible dans la chronologie des observations");
              entry.remove();
            }
          }
          for (const group of all(panel,".entity-relation-group:empty")) group.remove();
        }
        panel.append(timeline.parentElement);
      }
      if (available) {
        const owner=carousel.dataset.owner;
        const gallery=cell.source.galleries[carousel.dataset.galleryFor || "direct"];
        if (gallery?.length===1 && rows.some(row=>row.dataset.identity===key+":"+owner)) {
          const duplicate=all(carousel,"[data-target]").find(button=>button.dataset.target===owner);
          if (duplicate) omit(duplicate,"Même fiche accessible dans la liste de la catégorie");
        }
        if (single && timeline.querySelector("[data-active-photo]")) {
          omit(carousel,"Photographies présentées directement dans l’observation");
          if (modes) omit(modes,"Observation unique présentée directement");
        } else {
          panel.append(carousel);
          if (single) {
            carousel.hidden=false;
            if (modes) omit(modes,"Observation unique présentée directement");
          } else galleryView=carousel;
        }
      }
      if (key==="photos" && album) {
        const action=album.querySelector(":scope > .base-followup__actions button");
        if (action) top.append(action);
        panel.append(album);
      }
    }
    if (album?.length && !(key==="photos" && photos && !album.some(photo=>photo.src))) {
      galleryView=compactGallery(album,{owner:key!=="photos",origin:compactOriginal,cell});
      panel.append(galleryView);
    }
    if (followupReview && key!=="photos" && galleryView) {
      const list=node("div",null,"followup-list");
      for (const body of all(panel,":scope > .entity-relation-group, :scope > div:has(> .base-followup__timeline)"))
        if (body.querySelector("button,details")) list.append(body);
      if (list.childElementCount) panel.append(list);
      followupModes(top,list,galleryView,galleryTabs);
    }
    if (followupReview && key!=="photos") sortFollowupRows(panel,cell);
    if (key==="observations" && compact && !compact.complete &&
        cell.source.relations.some(row=>row.famille==="observations" && row.liens.includes("Enfant direct")))
      panel.append(node("small","Historique complet non disponible dans cet extrait.","scope"));
    if (panel.childElementCount===1 && creations[key] && key!=="photos") {
      const known=cell.source.relations.some(item=>item.famille===key);
      top.firstChild.append(node("small",known || cell.source.detail.historique_partiel ?
        "Liste incomplète" : key==="observations" && compact ? "Aucune observation" : "Aucun lien direct","scope"));
    }
    if (panel.childElementCount===1 && !panel.querySelector("button")) continue;
    if (key==="observations" && !rows.length && !timeline?.querySelector("details") &&
        !last?.querySelector(".terrain-sheet__visit") && !cell.source.readings.history?.length) {
      if (history && cell.source.readings.history) {
        omit(history,"Historique vide, état indiqué dans le titre");
        top.firstChild.append(node("small","Aucune observation","scope"));
      }
    }
    if (panel.childElementCount===1 || (history?.dataset.omitted && panel.contains(history))) panel.className="quiet-category";
    context.append(panel);
  }
  if (!followupReview && compact && cell.family==="prestations" && cell.source.capabilities?.edition &&
      cell.source.actions.some(action=>action.label==="Modifier")) {
    // Raccourci prospectif vers la composition existante de la prestation.
    let associate=all(source,"button").find(button=>textOf(button)==="Associer");
    if (!associate) {
      associate=node("button","Associer");
      associate.type="button";
      associate.dataset.proposalCommand="association";
      associate.onclick=()=>show("Associer",node("p","Accès direct à la composition existante de la prestation."));
    }
    associate.dataset.proposalCommand="association";
    const target=sections.relations || (sections.relations=section("relations","Relations"));
    target.insertBefore(associate,target.firstElementChild.nextSibling);
  }
  for (const key of ["enfants","relations"]) if (sections[key]) context.append(sections[key]);
}

function prepareTerrainPhotos(source,cell) {
  const {detail,readings}=cell.source;
  for (const tray of all(source,".terrain-sheet__photos")) {
    const visit=tray.closest(".terrain-sheet__visit");
    const history=readings.history?.[0];
    const pictures=visit ? history?.photos : detail.photos;
    const owner=visit ? history?.label : detail.libelle;
    const buttons=all(tray,"button");
    if (!pictures || pictures.length!==buttons.length) continue;
    const large=node("figure",null,"terrain-photo");
    const view=node("img");
    const caption=node("figcaption");
    large.append(view,caption);
    function select(i) {
      const photo=pictures[i];
      const image=buttons[i].querySelector("img[src]");
      const src=photo.src || image?.getAttribute("src");
      const data={...photo,src,label:photo.label ?? photo.libelle,date:photo.date ?? photo.champs?.date_photo,
        commentaire:photo.commentaire ?? photo.champs?.commentaire};
      large.dataset.activePhoto=photo.id;
      const peer=otherSource(cell,"base");
      const original=Object.values(peer?.galleries || {}).flat().find(item=>item.id===photo.id);
      large.dataset.owner=original?.owner?.id || (visit ? history?.id ?? "" : cell.id);
      view.hidden=!src;
      if (src) view.src=src;
      view.alt=data.label || "Photographie";
      caption.textContent=[view.alt,date(data.date),!src && "Original indisponible"].filter(Boolean).join(" · ");
      large.title=owner || "";
      buttons.forEach((button,j)=>button.setAttribute("aria-pressed",String(i===j)));
      view.onclick=()=>showPhoto(data);
    }
    if (buttons.length>1) {
      tray.before(large);
      buttons.forEach((button,i)=>{
        button.onclick=()=>button.getAttribute("aria-pressed")==="true" ? view.click() : select(i);
      });
    } else if (buttons.length) {
      buttons[0].append(large);
      buttons[0].onclick=()=>view.onclick();
      view.style.pointerEvents="none";
      buttons[0].classList.add("solo");
    }
    if (buttons.length) select(0);
  }
}

// Ordre métier partagé, indépendant de l’arrivée asynchrone des commandes.
function consultationOperations(source,cell) {
  let operations=source.querySelector("[data-action-zone=operations]");
  const terrain=cell.interface.startsWith("pwa-");
  const eligible=!followupReview && terrain && cell.source.capabilities?.reclassement &&
    cell.source.actions.some(action=>action.label==="Modifier") && !cell.source.detail.historique_partiel;
  if (eligible && !operations?.querySelector('[data-proposal-command="reclassement"]') &&
      !all(operations || source,"button").some(button=>textOf(button)==="Reclasser")) {
    if (!operations) {
      operations=node("div",null,"entity-actions");
      operations.dataset.actionZone="operations";
      operations.setAttribute("role","group");
      operations.setAttribute("aria-label","Opérations métier");
    }
    const button=node("button","Reclasser");
    button.type="button";
    button.dataset.commandRole="secondary";
    button.dataset.proposalCommand="reclassement";
    button.title="Proposition de reclassement sur PWA connectée";
    button.onclick=()=>show("Reclasser",node("p","Commande prospective sur PWA connectée. Le reclassement terrain doit encore être implémenté et qualifié ; aucune donnée n’est modifiée."));
    operations.append(button);
  }
  if (!operations) return null;
  operations.dataset.section="operations";
  const buttons=all(operations,":scope > button");
  const rank=button=>textOf(button)==="Transférer" ? 0 : textOf(button)==="Reclasser" ? 1 :
    consultationPolicy.reportLabels.includes(textOf(button)) ? 3 : 2;
  const heading=operations.querySelector(".entity-actions__heading");
  if (buttons.length===1) heading?.remove();
  if (buttons.length>1 && !heading) operations.prepend(node("h3","Opérations métier","entity-actions__heading"));
  operations.append(...buttons.sort((a,b)=>rank(a)-rank(b)));
  return operations;
}

function decorate(source,cell) {
  for (const control of all(source,'[data-command-role="primary"]')) control.classList.add("primary");
  if (cell.mode!=="consultation" || !cell.source.detail) return [];
  const commands=all(source,"[data-source-command]");
  const terminal=all(source,"details").filter(el=>el.dataset.section==="technical" ||
    textOf(el.querySelector(":scope > summary"))==="Informations techniques");
  for (const item of terminal) {
    item.classList.add("technical");
    item.open=false;
    for (const label of all(item,"dt,.entity-form__label")) {
      if (validationLabels.has(textOf(label)) || (cell.interface!=="base" &&
          ["Créé par","Modifié par"].includes(textOf(label)) &&
          textOf(label.nextElementSibling)==="Non renseigné")) label.parentElement.remove();
    }
  }
  const validations=validationStates(cell.source.detail.champs);
  if (validations.length) {
    if (!terminal.length) {
      const technical=node("details",null,"technical");
      technical.dataset.section="technical";
      technical.append(node("summary","Informations techniques"));
      terminal.push(technical);
    }
    const technical=terminal[0];
    const fields=technical.querySelector(":scope > dl,:scope > .terrain-sheet__technical") || technical;
    const rows=validations.map(({key,label,value})=>{
      const row=fields.matches("dl") ? pair(label,value) : node("div",null,"entity-form__field");
      if (!fields.matches("dl")) row.append(node("span",label,"entity-form__label"),
        node("output",value,"entity-form__control"));
      row.dataset.validationField=key;
      return row;
    });
    if (fields===technical) technical.querySelector(":scope > summary").after(...rows);
    else fields.prepend(...rows);
  }
  const heading=identity(source,cell);
  prepareTerrainPhotos(source,cell);
  const primary=node("div",null,"main-zone");
  const context=node("div",null,"context-zone");
  const columns=node("div");
  const facts=characteristics(source,cell);
  const spatial=geography(source,cell);
  const summary=source.querySelector("[data-section=summary]");
  if (summary) {
    summary.classList.add("block","grouped");
    summary.querySelector("h2,h3").after(node("p","Filiation complète, descendants inclus","scope"));
    if (cell.source.detail.champs.longueur_m!=null) summary.querySelector(".heritage-measures")?.remove();
    for (const metric of all(summary,".heritage-metrics button")) metric.lastElementChild?.classList.add("count");
  }
  const operations=consultationOperations(source,cell);
  const header=source.querySelector(":scope > header");
  const footer=source.querySelector(":scope > footer");
  if (cell.interface.startsWith("pwa-")) for (const button of all(footer || source,":scope > button")) {
    if (button.closest("footer")) {
      const label=textOf(button).replace(/^＋\s*/,"");
      if (["Observation","Ajouter une observation"].includes(label)) button.textContent="+ Observation";
      if (label==="Ajouter une photo") button.textContent="+ Photo";
    }
  }
  followupSections(source,cell,context);
  const rich=context.querySelector(".terrain-sheet__visit,.base-followup__slide,.terrain-sheet__photos,.compact-gallery");
  const split=rich || context.childElementCount>1 || context.querySelectorAll(".entity-relation-row").length>1;
  columns.className=split ? "columns" : "overview";
  const terrainMap=cell.interface.startsWith("pwa-") && spatial?.querySelector(".snapshot-map,.map-unavailable");
  primary.append(...(terrainMap ? [spatial,facts,summary,operations] : [facts,spatial,summary,operations]).filter(Boolean));
  if (!split) primary.append(...context.children);
  columns.append(primary);
  if (split) columns.append(context);
  const body=node("div",null,"consultation");
  if (heading) body.append(heading);
  body.append(columns);
  source.replaceChildren(...[header,body,footer].filter(Boolean));
  // Garder les identifiants des commandes remplacées dans la fiche de revue.
  for (const command of commands) if (!source.contains(command) && command.dataset.omitted) {
    command.hidden=true;
    source.append(command);
  }
  return terminal;
}

function build(cell,variant) {
  const view=interfaces[cell.interface];
  const content=node("article",null,"variant "+variant.id);
  if (followupReview) content.classList.add("b","followup-review");
  content.dataset.variant=variant.id;
  content.append(node("h2",variant.label,"variant-title"));
  const frame=node("div",null,"frame "+view.className);
  const source=fromSource(cell.source.tree,cell,variant.id+"-");
  galleries(source,cell);
  const terminal=decorate(source,cell);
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
    reference:reviewData.references?.[cell.reference] ?? null,
    extractionDirty:cell.generation.dirty, extraction:cell.generation.revision, extractedAt:cell.generation.date,
    complements:["base","carte","pwa-portrait","pwa-paysage"].filter(host=>host!==cell.interface && otherSource(cell,host))
      .map(host=>({host,...cells[[cell.family,cell.id,cell.mode,host].join(":")].generation})),
    proposals:[...comparison.children].map(article=>({
      variant:article.dataset.variant,
      effectiveSize:[article.querySelector(".frame").offsetWidth,article.querySelector(".frame").offsetHeight],
      photos:[...article.querySelectorAll("[data-active-photo]")].filter(el=>el.checkVisibility())
        .map(el=>({id:el.dataset.activePhoto,owner:el.dataset.owner})),
      commands:cell.source.actions.map((action,i)=>{
        const element=article.querySelector('[data-source-command="'+i+'"]');
        return {label:action.label,placement:element?.closest("[data-section]")?.dataset.section ||
          element?.closest("header,footer")?.tagName,reason:excluded(action,cell) || element?.dataset.omitted};
      }),
      prospectiveCommands:all(article,"[data-proposal-command]").map(el=>({
        label:textOf(el),role:el.dataset.proposalCommand,section:el.closest("[data-section]")?.dataset.section
      })),
      scrollTop:article.querySelector(".sheet-scroll").scrollTop,
      coordinates:article.querySelector("[data-origin]")?.dataset.origin,
      mapOrigin:article.querySelector("[data-map-origin]")?.dataset.mapOrigin,
      mapAsset:article.querySelector(".snapshot-map img")?.getAttribute("src"),
      tabs:[...article.querySelectorAll('[aria-pressed="true"]')].map(tab=>tab.textContent.trim()),
      sections:[...article.querySelectorAll("details:not([hidden])")].map(el=>({
        name:el.querySelector("summary")?.textContent.trim(),open:el.open
      }))
    }))
  };
  const status=followupReview ? "B2 validée pour les entrées de suivi" : "Propositions en attente d’arbitrage";
  show("Fiche de revue",node("p",status),node("pre",JSON.stringify(metadata,null,2)));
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
  if(view?.compare) choices.unshift(["trio",followupReview ? "Comparer B1 et B2" : "Comparer les variantes"]);
  fill(layout,choices);
  const selected=selections.get(host.value);
  if(choices.some(([id])=>id===selected))layout.value=selected;
  else layout.value=choices.find(([id])=>id==="b")?.[0] ?? choices[0][0];
  if (followupReview && !choices.some(([id])=>id===selected)) layout.value="b2";
  const ref=get("reference");
  ref.hidden=!cell?.reference;
  if(cell?.reference) {
    ref.href=cell.reference;
    const file=reviewData.references?.[cell.reference]?.file;
    ref.textContent=file?.endsWith("-integrale.png") ? "Application · capture intégrale ↗" : "Application · capture existante ↗";
  }
  else ref.removeAttribute("href");
  get("dimensions").textContent="";
  get("metadata").disabled=!cell;
  get("metadata").onclick=()=>showMetadata(cell);
  get("observations").textContent=[issue?.message,issue && cell && "Dernière extraction valide conservée.",
    ...(cell?.source.notes||[])].filter(Boolean).join(" · ");
  if(!cell){comparison.replaceChildren();return;}
  resize();
  const visible=layout.value==="trio" ? variants : variants.filter(variant=>variant.id===layout.value);
  comparison.replaceChildren(...visible.map(variant=>build(cell,variant)));
}

function resize() {
  const view=interfaces[selectors.interface.value];
  const base=selectors.interface.value==="base";
  get("size-choice").hidden=!base;
  if (!view) return;
  const fit=base && !get("native").checked;
  const width=fit ? Math.min(view.width,comparison.parentElement.clientWidth-4) : view.width;
  const height=fit ? Math.min(view.height,Math.max(420,innerHeight-comparison.parentElement.offsetTop-48)) : view.height;
  comparison.style.setProperty("--target-width",width+"px");
  comparison.style.setProperty("--target-height",height ? height+"px" : "auto");
  get("dimensions").textContent=[width,height].filter(Boolean).join(" × ")+" px";
}
window.addEventListener("resize",resize);
get("native").onchange=resize;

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
