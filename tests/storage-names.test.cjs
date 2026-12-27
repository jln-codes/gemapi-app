const test = require("node:test");
const assert = require("node:assert/strict");
const settings = require("../webapp/frontend/js/pwa-settings.js");

test("lecture, écriture et remise à zéro limitées aux préférences GEMAPI", () => {
  const previous = "digues:pwa-map-settings:v1";
  const values = new Map();
  const storage = {
    getItem: key => { assert.equal(key, settings.STORAGE_KEY); return values.get(key) ?? null; },
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const old = JSON.stringify(settings.normalizeSettings({ tracking: { distanceMeters: 17 } }));
  values.set(previous, old);
  assert.deepEqual(settings.loadSettings(storage), settings.normalizeSettings(null));
  assert.equal(values.size, 1);
  settings.saveSettings({ tracking: { distanceMeters: 23 } }, storage);
  assert.equal(settings.loadSettings(storage).tracking.distanceMeters, 23);
  settings.resetSettings(storage);
  assert.deepEqual([...values], [[previous, old]]);
});
