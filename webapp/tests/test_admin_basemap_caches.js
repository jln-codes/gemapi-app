const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const config = require('../backend/gemapi_webapp/cartographic_caches.json');

// The operator UI specifications are retained in historical/basemap-caches.js.txt.
// The renderer owns the internal diagnostics. The public HTTP boundary is
// exercised through the distributed application in gemapi-distribution.spec.js.
async function diagnostics(t, products) {
  const {parseCacheProducts} = await import('../../services/plan-ign-raster/cache-products.mjs');
  const {createCacheRegistry} = await import('../../services/plan-ign-raster/cache-registry.mjs');
  const {CacheSettings} = await import('../../services/plan-ign-raster/cache-settings.mjs');
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gemapi-cache-'));
  t.after(() => fs.rm(cacheRoot, {recursive: true, force: true}));
  const catalogue = parseCacheProducts({...config, products});
  const registry = createCacheRegistry(cacheRoot, catalogue);
  return {cacheRoot, settings: new CacheSettings({cacheRoot, catalogue, registry})};
}

test('le diagnostic décrit chaque fond du catalogue et un seul budget global', async t => {
  for (const products of [config.products.slice(0, 1), config.products]) {
    const {settings} = await diagnostics(t, products);
    const status = await settings.snapshot();
    assert.equal(status.schema_version, 3);
    assert.deepEqual(status.global, {capacity_bytes: config.capacity_bytes, reserve_bytes: config.min_free_bytes});
    assert.deepEqual(status.products.map(p => [p.id, p.name, p.scope]), products.map(p => [p.id, p.display_name, 'global']));
    for (const [i, entry] of status.products.entries()) {
      const policy = products[i];
      assert.deepEqual(entry.settings, {
        tile_max_age_seconds: policy.tile_max_age_seconds, resource_max_age_seconds: policy.resource_max_age_seconds,
        retain_on_error: policy.retain_on_error, eviction: 'lru',
      });
      assert.equal(entry.fileCount, 0);
      assert.equal(entry.sizeBytes, 0);
    }
  }
});

test('la lecture des tailles sur disque conserve les fichiers et leurs dates', async t => {
  const product = config.products.find(p => p.id === 'ign-plan');
  const {cacheRoot, settings} = await diagnostics(t, [product]);
  const dir = path.join(cacheRoot, product.directory);
  await fs.mkdir(dir, {recursive: true});
  const tile = path.join(dir, 'tile.png');
  const temporary = path.join(dir, 'ancien.tmp');
  await fs.writeFile(tile, 'TUILE');
  await fs.writeFile(temporary, 'EN COURS');
  await fs.utimes(temporary, 1, 1);
  const observed = await settings.storageSnapshot();
  assert.equal(observed.complete, true);
  assert.equal(observed.scopes.length, 1);
  const [scope] = observed.scopes;
  assert.equal(scope.product, product.id);
  assert.equal(scope.kind, 'global');
  assert.equal(scope.target, null);
  assert.deepEqual(scope.categories.tiles, {
    status: 'measured', logical_bytes: 5, file_count: 1, source: 'readonly_metadata', physical_bytes: null,
  });
  assert.equal(await fs.readFile(tile, 'utf8'), 'TUILE');
  assert.equal(await fs.readFile(temporary, 'utf8'), 'EN COURS');
  assert.equal((await fs.stat(temporary)).mtimeMs, 1000);
});
