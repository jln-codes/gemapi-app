import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { closeServer, createRequestHandler, listen } from './server.mjs';

test('le service interne autorise uniquement les lectures du diagnostic', async t => {
  const adminToken = randomUUID();
  const status = {schema_version: 3, products: []};
  const storage = {contract_version: 1, scopes: []};
  const handler = createRequestHandler(null, {
    adminToken, cacheSettings: {snapshot: async () => status, storageSnapshot: async () => storage},
  });
  const server = http.createServer(handler);
  const {port} = await listen(server, {host: '127.0.0.1', port: 0});
  t.after(() => closeServer(server));
  const url = `http://127.0.0.1:${port}/internal/cache-admin`;
  const headers = {authorization: `Bearer ${adminToken}`, 'x-admin-actor': randomUUID()};

  assert.equal((await fetch(url)).status, 403);
  for (const [suffix, expected] of [['', status], ['/storage', storage]]) {
    const response = await fetch(url + suffix, {headers});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), expected);
  }
  for (const [method, suffix] of [['PATCH', ''], ['POST', '/ign-plan/purge']]) {
    const response = await fetch(url + suffix, {method, headers});
    assert.equal(response.status, 404);
  }
});
