/* Niveau A, <5 s : présentation/lecture/navigation Base, sans SQL ni stockage.
 * Chaque scénario possède runtime, requêtes et ports isolés. Les permissions
 * réelles, brouillons d'éditeurs et l'isolation serveur sont qualifiés au navigateur.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const Registry = require('../frontend/js/base-detail-registry.js');
const Repository = require('../frontend/js/base-detail-repository.js');
const View = require('../frontend/js/base-detail-view.js');
const Controller = require('../frontend/js/base-detail-controller.js');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const payload = (key, values = {}) => ({ id: key, version: 1, designation: `Objet ${key}`, valid: true, ...values });
const mapCatalog = ["systemes","digues","parties_physiques","prestations"].map(famille =>
  ({famille,titre:famille,fiche:`/api/consultation/${famille}/`}));
const catalog = {tables:[],roots:[],dependances_fiche:{systemes:["digues","parties_physiques"]}};
const definitions = Registry.fromCatalog(mapCatalog,catalog);
function detailRecord(resource,values) { return {resource,id:values.id,values,payload:values,map:true}; }
function repo(request) {
  return Repository.create({definitions,request,fieldLabel:(name,label)=>label || name,
    validationLabel:()=>null,isDate:name=>name.startsWith("date_")});
}
test("chaque famille du catalogue utilise sa fiche et ses relations explicites", async () => {
  for (const {famille,fiche} of mapCatalog) {
    const links={items:[{famille:"digues",id:id(2),libelle:"Support"}]};
    const urls=[];
    const repository=repo(async url=>{
      urls.push(url);
      return url.endsWith("/relations?chronologie=true") ? links : {famille,id:id(1),libelle:"Essai",localisable:true,
        origine:"propre",champs:{nom:"Essai",digue_id:id(2),date_modification:"2025-01-03",actif:false,longueur:0}};
    });
    const detail=await repository.read(famille,id(1));
    assert.deepEqual(urls,[fiche+id(1),fiche+id(1)+"/relations?chronologie=true"]);
    assert.equal(detail.map,true);
    assert.deepEqual(detail.links,links);
    assert.deepEqual(detail.fields.filter(field=>["nom","digue_id"].includes(field.key)),[]);
    assert.equal(detail.fields.find(field=>field.key==="date_modification").format,"date");
    assert.equal(Repository.value(detail,{key:"longueur"}).value,0);
    assert.equal(View.format({format:"boolean"},Repository.value(detail,{key:"actif"})),"Non");
  }
});
test("réponses incohérentes et lectures de relations refusées sont remontées", async()=>{
  await assert.rejects(repo(async()=>({famille:"digues",id:id(2)})).read("digues",id(1)),/Identité/);
  await assert.rejects(repo(async()=>({famille:"systemes",id:id(1)})).read("digues",id(1)),/Identité/);
  await assert.rejects(repo(()=>{throw Error("appel inattendu")}).read("indefini",id(1)),/inconnue/);
  await assert.rejects(repo(async url=>{
    if(url.endsWith("/relations?chronologie=true")) throw Error("Session fermée");
    return {famille:"systemes",id:id(1)};
  }).read("systemes",id(1)),/Session fermée/);
});
test("valeurs absentes, vides, nulles et décimaux précis sont distingués",()=>{
  const detail={values:{a:null,b:""}};
  assert.equal(Repository.value(detail,{key:"c"}).state,"notLoaded");
  assert.equal(Repository.value(detail,{key:"a"}).state,"unset");
  assert.equal(Repository.value(detail,{key:"b"}).state,"empty");
  assert.equal(View.format({format:"number",unit:"m"},{state:"value",value:"12345678901234567890.123456789"}),"12\u202f345\u202f678\u202f901\u202f234\u202f567\u202f890,123456789 m");
});

test("lecture des mesures et des modes sans réduire la précision métier",()=>{
  const length = {state:"value",value:3795.7432902610403};
  assert.equal(View.format({key:"longueur_m",format:"number"},length),"3\u202f796\u00a0m");
  assert.equal(length.value,3795.7432902610403);
  assert.equal(View.format({key:"quantite",format:"number"},{state:"value",value:"60.63439999949039"}),"60,63439999949039");
  assert.equal(View.format({key:"mode_geometrique"},{state:"value",value:"PARENT"}),"Géométrie héritée du parent");
  assert.notEqual(View.format({key:"capture_le"},{state:"value",value:"2026-01-02T03:04:05.123456Z"}),"2026-01-02T03:04:05.123456Z");
});

class Port {
  constructor(){this.hidden=false;this.textContent='';this.dataset={};this.scrollTop=0;this.listeners={};}
  replaceChildren(){} append(){} setAttribute(){} focus(){this.focused=true;}
  addEventListener(name,handler){this.listeners[name]=handler;}
}
function harness({read,can=()=>true}={}) {
  global.EntityNavigation=require('../frontend/js/entity-navigation.js');
  const panel=new Port();panel.hidden=true;panel.ownerDocument={activeElement:{isConnected:true,focus(){this.restored=true}}};
  const eventTarget=new Port(),closed=[],ready=[];
  const view={};for(const key of ['title','scroll','grid','extensions','followup','followupActions','observationList','status','error','back','edit','editorHost'])view[key]=new Port();
  view.slots=new Map();
  view.render=detail=>{view.rendered=detail;view.slots.set('technical',{open:false})};view.sync=state=>{view.state=state};view.button=()=>new Port();
  const editor={state:{},blocked:false,dirty:false,allowed:true,close(){return !this.blocked&&(!this.dirty||this.allowed)},getState(){return this.state},hasDraft(){return this.dirty},isBlocked(){return this.blocked},async open(){this.state={editing:true};return true},async invalidate(){this.state.stale=true}};
  const controller=Controller.createController({panel,eventTarget,rootElement:{querySelector:()=>null},createView:()=>view,createEditor:()=>editor,definitions,canEditResource:()=>can('business.update'),
    repository:{read:read|| (async(resource,key)=>detailRecord(resource,payload(key)))},
    onClose:context=>closed.push(context),onReady:context=>ready.push(context)});
  return {controller,view,editor,panel,closed,ready};
}
test('Retour A→B→C→B→A conserve origine et scroll ; Fermer ignore la pile et rend le focus source',async()=>{
  const {controller:c,view,closed,panel}=harness();const focus=panel.ownerDocument.activeElement;
  await c.open('systemes',id(1),'views');view.scroll.scrollTop=71;
  view.slots.get('technical').open=true;
  await c.navigate('digues',id(2));view.scroll.scrollTop=123;
  await c.navigate('parties_physiques',id(3));
  await c.back();assert.equal(c.getState().id,id(2));assert.equal(view.scroll.scrollTop,123);
  await c.back();assert.equal(c.getState().id,id(1));assert.equal(view.scroll.scrollTop,71);
  assert.equal(view.slots.get('technical').open,true);
  await c.navigate('digues',id(2));assert.equal(c.close(),true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(closed,[{source:'views'}]);assert.equal(focus.restored,true);
});
test('fermeture et nouvelle cible invalident les lectures tardives sans publier leur URL',async()=>{
  let release;const {controller:c,ready}=harness({read:(resource,key)=>key===id(1)?new Promise(resolve=>{release=()=>resolve(detailRecord(resource,payload(key)))}):Promise.resolve(detailRecord(resource,payload(key)))});
  const first=c.open('systemes',id(1));await c.open('digues',id(2));release();assert.equal(await first,false);
  assert.deepEqual(ready.map(row=>row.entityId),[id(2)]);
  const late=c.open('systemes',id(1));c.close();release();assert.equal(await late,false);assert.equal(c.getState().open,false);
});
test('lecture seule, refus d’édition et veto de brouillon/pending conservent la cible et la pile',async()=>{
  const reader=harness({can:permission=>permission==='business.read'});await reader.controller.open('systemes',id(1));
  assert.equal(await reader.controller.startEditing(),false);assert.equal(reader.view.state.canEdit,false);
  const {controller:c,editor}=harness();await c.open('systemes',id(1));await c.navigate('digues',id(2));await c.startEditing();
  editor.blocked=true;assert.equal(c.close(),false);assert.equal(await c.back(),false);assert.equal(c.getState().id,id(2));
  editor.blocked=false;editor.dirty=true;editor.allowed=false;assert.equal(c.close(),false);
  editor.allowed=true;await c.back();assert.equal(c.getState().id,id(1));
});
test('invalidation rejoint le chemin de lecture, protège l’éditeur et propage un échec de consommateur',async()=>{
  let fail=false,count=0;const {controller:c,editor}=harness({read:async(resource,key)=>{count++;if(fail)throw new Error('Lecture refusée');return detailRecord(resource,payload(key));}});
  await c.open('systemes',id(1));assert.equal(await c.invalidate(['vegetation']),false);assert.equal(count,1);
  await c.invalidate(['digues']);assert.equal(count,2);
  await c.startEditing();await c.invalidate(['systemes']);assert.equal(count,2);assert.equal(c.getState().stale,true);assert.equal(editor.state.editing,true);
  c.close();await c.open('systemes',id(1));fail=true;await assert.rejects(c.invalidate(['systemes']),/Lecture refusée/);
  assert.equal(c.getState().id,id(1));assert.equal(c.getState().stale,true);
  fail=false;assert.equal(await c.invalidate(['systemes']),true);
  assert.equal(count,5);assert.equal(c.getState().stale,false);
});
test('une mutation reçue pendant le chargement attend l’intégration puis relit la fiche',async()=>{
  let release,count=0;
  const {controller:c}=harness({read:async(resource,key)=>{
    count++;if(count===1)await new Promise(resolve=>{release=resolve});
    return detailRecord(resource,payload(key,{version:count}));
  }});
  const opening=c.open('systemes',id(1));
  const invalidation=c.invalidate(['systemes']);
  release();await opening;await invalidation;
  assert.equal(count,2);assert.equal(c.getState().baseVersion,2);
});
