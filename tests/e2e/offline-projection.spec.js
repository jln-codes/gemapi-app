const { test, expect } = require('@playwright/test');
const { photoQualityPolicy } = require('./fixtures/photo-quality-policy');

test('metadata : politique photo atomique, monotone, isolée et conservée hors du nettoyage du scope', async ({ page }) => {
  await page.goto('/api/config');
  await page.addScriptTag({ path: 'webapp/frontend/js/local-projection.js' });
  const result = await page.evaluate(async policies => {
    const name = `photo-policy-${crypto.randomUUID()}`;
    let store = LocalProjection.createStore({ name });
    const first = await store.writePhotoQualityPolicy(policies.v4, 1000);
    const db = await store.open();
    const raw = await new Promise((resolve, reject) => {
      const request = db.transaction('metadata').objectStore('metadata').get('photoQualityPolicy');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    let invalidRejected = false;
    try { await store.writePhotoQualityPolicy({ ...policies.v4, profile: 'inconnu' }, 1100); }
    catch (_) { invalidRejected = true; }
    const afterInvalid = await store.readPhotoQualityPolicy();
    const afterOlder = await store.writePhotoQualityPolicy(policies.v3, 1200);
    await store.close(); store = LocalProjection.createStore({ name });
    const reopened = await store.readPhotoQualityPolicy();
    await store.clear();
    const afterScopeClear = await store.readPhotoQualityPolicy();
    const isolated = await LocalProjection.createStore({ name: `${name}-other-base` }).readPhotoQualityPolicy();
    const opened = await store.open();
    await new Promise((resolve, reject) => {
      const tx = opened.transaction('metadata', 'readwrite');
      tx.objectStore('metadata').put({ ...raw, profile: 'corrompu', policyVersion: 99 });
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
    let corruptIgnored = false;
    try { await store.readPhotoQualityPolicy(); } catch (_) { corruptIgnored = true; }
    const stillPresent = await new Promise((resolve, reject) => {
      const request = opened.transaction('metadata').objectStore('metadata').get('photoQualityPolicy');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const repaired = await store.writePhotoQualityPolicy(policies.v5, 1300);
    return { first, raw, invalidRejected, afterInvalid, afterOlder, reopened, afterScopeClear,
      isolated, corruptIgnored, stillPresent, repaired, schemaVersion: opened.version };
  }, { v3: photoQualityPolicy('standard', 3), v4: photoQualityPolicy('standard', 4),
    v5: photoQualityPolicy('economique', 5) });
  expect(result.schemaVersion).toBe(5);
  expect(result.first).toEqual({ policy: photoQualityPolicy('standard', 4), fetchedAt: 1000 });
  expect(result.raw).toEqual({ key: 'photoQualityPolicy', contractVersion: 2, profile: 'standard',
    policyVersion: 4, parametersVersion: photoQualityPolicy('standard', 4).parameters_version,
    effectiveParameters: photoQualityPolicy('standard', 4).effective_parameters, fetchedAt: 1000 });
  expect(result.invalidRejected).toBe(true);
  for (const cached of [result.afterInvalid, result.afterOlder, result.reopened, result.afterScopeClear]) {
    expect(cached.policy.policy_version).toBe(4);
  }
  expect(result.isolated).toBeNull();
  expect(result.corruptIgnored).toBe(true);
  expect(result.stillPresent.profile).toBe('corrompu');
  expect(result.repaired).toEqual({ policy: photoQualityPolicy('economique', 5), fetchedAt: 1300 });
});

test('IndexedDB réel : schéma courant, versions, atomicité, concurrence et réouverture', async ({ page, context }) => {
  await page.goto('/api/config');
  await page.addScriptTag({ path: 'webapp/frontend/js/local-projection.js' });
  const result = await page.evaluate(async () => {
    const name = `projection-test-${crypto.randomUUID()}`;
    const store = LocalProjection.createStore({ name });
    const row = version => ({ resource: 'systemes', id: 'S1', serverVersion: version,
      payload: { id: 'S1', version, libelle: `Version ${version}` } });
    const snapshot = (cursor, version) => ({ schemaVersion: 3, crs: { authority: 'EPSG', srid: 3950, code: 'EPSG:3950' }, cursor, tronconIds: ['T1'], records: [row(version)],
      reperageReferences: { schemaVersion: 2, crs: { authority: 'EPSG', srid: 3950, code: 'EPSG:3950' }, systems: [] },
      observationReferences: { suitesApporter: [], urgences: [] } });
    const first = await store.replace(snapshot('10', 1));
    const initial = await store.inspect();
    const second = LocalProjection.createStore({ name });
    const races = await Promise.all([
      store.replace(snapshot('11', 2), initial.scope.revision),
      second.replace(snapshot('12', 3), initial.scope.revision),
    ]);
    const intermediate = await store.inspect();
    await store.replace(snapshot('13', 4), intermediate.scope.revision);
    const recent = await store.inspect();
    const stale = await store.replace(snapshot('9', 1), recent.scope.revision);
    let regressionRejected = false;
    try { await store.replace(snapshot('14', 1), recent.scope.revision); }
    catch (_) { regressionRejected = true; }
    const intact = await store.inspect();
    await store.markStale();
    const staleState = (await store.read('systemes', 'S1')).syncState;
    await store.close(); await second.close();
    const reopened = LocalProjection.createStore({ name });
    const persisted = await reopened.inspect();
    await reopened.replace({ ...snapshot('15', 4), records: [] }, persisted.scope.revision);
    const removed = await reopened.read('systemes', 'S1');
    const cursorAfterDelete = (await reopened.inspect()).scope.cursor;
    await reopened.clear();
    const cleared = await reopened.inspect();
    await reopened.close();
    // Refusal and unknown future schema are failures, never automatic deletion.
    let unavailable = false, futureRefused = false;
    try { await LocalProjection.createStore({ indexedDB: null }).open(); } catch (_) { unavailable = true; }
    const futureName = name + '-future';
    await new Promise((resolve, reject) => {
      const req = indexedDB.open(futureName, LocalProjection.SCHEMA_VERSION + 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => { req.result.close(); resolve(); };
    });
    try { await LocalProjection.createStore({ name: futureName }).open(); } catch (_) { futureRefused = true; }
    return { first, races, stale, regressionRejected, intact, staleState, persisted,
      removed, cursorAfterDelete, cleared, unavailable, futureRefused };
  });
  expect(result.first).toBe(true);
  expect(result.races.filter(Boolean)).toHaveLength(1);
  expect(result.stale).toBe(false);
  expect(result.regressionRejected).toBe(true);
  expect(result.intact.scope.cursor).toBe('13');
  expect(result.intact.records[0].serverVersion).toBe(4);
  expect(result.staleState).toBe('stale');
  expect(result.persisted.records[0].serverVersion).toBe(4);
  expect(result.removed).toBeNull();
  expect(result.cursorAfterDelete).toBe('15');
  expect(result.cleared).toEqual({ records: [], scope: null,
    reperageReferences: null, observationReferences: null });
  expect(result.unavailable).toBe(true);
  expect(result.futureRefused).toBe(true);
});

test('abort/quota : aucun curseur fantôme  et refus explicite de l’ouverture', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    await page.goto('/api/config');
    await page.addScriptTag({ path: 'webapp/frontend/js/local-projection.js' });
    const result = await page.evaluate(async () => {
      const store = LocalProjection.createStore({ name: `abort-${crypto.randomUUID()}` });
      const snapshot = { schemaVersion: 3, crs: { authority: 'EPSG', srid: 3950, code: 'EPSG:3950' }, reperageReferences: { schemaVersion: 2, crs: { authority: 'EPSG', srid: 3950, code: 'EPSG:3950' }, systems: [] }, observationReferences: { suitesApporter: [], urgences: [] }, cursor: '1', tronconIds: ['T1'], records: [
        { resource: 'systemes', id: 'S1', serverVersion: 1, payload: { id: 'S1', version: 1 } },
      ] };
      await store.replace(snapshot);
      const first = await store.inspect();
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const result = original.apply(this, args);
        if (this.name === 'metadata') this.transaction.abort();
        return result;
      };
      let aborted = false;
      try { await store.replace({ ...snapshot, cursor: '2', records: [] }, first.scope.revision); }
      catch (_) { aborted = true; }
      finally { IDBObjectStore.prototype.put = original; }
      const after = await store.inspect();
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'metadata') throw new DOMException('Quota reached', 'QuotaExceededError');
        return original.apply(this, args);
      };
      let writeQuota = '';
      try { await store.replace({ ...snapshot, cursor: '3', records: [] }, first.scope.revision); }
      catch (error) { writeQuota = error.name; }
      finally { IDBObjectStore.prototype.put = original; }
      const afterQuota = await store.inspect();
      // Simulated browser quota refusal at open; errors must be propagated.
      let quota = '';
      try {
        await LocalProjection.createStore({ indexedDB: { open() { throw new DOMException('Quota', 'QuotaExceededError'); } } }).open();
      } catch (error) { quota = error.name; }
      return { aborted, after, quota, writeQuota, afterQuota };
    });
    expect(result.aborted).toBe(true);
    expect(result.after.scope.cursor).toBe('1');
    expect(result.after.records).toHaveLength(1);
    expect(result.quota).toBe('QuotaExceededError');
    expect(result.writeQuota).toBe('QuotaExceededError');
    expect(result.afterQuota.scope.cursor).toBe('1');
    expect(result.afterQuota.records).toHaveLength(1);
    await page.close();
  } finally { await context.close(); }
});
