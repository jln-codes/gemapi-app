const test = require("node:test");
const assert = require("node:assert/strict");
const names = require("../webapp/frontend/js/storage-names.js");

test("les bases existantes conservent leur identité physique et leur contexte", async () => {
  const factory = (...names) => ({databases:async () => names.map(name => ({name}))});
  const current = names.basemaps, previous = "digues-app-basemap-packages";
  assert.equal(await names.databaseName(factory(),current),current);
  assert.equal(await names.databaseName(factory(previous),current),previous);
  assert.equal(await names.databaseName({},current),previous);
  await assert.rejects(names.databaseName(factory(current,previous),current),/Deux stockages/);
  assert.equal(await names.databaseName(factory("digues-app-gps-drafts:A"),"gemapi-dev-gps-drafts:B"),"gemapi-dev-gps-drafts:B");
  assert.equal(await names.databaseName(factory("digues-app-gps-drafts:A"),"gemapi-dev-gps-drafts:A"),"digues-app-gps-drafts:A");
});
test("une préférence existante reste lisible à quota plein et la nouvelle valeur prévaut", () => {
  const key = "gemapi:pwa-map-settings:v1", previous = "digues:pwa-map-settings:v1";
  const values = new Map([[previous,"ancien"]]);
  const storage = {getItem:k=>values.get(k) ?? null,setItem(){throw Error("quota");},removeItem:k=>values.delete(k)};
  assert.equal(names.read(storage,key),"ancien");
  values.set(key,"actuel");
  assert.equal(names.read(storage,key),"actuel");
  names.reset(storage,key);
  assert.equal(names.read(storage,key),null);
});
