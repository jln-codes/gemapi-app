// A, <1s, no mutable service: independent EPSG 9802 control points.
// Guards the shared drawing definitions, axis order, signs and closed catalogue.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const proj4 = require('../frontend/vendor/proj4/proj4.js');
const { projectedCRS } = require('../frontend/js/entity-geometry-draft.js');
const P = require('../frontend/js/local-projection.js');
const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname,
  '../../tests/fixtures/metropolitan-crs-controls.json'), 'utf8'));

test('ten exact Lambert definitions agree with independent off-meridian controls in both directions', () => {
  assert.deepEqual(Object.keys(projectedCRS).map(Number), [2154,3942,3943,3944,3945,3946,3947,3948,3949,3950]);
  for (const { srid, lonlat, xy } of fixture.controls) {
    P.validateBusinessCRS({ authority: 'EPSG', srid, code: `EPSG:${srid}` });
    const actual = proj4('EPSG:4326', projectedCRS[srid], lonlat);
    actual.forEach((value, i) => assert(Math.abs(value - xy[i]) < .001, `${srid}: axis ${i}`));
    const reverse = proj4(projectedCRS[srid], 'EPSG:4326', xy);
    reverse.forEach((value, i) => assert(Math.abs(value - lonlat[i]) < 1e-8, `${srid}: reverse ${i}`));
  }
  for (const srid of [3941,3951,4326,3857,5490,9794,9842]) assert.equal(projectedCRS[srid], undefined);
});

test('la borne cartographique se projette sur l’axe métrique orienté et conserve sa précision', () => {
  const vm = require('node:vm');
  const context = {window:{}, FieldOperations:{}, EntityGeometryDraft:{projectedCRS}, proj4};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../frontend/js/field-map.js'),'utf8'), context);
  const {axis, proposedDivision} = context.window.FieldMap;
  for (const {srid, xy:[x,y]} of fixture.controls) {
    const lonlat = (a,b) => proj4(projectedCRS[srid],'EPSG:4326',[x+a,y+b]);
    const state = {champs:{geom:{type:'LineString',coordinates:[lonlat(0,0),lonlat(30,0),lonlat(30,40)]}}};
    const trace = axis({state},srid);
    const hit = trace.nearest(lonlat(28,12.345678));
    assert.ok(Math.abs(hit.metres-42.345678)<1e-6);
    assert.ok(Math.abs(hit.distance-2)<1e-6);
    assert.ok(trace.nearest(lonlat(-5,0)).metres<1e-6);
    assert.ok(Math.abs(trace.nearest(lonlat(30,45)).metres-trace.longueur)<1e-6);
    const rows = proposedDivision([{id:'first',debut_m:0}],trace.longueur,'new',hit.metres);
    assert.equal(rows[0].fin_m,hit.metres);
    assert.equal(rows[1].debut_m,hit.metres);
    assert.equal(rows[1].fin_m,trace.longueur);
    assert.throws(()=>proposedDivision([],trace.longueur,'new',5),/origine/);
    assert.throws(()=>proposedDivision(rows,trace.longueur,'other',hit.metres),/existe déjà/);
    assert.throws(()=>proposedDivision(rows,trace.longueur,'other',trace.longueur),/fin du tracé/);
    assert.throws(()=>proposedDivision(rows,trace.longueur,'new',0),/existe déjà/);
    state.champs.geom.coordinates.reverse();
    assert.ok(Math.abs(axis({state},srid).nearest(lonlat(28,12.345678)).metres-(40-12.345678))<1e-6);
  }
});
