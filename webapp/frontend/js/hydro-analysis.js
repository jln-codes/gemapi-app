// Les trois scénarios interrogent uniquement l'archive de la session courante.
const HydroAnalysis = (() => {
  "use strict";
  const {date,iso,fmt,xml,percent,usable}=HydroCharts;
  const api="/api/hydrometeo/", hour=3600;
  const $=id=>document.getElementById("ha-"+id);
  const local=t=>iso(t-new Date(t*1000).getTimezoneOffset()*60).slice(0,16);
  const order=(a,b)=>a.end-b.end;
  const windows=[12,24,48,72,168,360,720].map(h=>[h,h<168?h+" h":h/24+" jours"]);
  const future=[["6/12","6 h + 12 h"],["12/24","12 h + 24 h"],["24/24","24 h + 24 h"]];

  function choose(id,options,preferred=$(id).value) {
    const field=$(id);
    field.replaceChildren(...options.map(([id,text])=>new Option(text,id)));
    if (options.some(([key])=>String(key)===preferred)) field.value=preferred;
    field.disabled=options.length<2;
  }

  function radar(map,read) {
    const toggle=document.querySelector("#hydro-radar"), key=document.querySelector("#hydro-radar-key");
    const status=document.querySelector("#hydro-radar-status"), opacity=document.querySelector("#hydro-opacity");
    let layer,task;
    function clear() {
      task?.abort();
      layer?.remove();
      layer=null;
      status.textContent="";
      key.hidden=true;
    }
    opacity.oninput=()=>layer?.setOpacity(opacity.value/100);
    toggle.onchange=async()=>{
      clear();
      if (!toggle.checked) return;
      task=new AbortController();
      const {signal}=task;
      status.textContent="Lecture de la dernière lame…";
      try {
        const image=await read(api+"radar",signal);
        if (!image.png) {status.textContent="Radar · "+image.state;return;}
        layer=L.imageOverlay("data:image/png;base64,"+image.png,image.bounds,{
          pane:LeafletLayerOrder.PANES.WEATHER.name,opacity:opacity.value/100,
          className:"rain-raster",alt:"Lame d’eau estimée Météo-France"
        }).addTo(map);
        key.hidden=false;
        status.textContent="Météo-France · "+date(image.start)+" – "+date(image.end)+" · "+image.state;
      } catch {
        if (!signal.aborted) status.textContent="Image locale indisponible.";
      }
    };
    return enabled=>{clear();toggle.checked=false;toggle.disabled=!enabled;};
  }

  function attach(map,read) {
    const resetRadar=radar(map,read);
    const dialog=document.querySelector("#hydro-analysis"), opener=document.querySelector("#hydro-open");
    const buttonGroup=(name,value)=>dialog.querySelectorAll("[data-"+name+"]").forEach(button=>
      button.setAttribute("aria-pressed",button.dataset[name]===value));
    let mode,support,site,focus,center,catalog,view,request,frame,pinned,exporter;
    let sources=[],panels=[],ticks=[],excluded=new Set();
    function stopExport() {
      exporter?.abort();
      exporter=null;
      $("csv").textContent="Données (CSV)";
    }
    function stop() {
      request?.abort();
      cancelAnimationFrame(frame);
      frame=null;
      stopExport();
    }
    function clear() {
      stop();
      sources=[];catalog=view=null;panels=ticks=[];
      for (const id of ["charts","summary","series","quality","restriction","method","time","domain"]) $(id).replaceChildren();
      for (const id of ["station","gauge","model","H","Q"]) $(id).replaceChildren();
      $("csv").disabled=$("svg").disabled=true;
    }
    function reset(enabled) {
      if (dialog.open) dialog.close();
      clear();
      resetRadar(enabled);
      opener.disabled=!enabled;
    }

    function open(code,trigger=opener) {
      if (dialog.open || opener.disabled) return;
      focus=trigger;site=code;center=map.getCenter();
      support="point";excluded.clear();pinned=false;
      $("quantity").value="HQ";$("hours").value="3";$("at").value="";
      buttonGroup("support",support);
      dialog.showModal();
      dialog.querySelector(".ha-scroll").scrollTop=0;
      $("close").focus();
      scenario("watch");
    }
    opener.onclick=()=>open();
    $("close").onclick=()=>dialog.close();
    dialog.addEventListener("keydown",event=>{if(event.key==="Escape") event.stopPropagation();});
    dialog.onclose=()=>{clear();(focus?.isConnected ? focus : opener).focus({preventScroll:true});};

    function scenario(name) {
      mode=name;
      buttonGroup("mode",mode);
      choose("duration",mode==="ahead"?future:windows,mode==="ahead"?"12/24":"24");
      for (const id of ["end","at"]) $(id).parentElement.hidden=mode!=="past";
      $("end").value="";
      $("at").value="";
      refresh();
    }
    async function refresh() {
      stop();
      request=new AbortController();
      const {signal}=request;
      const at=mode==="past" && $("at").value ? Date.parse($("at").value+"Z")/1000 : null;
      $("info").textContent="Lecture des disponibilités…";
      $("restriction").textContent="";
      $("csv").disabled=$("svg").disabled=true;
      sources=[];view=null;catalog=null;
      for (const id of ["quality","summary","charts","series","domain","time"]) $(id).replaceChildren();
      try {
        const data=await read(api+"catalogue"+(at?"?at="+at:""),signal);
        if (signal.aborted) return;
        catalog=data;
        const {now,gauges,stations,basin}=data;
        $("end").max=local(now);
        $("end").min=local(now-720*hour);
        $("at").min=iso(now-720*hour+60).slice(0,16);
        $("at").max=iso(now).slice(0,16);
        if (!$("end").value) $("end").value=local(now);
        const point=fmt(center.lat)+", "+fmt(center.lng);
        const ids=Object.keys(gauges);
        choose("gauge",[["","Centre de Carte · "+point],...ids.map(id=>[id,gauges[id].name+" · "+id])],
          $("gauge").options.length ? $("gauge").value : ids[0]||"");
        const entries=Object.entries(stations);
        const matches=entries.filter(([id,s])=>id===site||s.site===site);
        const station=site ? (matches.length===1 ? matches[0][0]:"") : $("station").value||entries[0]?.[0];
        const prompt=site && !matches.length?"Site non archivé":entries.length?"Choisir une station":"Aucune station archivée";
        choose("station",[["",prompt],...entries.map(([id,s])=>[id,[s.river,s.name,id].filter(Boolean).join(" · ")])],station);
        site=null;
        dialog.querySelector('[data-support="basin"]').disabled=!basin;
        if (!basin) support="point";
        load();
      } catch {
        if (!signal.aborted) {clear();$("info").textContent="Archive indisponible ou date hors des 30 jours. Vérifier la période et actualiser.";}
      }
    }

    function selection() {
      const now=Math.floor(catalog.now);
      const [past,ahead=0]=$("duration").value.split("/").map(Number);
      let end=mode==="past" ? new Date($("end").value).getTime()/1000 : now+ahead*hour;
      if (mode==="past" && Number.isFinite(end) && local(end)!==$("end").value) return null;
      const start=Math.max(Math.floor(now-720*hour),end-(past+ahead)*hour);
      if (!Number.isFinite(end) || end<=start || (mode==="past" && end>now)) return null;
      return {start,end,reference:now,hours:Number($("hours").value),cursor:Math.min(now,end),loading:start};
    }
    function selectRun(id,options) {
      $(id).parentElement.hidden=mode==="watch";
      choose(id,options.length?options:[["","Aucune production connue"]]);
      return $(id).value;
    }

    function plan() {
      const {active,basin,gauges,stations,area,at}=catalog;
      const {start,end,hours}=view;
      const station=$("station").value;
      const gauge=support==="point"?$("gauge").value:"";
      const place=support==="basin" ? basin.name : gauge ? gauges[gauge].name+" · "+gauge : "Centre de Carte";
      const [lon,lat]=gauge?gauges[gauge].coordinates:[center.lng,center.lat];
      const supportLabel=place+(support==="basin"?" · "+fmt(basin.km2)+" km²":" · "+lat.toFixed(5)+", "+lon.toFixed(5));
      $("point").hidden=support==="basin";
      $("method").textContent=supportLabel+(support==="basin"?" · Stations par Thiessen, grilles par surface intersectée.":" · Maille native au point.");
      buttonGroup("support",support);
      const configs=[];
      function add(source,label,params,reason="") {
        const {product,run}=params, key=source+(product||"");
        const disabled=!active.includes(source)?"Désactivée":!catalog.ready?"Initialisation":reason;
        const query={source,area,at,...params};
        const identity=JSON.stringify([query,start,end]);
        const existing=sources.find(s=>s.identity===identity&&!s.error);
        configs.push(existing||{identity,source,key,label,query,product,run,reason:disabled,
          support:product?[stations[station]?.name,station].filter(Boolean).join(" · "):supportLabel,
          station:product?station:null,gauge:params.gauge,points:[],totals:[],native:[],
          loading:!disabled,until:run?end:Math.min(end,Math.floor(at)),after:0});
      }
      const runs=catalog.runs.filter(r=>active.includes(r.source)&&r.run<end);
      for (const q of "HQ") {
        const selected=$("quantity").value.includes(q);
        const choices=runs.filter(r=>r.station===station&&r.product===q&&r.source==="vigicrues");
        const run=Number(selectRun(q,choices.map(r=>[r.run,date(r.run)])));
        if (!selected) {$(q).parentElement.hidden=true;continue;}
        add("hubeau","Hub’Eau "+q,{station,product:q},station?"":"Sélection requise");
        if (mode!=="watch") add("vigicrues","Vigicrues "+q,{station,product:q,run},run?"":"Sans prévision");
      }
      const rain={support,hours,...(catalog.catalogue?{catalogue:catalog.catalogue}:{}),...(gauge?{gauge}:support==="point"?{lon,lat}:{})};
      add("infoclimat","Pluviomètre"+(support==="basin"?"s · Thiessen":""),rain,
        !Object.keys(gauges).length?"Aucune station admise":support==="point"&&!gauge?"Choisir un pluviomètre":"");
      add("radar","Radar estimé",rain);
      const models=new Map();
      for (const r of runs) {
        if (!["arome","arpege"].includes(r.source)||r.last<=start||r.first>end) continue;
        const key=r.source+"/"+r.run;
        models.set(key,(models.get(key)||r.source.toUpperCase()+" · "+date(r.run))+" · "+r.product);
      }
      const [model,run]=selectRun("model",[...models]).split("/");
      if (mode!=="watch") add(model||"arome",model?.toUpperCase()||"Pluie prévue",{...rain,run:Number(run)||0},
        model?"":"Sans production");
      return configs;
    }

    function load() {
      if (!catalog) return;
      stop();
      request=new AbortController();
      const {signal}=request;
      const previous=view;
      ticks=[];
      view=selection();
      $("csv").disabled=$("svg").disabled=true;
      if (!view) {
        $("info").textContent="Choisir une fin dans les 30 derniers jours.";
        $("charts").replaceChildren();$("summary").replaceChildren();$("quality").replaceChildren();
        return;
      }
      if (previous?.end===view.end && previous.cursor>view.start) view.cursor=previous.cursor;
      else pinned=false;
      const {start,end}=view;
      $("domain").textContent=date(start)+" – "+date(end);
      sources=plan();
      $("series").replaceChildren();
      for (const s of [...sources].sort((a,b)=>Number(!!a.product)-Number(!!b.product))) {
        const label=document.createElement("label"), box=document.createElement("input");
        box.type="checkbox";box.disabled=!!s.reason;box.checked=!s.reason&&!excluded.has(s.key);
        box.onchange=()=>{stopExport();if(box.checked) excluded.delete(s.key);else excluded.add(s.key);render();};
        label.append(box,s.label+(s.reason?" · "+s.reason:""));
        $("series").append(label);
        if (s.until<=start || (s.run && s.until<=s.run)) s.loading=false;
      }
      const queue=sources.filter(s=>s.loading);
      render();
      async function worker() {
        while (!signal.aborted && queue.length) {
          const s=queue.shift();
          const lo=Math.max(start,s.until-24*hour);
          const params=new URLSearchParams({...s.query,start:lo,end:s.until,after:s.after});
          try {
            const data=await read(api+"serie?"+params,signal);
            if (signal.aborted) return;
            if (data.after && data.after<=s.after) throw new Error();
            for (const field of ["points","totals","native"]) {
              if (data[field]?.length) s[field]=data[field].concat(s[field]).sort(order);
            }
            s.export=data.export===true && s.export!==false;
            s.unit=data.unit;
            s.attribution=data.attribution;
            s.weights=data.weights;
            if (data.comment) s.comment=data.comment;
            s.after=data.after||0;
            if (!s.after) s.until=lo;
            const more=s.until>Math.max(start,s.run||0);
            if (more && s.points.length<50000) queue.push(s);
            else {s.loading=false;if (more) s.error="Limite de lecture, réduire la période";}
          } catch(error) {
            if (signal.aborted) return;
            s.loading=false;
            s.error=error.status===422?"Hors couverture ou sélection indisponible":"Erreur de lecture";
          }
          schedule();
        }
      }
      for(let n=0;n<3;n++) void worker();
    }

    const visible=()=>sources.filter(s=>!s.reason&&!excluded.has(s.key));
    function status(s) {
      const valid=s.points.filter(usable), last=valid.at(-1);
      const missing=s.points.length-valid.length;
      const surfaces=s.points.map(p=>p.complete_surface).filter(Number.isFinite);
      const partial=surfaces.some(v=>v<.99999);
      const origin=s.run?" · émis le "+date(s.run):"";
      const partialHours=s.totals.filter(p=>p.complete_surface<.99999);
      const spatial=partialHours.length?" · cumuls incomplets "+partialHours.length+
        " (surface complète min. "+percent(Math.min(...partialHours.map(p=>p.complete_surface)))+
        ", espace-temps min. "+percent(Math.min(...partialHours.map(p=>p.space_time)))+")":"";
      const quality=last?.quality?.label?" · "+last.quality.label:"";
      const detail=s.source==="radar"?" · pas natif 5 min, "+s.native.length+" lames"+
        (s.query.support==="point"?" dont "+s.native.filter(p=>p.state==="sous-détection").length+
          " sous détection, "+s.native.filter(p=>p.state==="hors grille").length+" hors grille":""):"";
      const age=!s.run && last && mode==="watch" && catalog.now-last.end>7200?" · dernière mesure ancienne":"";
      const versions=last?.version?" · version "+String(last.version).slice(0,55):"";
      const progress=s.loading?" · chargement":s.error?" · "+s.error:"";
      s.partial=!!(s.error||missing||partial||!last||s.loading||s.totals.some(p=>p.value==null || p.complete_surface<.99999));
      const coverage=surfaces.length?" · surface complète min. "+percent(Math.min(...surfaces))+
        " · espace-temps min. "+percent(Math.min(...s.points.map(p=>p.space_time))):"";
      const revision=last?.known?" · connu le "+date(last.known):"";
      const info=last?valid.length+(s.product?" mesures ou échéances":" / "+s.points.length+" h")+
        " · "+date(valid[0].end)+" – "+date(last.end)+revision:"Aucune valeur";
      const contributors=s.weights && !s.gauge?" · "+s.weights.map(([ids,w])=>ids.join("/")+" "+percent(w)).join(", "):"";
      return s.label+origin+" · "+info+progress+coverage+spatial+detail+quality+versions+age+contributors+(s.comment?" · "+s.comment:"");
    }
    function summary(s) {
      if (s.source==="hubeau" && new Set(s.points.map(p=>p.segment)).size>1) {
        return s.label+" · origines distinctes, sans maximum commun";
      }
      const values=s.points.filter(p=>Number.isFinite(p.value));
      if (!values.length) return "";
      const last=values.at(-1);
      const max=values.reduce((a,b)=>a.value>b.value?a:b);
      const total=s.totals.findLast(p=>Number.isFinite(p.value));
      const describe=p=>fmt(p.value)+" "+s.unit+" ("+date(p.end)+")";
      return s.label+" · "+(s.product?"dernier "+describe(last)+" · max. "+describe(max):
        total?"dernier cumul "+view.hours+" h "+describe(total):"dernière heure "+describe(last))+
        (s.partial?" · partiel":"");
    }
    function schedule() {
      if (!frame) frame=requestAnimationFrame(()=>{frame=null;render();});
    }
    function render() {
      if (!catalog || !view || !dialog.open) return;
      const list=visible(), pending=list.filter(s=>s.loading);
      const notes=list.map(status);
      const measured=list.filter(s=>!s.run).map(s=>s.points.findLast(usable)?.end).filter(Boolean);
      if (measured.length) notes.push("Dernière observation ou estimation affichée le "+date(Math.max(...measured))+".");
      const partial=list.some(s=>s.partial);
      const forecast=list.some(s=>s.run&&!s.product);
      $("info").textContent=!catalog.active.length?"Collectes désactivées sur cette instance.":
        pending.length?"Chargement progressif · "+pending.map(s=>s.label).join(", "):
        !list.length?"Aucune série sélectionnée ou disponible":(partial?"Couverture partielle · ":"")+
          (mode==="ahead"?"Après "+date(view.reference)+" · fond violet":mode==="past"?"Versions connues le "+date(catalog.at):"Observations et estimations · heure locale");
      $("restriction").textContent=list.some(s=>s.export===false)?"Licence restreinte. Masquer la série concernée pour exporter.":"";
      $("csv").disabled=$("svg").disabled=!!pending.length || !list.some(s=>s.points.some(usable)||s.native.some(usable)||s.totals.some(usable)) ||
        list.some(s=>s.export===false);
      $("summary").textContent=list.map(summary).filter(Boolean).join("　•　") || "Pas de synthèse chiffrée disponible.";
      $("quality").replaceChildren();
      notes.push("Heure locale · curseur sur les seules dates des mesures et fins d’intervalles. Les petits traits de base distinguent les zéros de pluie des absences. Les lacunes restent vides. Les moyennes portent sur la surface complète indiquée. Les enveloppes Vigicrues indiquent des scénarios, sans valeur de seuil.");
      notes.push([...new Set(list.map(s=>s.attribution).filter(Boolean))].join(" · "));
      if (forecast) notes.push(view.hours===24?"24 h prévues · P1D natif.":"Prévisions cumulées dérivées de PT1H, pour description uniquement. Aucune classe officielle.");
      for (const note of notes) {
        const p=document.createElement("p");p.textContent=note;$("quality").append(p);
      }
      panels=HydroCharts.panels(list,view.hours);
      const instants=new Set();
      for (const panel of panels) for (const track of panel.tracks) for (const p of track.points) instants.add(p.end);
      ticks=[...instants].sort((a,b)=>a-b);
      if (!ticks.length) ticks=[view.end];
      const width=Math.max(230,$("charts").clientWidth);
      $("charts").replaceChildren();
      for (const panel of panels) {
        const related=list.filter(s=>s.product?s.product===panel.id:["rain","total"].includes(panel.id));
        const loading=related.filter(s=>s.loading);
        const section=document.createElement("section");
        const message=loading.length?"Chargement…":related.some(s=>s.error)?"Lecture indisponible":
          !related.length?"Aucune série active":"Pas de valeur sur cette période";
        panel.view={message,loading:Math.max(view.start,...loading.map(s=>s.until))};
        section.innerHTML='<div class="ha-chart-head"><strong>'+xml(panel.title)+'</strong>'+
          panel.tracks.map(t=>'<span style="--ink:'+t.ink+';--line:'+(t.dash?"dashed":"solid")+'">'+xml(t.label)+' <b></b></span>').join("")+
          '</div><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="'+xml(panel.title)+'" viewBox="0 0 '+width+' 112">'+
          HydroCharts.plot(panel,{...view,...panel.view},width)+'</svg>';
        panel.node=section;
        const svg=section.querySelector("svg");
        const move=e=>{
          if (pinned) return;
          const box=svg.getBoundingClientRect();
          const fraction=((e.clientX-box.left)*width/box.width-48)/(width-58);
          setCursor(nearest(view.start+fraction*(view.end-view.start)));
        };
        svg.onpointermove=move;
        svg.onpointerdown=move;
        $("charts").append(section);
      }
      setCursor(nearest(pinned ? view.cursor : Math.min(view.end,view.reference)));
    }
    function nearest(t) {
      let lo=0,hi=ticks.length-1;
      while(lo<hi) {
        const mid=Math.floor((lo+hi)/2);
        if(ticks[mid]<t) lo=mid+1;else hi=mid;
      }
      return lo && t-ticks[lo-1]<ticks[lo]-t?lo-1:lo;
    }
    function setCursor(index) {
      if (!view || !ticks.length) return;
      const i=Math.max(0,Math.min(index,ticks.length-1));
      view.cursor=ticks[i];
      $("time").textContent=date(view.cursor);
      $("range").setAttribute("aria-valuetext",date(view.cursor));
      $("range").max=ticks.length-1;$("range").value=i;
      $("prev").disabled=!i;$("next").disabled=i===ticks.length-1;
      $("pin").textContent=pinned?"Libérer":"Fixer";
      $("pin").setAttribute("aria-pressed",String(pinned));
      for (const panel of panels) {
        const svg=panel.node.querySelector("svg");
        const x=48+(svg.viewBox.baseVal.width-58)*(view.cursor-view.start)/(view.end-view.start);
        svg.querySelector(".ha-marker").setAttribute("transform","translate("+x+" 0)");
        panel.node.querySelectorAll("b").forEach((label,n)=>{
          const track=panel.tracks[n];
          label.textContent=HydroCharts.atTime(track,view.cursor);
          const p=track.points.find(item=>item.end===view.cursor);
          label.title=p ? [p.start?date(p.start)+" – "+date(p.end):date(p.end),p.state,p.quality?.label,
            p.known?"Connu le "+date(p.known):""].filter(Boolean).join(" · "):"Aucune valeur à cet instant";
        });
      }
    }

    async function download(kind) {
      if (exporter) {stopExport();return;}
      if ($(kind).disabled || !view) return;
      exporter=new AbortController();
      const {signal}=exporter;
      const list=visible();
      const incomplete=list.some(s=>s.partial || !s.export);
      const notes=[(incomplete?"Sélection partielle · ":"")+mode+" · connu le "+iso(catalog.at),
        ...new Set(list.flatMap(s=>[s.support,s.attribution,s.run?s.label+" émis le "+iso(s.run):""]).filter(Boolean)),
        "Période UTC "+iso(view.start)+" – "+iso(view.end)+" · "+(support==="basin"?"Thiessen et surfaces intersectées":"point"),
        "Cumuls glissants "+view.hours+" h · estimations radar et observations séparées"+
          (list.some(s=>s.run&&!s.product)?view.hours===24?" · P1D natif":" · prévisions dérivées de PT1H":"")];
      const files=[];
      try {
        const rights=await read(api+"catalogue?at="+catalog.at,signal);
        if (signal.aborted) return;
        if (rights.area!==catalog.area || rights.catalogue!==catalog.catalogue ||
            list.some(s=>!rights.active.includes(s.source) || (s.station&&!rights.stations[s.station]))) {
          throw new Error();
        }
      } catch {
        if (!signal.aborted) {
          stopExport();
          $("info").textContent="Droits ou périmètre à vérifier. Actualiser avant export.";
        }
        return;
      }
      if(kind==="csv") {
        $("csv").textContent="Interrompre";
        for(const row of HydroCharts.csv(list,notes[0]+" · "+notes.at(-2))) {
          files.push(row);
          if(files.length%500===0) await new Promise(resolve=>setTimeout(resolve,0));
          if(signal.aborted) return;
        }
      } else {
        files.push(HydroCharts.documentSvg(panels,{...view,message:"Pas de valeur sur cette période"},notes));
      }
      const link=document.createElement("a");
      link.download="hydrometeo"+(incomplete?"-partiel":"")+"."+kind;
      link.href=URL.createObjectURL(new Blob(files,{type:kind==="csv"?"text/csv;charset=utf-8":"image/svg+xml"}));
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      stopExport();
    }
    $("csv").onclick=()=>download("csv");
    $("svg").onclick=()=>download("svg");
    $("retry").onclick=refresh;
    $("at").onchange=refresh;
    $("range").oninput=()=>setCursor(Number($("range").value));
    $("prev").onclick=()=>setCursor(Number($("range").value)-1);
    $("next").onclick=()=>setCursor(Number($("range").value)+1);
    $("pin").onclick=()=>{pinned=!pinned;setCursor(Number($("range").value));};
    dialog.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>scenario(b.dataset.mode));
    dialog.querySelectorAll("[data-support]").forEach(b=>b.onclick=()=>{support=b.dataset.support;load();});
    for (const id of ["end","duration","hours","model","H","Q","station","quantity","gauge"]) $(id).onchange=load;
    let lastWidth=0;
    new ResizeObserver(entries=>{
      const w=entries[0].contentRect.width;
      if (w && w!==lastWidth) {lastWidth=w;schedule();}
    }).observe($("charts"));
    return {open,reset};
  }
  return {attach};
})();
