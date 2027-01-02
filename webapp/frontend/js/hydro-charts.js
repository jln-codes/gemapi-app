// Géométrie temporelle commune à l'écran et au fichier autonome.
const HydroCharts = (() => {
  "use strict";
  const xml = text => String(text ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"")
    .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const iso = t => t == null ? "" : new Date(t*1000).toISOString();
  const formatter = new Intl.DateTimeFormat("fr-FR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",timeZoneName:"shortOffset"});
  const date = t => formatter.format(t*1000);
  const number = new Intl.NumberFormat("fr-FR",{maximumSignificantDigits:4});
  const fmt = n => !Number.isFinite(n) ? "—" : n && Math.abs(n)<.001 ? n.toExponential(2).replace(".",",") : number.format(n);
  const usable = p => [p.value,p.low,p.high].some(Number.isFinite);
  const percent = n => n < 1 && n > .999 ? "> 99,9 %" : fmt(n*100)+" %";
  const labels = {rain:"Précipitations · mm / 1 h",total:"Cumuls · mm",H:"Hauteur · m",Q:"Débit · m³/s"};
  const inks = {infoclimat:"#145b9d",radar:"#087b70",arome:"#ad5706",arpege:"#ad5706",hubeau:"#17496d",vigicrues:"#8648a0"};

  function panels(sources,hours) {
    return Object.entries(labels).map(([id,title])=>{
      const tracks=[];
      for (const s of sources) {
        if (s.product ? s.product !== id : !["rain","total"].includes(id)) continue;
        const groups = new Map();
        for (const p of id==="total" ? s.totals : s.points) {
          const key=p.segment || "";
          if (!groups.has(key)) groups.set(key,[]);
          groups.get(key).push(p);
        }
        let index=0;
        for (const [segment,points] of groups) {
          const label=s.label+(segment ? " · "+(points[0].origin || segment.slice(0,5))+" "+segment.slice(-3) : "");
          tracks.push({label,points,ink:index++ ? ["#973d54","#346e48","#6d4e95"][index%3] : inks[s.source],
            dash:s.run ? "6 3" : index>1 ? "2 3" : "", forecast:!!s.run,unit:s.unit});
        }
      }
      return {id,title:title+(id==="total" ? " sur "+hours+" h glissantes" : ""),tracks};
    });
  }

  function split(points,keep,limit) {
    const groups=[];
    let part;
    for (const p of points) {
      if (!keep(p)) { part=null; continue; }
      if (!part || p.end-part.at(-1).end>limit || (p.continuity!=null && Number(p.continuity)!==0)) {
        part=[]; groups.push(part);
      }
      part.push(p);
    }
    return groups;
  }

  function plot(panel,view,width,height=112) {
    const {start,end,reference,cursor}=view;
    const left=48, right=width-10, floor=height-22;
    const x=t=>left+(right-left)*(t-start)/(end-start);
    let min=0, max=0, present=false;
    for (const track of panel.tracks) for (const p of track.points) for (const n of [p.value,p.low,p.high]) {
      if (Number.isFinite(n)) {present=true; min=Math.min(min,n);max=Math.max(max,n);}
    }
    if (max===min) max=min+1;
    const y=n=>floor-(floor-9)*(n-min)/(max-min);
    const line=(u,v,a,b,attrs="")=>'<line x1="'+u+'" x2="'+a+'" y1="'+v+'" y2="'+b+'" '+attrs+'/>';
    const label=(u,v,str,anchor="middle")=>'<text x="'+u+'" y="'+v+'" text-anchor="'+anchor+'">'+xml(str)+'</text>';
    let svg='<g font-family="sans-serif" font-size="11" fill="#435762" stroke="none">';
    if (reference>start && reference<end) {
      svg+='<rect x="'+x(reference)+'" width="'+(right-x(reference))+'" y="0" height="'+floor+'" fill="#f3eef8"/>';
      svg+=line(x(reference),0,x(reference),floor,'stroke="#865199" stroke-dasharray="3 4"');
    }
    if (view.loading>start) {
      svg+='<rect x="'+left+'" width="'+(x(Math.min(view.loading,end))-left)+'" height="'+floor+'" fill="#e1ebe8" opacity=".55"/>';
    }
    for (const value of [min,(min+max)/2,max]) {
      svg+=line(left,y(value),right,y(value),'stroke="#d9e3e1"');
      if (present) svg+=label(left-5,y(value)+4,fmt(value),"end");
    }
    const ticks=Math.max(1,Math.floor((right-left)/130));
    for (let i=0;i<=ticks;i++) {
      const t=start+(end-start)*i/ticks;
      svg+=line(x(t),0,x(t),floor,'stroke="#ccd9d6" stroke-opacity=".5"');
      svg+=label(x(t),height-5,date(t).split(" UTC")[0],i===0?"start":i===ticks?"end":"middle");
    }
    if (!present) svg+=label((right+left)/2,floor/2+4,view.message);
    panel.tracks.forEach(({points,ink,dash,forecast},index)=>{
      const gap=forecast && panel.id!=="total" ? 10800 : 3600;
      const coords=(p,key)=>x(p.end).toFixed(2)+","+y(p[key]).toFixed(2);
      if (panel.id==="rain") {
        const bar=(right-left)*3600/(end-start)/panel.tracks.length;
        const segments=points.filter(p=>Number.isFinite(p.value)).map(p=>{
          const u=Math.max(left,x(p.end)-bar*(index+.5));
          return "M"+u.toFixed(2)+" "+floor+"V"+(p.value===0?floor-1.6:y(p.value)).toFixed(2);
        });
        // Un trait de base identifie un zéro valide. Une absence reste vide.
        svg+='<path stroke="'+ink+'" opacity=".82" stroke-width="'+Math.max(.65,bar*.84)+'" d="'+segments.join("")+'"/>';
        return;
      }
      for (const part of split(points,p=>Number.isFinite(p.low)&&Number.isFinite(p.high),gap)) {
        const border=part.map(p=>coords(p,"low")).concat([...part].reverse().map(p=>coords(p,"high")));
        svg+='<polygon points="'+border.join(" ")+'" fill="'+ink+'" fill-opacity=".16" stroke="'+ink+'" stroke-width=".6"/>';
      }
      for (const key of ["value","low","high"]) {
        const parts=split(points,p=>Number.isFinite(p[key]) && (key==="value" || !(Number.isFinite(p.high)&&Number.isFinite(p.low))),gap);
        for (const part of parts) {
          if (part.length===1) svg+='<circle cx="'+x(part[0].end)+'" cy="'+y(part[0][key])+'" r="2" fill="'+ink+'"/>';
          else svg+='<polyline fill="none" stroke="'+ink+'" stroke-width="1.8" stroke-dasharray="'+(key==="value"?dash:"1 3")+'" points="'+part.map(p=>coords(p,key)).join(" ")+'"/>';
        }
      }
    });
    return svg+'<g class="ha-marker" transform="translate('+x(cursor)+' 0)" fill="#214b41">'+
      '<path d="M-5 0H5L0 5Z"/>'+line(0,0,0,floor,'stroke="#214b41"')+'</g></g>';
  }

  function atTime(track,t) {
    const p=track.points.find(p=>p.end===t);
    if (!p) return "—";
    const band=p.low!=null || p.high!=null ? " ["+fmt(p.low)+" – "+fmt(p.high)+"]" : "";
    const quality=p.complete_surface<.99999 ? " · "+percent(p.complete_surface) : "";
    return fmt(p.value)+band+quality;
  }

  function quote(v) {
    if (v == null) return "";
    if (typeof v==="number") return String(v);
    const text=typeof v==="object" ? JSON.stringify(v) : String(v);
    return '"'+(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" : "")+text.replaceAll('"','""')+'"';
  }

  function* csv(sources,context) {
    yield "\uFEFFsupport;source;attribution;station;grandeur;production_utc;debut_utc;fin_utc;valeur;min;max;unite;type;origine;segment;qualite;statut;methode;surface_complete;espace_temps;connu_utc;recu_utc;versions;acrr;qind;referentiel;contexte;poids;continuite;grille;maille;valeur_source_hq;unite_source_hq\r\n";
    for (const s of sources) {
      if (!s.export) continue;
      for (const [items,kind] of [[s.native,"estimation native"],[s.points,s.run?"prévision":s.source==="radar" || s.weights && !s.gauge?"estimation":"observation"],[s.totals,"cumul"]]) {
        for (const p of items || []) {
          yield [s.support,s.source,s.attribution,s.station||s.gauge,s.product||"pluie",iso(s.run),iso(p.start),iso(p.end),
            p.value,p.low,p.high,s.unit,kind,p.origin,p.segment,p.quality||p.state||(p.value==null?"manquant":""),p.status,p.method,
            p.complete_surface,p.space_time,iso(p.known),iso(p.received),p.version,p.acrr,p.qind,p.datum,context,s.weights,p.continuity,p.grid_version,p.cell,p.native,p.native!=null?(s.product==="H"?"mm":"l/s"):""]
            .map(quote).join(";")+"\r\n";
        }
      }
    }
  }

  function documentSvg(panels,view,notes) {
    const width=1100;
    let y=25, svg="";
    function line(text,bold=false) {
      for (const part of String(text).match(/.{1,118}/gu)||[]) {
        svg+='<text x="20" y="'+y+'" font-size="14" font-weight="'+(bold?"bold":"normal")+'">'+xml(part)+'</text>';
        y+=20;
      }
    }
    line("Espace d’analyse · "+date(view.start)+" – "+date(view.end),true);
    notes.forEach(note=>line(note));
    for (const panel of panels) {
      y+=12;
      line(panel.title,true);
      for (const t of panel.tracks) {
        svg+='<rect x="20" y="'+(y-10)+'" width="12" height="10" fill="'+t.ink+'"/>';
        line("　 "+t.label+" · "+date(view.cursor)+" · "+atTime(t,view.cursor)+" "+t.unit);
      }
      svg+='<g transform="translate(20 '+y+')">'+plot(panel,view,width-40,160)+'</g>';
      y+=188;
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+y+'" font-family="sans-serif" fill="#23443d"><rect width="100%" height="100%" fill="white"/>'+svg+'</svg>';
  }
  return {xml,iso,date,fmt,percent,panels,plot,atTime,usable,split,csv,documentSvg};
})();
if (typeof module!=="undefined") module.exports=HydroCharts;
