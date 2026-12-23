const { test } = require("node:test");
const assert = require("node:assert/strict");
const urgency = require("../webapp/frontend/js/disorder-urgency-style.js");
const { disorderUrgencyLegendItems,categoryStyle } = require("../webapp/frontend/js/map-layer-controls.js");

test("la légende distingue les quatre valeurs SQL et l’absence d’observation", () => {
  const items = disorderUrgencyLegendItems(urgency);
  assert.deepEqual(items.map(i => i.id),["RefUrgence:4","RefUrgence:3","RefUrgence:1","RefUrgence:99",null]);
  const state = (id,level) => urgency.resolveFeature({properties:{derniere_observation_id:id,dernier_niveau_urgence_id:level}});
  assert.equal(state("obs","RefUrgence:99").color,items[3].color);
  assert.equal(state(null,null).color,items[4].color);
  assert.equal(state("obs",null).id,"urgence-invalide");
  assert.equal(new Set(items.map(i => i.color)).size,5);
  assert.deepEqual(items.map(i => i.label),["Élevée","Intermédiaire","Faible","Indéfini","Sans observation"]);
});

test("les quatre catégories de prestations du QGZ partagé utilisent le rouge", () => {
  assert.equal(categoryStyle("prestations").color,"#ff0000");
  assert.equal(categoryStyle("prestations").fillColor,"#ff0000");
});

test("la légende Réseaux et équipements accepte les trois dimensions", () => {
  const style = categoryStyle("reseaux-equipements");
  for (const shape of [style.point, style.path, style.polygon]) {
    assert.match(shape.color, /^#[a-f0-9]{6}$/i);
  }
});
