import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ORIGIN = 'https://learn-as400.netlify.app';
const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const response = (status = 200, { type = 'basic', headers = {}, body = 'page' } = {}) => ({
  ok: status >= 200 && status < 300, status, type, body, headers: new Headers(headers), clone() { return { ...this }; },
});

// Loads the worker into a fake service-worker scope with an in-memory cache.
function worker({ network = () => response(), cacheNames = [] } = {}) {
  const listeners = {};
  const stored = new Map();
  const deleted = [];
  const fetched = [];
  const keyOf = (request) => (typeof request === 'string' ? new URL(request, ORIGIN).href : request.url);
  const cache = {
    put: async (request, value) => { stored.set(keyOf(request), value); },
    addAll: async (paths) => { for (const path of paths) stored.set(keyOf(path), response(200, { body: `shell ${path}` })); },
  };
  const context = {
    URL, Headers, Promise,
    self: {
      location: new URL(`${ORIGIN}/sw.js`),
      addEventListener: (type, listener) => { listeners[type] = listener; },
      skipWaiting() {},
      clients: { claim: async () => undefined },
    },
    caches: {
      open: async () => cache,
      match: async (request) => stored.get(keyOf(request)),
      keys: async () => cacheNames,
      delete: async (name) => { deleted.push(name); return true; },
    },
    fetch: async (request) => { fetched.push(request.url); return network(request); },
  };
  vm.runInNewContext(source, context);
  const lifecycle = async (type) => {
    const waits = [];
    listeners[type]({ waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
  };
  const request = async (path, { mode = 'no-cors', method = 'GET', headers = {} } = {}) => {
    const waits = [];
    const answers = [];
    const url = path.startsWith('http') ? path : `${ORIGIN}${path}`;
    listeners.fetch({ request: { url, method, mode, headers: new Headers(headers) }, respondWith: (promise) => answers.push(promise), waitUntil: (promise) => waits.push(promise) });
    const result = answers.length ? await answers[0] : 'browser';
    await Promise.all(waits);
    return result;
  };
  return { lifecycle, request, stored, deleted, fetched };
}

test('functions, badge pages, signed requests and sign-in returns are never handled', async () => {
  const sw = worker();
  for (const path of ['/api/ai/progress', '/api', '/badge/a1f4c09e', '/badge/a1f4c09e/', '/.netlify/functions/ai-api']) {
    assert.equal(await sw.request(path), 'browser', path);
    assert.equal(await sw.request(path, { mode: 'navigate' }), 'browser', path);
  }
  assert.equal(await sw.request('/assets/app.js', { headers: { Authorization: 'Bearer token' } }), 'browser');
  for (const query of ['?code=abc', '?error=access_denied', '?error_description=denied', '?ai-auth=1', '?state=x&code=y']) {
    assert.equal(await sw.request(`/${query}`, { mode: 'navigate' }), 'browser', query);
  }
  assert.equal(await sw.request('/assets/app.js', { method: 'POST' }), 'browser');
  assert.equal(await sw.request('https://www.clarity.ms/tag.js'), 'browser');
  assert.deepEqual(sw.fetched, []);
  assert.equal(sw.stored.size, 0);
});

test('pages are network first and only clean, successful, storable pages are kept', async () => {
  let next = response(200);
  const sw = worker({ network: () => next });
  assert.equal((await sw.request('/learn/rpg-development/', { mode: 'navigate' })).body, 'page');
  assert(sw.stored.has(`${ORIGIN}/learn/rpg-development/`));
  await sw.request('/topics/?utm_source=x', { mode: 'navigate' });
  next = response(500);
  assert.equal((await sw.request('/blogs/', { mode: 'navigate' })).status, 500);
  next = response(200, { headers: { 'Cache-Control': 'private, no-store' } });
  await sw.request('/privacy/', { mode: 'navigate' });
  next = response(0, { type: 'opaqueredirect' });
  await sw.request('/learn', { mode: 'navigate' });
  assert.deepEqual([...sw.stored.keys()], [`${ORIGIN}/learn/rpg-development/`]);
});

test('offline pages fall back to their stored copy, then to the app shell', async () => {
  let online = true;
  const sw = worker({ network: () => (online ? response(200, { body: 'fresh lesson' }) : Promise.reject(new TypeError('offline'))) });
  await sw.lifecycle('install');
  await sw.request('/learn/rpg-development/', { mode: 'navigate' });
  online = false;
  assert.equal((await sw.request('/learn/rpg-development/', { mode: 'navigate' })).body, 'fresh lesson');
  assert.equal((await sw.request('/blogs/', { mode: 'navigate' })).body, 'shell /');
});

test('only hashed assets and the shell are cache first; other files go to the browser', async () => {
  const sw = worker({ network: () => response(200, { body: 'asset' }) });
  await sw.request('/assets/index-abc123.js');
  await sw.request('/assets/index-abc123.js');
  assert.deepEqual(sw.fetched, [`${ORIGIN}/assets/index-abc123.js`]);
  for (const path of ['/sitemap.xml', '/og/ai-for-ibm-i/mcp.png', '/manifest.webmanifest?v=2']) {
    assert.equal(await sw.request(path), 'browser', path);
  }
  const noStore = worker({ network: () => response(200, { headers: { 'Cache-Control': 'no-store' } }) });
  await noStore.request('/assets/late.js');
  assert.equal(noStore.stored.size, 0);
});

test('a new version clears older shell caches and leaves other caches alone', async () => {
  const sw = worker({ cacheNames: ['learn-ibmi-shell-v4', 'learn-ibmi-shell-v5', 'other-app'] });
  await sw.lifecycle('activate');
  assert.deepEqual(sw.deleted, ['learn-ibmi-shell-v4']);
  assert.match(source, /const CACHE = 'learn-ibmi-shell-v5';/);
});
