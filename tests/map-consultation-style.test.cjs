const { test } = require("node:test");
const assert = require("node:assert/strict");
const urgency = require("../webapp/frontend/js/disorder-urgency-style.js");
const { disorderUrgencyLegendItems } = require("../webapp/frontend/js/map-layer-controls.js");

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

const cartography = require("../webapp/frontend/js/cartographic-style.js");
const order = require("../webapp/frontend/js/leaflet-layer-order.js");

test("la palette et les quatre statuts de prestation suivent la charte 0.1.0", () => {
  const statuses = [
    ["Planifié","square","8 5"], ["En cours","diamond","2 4"],
    ["Terminé","circle",null], ["Annulé","triangle","8 4 2 4"],
  ];
  for (const [statut, shape, dash] of statuses) {
    const properties = {statut};
    const marker = cartography.marker(cartography.symbol("prestations","Point",properties).parts[0]);
    assert.equal(marker.fill,"#8C43B5");
    assert.equal(marker.shape,shape);
    assert.equal(cartography.pathStyle("prestations","LineString",properties).dashArray,dash);
    assert.equal(cartography.pathStyle("prestations","Polygon",properties).dashArray,dash);
  }
  assert.equal(cartography.pathStyle("desordres","Polygon").fillColor,"#D13531");
});

test("toutes les dimensions contractuelles disposent d’un symbole et d’un pane", () => {
  for (const family of cartography.charter.families) {
    for (const dimension of family.geometries) {
      assert.match(cartography.legendSymbol(family.id,dimension),/<svg/);
      assert.doesNotMatch(cartography.legendSymbol(family.id,dimension),/undefined/);
      assert.ok(order.paneFor(family.id,dimension));
    }
  }
  assert.equal(cartography.pathStyle("communes","Polygon").color,"#000000");
  assert.equal(cartography.pathStyle("communes","Polygon",{}, {dark:true}).color,"#FFFFFF");
  assert.equal(cartography.pathStyle("systemes","Polygon").fill,false);
  assert.equal(cartography.pathStyle("ah","Polygon").fill,false);
});
