const {test} = require("node:test");
const assert = require("node:assert/strict");
const stats = require("../frontend/js/data-statistics.js");
const urgency = require("../frontend/js/disorder-urgency-style.js");
const {disorderUrgencyLegendItems} = require("../frontend/js/map-layer-controls.js");

test("Mesures françaises, unités adaptées et précision des quantités déclarées", () => {
  assert.equal(stats.formatMeasure(1234.567,"m"), "1\u202f235\u00a0m");
  assert.equal(stats.formatMeasure(1234.567,"m²"), "1\u202f235\u00a0m²");
  assert.equal(stats.formatMeasure(1234.567,"km"), "1\u202f234,6\u00a0km");
  assert.equal(stats.formatMeasure(0.0007,"km"), "1\u00a0m");
  assert.equal(stats.formatMeasure(0.00001,"ha"), "< 1\u00a0m²");
  assert.equal(stats.formatMeasure(0,"ha"), "0\u00a0ha");
  assert.equal(stats.formatMeasure(null,"m"), "Non renseigné");
  assert.equal(stats.formatMeasure(0.0001,"km²",{adaptive:false}), "< 0,1\u00a0km²");
  assert.equal(stats.formatQuantity("123456789012345.1234000"), "123\u202f456\u202f789\u202f012\u202f345,1234");
});

test("Les urgences statistiques correspondent exactement aux niveaux et couleurs de Carte", () => {
  const canonical = disorderUrgencyLegendItems(urgency);
  const payload = canonical.map((row,index) => ({id:row.id ?? "jamais_observe",libelle:row.id ? row.label : "Jamais observé",effectif:index+1}));
  const rows = stats.distribution("desordres.urgence_actuelle",payload);
  assert.deepEqual(rows.map(({id,label,color}) => ({id,label,color})), canonical.map(({id,label,color}) => ({id,label,color})));
  assert.deepEqual(rows.map(row => row.count),[1,2,3,4,5]);
  assert.ok(rows.every(row => !row.invalid));
  const anomalous = stats.distribution("desordres.urgence_actuelle",[{id:"jamais_observe",libelle:"Non renseigné",effectif:1}]);
  assert.equal(anomalous.filter(row => row.invalid).length,1);
  assert.equal(anomalous.filter(row => !row.invalid && row.count === 0).length,5);
});

test("Les distributions conservent les identités, les zéros et les libellés", () => {
  const payload = [{id:"a",libelle:"Même libellé",effectif:2},{id:"b",libelle:"Même libellé",effectif:5},
    {id:null,libelle:"Non renseigné",effectif:0}];
  const rows = stats.distribution("desordres.type_desordre",payload);
  assert.deepEqual(rows.map(({id,count}) => [id,count]),[["b",5],["a",2],[null,0]]);
  assert.equal(rows.reduce((sum,row)=>sum+row.count,0),7);
  assert.equal(payload[0].id,"a");
});
