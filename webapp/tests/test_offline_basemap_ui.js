const assert = require("node:assert/strict");
const test = require("node:test");
const {ancestors, authorized, geometryBounds} = require("../frontend/js/offline-basemap-ui.js");
const {progressivePlan,planTiles} = require("../frontend/js/offline-basemap-download.js");

const polygon = (x,y,w,h) => ({type:"Polygon",coordinates:[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]]});
const entry = {zoom:{native_min:6,native_max:18,display_max:19},
  offline:{status:"available",retention:"authorized",min_zoom:6,max_zoom:18}};
test("progressive preparation respects native levels, unions and missing declared footprints",()=>{
  const territoire=polygon(2,45,.03,.03),intermediaire=polygon(2.005,45.005,.01,.01),precis=polygon(2.006,45.006,.002,.003);
  const a=progressivePlan({territoire,intermediaire,precis},entry);
  assert.equal(Math.min(...a.keys.map(k=>+k.split("/")[0])),6);
  assert.equal(Math.max(...a.keys.map(k=>+k.split("/")[0])),18);
  assert.equal(new Set(a.keys).size,a.count);
  const b=progressivePlan({territoire,intermediaire,precis:null},entry);
  assert.equal(Object.keys(b.byZoom).at(-1),"16");
  assert.ok(a.count>b.count);
  const multi={type:"MultiPolygon",coordinates:[precis.coordinates,precis.coordinates]};
  assert.deepEqual(progressivePlan({territoire,intermediaire,precis:multi},entry).keys,a.keys);
  assert.equal(a.byZoom[18],planTiles({geometry:precis,bounds:geometryBounds(precis),zoomMin:18,zoomMax:18}).count);
  assert.equal(authorized(entry),true);
  assert.equal(authorized({...entry,offline:{status:"planned",retention:"review-required"}}),false);
});
test("fallback ancestors preserve the exact quadrant and native lower limit",()=>{
  assert.deepEqual(ancestors({z:19,x:1203,y:2046},17),[
    {key:"19/1203/2046",factor:1,x:0,y:0},
    {key:"18/601/1023",factor:2,x:1,y:0},
    {key:"17/300/511",factor:4,x:3,y:2},
  ]);
});
