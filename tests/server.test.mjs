import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Store, validateSet } from '../store.mjs';
import { makeServer } from '../server.mjs';
import { seedSet } from '../seed.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'local-bingo-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('set validation rejects undersized, duplicate, reserved, and oversized phrases', () => {
  const phrases = seedSet.phrases.slice(0, 24);
  assert.equal(validateSet({ name: '  Test  ', phrases }).name, 'Test');
  for (const invalid of [
    { name: '', phrases }, { name: 'x'.repeat(81), phrases },
    { name: 'Test', phrases: phrases.slice(0, 23) },
    { name: 'Test', phrases: [...phrases, phrases[0].toUpperCase()] },
    { name: 'Test', phrases: [...phrases, 'Free'] },
    { name: 'Test', phrases: [...phrases, 'x'.repeat(161)] },
    { name: 'Test', phrases: [...phrases, 'two\nlines'] },
    { name: 'Test', phrases: [...phrases, null] }
  ]) assert.throws(() => validateSet(invalid));
});

test('only active changes reset games, including switching away and back', t => {
  const store = new Store(fixture(t));
  const initial = store.game();
  const change = (method, id, fields = {}) => store.mutate(method, id, { ...fields, expectedRevision: store.catalog().revision });
  const created = change('create', null, { name: 'Another set', phrases: seedSet.phrases.slice(0, 24) });
  const secondId = created.sets[1].id;
  assert.equal(store.game().version, initial.version);
  change('update', secondId, { name: 'Updated inactive set', phrases: seedSet.phrases.slice(1, 25) });
  assert.equal(store.game().version, initial.version);
  change('activate', initial.set.id);
  assert.equal(store.game().version, initial.version);
  change('update', initial.set.id, initial.set);
  assert.equal(store.game().version, initial.version);
  change('activate', secondId);
  const secondVersion = store.game().version;
  assert.notEqual(secondVersion, initial.version);
  change('activate', initial.set.id);
  assert.notEqual(store.game().version, initial.version);
  assert.notEqual(store.game().version, secondVersion);
  const beforeEdit = store.game().version;
  change('update', initial.set.id, { ...initial.set, name: 'Updated active name' });
  assert.notEqual(store.game().version, beforeEdit);
  assert.throws(() => change('delete', initial.set.id), /Switch to another set/);
  const beforeDelete = store.game().version;
  change('delete', secondId);
  assert.equal(store.game().version, beforeDelete);
});

test('stale control panels cannot overwrite newer changes', t => {
  const store = new Store(fixture(t));
  const old = store.catalog();
  store.mutate('create', null, { ...seedSet, expectedRevision: old.revision });
  assert.throws(() => store.mutate('update', old.activeSetId, { ...seedSet, name: 'Stale change', expectedRevision: old.revision }), error => error.status === 409);
  assert.equal(store.game().set.name, seedSet.name);
});

test('sets and game versions survive server restarts, and bad data is not overwritten', t => {
  const directory = fixture(t);
  const first = new Store(directory);
  first.mutate('update', first.game().set.id, { ...seedSet, name: 'Persisted', expectedRevision: first.catalog().revision });
  const second = new Store(directory);
  assert.deepEqual(second.catalog(), first.catalog());
  writeFileSync(join(directory, 'sets.json'), '{broken');
  assert.throws(() => new Store(directory));
  assert.equal(readFileSync(join(directory, 'sets.json'), 'utf8'), '{broken');
});

test('HTTP serves both interfaces, enforces JSON/same-origin writes, and persists API changes', async t => {
  const directory = fixture(t);
  const server = makeServer({ dataDirectory: directory });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/', '/admin', '/styles.css', '/game.mjs', '/game-core.mjs', '/admin.mjs', '/favicon.svg']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert(response.headers.get('content-security-policy').includes("script-src 'self'"));
    await response.text();
  }
  assert.equal((await fetch(base + '/store.mjs')).status, 404);
  const catalog = await (await fetch(base + '/api/sets')).json();
  const game = await (await fetch(base + '/api/game')).json();
  assert.equal(game.set.phrases.length, 60);
  const payload = JSON.stringify({ ...seedSet, name: 'API-created set', expectedRevision: catalog.revision });
  assert.equal((await fetch(base + '/api/sets', { method: 'POST', body: payload })).status, 415);
  assert.equal((await fetch(base + '/api/sets', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' }, body: payload })).status, 403);
  const createdResponse = await fetch(base + '/api/sets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.equal(created.sets.length, 2);
  const stale = await fetch(base + `/api/sets/${catalog.activeSetId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: payload });
  assert.equal(stale.status, 409);
  const activation = await fetch(base + '/api/active', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setId: created.sets[1].id, expectedRevision: created.revision }) });
  assert.equal(activation.status, 200);
  const after = await (await fetch(base + '/api/game')).json();
  assert.equal(after.set.name, 'API-created set');
  assert.notEqual(after.version, game.version);
  assert.equal(new Store(directory).game().version, after.version);
});
