// Ce contrôleur vit dans la page éphémère de Playwright. Aucune règle applicative n'est écrite.
const fs = require("node:fs");
const path = require("node:path");

function inspect(panel) {
  const selector = 'input:not([type=hidden]),select,textarea,button,a[href],label,section,fieldset,legend,details,summary,h1,h2,h3,h4,[role=heading],[role=group],.entity-form__section,.entity-form__title';
  const original = new Map(), offsets = new Map(), numbers = new Map();
  const box = el => el.getBoundingClientRect();
  const visible = el => el.checkVisibility({visibilityProperty:true}) && box(el).width>0 && box(el).height>0;
  const nodes = () => [panel,...panel.querySelectorAll("*")];
  const targets = () => [...panel.querySelectorAll(selector)].filter(visible);
  function number(el) {
    if (!numbers.has(el)) numbers.set(el,numbers.size+1);
    return numbers.get(el);
  }
  const native = el => el.matches("textarea") || (el.matches("select") && (el.multiple || el.size>1));
  function scrollers() {
    return nodes().filter(el=>visible(el) && !el.matches("input") && (!el.matches("select") || native(el)) &&
      el.scrollHeight>el.clientHeight+1 && (native(el) || /^(auto|scroll|overlay|hidden)$/.test(getComputedStyle(el).overflowY)));
  }
  const clips = el => !["visible","unset"].includes(getComputedStyle(el).overflowY);
  function label(el) {
    return el.name || el.id || el.getAttribute("aria-label") || el.labels?.[0]?.textContent.trim().slice(0,75) ||
      el.querySelector("legend,h2,h3,h4,summary")?.textContent.trim().slice(0,75) ||
      el.textContent.trim().slice(0,75) || el.localName;
  }
  function measurements() {
    const r=box(panel);
    return targets().map(el=>{
      const b=box(el);
      return {id:number(el),tag:el.localName,label:label(el),width:b.width,height:b.height,x:b.x-r.x};
    });
  }
  // Rangées témoins réparties sur toute la hauteur, incluant la première et la dernière.
  function points(el) {
    const r=box(el), inset=Math.min(3,r.height/2);
    const count=Math.max(1,Math.ceil((r.height-2*inset)/24));
    const positions=Array.from({length:count+1},(_,i)=>inset+(r.height-2*inset)*i/count);
    if(native(el) && el.scrollHeight>el.clientHeight+1) {
      // Un champ entièrement dans la fenêtre peut encore cacher plusieurs lignes de texte.
      const content=el.scrollHeight-2*inset, bands=Math.ceil(content/12);
      for(let j=0;j<=bands;j++) positions.push(el.clientTop+inset+content*j/bands-el.scrollTop);
    }
    return positions;
  }
  function scan() {
    const frame=box(panel);
    return targets().map(el=>{
      const r=box(el), ys=points(el), seen=[];
      for(let i=0;i<ys.length;i++) {
        const y=r.top+ys[i];
        if(y<r.top || y>=r.bottom || y<frame.top || y>=frame.bottom || y<0 || y>=innerHeight ||
           r.left<Math.max(0,frame.left)-1 || r.right>Math.min(innerWidth,frame.right)+1) continue;
        const rowVisible=[.2,.5,.8].every(fraction=>{
          const hit=document.elementFromPoint(r.left+r.width*fraction,y);
          return hit && (el.contains(hit) || (getComputedStyle(el).pointerEvents==="none" && hit.contains(el)));
        });
        if(rowVisible) seen.push(i);
      }
      return {id:number(el),count:ys.length,seen};
    });
  }
  function set(el,key,value) {
    if(!original.has(el)) original.set(el,el.getAttribute("style"));
    el.style.setProperty(key,value,"important");
  }
  function remember() {
    for(const el of [document.scrollingElement,...nodes()]) if(el) offsets.set(el,[el.scrollLeft,el.scrollTop]);
  }
  function expand() {
    const width=box(panel).width;
    const constraints=new Set([panel]);
    for(const el of targets()) for(let p=el.parentElement; p && panel.contains(p);p=p.parentElement) {
      if(clips(p) || p===panel || getComputedStyle(p).maxHeight!=="none") constraints.add(p);
    }
    const gutters=new Map([...constraints].map(el=>[el,el.offsetWidth-el.clientWidth-
      parseFloat(getComputedStyle(el).borderLeftWidth)-parseFloat(getComputedStyle(el).borderRightWidth)]));
    for(const el of constraints) {
      const css=getComputedStyle(el), gutter=gutters.get(el);
      if(gutter>0) set(el,"padding-right",(parseFloat(css.paddingRight)+gutter)+"px");
      for(const [k,v] of Object.entries({height:"auto","max-height":"none","overflow":"visible","scrollbar-gutter":"auto"})) set(el,k,v);
    }
    for(const el of targets().filter(native)) {
      if(el.scrollHeight<=el.clientHeight+1) continue;
      const height=el.scrollHeight+el.offsetHeight-el.clientHeight;
      set(el,"max-height","none");
      set(el,"box-sizing","border-box");
      set(el,"height",height+"px");
    }
    for(const [k,v] of Object.entries({position:"absolute",inset:"0 auto auto 0",width:width+"px",
      "box-sizing":"border-box","max-width":"none","z-index":"2147483647"})) set(panel,k,v);
    for(let p=panel.parentElement;p;p=p.parentElement) if(clips(p)) set(p,"overflow","visible");
    for(const el of nodes()) if(visible(el) && ["sticky","fixed"].includes(getComputedStyle(el).position)) set(el,"position","static");
    return {width:box(panel).width,height:box(panel).height,top:box(panel).top};
  }
  function restore() {
    for(const [el,style] of original) if(style===null) el.removeAttribute("style");else el.setAttribute("style",style);
    original.clear();
    for(const [el,[x,y]] of offsets) el.scrollTo(x,y);
  }
  const zone = id => scrollers().find(el=>number(el)===id);
  function move({id,top}) {
    const el=zone(id);
    if(!el) return null;
    if(el!==panel) el.scrollIntoView({block:"nearest"});
    el.scrollTop=top;
    const r=box(el);
    const h=Math.min(el.clientHeight,innerHeight,box(panel).height, Math.max(1,Math.min(innerHeight,r.bottom)-Math.max(0,r.top)));
    return {y:el.scrollTop,max:el.scrollHeight-el.clientHeight,step:Math.max(1,Math.floor(h*.65))};
  }
  function reveal({id,index}) {
    const el=targets().find(e=>number(e)===id);
    if(!el) return;
    const y=()=>box(el).top+points(el)[index];
    if(native(el) && (y()<box(el).top || y()>=box(el).bottom))
      el.scrollTop+=y()-box(el).top-el.clientHeight/2;
    for(let p=el.parentElement;p && panel.contains(p);p=p.parentElement) {
      if(clips(p) && p.scrollHeight>p.clientHeight) p.scrollTop+=y()-box(p).top-p.clientHeight/2;
    }
  }
  remember();
  return {measurements,scan,expand,restore,move,reveal,
    frame:()=>({width:box(panel).width,height:box(panel).height}),
    zones:()=>scrollers().map(el=>({id:number(el),label:el.id || el.className,tag:el.localName,height:el.clientHeight,contentHeight:el.scrollHeight})),
    positions:()=>scrollers().map(el=>[number(el),el.scrollTop])};
}

async function capture(page,root,folder,mode,settle) {
  const panel=page.locator("#editor-panel"), form=panel.locator("#terrain-edition");
  await form.waitFor();
  await settle();
  const view=page.viewportSize(), api=await panel.evaluateHandle(inspect);
  const call=(method,arg)=>api.evaluate((state,[key,options])=>state[key](options),[method,arg]);
  const paint=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const changed=[];
  mode.anomalies=[];
  function merge(evidence,rows,file) {
    for(const {id,count,seen} of rows) {
      if(!evidence.has(id)) evidence.set(id,{count,points:new Set(),files:[]});
      const item=evidence.get(id);
      item.count=count;
      if(seen.some(i=>!item.points.has(i))) item.files.push(file);
      for(const i of seen) item.points.add(i);
    }
  }
  async function shot(file) {
    const buffer=await panel.screenshot({path:path.join(root,file),animations:"disabled"});
    return {file,width:buffer.readUInt32BE(16),height:buffer.readUInt32BE(20)};
  }
  async function series(stage) {
    const evidence=new Map(), signatures=new Set();
    const zones=await call("zones");
    let n=0;
    async function record() {
      await paint();
      const positions=await call("positions"), signature=JSON.stringify(positions);
      if(signatures.has(signature)) return;
      signatures.add(signature);
      const file=folder+"/"+stage+"-"+String(++n).padStart(2,"0")+".png";
      const image=await shot(file);
      merge(evidence,await call("scan"),file);
      mode.images.push({...image,stage,positions});
    }
    for(const zone of zones) await call("move",{id:zone.id,top:0});
    await record();
    for(const zone of zones) {
      let top=0;
      for(;;) {
        const pos=await call("move",{id:zone.id,top});
        if(!pos) break;
        await record();
        if(pos.y>=pos.max-1) break;
        const next=Math.min(pos.max,pos.y+pos.step);
        if(next<=top) throw Error("Défilement bloqué");
        top=next;
      }
    }
    const fields=await call("measurements");
    for(const field of fields) {
      const item=evidence.get(field.id);
      for(let i=0;i<(item?.count || 0);i++) if(!item.points.has(i)) {
        await call("reveal",{id:field.id,index:i});
        await record();
      }
    }
    for(const field of fields) {
      const item=evidence.get(field.id);
      field.images=item?.files || [];
      field.covered=Boolean(item && item.points.size===item.count);
      if(!field.covered) mode.anomalies.push(stage+" · "+field.tag+" · "+field.label);
    }
    mode.stages.push({stage,zones,fields});
  }
  try {
    mode.frame=await call("frame");
    mode.stages=[];
    await series("initial");
    const sections=form.locator("details:not([open]) > summary:visible, button[aria-expanded=false][aria-controls]:visible");
    while(await sections.count()) {
      if(changed.length>=100) throw Error("Dépliage sans convergence");
      const control=await sections.first().elementHandle();
      await control.click();changed.push(control);
      await settle();
    }
    mode.opened=changed.length;
    if(changed.length) await series("deplie");
    const native=await call("measurements");
    const size=await call("expand");
    await page.setViewportSize({width:view.width,height:Math.max(view.height,Math.ceil(size.top+size.height)+2)});
    await paint();
    const actual=await call("measurements"), byId=new Map(actual.map(f=>[f.id,f]));
    const hits=await call("scan"), complete=new Set(hits.filter(h=>h.count===h.seen.length).map(h=>h.id));
    for(const zone of await call("zones"))
      mode.anomalies.push("Défilement résiduel dans l’intégrale · "+zone.label);
    const fields=native.map(f=>{
      const now=byId.get(f.id);
      const covered=Boolean(now && complete.has(f.id) && Math.abs(f.width-now.width)<=1 && Math.abs(f.x-now.x)<=1);
      if(!covered) mode.anomalies.push("intégrale · "+f.tag+" · "+f.label);
      return {id:f.id,covered};
    });
    mode.full={...await shot(folder+"/integrale.png"),layout:await call("frame"),fields};
    if(Math.abs(mode.full.width-mode.frame.width)>1 || Math.abs(mode.full.height-mode.full.layout.height)>1)
      mode.anomalies.push("Dimensions du PNG intégral différentes du panneau mesuré.");
    mode.title=await form.locator(".entity-form__title").innerText();
    mode.notes.push(...await form.locator(".error:visible").allTextContents());
  } finally {
    await page.setViewportSize(view);
    await call("restore");
    for(const control of changed.reverse()) {await control.click();await control.dispose();}
    await call("restore");
    await api.dispose();
  }
}
module.exports={capture};
