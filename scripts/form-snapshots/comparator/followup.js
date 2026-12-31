// Adaptation des données extraites aux composants de l’application.
function followupEntry(cell,identity) {
  const record=cell.source.followup?.[identity];
  return record ? EntityGraphics.followupEntry(identity,record) : null;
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
    const summary=entry.querySelector("summary");
    if (!summary) continue;
    if (content) summary.replaceChildren(content);
    entry.open=false;
  }
  if (single && entries.length===1) {
    const [entry]=entries;
    if (!entry.matches("details")) return;
    const direct=EntityGraphics.observation(entry.dataset.observationId,entry.querySelector("summary").firstElementChild,true);
    direct.append(entry.querySelector(".base-followup__observation-body"));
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
  for (const row of rows) EntityGraphics.appendReadItem(group,row);
}

function followupModes(top,list,album,controls) {
  const toggleable=list?.childElementCount && album;
  if (!toggleable) {
    if (controls) omit(controls,"Un seul mode de suivi disponible");
    return;
  }
  EntityGraphics.followupModes(top,list,album,controls);
}

function photoFiliation(photo,cell,observationId) {
  return EntityGraphics.photoFiliation(photo.owner,{records:cell?.source.followup,
    context:[cell.family+":"+cell.id,"observations:"+observationId]});
}

// Les nouvelles consultations réemploient le DOM produit par les hôtes.
// Ne réactiver que les interactions de présentation, sans API ni mutation.
function mountConsultation(source,cell,frame) {
  const {galleries,readings,followup}=cell.source;
  const visits=readings.history || [];
  const desktop=cell.interface==="base";
  const mobile=cell.interface.startsWith("pwa-");
  frame.classList.add("current-review");
  const scroll=source.querySelector(".base-detail__scroll,.terrain-sheet__scroll,.entity-form__body");
  scroll.classList.add("sheet-scroll");
  scroll.tabIndex=0;
  source.querySelectorAll('[data-command-role="primary"]').forEach(button=>button.classList.add("primary"));
  const grid=source.querySelector(".read-columns");
  const menu=source.querySelector(".graphic-menu");
  const trigger=source.querySelector(".graphic-more");
  if (menu && trigger) EntityGraphics.bindReadMenu(trigger,menu,grid,mobile);
  for (const line of source.querySelectorAll("[data-followup]")) {
    const key=line.dataset.followup;
    if (followup[key]) line.replaceWith(EntityGraphics.followupEntry(key,followup[key]));
  }
  for (const group of source.querySelectorAll(".read-links[data-limit]")) EntityGraphics.jobProgress(group);
  for (const host of source.querySelectorAll(".graphic-gallery")) {
    const visit=host.closest("[data-observation-id]")?.dataset.observationId;
    const type=host.closest("[data-section]")?.dataset.section;
    const album=desktop ? galleries[host.dataset.galleryFor || "direct"] :
      visit ? visits.find(row=>row.id===visit)?.photos :
      type==="observations" ? visits.flatMap(row=>row.photos).sort((a,b)=>
        (b.date || b.owner.date || "").localeCompare(a.date || a.owner.date || "") || a.id.localeCompare(b.id)) :
      readings.compactAlbums?.[type];
    if (album?.length) reviewGallery(host,album,cell,visit);
  }
  for (const block of source.querySelectorAll(".read-block")) {
    const list=block.querySelector(":scope > :is(.read-links,.followup-list,.terrain-sheet__last)");
    const gallery=block.querySelector(":scope > :is(.graphic-gallery,.followup-gallery)");
    if (list && gallery) EntityGraphics.followupModes(block.firstElementChild,list,gallery,
      block.querySelector(".base-followup__modes"));
  }
  frame.append(source);
}
