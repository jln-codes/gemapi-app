// Les deux propositions partagent les mêmes éléments. Le CSS change leur priorité.
function followupIdentity(cell, identity, {states=true}={}) {
  const record=cell.source.followup?.[identity];
  if (!record) return null;
  const family=identity.split(":")[0];
  const name=typeof record.designation==="string" ? record.designation.trim() : "";
  const from=date(record.from), to=date(record.to);
  const period=from && to && from!==to ? from+" – "+to : from || to;
  const line=node("span",null,"followup-line");
  line.dataset.followup=identity;
  if (name) line.append(node("span",name,"followup-name"));
  else {
    const fallback=node("span",followups[family][0]+" sans désignation","followup-fallback");
    // Sans date non plus, un libellé reste nécessaire pour identifier la commande.
    fallback.classList.toggle("has-date",Boolean(period));
    line.append(fallback);
  }
  if (period) line.append(node("span",period,"followup-date"));
  if (states) {
    const labels=node("span",null,"followup-states");
    if (record.urgency) labels.append(node("span",record.urgency==="Sans observation" ?
      record.urgency : "Urgence "+record.urgency.toLocaleLowerCase("fr"),"followup-urgency"));
    const status=record.status || (family==="desordres" ? record.archived ? "Archivé" : "Actif" : null);
    if (status) labels.append(node("span",status,"followup-status"));
    if (labels.childElementCount) line.append(labels);
  }
  return line;
}

function followupLink(button,cell,identity) {
  const content=followupIdentity(cell,identity);
  if (!button || !content) return;
  button.replaceChildren(content);
  button.classList.add("followup-link");
}

function followupTimeline(list,cell) {
  for (const entry of all(list,"[data-observation-id]")) {
    const content=followupIdentity(cell,"observations:"+entry.dataset.observationId);
    if (content) entry.querySelector("summary").replaceChildren(content);
  }
}

function foldFollowupRows(panel) {
  for (const group of all(panel,".entity-relation-group")) {
    const remaining=all(group,":scope > .entity-relation-row").slice(5);
    if (!remaining.length) continue;
    const fold=node("details");
    const count=remaining.length;
    fold.append(node("summary","Voir "+count+(count===1 ? " élément supplémentaire" : " éléments supplémentaires")),
      ...remaining);
    group.append(fold);
  }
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
  select(true);
}
