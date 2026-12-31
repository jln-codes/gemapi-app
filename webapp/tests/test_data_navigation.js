/* Le contrôleur de fiche, l'URL, le catalogue et le point d'entrée de Base sont réels.
 * Les ports du DOM, de l'éditeur et du réseau sont isolés pour chaque session. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const scripts = path.join(__dirname, "../frontend/js");
const moduleFor = name => require(path.join(scripts,name+".js"));
const id = "00000000-0000-4000-8000-000000000701";
const key = "parties_physiques";
const pathFor = family => "/api/consultation/"+family+"/";
const settle = () => new Promise(resolve=>setImmediate(resolve));

class Port extends EventTarget {
  contains(item) { return item === this; }
  constructor() {
    super();
    this.dataset={}; this.classList={toggle(){},add(){}}; this.attributes=new Map();
  }
  click() { this.onclick?.({target:this}); this.dispatchEvent(new Event("click")); }
  getAttribute(k) { return this.attributes.get(k); }
  setAttribute(k,v) { this.attributes.set(k,v); }
  replaceChildren() {} append() {} focus() {} querySelectorAll() { return []; }
  querySelector() { return null; }
}

function page(search="", {hasCatalogue=true}={}) {
  const elements=new Map(), ready=[], calls=[], events=new EventTarget();
  const element=selector=>{
    if(!elements.has(selector)) elements.set(selector,new Port());
    return elements.get(selector);
  };
  const doc={querySelector:selector=>selector === "[data-tool-action=qgis-download]" ? null : element(selector),
    createElement:()=>new Port(),addEventListener(){}};
  element("#tools-menu-list").querySelector = selector =>
    selector === '[role="menuitem"]:not([hidden])' && hasCatalogue
      ? element("[data-tool-action=disorder-catalogue]") : null;
  element("#statistics-effect").querySelector=selector=>element("#statistics-effect "+selector);
  element("#data-entity-detail").ownerDocument=doc;
  element("#data-entity-detail").hidden=true;
  const roots=["systemes",key].map(id=>({id,label:id,group:"Patrimoine"}));
  const mapCatalog=roots.map(r=>({famille:r.id,titre:r.label,fiche:pathFor(r.id)}));
  const catalog={roots,tables:roots.map(r=>({...r,fields:[]})),dependances_arbre:[key,"systemes","prestations"],
    dependances_fiche:{},dependances_vue:{},dependances_selection:{}};
  const state={canLeave:true, context:{context:"session-un",login:"lecteur"}};
  let detail, builder, navigation;
  const bindings={
    document:doc,matchMedia:()=>({matches:true}),console,URL,URLSearchParams,Promise,queueMicrotask,setTimeout,clearTimeout,
    location:new URL("https://gemapi.test/base"+search),
    history:{state:{},replaceState(state,_title,url){this.state=state;bindings.location=new URL(url,bindings.location);}},
    CustomEvent,ResizeObserver:class {observe(){}},innerHeight:900,
    addEventListener:(...args)=>events.addEventListener(...args),
    removeEventListener:(...args)=>events.removeEventListener(...args),
    dispatchEvent:event=>events.dispatchEvent(event),
    CSS:{escape:String},
    AppHeader:{bindPreferences:()=>({refresh(){},newTab:new Port()})},
    AppHeaderController:{positionMenus(){}},HelpPanel:{mount:()=>({close(){}})},
    BaseAccess:{reset(){}, async request(uri){
      calls.push(uri);
    },async json(uri){
      calls.push(uri);
      if(uri==="/api/consultation/catalogue-carte") return mapCatalog;
      if(uri==="/api/data/view-catalog") return catalog;
      if(uri==="/api/base/statistiques") return {effectifs:{parties_physiques:1,systemes:1},crs:{label:"SCR"}};
      if(uri.endsWith("/relations?chronologie=true")) return {items:[]};
      if(state.pending) await state.pending;
      const [, , , famille, id]=uri.split("/");
      return {id,famille,champs:{version:1},libelle:"Objet",origine:"propre"};
    }},
    GemapiChanges:{beforeRead(){},ready:context=>ready.push(context)},
    GemapiEditing:{permissions:async()=>{},canEdit:()=>false,capabilities:new Map(),owner(){},recover(){return null;}},
    BaseEditing:{create:()=>({close:()=>state.canLeave, hasDraft:()=>false,getState:()=>({}),isBlocked:()=>false})},
    BaseFollowup:{create:()=>({clear(){},open(){}})},
    DataGeoPackage:{createController:()=>({}),createCsvController:()=>({})},
    DataStatistics:{...moduleFor("data-statistics"),effectTable(){},render(){}},
    DataViewBuilder:{createController(options){builder=options;return {reset(){},setOpen(open){
      element("#data-view-builder-workspace").hidden=!open;
    },snapshot:()=>({root:key,fields:[]})};}},
    HeritageSelectionSync:{bindScope(){return {close(){},publish(){}};}},
    HeritagePanel:{createController:()=>({panel:element("#heritage-panel"),toggleButton:element("#toggle-heritage"),
      closeButton:element("#close-heritage"),setOpen(){},reset(){},focusResource(){},async invalidate(){},async load(){},describeScope:()=>({total:1,included:1,names:[]}),getSelection:()=>({excluded:{}})})},
    TopNavigation:{createController(options){navigation=moduleFor("top-navigation").createController({...options,documentTarget:doc});return navigation;}},
    BaseDetailRegistry:moduleFor("base-detail-registry"),BaseDetailRepository:moduleFor("base-detail-repository"),
    BaseDetailView:moduleFor("base-detail-view"),DisplayDate:moduleFor("display-date"),EntityFormView:moduleFor("entity-form-view"),
    EntityNavigation:moduleFor("entity-navigation"),
    BaseDetailController:{createController(options){
      const view=Object.fromEntries(["title","subtitle","status","error","grid","extensions","back","edit","scroll","editorHost"].map(k=>[k,new Port()]));
      Object.assign(view,{slots:new Map(),render(){},sync(){}});
      detail=moduleFor("base-detail-controller").createController({...options,
        panel:element("#data-entity-detail"),createView:()=>view,
        rootElement:doc,eventTarget:element("main"),readExtensions(){}});
      return detail;
    }},
  };
  bindings.window=bindings;
  vm.runInNewContext(fs.readFileSync(path.join(scripts,"data-view.js"),"utf8"),bindings);
  const session=identity=>events.dispatchEvent(new CustomEvent("gemapi:session",{detail:identity}));
  const click=name=>element("#"+name).click();
  function mode(name) {
    assert.equal(element("main").dataset.centralView,name);
    assert.equal(element("#data-entity-detail").hidden,name!=="detail");
    assert.equal(element("#data-view-builder-workspace").hidden,name!=="views");
    assert.equal(element("#data-statistics-view").hidden,name!=="statistics");
  }
  return {state,bindings,element,calls,ready,click,detail,session,builder,navigation,mode};
}

test("l'accueil de la session lit le catalogue et les statistiques, les Vues restent accessibles",async()=>{
  const p=page();p.session(p.state.context);await settle();p.mode("statistics");
  assert.deepEqual(p.ready,["session-un"],p.element("#status").textContent);
  assert.deepEqual(p.calls,["/api/consultation/catalogue-carte","/api/data/view-catalog","/api/base/statistiques"]);
  p.navigation.open("heritage");
  p.click("toggle-views");p.mode("views");
  p.navigation.open("heritage");p.mode("views");
  assert.equal(p.navigation.getState().heritage,false);
  p.click("show-statistics");p.mode("statistics");
  assert.equal(p.navigation.getState().heritage,true);
});
test("une fiche ouverte par son URL canonique revient aux statistiques",async()=>{
  const p=page("?entity="+key+"&id="+id);p.session(p.state.context);await settle();p.mode("detail");
  assert.equal(p.detail.getState().id,id);
  assert.equal(p.bindings.location.search,"");
  await p.detail.back();p.mode("statistics");
  assert.equal(p.bindings.location.search,"");
});
test("Base ouvre Outils sans solliciter le téléchargement QGIS", async()=>{
  const p=page();
  p.session(p.state.context);await settle();
  assert.equal(p.element("#toggle-tools-menu").hidden,false);
  p.navigation.open("tools");await settle();
  assert.equal(p.element("#tools-menu-list").hidden,false);
  assert.ok(!p.calls.includes("/api/qgis/archive"));
  p.session(null);
  assert.equal(p.element("#tools-menu-list").hidden,true);
  assert.equal(page("", {hasCatalogue:false}).element("#toggle-tools-menu").hidden,true);
});
test("les URL incomplètes ou de familles inconnues gardent la vue statistique",async()=>{
  for(const query of ["?entity="+key,"?entity=troncons&id="+id,"?entity="+key+"&id=invalide"]){
    const p=page(query);p.session(p.state.context);await settle();p.mode("statistics");
    assert.equal(p.detail.getState().open,false);
  }
});
test("la sélection d'une ligne, le retour, le veto et la fin de session gardent leur portée",async()=>{
  const p=page();p.session(p.state.context);await settle();
  p.click("toggle-views");p.builder.onOpenEntity(key,id);await settle();p.mode("detail");
  assert.equal(p.detail.getSource(),"views");
  p.state.canLeave=false;p.click("show-statistics");p.mode("detail");
  assert.equal(p.bindings.location.search,"");
  p.state.canLeave=true;await p.detail.back();p.mode("views");
  p.session(null);p.mode("statistics");
  assert.equal(p.element("#app-workspace").hidden,true);
  assert.equal(p.detail.getState().open,false);
});
test("une lecture tardive ne rouvre ni la fiche ni son URL",async()=>{
  const p=page();p.session(p.state.context);await settle();
  let release;p.state.pending=new Promise(resolve=>{release=resolve;});
  const opening=p.detail.open(key,id);p.mode("detail");p.click("show-statistics");p.mode("statistics");
  release();assert.equal(await opening,false);assert.equal(p.bindings.location.search,"");
});

test("les statistiques masquées restent différées après invalidation et reconnexion",async()=>{
  const p=page("?entity="+key+"&id="+id);
  const count=()=>p.calls.filter(uri=>uri==="/api/base/statistiques").length;
  const invalidate=context=>p.bindings.dispatchEvent(new CustomEvent("gemapi:modifications",{
    detail:{context,families:["systemes"]}}));
  p.session(p.state.context);await settle();p.mode("detail");
  assert.deepEqual(p.ready,["session-un"]);assert.equal(count(),0);
  invalidate("session-un");await settle();assert.equal(count(),0);
  p.session(null);
  p.session({context:"session-deux",login:"lecteur"});await settle();p.mode("statistics");
  assert.deepEqual(p.ready,["session-un","session-deux"]);assert.equal(count(),1);
  await p.detail.open(key,id);p.mode("detail");
  invalidate("session-un");invalidate("session-deux");await settle();assert.equal(count(),1);
  p.click("show-statistics");await settle();p.mode("statistics");assert.equal(count(),2);
  invalidate("session-un");await settle();assert.equal(count(),2);
  invalidate("session-deux");await new Promise(r=>setTimeout(r,200));assert.equal(count(),3);
});
