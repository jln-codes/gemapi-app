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
  const target = record("desordres", {troncon_id:"t",geometry:shape(0)}, {reperage_metrique:measures});
  const axis = record("troncons", {}, {});
  Object.assign(axis.state, {id:"t", revision:"v1"});
  const data = {identite:{srid:2154}, forms:{troncons:{droits:{edition:true}, champs:[]}}, operations:[],
    records:{"troncons/t":axis,"desordres/d":target}};
  assert.equal(spatialDetail(target,data).reperage_metrique,measures);
  const api = adapter({update:apply => apply(data)}, () => data);
  await api.mutation("troncons",axis.state,{geometry_reperage:null},{});
  assert.equal(target.detail.reperage_metrique,null);
  target.detail.reperage_metrique = measures;
  assert.equal(spatialDetail(target,data).reperage_metrique,undefined);
  data.operations[0].status = "confirmee";
  assert.equal(spatialDetail(target,data).reperage_metrique,measures);
});
