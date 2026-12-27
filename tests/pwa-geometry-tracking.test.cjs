// Repris de digues-app ebd35689, tests/unit/pwa-geometry-tracking.test.js (chemins GEMAPI).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Tracking = require("../webapp/frontend/js/pwa-geometry-tracking.js");
const Settings = require("../webapp/frontend/js/pwa-settings.js");
const Geolocation = require("../webapp/frontend/js/pwa-geolocation.js");

test("démonter le widget GPS libère ses écouteurs et son observateur", async () => {
  const rootListeners = new Map(), documentListeners = new Map();
  let observerDisconnected = false;
  const controls = new Map();
  const section = {
    setAttribute() {}, dataset: {}, classList: { toggle() {} }, parentElement: null,
    querySelector(selector) {
      if (!controls.has(selector)) controls.set(selector, { hidden: false, disabled: false,
        textContent: "", addEventListener() {} });
      return controls.get(selector);
    },
    remove() { this.removed = true; this.parentElement = null; },
  };
  const editorPanel = { hidden: false };
  const container = { id: "gps-test", append(child) { child.parentElement = this; },
    closest: () => editorPanel };
  const document = {
    createElement: () => section,
    body: { append(child) { child.parentElement = this; } },
    addEventListener: (name, listener) => documentListeners.set(name, listener),
    removeEventListener: (name, listener) => {
      if (documentListeners.get(name) === listener) documentListeners.delete(name);
    },
  };
  const root = {
    document,
    addEventListener: (name, listener) => rootListeners.set(name, listener),
    removeEventListener: (name, listener) => {
      if (rootListeners.get(name) === listener) rootListeners.delete(name);
    },
    MutationObserver: class {
      observe() {}
      disconnect() { observerDisconnected = true; }
    },
  };
  const widget = Tracking.createWidget({ root, map: { removeLayer() {} }, L: {}, container,
    geometryType: () => "LineString", getOriginal: () => null, onConfirm() {},
    geolocation: { isStandalone: () => false }, settings: Settings });
  assert.equal(rootListeners.size, 4);
  assert.equal(documentListeners.size, 1);
  widget.destroy();
  widget.destroy();
  assert.equal(rootListeners.size, 0);
  assert.equal(documentListeners.size, 0);
  assert.equal(observerDisconnected, true);
  assert.equal(section.removed, true);
});

function fixture({ smartPolygonCorrection = true } = {}) {
  const watches = [];
  const accepted = [];
  let now = 100000;
  const geolocation = {
    isStandalone: () => true,
    subscribe(onPosition, onError) {
      const watch = { onPosition, onError, stopped: false };
      watches.push(watch);
      return () => { watch.stopped = true; };
    },
  };
  const settings = { ...Settings,
    loadSettings: () => ({ ...Settings.DEFAULT_SETTINGS,
      tracking: { ...Settings.DEFAULT_SETTINGS.tracking, smartPolygonCorrection } }) };
  const controller = Tracking.createController({ geolocation, settings,
    now: () => now, onConfirm: (geometry) => { accepted.push(geometry); return true; } });
  const point = (longitude, latitude, timestamp = now, accuracy = 5) => ({
    longitude, latitude, timestamp, accuracy,
  });
  return { controller, watches, accepted, point, setNow(value) { now = value; } };
}

test("G04b : collecte réellement filtrée, boucle dense corrigée sans perte du brut", () => {
  const points = require("./fixtures/gps-geometry-cases.json").cases.G04b.gps;
  const f = fixture();
  f.controller.start("Polygon");
  for (const point of points) {
    f.setNow(point.timestamp);
    f.watches[0].onPosition(point);
  }
  assert.deepEqual(f.controller.getState().points, points);
  assert.equal(f.controller.finish(), true);
  const state = f.controller.getState();
  assert.equal(state.phase, "adjusting");
  assert.match(state.correction, /boucle/);
  assert.equal(state.correctedGeometry.coordinates[0].length, 6);
  assert.deepEqual(state.points, points);
  assert.equal(f.watches[0].stopped, true);
});

test("plusieurs positions forment une LineString après pause, reprise et confirmation", async () => {
  const f = fixture();
  assert.equal(f.controller.start("LineString"), true);
  f.watches[0].onPosition(f.point(2, 48));
  f.controller.pause();
  assert.equal(f.watches[0].stopped, true);
  f.setNow(106000);
  f.watches[0].onPosition(f.point(2.001, 48));
  assert.equal(f.controller.getState().points.length, 1);
  f.controller.resume();
  f.watches[1].onPosition(f.point(2.001, 48));
  assert.equal(f.controller.finish(), true);
  assert.equal(f.watches[1].stopped, true);
  assert.equal(f.controller.getState().phase, "adjusting");
  assert.equal(await f.controller.confirm(), true);
  assert.deepEqual(f.accepted[0], { type: "LineString", coordinates: [[2, 48], [2.001, 48]] });
  assert.equal(f.controller.getState().phase, "idle");
});

test("annulation et permission refusée arrêtent l'abonnement sans confirmer", async () => {
  const f = fixture();
  f.controller.start("Polygon");
  f.watches[0].onPosition(f.point(2, 48));
  f.controller.cancel();
  f.watches[0].onPosition(f.point(3, 48));
  assert.equal(f.watches[0].stopped, true);
  assert.deepEqual(f.controller.getState().points, []);
  assert.deepEqual(f.accepted, []);
  f.controller.start("LineString");
  f.watches[1].onError({ code: "PERMISSION_DENIED", message: "Refus" });
  assert.equal(f.controller.getState().phase, "error");
  assert.equal(f.watches[1].stopped, true);
  f.controller.cancel();
});

test("perte temporaire du signal conserve le relevé et accepte la reprise", async () => {
  const f = fixture();
  f.controller.start("LineString");
  f.watches[0].onPosition(f.point(2, 48));
  f.watches[0].onError({ code: "POSITION_UNAVAILABLE" });
  assert.equal(f.controller.getState().points.length, 1);
  assert.equal(f.controller.getState().phase, "recording");
  f.setNow(106000);
  f.watches[0].onPosition(f.point(2.001, 48));
  assert.equal(f.controller.getState().warning, null);
  assert.equal(f.controller.getState().points.length, 2);
});

test("filtre précision, doublons, timestamps et saut aberrant", async () => {
  const f = fixture();
  f.controller.start("LineString");
  f.watches[0].onPosition(f.point(2, 48, 100000, 30));
  assert.equal(f.controller.getState().points.length, 0);
  f.watches[0].onPosition(f.point(2, 48));
  f.setNow(101000);
  f.watches[0].onPosition(f.point(2, 48));
  f.watches[0].onPosition(f.point(2.01, 48, 99999));
  f.watches[0].onPosition(f.point(3, 48, 101000));
  f.watches[0].onPosition(f.point(2.01, 48, 200000));
  assert.equal(f.controller.getState().points.length, 1);
  f.setNow(111000);
  f.watches[0].onPosition(f.point(2.001, 48));
  assert.equal(f.controller.getState().points.length, 2);
});

test("polygone fermé, contour croisé et géométrie insuffisante", async () => {
  const f = fixture();
  f.controller.start("Polygon");
  f.watches[0].onPosition(f.point(2, 48));
  assert.equal(f.controller.finish(), false);
  f.controller.resume();
  f.setNow(110000);
  f.watches[1].onPosition(f.point(2.001, 48));
  f.setNow(120000);
  f.watches[1].onPosition(f.point(2.001, 48.001));
  assert.equal(f.controller.finish(), true);
  assert.deepEqual(f.controller.getState().geometry.coordinates[0], [
    [2, 48], [2.001, 48], [2.001, 48.001], [2, 48],
  ]);
  assert.deepEqual(Tracking.geometryFromPoints("Polygon", [
    f.point(2, 48), f.point(2.001, 48), f.point(2.001, 48.001), f.point(2, 48),
  ]).coordinates[0], [[2, 48], [2.001, 48], [2.001, 48.001], [2, 48]]);
  assert.throws(() => Tracking.geometryFromPoints("Polygon", [
    { longitude: 0, latitude: 0 }, { longitude: 1, latitude: 1 },
    { longitude: 0, latitude: 1 }, { longitude: 1, latitude: 0 },
  ]), /croise|surface/);
});

test("Terminer signale durablement un polygone incomplet sans perdre ses points", async () => {
  const f = fixture();
  f.controller.start("Polygon");
  f.watches[0].onPosition(f.point(2, 48));
  assert.equal(f.controller.finish(), false);
  assert.match(f.controller.getState().validationError, /Trois positions/);
  f.watches[0].onError({ code: "POSITION_UNAVAILABLE" });
  assert.match(f.controller.getState().validationError, /Trois positions/);
  f.controller.pause();
  assert.match(f.controller.getState().validationError, /Trois positions/);
  assert.equal(f.controller.finish(), false);
  assert.equal(f.controller.getState().points.length, 1);
  f.controller.resume();
  f.setNow(110000);
  f.watches[1].onPosition(f.point(2.001, 48));
  assert.equal(f.controller.getState().points.length, 2);
  f.setNow(120000);
  f.watches[1].onPosition(f.point(2.001, 48.001));
  assert.equal(f.controller.getState().validationError, null);
  f.controller.pause();
  assert.equal(f.controller.finish(), true);
  assert.equal(f.controller.getState().points.length, 3);
});

// UX-02, niveau A (<1 s): an invalid contour is editable, never accepted.
// In-memory controller only; no mutable resource or backend is involved.
test("un contour croisé atteint les sommets mais ne peut pas être accepté", async () => {
  const f = fixture();
  const points = [[0,0],[2,2],[0,2],[3,0]].map(([longitude,latitude],i)=>f.point(longitude,latitude,100000+i));
  f.controller.restore({schemaVersion:2,type:"Polygon",phase:"paused",points});
  assert.equal(f.controller.finish(),true);
  assert.equal(f.controller.getState().phase,"adjusting");
  assert.match(f.controller.getState().validationError,/croise/);
  assert.equal(await f.controller.confirm(),false);
  assert.deepEqual(f.controller.getState().points,points);
  assert.deepEqual(f.accepted,[]);
  const corrected = {type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,0]]]};
  assert.equal(f.controller.editGeometry(corrected),true);
  assert.equal(await f.controller.confirm(),true);
  assert.deepEqual(f.accepted,[corrected]);
});

test("correction active : une seule petite boucle propose un contour distinct et confirmé", async () => {
  const f = fixture();
  const points = [[2, 48], [2.002, 48], [2.002, 48.002], [2.001, 48.002],
    [2.001, 48.0021], [2.0011, 48.0021], [2.001, 48.002], [2, 48.002]]
    .map(([longitude, latitude], i) => f.point(longitude, latitude, 100000 + i, 7));
  assert.throws(() => Tracking.geometryFromPoints("Polygon", points), /croise/);
  assert.equal(f.controller.restore({ schemaVersion: 2, type: "Polygon", phase: "paused", points }), true);
  assert.equal(f.controller.finish(), true);
  assert.match(f.controller.getState().correction, /boucle/);
  assert.ok(f.controller.getState().rawGeometry);
  assert.deepEqual(f.controller.getState().points, points);
  assert.deepEqual(f.accepted, []);
  assert.equal(f.controller.select("raw"), true);
  assert.equal(await f.controller.confirm(), false);
  assert.deepEqual(f.controller.getState().points, points);
  assert.equal(f.controller.select("corrected"), true);
  f.controller.resume();
  assert.equal(f.controller.getState().phase, "adjusting");
  assert.equal(await f.controller.confirm(), true);
  assert.equal(f.accepted[0].coordinates[0].length, 6);
});

test("correction désactivée : la boucle brute est éditable, sans retrait de position GPS", async () => {
  const f = fixture({ smartPolygonCorrection: false });
  const points = [[2, 48], [2.002, 48], [2.002, 48.002], [2.001, 48.002],
    [2.001, 48.0021], [2.0011, 48.0021], [2.001, 48.002], [2, 48.002]]
    .map(([longitude, latitude], i) => f.point(longitude, latitude, 100000 + i));
  f.controller.restore({ schemaVersion: 2, type: "Polygon", phase: "paused", points });
  assert.equal(f.controller.finish(), true);
  assert.match(f.controller.getState().validationError, /croise/);
  assert.deepEqual(f.controller.getState().points, points);
  assert.equal(await f.controller.confirm(), false);
  const geometry = Tracking.geometryFromPoints("Polygon", points.slice(0,3));
  f.controller.editGeometry(geometry);
  assert.deepEqual(f.controller.getState().points, points);
  assert.equal(await f.controller.confirm(), true);
  assert.deepEqual(f.accepted, [geometry]);
});

test("fermeture proche du départ : proposition réversible, brut conservé si demandé", async () => {
  const f = fixture();
  const points = [[2, 48], [2.001, 48], [2.001, 48.001], [2, 48.001],
    [2.00001, 48.00001]]
    .map(([longitude, latitude], i) => f.point(longitude, latitude, 100000 + i));
  f.controller.restore({ schemaVersion: 2, type: "Polygon", phase: "paused", points });
  assert.equal(f.controller.finish(), true);
  assert.match(f.controller.getState().correction, /Fermeture/);
  assert.ok(f.controller.getState().rawGeometry);
  assert.equal(f.controller.getState().geometry.coordinates[0].length, 5);
  assert.equal(f.controller.select("raw"), true);
  assert.ok(f.controller.getState().correctedGeometry);
  assert.equal(f.controller.getState().choice, "raw");
  assert.equal(f.controller.getState().geometry.coordinates[0].length, 6);
  assert.equal(await f.controller.confirm(), true);
  assert.equal(f.accepted[0].coordinates[0].length, 6);
  const off = fixture({ smartPolygonCorrection: false });
  off.controller.restore({ schemaVersion: 2, type: "Polygon", phase: "paused", points });
  assert.equal(off.controller.finish(), true);
  assert.equal(off.controller.getState().correction, null);
  assert.equal(off.controller.getState().geometry.coordinates[0].length, 6);
});

test("plusieurs corrections possibles : aucune surface n'est choisie automatiquement", async () => {
  const f = fixture();
  const points = [[2, 48], [2.003, 48], [2.003, 48.003], [2.0015, 48.003],
    [2.00151, 48.003086], [2.001511, 48.003009],
    [2.001486, 48.003028], [2, 48.003], [2.00001, 48.00001]]
    .map(([longitude, latitude], i) => f.point(longitude, latitude, 100000 + i, 7));
  f.controller.restore({ schemaVersion: 2, type: "Polygon", phase: "paused", points });
  assert.equal(f.controller.finish(), true);
  assert.equal(f.controller.getState().phase, "adjusting");
  assert.match(f.controller.getState().correctionWarning, /Plusieurs corrections/);
  assert.equal(f.controller.getState().correctedGeometry, null);
  assert.deepEqual(f.controller.getState().points, points);
  assert.equal(await f.controller.confirm(), false);
  assert.deepEqual(f.accepted, []);
});

test("le relevé partage watchPosition avec le suivi GPS existant et libère son seul abonnement", async () => {
  const native = { started: 0, cleared: [], success: null,
    watchPosition(success) { this.started += 1; this.success = success; return 7; },
    clearWatch(id) { this.cleared.push(id); } };
  const navigatorTarget = { geolocation: native };
  const windowTarget = { navigator: navigatorTarget,
    matchMedia: () => ({ matches: true, addEventListener() {} }), addEventListener() {} };
  const service = Geolocation.createService({ windowTarget, navigatorTarget });
  const otherPositions = [];
  const stopOther = service.subscribe((position) => otherPositions.push(position));
  const tracker = Tracking.createController({ geolocation: service, settings: Settings,
    now: () => 100000 });
  tracker.start("LineString");
  assert.equal(native.started, 1);
  native.success({ coords: { longitude: 2, latitude: 48, accuracy: 5 }, timestamp: 100000 });
  assert.equal(tracker.getState().points.length, 1);
  assert.equal(otherPositions.length, 1);
  tracker.cancel();
  assert.deepEqual(native.cleared, []);
  native.success({ coords: { longitude: 2.001, latitude: 48, accuracy: 5 }, timestamp: 101000 });
  assert.equal(tracker.getState().points.length, 0);
  assert.equal(otherPositions.length, 2);
  stopOther();
  assert.deepEqual(native.cleared, [7]);
});

test("restauration en pause et refus des anciens formats sans réactiver le GPS avant reprise explicite", async () => {
  const f = fixture();
  const points = [f.point(2, 48, 100000), f.point(2.001, 48, 106000)];
  assert.equal(f.controller.restore({ schemaVersion: 2, type: "LineString", phase: "recording", points }), true);
  assert.equal(f.controller.getState().phase, "paused");
  assert.equal(f.watches.length, 0);
  f.controller.resume();
  assert.equal(f.watches.length, 1);
  f.controller.suspend();
  assert.equal(f.watches[0].stopped, true);
  assert.equal(f.controller.getState().phase, "paused");
  f.controller.cancel();
  assert.equal(f.controller.restore({ schemaVersion: 1, type: "LineString", phase: "paused", points }), false);
  assert.equal(f.controller.restore({ schemaVersion: 2, type: "LineString", phase: "preview", points }), false);
  assert.equal(f.controller.getState().phase, "idle");
  assert.equal(f.controller.restore({ schemaVersion: 2, type: "LineString", phase: "paused", points }), true);
  assert.equal(f.controller.finish(), true);
  assert.equal(f.controller.getState().phase, "adjusting");
  assert.equal(f.watches.length, 1);
  assert.equal(await f.controller.confirm(), true);
  assert.deepEqual(f.accepted[0].coordinates, [[2, 48], [2.001, 48]]);
  assert.equal(f.controller.restore({ schemaVersion: 2, type: "Polygon", phase: "paused", points }), true);
  assert.equal(f.controller.finish(), false);
  assert.equal(f.controller.getState().phase, "paused");
  assert.match(f.controller.getState().validationError, /Trois positions/);
});

test("refus, exception ou contexte changé pendant transfert conservent la candidate", async () => {
  for (const callback of [()=>false,()=>undefined,()=>{throw new Error("Refus de capacité");}]) {
    const controller=Tracking.createController({geolocation:{isStandalone:()=>true},settings:Settings,onConfirm:callback});
    controller.restore({schemaVersion:2,type:"LineString",phase:"paused",points:[{longitude:2,latitude:48},{longitude:2.001,latitude:48}]});
    controller.finish();
    const candidate=controller.getState().geometry;
    assert.equal(await controller.confirm(),false);
    assert.equal(controller.getState().phase,"adjusting");
    assert.deepEqual(controller.getState().geometry,candidate);
  }
  let resolve;
  const controller=Tracking.createController({geolocation:{isStandalone:()=>true},settings:Settings,
    onConfirm:()=>new Promise(r=>{resolve=r;})});
  controller.restore({schemaVersion:2,type:"LineString",phase:"paused",points:[{longitude:2,latitude:48},{longitude:2.001,latitude:48}]});
  controller.finish();
  const confirmation=controller.confirm();
  assert.equal(await controller.confirm(),false);
  assert.equal(controller.cancel(),false);
  controller.suspend();resolve(true);
  assert.equal(await confirmation,false);
  assert.equal(controller.getState().phase,"adjusting");
});

test("rechargement ajustement : choix et éditions restent distincts, GPS jamais repris", async () => {
  const f=fixture();
  const points=[[2,48],[2.001,48],[2.001,48.001],[2,48.001],[2.00001,48.00001]]
    .map(([longitude,latitude],i)=>f.point(longitude,latitude,100000+i));
  f.controller.restore({schemaVersion:2,type:"Polygon",phase:"paused",points});f.controller.finish();
  const corrected=f.controller.getState().geometry;
  const edited=structuredClone(corrected);edited.coordinates[0][1][0]+=0.00001;
  f.controller.editGeometry(edited);
  f.controller.select("raw");
  const raw=f.controller.getState().geometry;
  f.controller.select("corrected");assert.deepEqual(f.controller.getState().geometry,edited);
  const saved={...f.controller.getState(),schemaVersion:2};
  const restored=fixture();restored.controller.restore(saved);
  restored.controller.resume();
  assert.equal(restored.watches.length,0);
  assert.deepEqual(restored.controller.getState().geometry,edited);
  restored.controller.select("raw");assert.deepEqual(restored.controller.getState().geometry,raw);
  assert.deepEqual(restored.controller.getState().points,points);
});
