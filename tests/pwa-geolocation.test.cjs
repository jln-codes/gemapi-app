// Repris de digues-app ebd35689, tests/unit/pwa-geolocation.test.js (chemins GEMAPI).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const PwaGeolocation = require("../webapp/frontend/js/pwa-geolocation.js");

function environment({ standalone = true, supported = true } = {}) {
  const calls = { current: [], watches: [], cleared: [], permissions: 0 };
  const listeners = new Map();
  const mediaListeners = new Map();
  const media = {
    matches: standalone,
    addEventListener(name, callback) { mediaListeners.set(name, callback); },
  };
  const geolocation = supported ? {
    getCurrentPosition(success, error, options) {
      calls.current.push({ success, error, options });
    },
    watchPosition(success, error, options) {
      const id = calls.watches.length + 1;
      calls.watches.push({ id, success, error, options });
      return id;
    },
    clearWatch(id) { calls.cleared.push(id); },
  } : undefined;
  const navigatorTarget = {
    geolocation,
    permissions: {
      async query({ name }) {
        assert.equal(name, "geolocation");
        calls.permissions += 1;
        return { state: "prompt" };
      },
    },
  };
  const windowTarget = {
    navigator: navigatorTarget,
    matchMedia(query) {
      assert.equal(query, "(display-mode: standalone)");
      return media;
    },
    addEventListener(name, callback) { listeners.set(name, callback); },
  };
  const service = PwaGeolocation.createService({ windowTarget, navigatorTarget });
  return {
    calls, listeners, media, navigatorTarget, service, windowTarget,
    setStandalone(value) {
      media.matches = value;
      mediaListeners.get("change")?.({ matches: value });
    },
  };
}

function position(longitude = 2.25, latitude = 50.5, accuracy = 8, timestamp = 1234) {
  return { coords: { longitude, latitude, accuracy }, timestamp };
}

test("standalone est requis et aucune permission ou acquisition ne démarre à la création", async () => {
  const env = environment({ standalone: false });
  assert.equal(env.service.isStandalone(), false);
  assert.deepEqual(env.calls.current, []);
  assert.deepEqual(env.calls.watches, []);
  assert.equal(env.calls.permissions, 0);
  await assert.rejects(env.service.requestCurrentPosition().promise, { code: "NOT_STANDALONE" });
  assert.throws(() => env.service.subscribe(() => {}), { code: "NOT_STANDALONE" });
  await assert.rejects(env.service.queryPermission(), { code: "NOT_STANDALONE" });
  assert.equal(env.calls.current.length, 0);
  assert.equal(env.calls.watches.length, 0);
  assert.equal(env.calls.permissions, 0);

  env.setStandalone(true);
  assert.equal(env.service.isStandalone(), true);
  assert.equal(await env.service.queryPermission(), "prompt");
  assert.equal(env.calls.permissions, 1);
});

test("position ponctuelle normalisée, options initiales et données invalides", async () => {
  const env = environment();
  const first = env.service.requestCurrentPosition();
  assert.deepEqual(env.calls.current[0].options, {
    enableHighAccuracy: true, maximumAge: 0, timeout: 20_000,
  });
  env.calls.current[0].success(position());
  assert.deepEqual(await first.promise, {
    longitude: 2.25, latitude: 50.5, accuracy: 8, timestamp: 1234,
  });

  for (const invalid of [
    position(181), position(2, -91), position(2, 50, -1),
    position(2, 50, NaN), position(2, 50, 5, "hier"),
  ]) {
    const request = env.service.requestCurrentPosition();
    env.calls.current.at(-1).success(invalid);
    await assert.rejects(request.promise, { code: "INVALID_POSITION" });
  }
  const withoutAccuracy = env.service.requestCurrentPosition();
  env.calls.current.at(-1).success({
    coords: { longitude: 2, latitude: 50 }, timestamp: 1234,
  });
  assert.equal((await withoutAccuracy.promise).accuracy, null);
});

test("erreurs natives et navigateur non compatible ont des codes stables", async () => {
  const env = environment();
  for (const [nativeCode, expected] of [
    [1, "PERMISSION_DENIED"], [2, "POSITION_UNAVAILABLE"], [3, "TIMEOUT"],
  ]) {
    const request = env.service.requestCurrentPosition();
    env.calls.current.at(-1).error({ code: nativeCode, message: "diagnostic" });
    await assert.rejects(request.promise, (error) => (
      error.code === expected && error.detail === "diagnostic"
    ));
  }
  const unsupported = environment({ supported: false });
  await assert.rejects(
    unsupported.service.requestCurrentPosition().promise,
    { code: "UNSUPPORTED" },
  );
  assert.throws(() => unsupported.service.subscribe(() => {}), { code: "UNSUPPORTED" });
});

test("annulation, remplacement et stopAll ignorent les callbacks ponctuels tardifs", async () => {
  const env = environment();
  const cancelled = env.service.requestCurrentPosition();
  cancelled.cancel();
  await assert.rejects(cancelled.promise, { code: "CANCELLED" });
  env.calls.current[0].success(position());

  const older = env.service.requestCurrentPosition();
  const newer = env.service.requestCurrentPosition();
  await assert.rejects(older.promise, { code: "CANCELLED" });
  env.calls.current[1].success(position(1));
  env.calls.current[2].success(position(3));
  assert.equal((await newer.promise).longitude, 3);

  const abandoned = env.service.requestCurrentPosition();
  env.service.stopAll();
  await assert.rejects(abandoned.promise, { code: "CANCELLED" });
  env.calls.current[3].success(position(4));
  const reused = env.service.requestCurrentPosition();
  env.calls.current[4].success(position(5));
  assert.equal((await reused.promise).longitude, 5);
});

test("plusieurs abonnés partagent un watch et le dernier le libère une seule fois", () => {
  const env = environment();
  const receivedA = [];
  const receivedB = [];
  const unsubscribeA = env.service.subscribe((value) => receivedA.push(value));
  const unsubscribeB = env.service.subscribe((value) => receivedB.push(value));
  assert.equal(env.calls.watches.length, 1);
  assert.deepEqual(env.calls.watches[0].options, {
    enableHighAccuracy: true, maximumAge: 0, timeout: 20_000,
  });
  env.calls.watches[0].success(position());
  assert.deepEqual(receivedA, [{
    longitude: 2.25, latitude: 50.5, accuracy: 8, timestamp: 1234,
  }]);
  assert.deepEqual(receivedB, receivedA);

  unsubscribeA();
  assert.deepEqual(env.calls.cleared, []);
  env.calls.watches[0].success(position(3));
  assert.equal(receivedA.length, 1);
  assert.equal(receivedB.length, 2);
  unsubscribeB();
  unsubscribeB();
  assert.deepEqual(env.calls.cleared, [1]);
  env.calls.watches[0].success(position(4));
  assert.equal(receivedB.length, 2);

  const unsubscribeC = env.service.subscribe(() => {});
  assert.equal(env.calls.watches.length, 2);
  assert.strictEqual(
    PwaGeolocation.createService({
      windowTarget: env.windowTarget, navigatorTarget: env.navigatorTarget,
    }),
    env.service,
  );
  assert.equal(env.calls.watches.length, 2);
  unsubscribeC();
  assert.deepEqual(env.calls.cleared, [1, 2]);
});

test("erreurs watch, stopAll, pagehide et sortie standalone nettoient le flux", async () => {
  const env = environment();
  const values = [];
  const errors = [];
  env.service.subscribe((value) => values.push(value), (error) => errors.push(error.code));
  const firstWatch = env.calls.watches[0];
  firstWatch.success(position(2, 50, -1));
  firstWatch.error({ code: 2 });
  assert.deepEqual(errors, ["INVALID_POSITION", "POSITION_UNAVAILABLE"]);
  assert.deepEqual(env.calls.cleared, []);
  env.service.stopAll();
  env.service.stopAll();
  firstWatch.success(position());
  firstWatch.error({ code: 3 });
  assert.deepEqual(env.calls.cleared, [1]);
  assert.deepEqual(values, []);
  assert.deepEqual(errors, ["INVALID_POSITION", "POSITION_UNAVAILABLE"]);

  env.service.subscribe((value) => values.push(value));
  env.listeners.get("pagehide")();
  assert.deepEqual(env.calls.cleared, [1, 2]);
  env.service.subscribe((value) => values.push(value));
  env.setStandalone(false);
  assert.deepEqual(env.calls.cleared, [1, 2, 3]);
  env.calls.watches[2].success(position());
  assert.deepEqual(values, []);

  env.setStandalone(true);
  const pending = env.service.requestCurrentPosition();
  env.setStandalone(false);
  await assert.rejects(pending.promise, { code: "CANCELLED" });
  env.calls.current.at(-1).success(position());
});
