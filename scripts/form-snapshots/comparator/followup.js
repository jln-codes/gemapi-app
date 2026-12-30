// Composant des entrées de suivi, indépendamment de l’en-tête de la fiche.
function followupEntry(cell, identity) {
  const record=cell.source.followup?.[identity];
  if (!record) return null;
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
    const fallback=node("span",followups[family][0]+" sans désignation","followup-fallback");
    // Sans date non plus, un libellé reste nécessaire pour identifier la commande.
    fallback.classList.toggle("has-date",Boolean(period));
    fields.append(fallback);
  }
  const labels=node("span",null,"followup-states");
  if (record.urgency) labels.append(node("span",record.urgency==="Sans observation" ?
    record.urgency : "Urgence "+record.urgency.toLocaleLowerCase("fr"),"followup-urgency"));
  const status=record.status || (family==="desordres" ? record.archived ? "Archivé" : "Actif" : null);
  if (status) labels.append(node("span",status,"followup-status"));
  if (labels.childElementCount) fields.append(labels);
  return line;
}

function followupLink(button,cell,identity) {
  const content=followupEntry(cell,identity);
  if (!button || !content) return;
  button.replaceChildren(content);
  button.classList.add("followup-link");
}

function followupTimeline(list,cell,single) {
  const entries=all(list,"[data-observation-id]");
  for (const entry of entries) {
    const content=followupEntry(cell,"observations:"+entry.dataset.observationId);
    if (content) entry.querySelector("summary").replaceChildren(content);
    entry.open=false;
  }
  if (single && entries.length===1) {
    const [entry]=entries;
    const direct=node("div",null,"compact-observation");
    direct.dataset.observationId=entry.dataset.observationId;
    direct.append(...entry.querySelector("summary").children,entry.querySelector(".base-followup__observation-body"));
    entry.replaceWith(direct);
  }
}

function sortFollowupRows(panel,cell) {
  for (const group of all(panel,".entity-relation-group")) {
    const rows=all(group,":scope > .entity-relation-row");
    const time=row=>{
      const record=cell.source.followup?.[row.dataset.identity];
      return record?.from || record?.to || "";
    };
    rows.sort((a,b)=>time(b).localeCompare(time(a)) ||
      (time(a) ? (a.dataset.identity || "").localeCompare(b.dataset.identity || "") : 0));
    group.append(...rows);
    foldFollowup(group,rows);
  }
}

function foldFollowup(group,rows) {
  const remaining=rows.slice(5);
  if (!remaining.length) return;
  const fold=node("details",null,"read-list-remainder");
  const count=remaining.length;
  fold.append(node("summary","Voir "+count+(count===1 ? " élément supplémentaire" : " éléments supplémentaires")),
    ...remaining);
  group.append(fold);
}

function followupModes(top,list,album,controls) {
  const toggleable=list?.childElementCount && album;
  if (!toggleable) {
    if (controls) omit(controls,"Un seul mode de suivi disponible");
    return;
  }
  const tabs=controls || node("div",null,"base-followup__modes");
  const options=controls ? all(controls,"button[aria-pressed]") : ["Liste","Photographies"].map(label=>{
    const button=node("button",label);
    button.type="button";
    return button;
  });
  if (options.length!==2) return;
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
  tabs.append(...options);
  top.append(tabs);
  select(false);
}

function photoFiliation(photo,cell,observationId) {
  const owner=photo.owner;
  if (!owner) return null;
  const block=node("div",null,"photo-filiation");
  const add=(family,id,label,observedAt)=>{
    if (!id) return;
    const record=cell?.source.followup?.[family+":"+id];
    const designation=record ? record.designation : label;
    const when=date(observedAt || (family==="observations" ? record?.from : null));
    const row=node("div");
    row.dataset.photoRelation=family+":"+id;
    row.append(node("strong",followups[family][0]));
    const value=[designation,when].filter(Boolean).join(" · ");
    if (value) row.append(node("span",value));
    block.append(row);
  };
  if (owner.family==="observations") {
    const disorderId=owner.disorderId || (cell?.family==="desordres" ? cell.id : null);
    add("desordres",disorderId,owner.disorder);
  }
  if (owner.id!==observationId) add(owner.family,owner.id,owner.label,owner.date);
  return block.childElementCount ? block : null;
}
