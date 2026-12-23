const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../webapp/frontend/js/field-operations.js"), "utf8");
const { spatialDetail, adapter, reconcileObservation, divisionRows } = vm.runInNewContext(source + "\nwindow.FieldOperations", {
  window: {}, GemapiEditing: {}, structuredClone, crypto: require("node:crypto").webcrypto, EntityNavigation: require("../webapp/frontend/js/entity-navigation.js"),
});
const shape = (x) => ({ type: "Point", coordinates: [x, 0] });
const record = (family, champs, detail) => ({ family, state: { champs }, detail });

test("La lecture terrain suit le parent préparé depuis la photo, y compris après un effacement", () => {
  const parent = record("desordres", { geometry: shape(0) }, { origine: "propre", geometry: shape(3) });
  const observation = record("observations", { desordre_id: "d" }, { origine: "rattachement", geometry: shape(3) });
  const photo = record("photos", { observation_id: "o" }, { origine: "rattachement", geometry: shape(3) });
  const data = {
    identite: { srid: 2154 },
    forms: {
      photos: { champs: [{ name: "observation_id", reference: "observations" }] },
      observations: { champs: [{ name: "desordre_id", reference: "desordres", parent_unique: true }] },
    },
    records: { "observations/o": observation, "desordres/d": parent },
  };
  assert.deepEqual(spatialDetail(photo, data).geometry, shape(0));
  assert.equal(spatialDetail(photo, data).origine, "rattachement");
  parent.state.champs.geometry = null;
  assert.equal(spatialDetail(photo, data).geometry, null);
  assert.equal(spatialDetail(photo, data).origine, "aucune");
});

test("Une section terrain conserve sa ligne propre et son SCR de stockage", () => {
  const data = { identite: {version_modele:911,srid:3947}, forms:{},records:{} };
  const axis = { type: "LineString", coordinates: [[0, 0], [1, 0]] };
  const section = record("ah_sections", {geom_reference:axis}, { origine:"propre" });
  const result = spatialDetail(section, data);
  assert.equal(result.srid,3947);
  assert.equal(result.origine,"propre");
  assert.equal(result.geometry,axis);
});

test("Une modification d’axe invalide les anciennes mesures et une préparation fraîche les restaure", async () => {
  const measures = [{depuis_debut_m:0, depuis_fin_m:10, ecart_m:2}];
  const target = record("desordres", {digue_id:"t",geometry:shape(0)}, {reperage_metrique:measures});
  const axis = record("digues", {}, {});
  Object.assign(axis.state, {id:"t", revision:"v1"});
  const data = {identite:{srid:2154,version_modele:911}, forms:{digues:{droits:{edition:true}, champs:[]}}, operations:[],
    records:{"digues/t":axis,"desordres/d":target}};
  assert.equal(spatialDetail(target,data).reperage_metrique,measures);
  const api = adapter({update:apply => apply(data)}, () => data);
  await api.mutation("digues",axis.state,{geom:shape(1)},{});
  assert.equal(target.detail.reperage_metrique,null);
  target.detail.reperage_metrique = measures;
  assert.equal(spatialDetail(target,data).reperage_metrique,undefined);
  data.operations[0].status = "confirmee";
  assert.equal(spatialDetail(target,data).reperage_metrique,measures);
});

test("Une prestation héritée suit le support sans envoyer un dessin propre", async () => {
  const parent = record("digues", {geom:shape(5)}, {origine:"propre"});
  parent.state.id = "d";
  parent.state.revision = "original";
  const data = {
    identite:{srid:2154,version_modele:911}, forms:{
      prestations:{droits:{creation:true,edition:true}, champs:[{name:"digue_id",reference:"digues",parent_unique:true}]},
      digues:{droits:{edition:true},champs:[]},
    }, operations:[],records:{"digues/d":parent},
  };
  const api = adapter({update:apply => apply(data)},() => data);
  const created = await api.mutation("prestations",null,{digue_id:"d"},{heriter_parent:true,creation_id:"p"});
  await api.mutation("digues",parent.state,{geom:shape(6)},{});
  await api.mutation("prestations",created,{description:"Suivi"},{});
  const read = spatialDetail(data.records["prestations/p"],data);
  assert.deepEqual(read.geometry,shape(6));
  assert.equal(created.champs.geom,null);
  assert.equal(read.origine,"rattachement");
  assert.equal(data.operations[0].references.digue_id.d,"original");
  assert.equal("geom" in data.operations[0].champs,false);
});

test("Le déverrouillage d'un ancien dossier conserve les fiches et refuse une nouvelle intention", async () => {
  const old = record("troncons", {designation:"Fiche ancienne"}, {});
  const data = {identite:{modele:"904",version_modele:904,srid:2154}, forms:{troncons:{droits:{creation:true,edition:true},champs:[]}},
    records:{"troncons/t":old},operations:[]};
  const api = adapter({update:apply => apply(data)},() => data);
  assert.equal(api.capabilities.get("troncons").edition,false);
  assert.throws(() => api.mutation("troncons",old.state,{designation:"Nouveau"},{}),/antérieur/);
  assert.equal(data.operations.length,0);
  assert.equal(data.records["troncons/t"].state.champs.designation,"Fiche ancienne");
});

test("Album terrain : intentions, liens, originaux, tri et retrait en une écriture du coffre", async () => {
  const data = {identite:{version_modele:911,srid:2154}, records:{}, operations:[], forms:{
    prestations:{droits:{creation:true,edition:true}, champs:[]},
    photos:{droits:{creation:true, edition:true, suppression:true},
      champs:[{name:"prestation_id",reference:"prestations",parent_unique:true}]},
  }};
  const commits = [];
  const vault = {
    read:async () => structuredClone(data),
    update(change, assets) {
      const copy = structuredClone(data);
      const result = change(copy);
      commits.push(assets);
      Object.assign(data, copy);
      return result;
    },
  };
  const editor = adapter(vault, () => data);
  const file = {size:200, name:"essai.jpg", type:"image/jpeg"};
  const entries = ["b","a","c"].map((id,i) => ({
    row:{id, file:i < 2 ? file : undefined},
    fields:{prestation_id:"p", date_photo:i === 2 ? null : "2026-03-01", commentaire:"Texte " + id},
  }));
  const state = await editor.saveBundle("prestations",null,{geom:shape(4),date_fin:"2026-03-02"},{creation_id:"p"},entries);
  assert.equal(commits.length,1);
  assert.equal(commits[0].length,2);
  assert.notEqual(commits[0][0].id,commits[0][1].id);
  assert.equal(data.operations.length,3);
  assert.deepEqual(Array.from(data.operations[0].membres),["photos/b","photos/a","photos/c"]);
  assert.equal(data.operations[0].extra.photographies.length,3);
  for (const op of data.operations.slice(1)) {
    assert.equal(op.recu,true);
    assert.ok(op.media);
    assert.equal(op.base,state.revision);
    assert.deepEqual(Array.from(op.deps),[data.operations[0].op]);
  }
  const album = async () => (await editor.loadForm("prestations","p")).objet.photos;
  const photos = await album();
  assert.equal(photos.map(p=>p.id).join(""),"cab");
  assert.equal(photos[0].champs.date_photo,null);
  assert.deepEqual(spatialDetail(data.records["photos/b"], data).geometry,shape(4));
  const drop = {row:{original:photos[1]}, remove:true};
  assert.throws(() => editor.saveBundle("prestations",state,{designation:"Tentative"},{},[
    drop, {row:{original:photos[0],file:{...file,size:0}}, fields:{}},
  ]), /Original/);
  assert.equal(commits.length,1);
  assert.equal((await album()).length,3);
  await editor.saveBundle("prestations",state,{}, {},[drop]);
  assert.equal((await album()).length,2);
  assert.equal(data.operations.at(-1).action,"delete");
  assert.equal(data.operations.at(-1).base,photos[1].revision);
  assert.equal(data.records["photos/a"].medias.original.ref,commits[0][1].id);
});

test("Une observation patrimoniale conserve sa localisation propre et retrouve celle du parent après retrait explicite", () => {
  const parent = record("digues", {geom:shape(1)}, {origine:"propre"});
  const observation = record("observations", {digue_id:"d",geometry:shape(2)}, {origine:"propre",geometry:shape(2)});
  const data = {identite:{srid:2154},forms:{observations:{champs:[
    {name:"digue_id",reference:"digues",parent_unique:true}]}},records:{"digues/d":parent}};
  assert.equal(spatialDetail(observation,data).origine,"propre");
  parent.state.champs.geom = shape(3);
  assert.deepEqual(spatialDetail(observation,data).geometry,shape(2));
  observation.state.champs.geometry = null;
  assert.equal(spatialDetail(observation,data).geometry_propre,null);
  assert.equal(spatialDetail(observation,data).origine,"rattachement");
  assert.deepEqual(spatialDetail(observation,data).geometry,shape(3));
});

test("Composition terrain différentielle avec une association hors périmètre", async () => {
  const p = record("prestations",{geom:shape(1),digue_id:"d"},{});
  const d = record("digues",{geom:shape(2)},{});
  Object.assign(d.state,{id:"d",revision:"trace"});
  const link = {id:"l",famille:"desordres",objet:"externe",contribue_emprise:true};
  Object.assign(p.state,{id:"p",revision:"fiche",mode_geometrique:"PROPRE",associations:{revision:"liens",liens:[link],sources:{"desordres/externe":"source","digues/d":"trace"}}});
  const data = {identite:{version_modele:911,srid:2154},records:{"prestations/p":p,"digues/d":d},operations:[],
    pointer:{manifest:{parents:{prestations:{digue_id:"digues"}}}},forms:{prestations:{droits:{edition:true},champs:[]}}};
  const editor = adapter({update:apply=>apply(data)},()=>data);
  assert.throws(()=>editor.mutation("prestations",p.state,{},{composition:{origine:"PARENT",revision:"liens"}}),/informatifs/);
  const next = await editor.mutation("prestations",p.state,{},{composition:{origine:"PARENT",revision:"liens",roles:{l:false}}});
  assert.equal(next.associations.liens[0].id,"l");
  assert.equal(next.associations.liens[0].contribue_emprise,false);
  assert.equal(next.champs.geom,null);
  assert.equal(data.operations[0].extra.composition.preuves["desordres/externe"],"source");
  assert.equal(data.operations[0].extra.composition.roles.l,false);
  assert.equal(data.operations[0].extra.composition.retraits.length,0);
});

test("Une observation en conflit n'est réaffectée qu'après décision explicite et conserve sa photo dépendante", async () => {
  const failed = {op:"initial",family:"observations",id:"o",entity:"observations/o",action:"create",status:"refusee",http:409,
    champs:{desordre_id:"d",urgence_id:"RefUrgence:99",date_observation:"2026-01-02"},extra:{creation_id:"o"},references:{desordre_id:{d:"source"}},deps:[]};
  const photo = {op:"photo",family:"photos",status:"attente",deps:["initial"],references:{observation_id:{o:"local:initial"}}};
  const data = {identite:{proprietaire:"owner"},pointer:{manifest:{parents:{observations:{desordre_id:"desordres",reseau_equipement_id:"reseaux_equipements"}}}},
    operations:[failed,photo],records:{"observations/o":{state:{revision:"local:initial",champs:{...failed.champs}}}}};
  const vault = {read:async()=>structuredClone(data),update:async apply=>apply(data)};
  const api = {context:()=>"owner",send:async()=>({id:"d",famille:"reseaux_equipements",champ:"reseau_equipement_id",revision:"reclassement"})};
  failed.champs.urgence_id="RefUrgence:4";
  await assert.rejects(reconcileObservation(vault,"initial",api,()=>true),/urgence définie/);
  failed.champs.urgence_id="RefUrgence:99";
  assert.equal(await reconcileObservation(vault,"initial",api,()=>false),false);
  assert.equal(failed.status,"refusee");
  assert.equal(await reconcileObservation(vault,"initial",api,()=>true),true);
  const replacement = data.operations[1];
  assert.equal(failed.status,"remplacee");
  assert.equal(failed.champs.desordre_id,"d");
  assert.equal(replacement.champs.reseau_equipement_id,"d");
  assert.equal(replacement.extra.creation_id,"o");
  assert.equal(replacement.champs.date_observation,"2026-01-02");
  assert.equal(photo.deps[0],replacement.op);
  assert.equal(photo.references.observation_id.o,"local:"+replacement.op);
});

test("Le découpage complet conserve les bornes des tronçons non téléchargés", () => {
  const digue = {state:{id:"d",decoupage:{troncons:[{id:"a",debut_m:0,revision:"a"},{id:"b",debut_m:50,revision:"b"}]}}};
  const data = {records:{"troncons_virtuels/c":{family:"troncons_virtuels",state:{id:"c",champs:{digue_id:"d",debut_m:25},revision:"local:c"}}}};
  assert.equal(divisionRows(data,digue).map(row=>row.debut_m).join(","),"0,25,50");
  data.records["troncons_virtuels/b"] = {family:"troncons_virtuels",removed:true,state:{id:"b",champs:{digue_id:"d"}}};
  assert.equal(divisionRows(data,digue).map(row=>row.debut_m).join(","),"0,25");
});
