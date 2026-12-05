// Repris de digues-app ebd35689, tests/unit/pwa-position-candidate.test.js (chemins GEMAPI).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Candidate = require("../webapp/frontend/js/pwa-position-candidate.js");
const Settings = require("../webapp/frontend/js/pwa-settings.js");

const NOW = 1_700_000_000_000;
const position = (longitude = 2.35, latitude = 48.85, accuracy = 8, timestamp = NOW) => ({
  longitude, latitude, accuracy, timestamp,
});
const settings = { ...Settings, loadSettings: () => Settings.DEFAULT_SETTINGS };

function harness() {
  const requests = [];
  const applied = [];
  let standalone = true;
  const geolocation = {
    isStandalone: () => standalone,
    requestCurrentPosition() {
      let resolve;
      let reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      const request = { promise, resolve, reject, cancel() { reject({ code: "CANCELLED" }); } };
      requests.push(request);
      return request;
    },
  };
  const controller = Candidate.createController({
    geolocation, settings, now: () => NOW,
    onAccept: (target, candidate) => applied.push({ target, candidate }),
  });
  return { controller, requests, applied, setStandalone(value) { standalone = value; } };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("contrôle ponctuel : première position, précision et fraîcheur sans seuil distance/temps", () => {
  assert.deepEqual(Candidate.validateCandidate(position(), Settings.DEFAULT_SETTINGS, NOW, Settings), position());
  assert.equal(Candidate.validateCandidate(position(), Settings.DEFAULT_SETTINGS, NOW, Settings).accuracy, 8);
  assert.throws(() => Candidate.validateCandidate(position(2.35, 48.85, 26),
    Settings.DEFAULT_SETTINGS, NOW, Settings), { code: "LOW_ACCURACY" });
  assert.throws(() => Candidate.validateCandidate(position(2.35, 48.85, 8, NOW - 61_000),
    Settings.DEFAULT_SETTINGS, NOW, Settings), { code: "STALE_POSITION" });
  assert.throws(() => Candidate.validateCandidate(position(2.35, 48.85, 8, NOW + 6_000),
    Settings.DEFAULT_SETTINGS, NOW, Settings), { code: "STALE_POSITION" });
  for (const bad of [position(181), position(2.35, -91), position(2.35, 48.85, null),
    position(2.35, 48.85, 8, NaN)]) {
    assert.throws(() => Candidate.validateCandidate(bad, Settings.DEFAULT_SETTINGS, NOW, Settings),
      { code: "INVALID_POSITION" });
  }
});

test("acquisition, Réessayer et changement de cible n'appliquent rien avant Accepter", async () => {
  const h = harness();
  h.controller.start("line-start");
  h.requests[0].resolve(position());
  await tick();
  assert.equal(h.controller.getState().phase, "ready");
  assert.equal(h.applied.length, 0);
  h.controller.retry();
  assert.deepEqual(h.controller.getState().candidate, position());
  h.requests[1].resolve(position(2.36));
  await tick();
  assert.equal(h.controller.getState().candidate.longitude, 2.36);
  h.controller.start("line-end");
  assert.equal(h.controller.getState().candidate, null);
  h.requests[2].resolve(position(2.37));
  await tick();
  assert.equal(h.controller.accept(), true);
  assert.equal(h.controller.accept(), false);
  assert.deepEqual(h.applied.map(({ target, candidate }) => [target, candidate.longitude]),
    [["line-end", 2.37]]);
});

test("Annuler et remplacement ignorent les callbacks tardifs", async () => {
  const h = harness();
  h.controller.start("point-lonlat");
  h.controller.cancel();
  h.requests[0].resolve(position());
  await tick();
  assert.equal(h.controller.getState().phase, "idle");
  assert.equal(h.applied.length, 0);
  h.controller.start("line-start");
  h.controller.start("line-end");
  h.requests[1].resolve(position());
  h.requests[2].resolve(position(2.4));
  await tick();
  assert.equal(h.controller.getState().target, "line-end");
  assert.equal(h.controller.getState().candidate.longitude, 2.4);
});

test("erreurs GEO-1 et faible précision restent récupérables", async () => {
  for (const code of ["PERMISSION_DENIED", "TIMEOUT", "POSITION_UNAVAILABLE", "UNSUPPORTED"]) {
    const h = harness();
    h.controller.start("point-lonlat");
    h.requests[0].reject({ code });
    await tick();
    assert.equal(h.controller.getState().error.code, code);
    h.controller.retry();
    h.requests[1].resolve(position());
    await tick();
    assert.equal(h.controller.getState().phase, "ready");
  }
  const h = harness();
  h.controller.start("point-lonlat");
  h.requests[0].resolve(position(2.35, 48.85, 50));
  await tick();
  assert.equal(h.controller.getState().error.code, "LOW_ACCURACY");
  assert.equal(h.applied.length, 0);
});

test("hors standalone, aucune acquisition et sortie pendant l'attente invalidée", async () => {
  const h = harness();
  h.setStandalone(false);
  h.controller.start("point-lonlat");
  assert.equal(h.requests.length, 0);
  assert.equal(h.controller.getState().error.code, "NOT_STANDALONE");
  h.setStandalone(true);
  h.controller.start("point-lonlat");
  h.setStandalone(false);
  h.requests[0].resolve(position());
  await tick();
  assert.equal(h.controller.getState().phase, "idle");
  assert.equal(h.applied.length, 0);
});

test("acceptation asynchrone : attente, erreur récupérable et réponse tardive ignorée", async () => {
  const requests = [];
  const applied = [];
  let finish;
  const controller = Candidate.createController({
    geolocation: {
      isStandalone: () => true,
      requestCurrentPosition() {
        let resolve;
        const promise = new Promise((yes) => { resolve = yes; });
        requests.push(resolve);
        return { promise, cancel() {} };
      },
    },
    settings, now: () => NOW,
    onAccept(target, candidate, isCurrent) {
      return new Promise((resolve, reject) => {
        finish = (error) => {
          if (error) reject(error);
          else { if (isCurrent()) applied.push([target, candidate.longitude]); resolve(); }
        };
      });
    },
  });
  controller.start("point-xy");
  requests[0](position());
  await tick();
  assert.equal(controller.accept(), true);
  assert.equal(controller.getState().phase, "pending");
  assert.equal(controller.accept(), false);
  controller.retry();
  assert.equal(requests.length, 1);
  finish(new Error("Transformation indisponible"));
  await tick();
  assert.equal(controller.getState().phase, "error");
  assert.deepEqual(controller.getState().candidate, position());
  assert.equal(controller.accept(), true);
  finish();
  await tick();
  assert.deepEqual(applied, [["point-xy", 2.35]]);
  assert.equal(controller.getState().phase, "idle");
  controller.start("line-start-xy");
  requests[1](position(2.36));
  await tick();
  controller.accept();
  controller.cancel();
  finish();
  await tick();
  assert.deepEqual(applied, [["point-xy", 2.35]]);
});
