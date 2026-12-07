const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../webapp/frontend/js/field-operations.js"), "utf8");
const { spatialDetail, adapter } = vm.runInNewContext(source + "\nwindow.FieldOperations", {
  window: {}, GemapiEditing: {}, crypto: require("node:crypto").webcrypto, EntityNavigation: require("../webapp/frontend/js/entity-navigation.js"),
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

test("Dossier CC50 antérieur, axe indépendant et état du référentiel préparé", () => {
  const data = { identite: {}, forms: {}, records: {} };
  const axis = { type: "LineString", coordinates: [[0, 0], [1, 0]] };
  const trunk = record("troncons", { geometry: null, geometry_reperage: axis }, { origine: "propre", geometry: shape(2) });
  const detail = spatialDetail(trunk, data);
  assert.equal(detail.srid, 3950);
  assert.equal(detail.geometry, null);
  assert.equal(detail.geometry_reperage, axis);
  const section = record("ah_sections", { debut_fraction: 0 }, {
    origine: "référence", geometry: axis, champs: { etat_reference: "REFERENTIEL_MODIFIE" },
  });
  const reference = spatialDetail(section, data);
  assert.equal(reference.origine, "référence");
  assert.equal(reference.champs.etat_reference, "REFERENTIEL_MODIFIE");
  assert.equal(reference.geometry, axis);
});

test("Une modification d’axe invalide les anciennes mesures et une préparation fraîche les restaure", async () => {
  const measures = [{depuis_debut_m:0, depuis_fin_m:10, ecart_m:2}];
  const target = record("desordres", {digue_id:"t",geometry:shape(0)}, {reperage_metrique:measures});
  const axis = record("digues", {}, {});
  Object.assign(axis.state, {id:"t", revision:"v1"});
  const data = {identite:{srid:2154,version_modele:901}, forms:{digues:{droits:{edition:true}, champs:[]}}, operations:[],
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

test("Un cliché terrain reste figé après le dessin du support et une modification attributaire", async () => {
  const parent = record("digues", {geom:shape(5)}, {origine:"propre"});
  parent.state.id = "d";
  parent.state.revision = "original";
  const data = {
    identite:{srid:2154,version_modele:901}, forms:{
      prestations:{droits:{creation:true,edition:true}, champs:[{name:"digue_id",reference:"digues",parent_unique:true}]},
      digues:{droits:{edition:true},champs:[]},
    }, operations:[],records:{"digues/d":parent},
  };
  const api = adapter({update:apply => apply(data)},() => data);
  const created = await api.mutation("prestations",null,{digue_id:"d"},{capture_parent:true,creation_id:"p"});
  await api.mutation("digues",parent.state,{geom:shape(6)},{});
  await api.mutation("prestations",created,{description:"Suivi"},{});
  const read = spatialDetail(data.records["prestations/p"],data);
  assert.deepEqual(read.geometry,shape(5));
  assert.equal(read.origine,"rattachement");
  assert.equal(data.operations[0].references.digue_id.d,"original");
  assert.equal("geom" in data.operations[0].champs,false);
});

test("Le déverrouillage d'un ancien dossier conserve les fiches et refuse une nouvelle intention", async () => {
  const old = record("troncons", {designation:"Fiche ancienne"}, {});
  const data = {identite:{modele:"800",srid:2154}, forms:{troncons:{droits:{creation:true,edition:true},champs:[]}},
    records:{"troncons/t":old},operations:[]};
  const api = adapter({update:apply => apply(data)},() => data);
  assert.equal(api.capabilities.get("troncons").edition,false);
  assert.throws(() => api.mutation("troncons",old.state,{designation:"Nouveau"},{}),/antérieur/);
  assert.equal(data.operations.length,0);
  assert.equal(data.records["troncons/t"].state.champs.designation,"Fiche ancienne");
});
