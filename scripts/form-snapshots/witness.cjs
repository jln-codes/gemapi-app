// Reprise de l'échantillonnage FORMULAIRES-01 : dix objets répartis sur la collection.
async function pick(read,key,row,eligible = () => true) {
  const items=[];
  let offset=0;
  do {
    const list=await read("/api/consultation/recherche?archives=true&limite=100&famille="+key+"&offset="+offset);
    items.push(...list.items);
    offset=list.suite;
  } while(offset!=null);
  const n=Math.min(10,items.length);
  let best=null;
  for(let j=0;j<n;j++) {
    const it=items[Math.round(j*(items.length-1)/Math.max(n-1,1))];
    const data=await read("/api/edition/"+key+"/formulaire?id="+it.id);
    const o=data.objet;
    if (!eligible(o)) continue;
    const filled=Object.values(o.champs).filter(v=>v!==null && v!=="").length;
    const links=Object.values(o.associations ?? {}).reduce((sum,x)=>sum+(Array.isArray(x) ? x.length : 0),0)+(o.objets_lies?.length ?? 0)+
      Object.entries(o.champs).filter(([k,v])=>k.endsWith("_id") && v).length;
    const score=filled+2*links;
    if(!best || score>best.score) best={it,data,filled,links,score};
  }
  if(best) row.sample={...best.it,filled:best.filled,links:best.links,candidates:n,total:items.length};
  return best;
}

module.exports={pick};
