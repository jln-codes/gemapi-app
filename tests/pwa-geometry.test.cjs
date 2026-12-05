// Repris de digues-app ebd35689, tests/unit/pwa-geometry.test.js (chemins GEMAPI).
// UX-02, level A (<2 s): synthetic immutable GPS cases and local validation.
// No DB/DOM; invalid candidates must remain editable, never silently repaired.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const G = require("../webapp/frontend/js/pwa-geometry.js");
const S = require("../webapp/frontend/js/pwa-settings.js");
const { cases } = require("./fixtures/gps-geometry-cases.json");

const invalid = new Set(["G05", "G06", "G07", "G11", "G11b", "G12"]);
for (const [id, fixture] of Object.entries(cases)) test(`${id}: candidate réversible, type et topologie`, () => {
  const original = G.clone(fixture.gps);
  const result = G.prepare("Polygon", fixture.gps, S);
  assert.deepEqual(fixture.gps, original);
  assert.equal(result.geometry.type, "Polygon");
  assert.deepEqual(result.rawGeometry.coordinates[0].slice(0,-1), fixture.gps.map(p=>[p.longitude,p.latitude]));
  if (invalid.has(id)) {
    assert.equal(result.correctedGeometry, null);
    assert.throws(()=>G.validate(result.geometry), /croise|aller-retour/);
  } else assert.doesNotThrow(()=>G.validate(result.geometry));
  if (id === "G07") assert.match(result.correctionWarning, /Plusieurs corrections/);
});

test("G04b : la densité de la petite boucle ne change pas le contour corrigé", () => {
  cases.G04b.gps.forEach((point, index, points) =>
    assert.equal(S.shouldAcceptPosition(point, points[index - 1], S.DEFAULT_SETTINGS), true));
  const sparse = G.prepare("Polygon", cases.G04.gps, S);
  const dense = G.prepare("Polygon", cases.G04b.gps, S);
  assert.match(dense.correction, /boucle/);
  assert.deepEqual(dense.correctedGeometry, sparse.correctedGeometry);
  assert.equal(dense.rawGeometry.coordinates[0].length,30);
  assert.equal(dense.correctedGeometry.coordinates[0].length,6);
});

test("validation : coordonnées, capacités, minimum utile, fermeture et anneaux", () => {
  const polygon = {type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,0]]]};
  assert.throws(()=>G.validate(polygon,["LineString"]), /type/);
  assert.throws(()=>G.validate({type:"MultiPolygon",coordinates:[polygon.coordinates]}), /type/);
  assert.throws(()=>G.validate({type:"LineString",coordinates:[[NaN,0],[1,0]]}), /Coordonnées/);
  assert.throws(()=>G.validate({type:"LineString",coordinates:[[181,0],[1,0]]}), /Coordonnées/);
  assert.throws(()=>G.validate({type:"LineString",coordinates:[[1,0],[1,0]]}), /distinctes/);
  assert.throws(()=>G.validate({type:"Polygon",coordinates:[[[0,0],[1,0],[1,1]]]}), /fermé/);
  assert.throws(()=>G.validate({type:"Polygon",coordinates:[[[0,0],[1,0],[2,0],[0,0]]]}), /surface|aller-retour/);
  assert.throws(()=>G.validate({type:"Polygon",coordinates:[polygon.coordinates[0],[[2,2],[3,2],[3,3],[2,2]]]}), /hors/);
  assert.doesNotThrow(()=>G.validate({type:"Polygon",coordinates:[
    [[0,0],[4,0],[4,4],[0,4],[0,0]],[[1,1],[2,1],[2,2],[1,1]]]}));
});

test("aucun seuil métier de surface : petit contour valide et collinéarité exacte", () => {
  assert.doesNotThrow(()=>G.validate(G.fromPoints("Polygon",cases.G09b.gps)));
  assert.throws(()=>G.geometryFromPoints("Polygon",[
    {longitude:2,latitude:48},{longitude:2.001,latitude:48},{longitude:2.002,latitude:48}]),/surface|aller-retour/);
});

test("un budget de recherche épuisé ne choisit aucune correction partielle", () => {
  const points = Array.from({length:1000},(_,i)=>({longitude:2+i*1e-8,latitude:48,accuracy:7}));
  const result=G.prepare("Polygon",points,S);
  assert.equal(result.correctedGeometry,null);
  assert.match(result.correctionWarning,/limitée/);
  assert.equal(result.rawGeometry.coordinates[0].length,1001);
});
