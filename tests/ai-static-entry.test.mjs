// fe-reading: app/static-entry.tsx in a fake browser. An AI sign-in return
// opens the track page it started from, keeps the query for the auth module,
// and holds Clarity back until the code is gone; every other visit behaves as
// before.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundle, repo } from './ai-ui-harness.mjs';

const { AI_AUTH_RETURN_KEY, AI_AUTH_SETTLED_EVENT } = await import(pathToFileURL(join(repo, 'lib/ai-track.mjs')).href);
const CLARITY = 'https://www.clarity.ms/tag/ydjtfhzlxj';

const entryStubs = {
  name: 'entry-stubs',
  setup(build) {
    build.onResolve({ filter: /^react-dom\/client$/ }, () => ({ path: 'react-dom-client', namespace: 'entry-stub' }));
    build.onResolve({ filter: /^\.\/study-app$/ }, (args) => (args.importer.endsWith('/app/static-entry.tsx') ? { path: 'study-app', namespace: 'entry-stub' } : undefined));
    build.onLoad({ filter: /.*/, namespace: 'entry-stub' }, (args) => ({
      contents:
        args.path === 'study-app'
          ? 'export default function StudyApp() { return null; }'
          : 'export function createRoot(node) { return { render(element) { globalThis.__rendered = { node, element }; } }; }',
      loader: 'js',
    }));
  },
};
const code = await bundle('static-entry', "import './app/static-entry.tsx';", { format: 'iife', platform: 'browser', plugins: [entryStubs] });

/** Evaluate the entry once in a fresh fake browser. */
function visit(href, { stored = null, storageThrows = false, idle = true, serviceWorker = false } = {}) {
  const url = new URL(href, 'https://learn-as400.netlify.app');
  const calls = { replaceState: [], idle: [], timeouts: [], scripts: [], listeners: {}, sw: [] };
  const historyState = { idx: 3 };
  const sandbox = {
    URLSearchParams,
    console,
    location: {
      get hostname() { return url.hostname; },
      get pathname() { return url.pathname; },
      get search() { return url.search; },
      get hash() { return url.hash; },
    },
    history: {
      state: historyState,
      replaceState(state, _title, next) {
        calls.replaceState.push({ state, next });
        url.href = new URL(next, url.href).href;
      },
    },
    sessionStorage: {
      getItem(key) {
        if (storageThrows) throw new Error('SecurityError: storage is blocked');
        return key === AI_AUTH_RETURN_KEY ? stored : null;
      },
    },
    document: {
      createElement: (tag) => ({ tag }),
      head: { appendChild: (node) => calls.scripts.push(node) },
      getElementById: (id) => ({ id }),
    },
    navigator: serviceWorker ? { serviceWorker: { register: (path) => (calls.sw.push(path), Promise.resolve()) } } : {},
    setTimeout: (fn, ms) => calls.timeouts.push({ fn, ms }),
    addEventListener(type, fn, options) {
      (calls.listeners[type] ||= []).push({ fn, options });
    },
  };
  if (idle) sandbox.requestIdleCallback = (fn, options) => calls.idle.push({ fn, options });
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  const dispatch = (type) => {
    const listeners = calls.listeners[type] || [];
    calls.listeners[type] = listeners.filter((listener) => !listener.options?.once);
    for (const listener of listeners) listener.fn();
  };
  const runIdle = () => calls.idle.splice(0).forEach((entry) => entry.fn());
  return { calls, url, sandbox, historyState, dispatch, runIdle };
}
const storedFor = (unitId) => JSON.stringify({ unitId, at: '2026-12-26T10:00:00.000Z' });

test('a normal visit keeps the address and loads Clarity once, when idle', () => {
  const page = visit('/#learn/db2-for-i');
  assert.deepEqual(page.calls.replaceState, []);
  assert.equal(page.url.hash, '#learn/db2-for-i');
  assert.equal(page.calls.idle.length, 1);
  assert.deepEqual({ ...page.calls.idle[0].options }, { timeout: 4000 });
  assert.equal(page.calls.scripts.length, 0, 'not before the browser is idle');
  page.runIdle();
  assert.equal(page.calls.scripts.length, 1);
  assert.equal(page.calls.scripts[0].src, CLARITY);
  assert.equal(page.calls.scripts[0].async, true);
  assert.equal(typeof page.sandbox.clarity, 'function');
  assert.equal(page.sandbox.__rendered.node.id, 'root');
  assert.equal(page.calls.listeners[AI_AUTH_SETTLED_EVENT], undefined);

  const older = visit('/', { idle: false });
  assert.deepEqual(older.calls.timeouts.map((entry) => entry.ms), [2500], 'browsers without requestIdleCallback wait 2.5 s');
  older.calls.timeouts[0].fn();
  assert.equal(older.calls.scripts.length, 1);
});

test('local runs and deploy previews never load Clarity', () => {
  for (const href of ['http://127.0.0.1:4174/#ai-for-ibm-i', 'http://localhost:5173/', 'https://deploy-preview-7--learn-as400.netlify.app/#blogs']) {
    const page = visit(href);
    page.runIdle();
    assert.equal(page.calls.scripts.length, 0, href);
    assert.equal(page.sandbox.clarity, undefined, href);
  }
});

test('a code in the query is not an auth return without the marker or a stored sign-in', () => {
  for (const options of [{}, { storageThrows: true }]) {
    const page = visit('/?code=promo-2026#blogs', options);
    assert.deepEqual(page.calls.replaceState, []);
    assert.equal(page.url.hash, '#blogs');
    assert.equal(page.calls.idle.length, 1, 'Clarity is scheduled as before');
  }
});

test('a sign-in return opens the unit it started from and keeps the code for the auth module', () => {
  const page = visit('/?ai-auth=1&code=one-time-code', { stored: storedFor('prompting') });
  assert.equal(page.calls.replaceState.length, 1);
  assert.equal(page.calls.replaceState[0].state, page.historyState, 'history state is kept');
  assert.equal(page.calls.replaceState[0].next, '/?ai-auth=1&code=one-time-code#ai-for-ibm-i/prompting');
  assert.equal(page.calls.idle.length + page.calls.scripts.length, 0, 'no Clarity while the code is in the address');
  assert.equal(page.calls.listeners[AI_AUTH_SETTLED_EVENT].length, 1);
  assert.equal(page.calls.listeners[AI_AUTH_SETTLED_EVENT][0].options.once, true);
  assert.deepEqual(page.calls.timeouts.map((entry) => entry.ms), [20000]);

  page.calls.timeouts[0].fn();
  assert.equal(page.calls.idle.length, 0, 'the 20 s fallback waits while the code is still there');

  // The auth module exchanges the code, cleans the address and reports back.
  page.sandbox.history.replaceState(page.historyState, '', '/#ai-for-ibm-i/prompting');
  page.dispatch(AI_AUTH_SETTLED_EVENT);
  page.runIdle();
  assert.equal(page.calls.scripts.length, 1);
  assert.equal(page.calls.scripts[0].src, CLARITY);
  page.calls.timeouts[0].fn();
  page.runIdle();
  assert.equal(page.calls.scripts.length, 1, 'Clarity loads only once');
});

test('a stored sign-in identifies a return without the marker, and bad stored units fall back to the hub', () => {
  let page = visit('/?code=one-time-code', { stored: storedFor('mcp') });
  assert.equal(page.calls.replaceState[0]?.next, '/?code=one-time-code#ai-for-ibm-i/mcp');
  assert.equal(page.calls.idle.length, 0);
  for (const stored of [storedFor('agentic-ai'), storedFor('../badge'), storedFor(42), '{not json', null]) {
    page = visit('/?ai-auth=1&code=one-time-code', { stored });
    assert.equal(page.calls.replaceState[0]?.next, '/?ai-auth=1&code=one-time-code#ai-for-ibm-i', String(stored));
  }
  page = visit('/?ai-auth=1&code=one-time-code', { storageThrows: true });
  assert.equal(page.calls.replaceState[0]?.next, '/?ai-auth=1&code=one-time-code#ai-for-ibm-i', 'blocked storage still honors the marker');
});

test('a refused sign-in reported in the fragment moves to the query so the auth module can explain it', () => {
  const page = visit('/?ai-auth=1#error=access_denied&error_code=user_cancelled&error_description=User+cancelled+the+login', { stored: storedFor('tools') });
  assert.equal(page.calls.replaceState[0]?.next, '/?ai-auth=1&error=access_denied&error_code=user_cancelled&error_description=User+cancelled+the+login#ai-for-ibm-i/tools');
  assert.equal(page.url.searchParams.get('error_description'), 'User cancelled the login');
  page.calls.timeouts[0].fn();
  assert.equal(page.calls.idle.length, 0, 'no Clarity while the error is in the address');
  page.sandbox.history.replaceState(page.historyState, '', '/#ai-for-ibm-i/tools');
  page.calls.timeouts[0].fn();
  page.runIdle();
  assert.equal(page.calls.scripts.length, 1, 'the fallback loads Clarity once the address is clean');

  const queryError = visit('/?ai-auth=1&error=server_error#error=other', { stored: storedFor('tools') });
  assert.equal(queryError.calls.replaceState[0]?.next, '/?ai-auth=1&error=server_error#ai-for-ibm-i/tools', 'a query error wins over the fragment');
});

test('the service worker still registers after load', () => {
  const page = visit('/', { serviceWorker: true });
  assert.equal(page.calls.listeners.load.length, 1);
  assert.equal(page.calls.listeners.load[0].options.once, true);
  page.dispatch('load');
  assert.deepEqual(page.calls.sw, ['/sw.js']);
});
