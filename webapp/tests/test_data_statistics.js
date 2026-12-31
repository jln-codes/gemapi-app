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

test("Effet du périmètre sur les sept indicateurs avant arrondi, zéro, absence et faible écart",()=>{
  const data=(km,total)=>({patrimoine:{},effectifs:{desordres:total,systemes:1,observations:null},mesures:{digues_km:km}});
  const rows=stats.compare(data(4.36,27),data(1.54,12));
  assert.deepEqual(rows.map(row=>row.key),["systemes","digues","digues_km","desordres","observations","prestations","photos"]);
  assert.deepEqual(rows.map(row=>row.change),["—","S. O.","−2,8","−15","Indisponible","S. O.","S. O."]);
  assert.deepEqual([rows[2].full,rows[2].kept],["4,4","1,5"]);
  assert.equal(stats.compare(data(.002,1),data(.001,0))[2].change,"−0,001");
  assert.equal(stats.compare(data(0,0),data(0,0))[3].kept,"0");
  assert.equal(stats.compare(null,data(0,0))[2].full,"Indisponible");
});

test("Statuts stables, inconnus, localisation et années sans interpolation",()=>{
  const items=require("../frontend/js/cartographic-charter-data.js").prestations.statuts
    .map(({id,label},i)=>({id,libelle:label,effectif:i}));
  items.push({id:"autre",libelle:"Inconnu",effectif:50});
  const sorted=stats.distribution("prestations.statut",items.toReversed());
  assert.deepEqual(sorted.map(r=>r.id),items.map(r=>r.id));
  assert.deepEqual(sorted.map(r=>r.color),["#8271B2","#2B87B3","#1C806C","#A6B4BE","#6d737a"]);
  assert.deepEqual(stats.distribution("observations.localisation",["Patrimoine","Propre","Désordre","Autre"].map((libelle,i)=>({libelle,effectif:4-i}))).map(r=>r.label),
    ["Position du patrimoine","Position propre","Position du désordre","Autre"]);
  for (const years of [[2025],[2025,2029,null],Array.from({length:60},(_,i)=>2000+i)])
    assert.deepEqual(stats.distribution("prestations.annee",years.toReversed().map(id=>({id,effectif:0}))).map(r=>r.id),years);
  for (const n of [1,11,4100,1234567]) assert.ok(stats.scale(n)>=n);
});
