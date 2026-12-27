const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");

const controls = JSON.parse(readFileSync(require.resolve("../../tests/fixtures/metropolitan-crs-controls.json")));
const codes = [...new Set(controls.controls.map((c) => c.srid))];
const scope = { instance: "instance", generation: "generation", modele: "modele", version_modele: 911, proprietaire: "compte" };
const sandbox = { window: {}, navigator: { locks: {} },
  OfflineOperations: { coordinateReplay: (_, __, callback) => callback() } };
vm.runInNewContext(readFileSync(require.resolve("../frontend/js/field-operations.js"), "utf8"), sandbox);
const ops = sandbox.window.FieldOperations;

test("les dix SCR sont explicites, sans valeur présumée pour un dossier ancien", () => {
  for (const srid of codes) {
    ops.checkOwner({ ...scope, srid }, { ...scope, srid });
    assert.throws(() => ops.checkOwner(scope, { ...scope, srid }), /diffère/);
    assert.throws(() => ops.checkOwner({ ...scope, version_modele: 800, srid }, { ...scope, srid }), /diffère/);
    assert.throws(() => ops.checkOwner({ ...scope, version_modele: 909, srid }, { ...scope, srid }), /diffère/);
  }
});

test("un CRS différent bloque le replay avant la revendication, y compris pour les photos", async () => {
  for (const srid of codes) {
    const data = ops.initial({ ...scope, srid });
    data.operations.push({ status: "attente", media: { ref: "original" } });
    data.drafts.brouillon = { designation: "En cours" };
    const before = JSON.stringify(data);
    for (const other of codes.filter((v) => v !== srid)) {
      await assert.rejects(ops.synchronize({ read: () => data }, {
        context: () => "session",
        send: async (path) => {
          assert.equal(path, "/api/terrain/identite");
          return { ...scope, srid: other };
        },
      }), /diffère/);
      assert.equal(JSON.stringify(data), before);
    }
  }
});

test("un dossier 909 conserve les intentions, brouillons et références d’originaux", async () => {
  const data = ops.initial({ ...scope, version_modele: 909, srid: 2154 });
  data.operations.push({ family:"troncons_virtuels", status:"attente", champs:{date_debut:null, debut_m:0} });
  data.operations.push({ family:"photos", status:"attente", media:{ref:"original"} });
  data.drafts.segment = { designation:"En cours", date_fin:null };
  const before = JSON.stringify(data);
  assert.equal(ops.compatible(data),false);
  await assert.rejects(ops.synchronize({ read: () => data }, {
    context: () => "session",
    send: () => assert.fail("Un ancien dossier ne doit rien transmettre"),
  }), /modèle du dossier a changé/);
  assert.equal(JSON.stringify(data),before);
});

test("la proximité utilise les segments et les surfaces, y compris les trous et les parties disjointes", () => {
  const box = (low, high) => [[low,low],[high,low],[high,high],[low,high],[low,low]];
  vm.runInNewContext(readFileSync(require.resolve("../frontend/js/field-proximity.js"),"utf8"),sandbox);
  const measure = (origin,geometry) => sandbox.window.FieldProximity.metricDistance(origin,geometry,points=>points);
  assert.equal(measure([3,4],{type:"Point",coordinates:[0,0]}),5);
  assert.equal(measure([2,4],{type:"LineString",coordinates:[[0,0],[4,0],[8,0]]}),4);
  const surface = {type:"MultiPolygon",coordinates:[[box(0,10),box(3,7)],[box(20,25)]]};
  assert.equal(measure([1,1],surface),0);
  assert.equal(measure([5,5],surface),2);
  assert.equal(measure([24,24],surface),0);
});
