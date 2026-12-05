const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../webapp/frontend/js/field-operations.js"), "utf8");
const { spatialDetail } = vm.runInNewContext(source + "\nwindow.FieldOperations", {
  window: {}, EntityNavigation: require("../webapp/frontend/js/entity-navigation.js"),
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
