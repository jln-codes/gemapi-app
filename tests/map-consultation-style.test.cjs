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

test("la palette et les quatre statuts de prestation suivent la charte commune", () => {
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
  const se = cartography.pathStyle("systemes","Polygon");
  assert.equal(se.color,"#FF9F48");
  assert.equal(se.fillColor,"#FF9F48");
  assert.equal(se.fillOpacity,128/255);
  assert.equal(se.dashArray,"2 4");
  assert.equal(cartography.pathStyle("digues","LineString").color,"#FF9F48");
  assert.ok(cartography.symbol("troncons_virtuels","LineString").parts.every(part=>part.symbol.parts[0].stroke.rgb==="#FF9F48"));
  assert.equal(cartography.pathStyle("cheminements","LineString").dashArray,"2 4");
  assert.equal(cartography.pathStyle("cheminements","LineString").color,"#000000");
  assert.equal(cartography.marker(cartography.symbol("ouvrages_hydrauliques","Point").parts[0]).fill,"#929292");
  assert.equal(cartography.pathStyle("ouvrages_hydrauliques","LineString").color,"#929292");
  assert.equal(cartography.pathStyle("ouvrages_hydrauliques","Polygon").fillColor,"#929292");
  const secondary = cartography.charter.legend.groups.find(group=>group.label==="Composants du patrimoine");
  assert.equal(secondary.families.length,8);
  for (const id of secondary.families) for (const dimension of cartography.family(id).geometries) {
    const {style,parts} = cartography.symbol(id,dimension);
    assert.equal(style.labels.field_or_expression,"designation");
    assert.equal(style.labels.font_unit,"Point");
    assert.equal(style.labels.buffer.bufferSizeUnits,"MM");
    assert.equal(style.labels.color,(parts[0].fill ?? parts[0].stroke).rgb);
  }
  assert.equal(cartography.pathStyle("ah","Polygon").fill,false);
});
