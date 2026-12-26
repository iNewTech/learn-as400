import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAiUnit, passMark } from '../lib/ai-track.mjs';
import { createKeepAlive } from '../netlify/functions/keep-alive.mjs';
import { createAiApi } from '../netlify/lib/ai-api.mjs';
import { answersKeyId, decryptAnswers, encryptAnswers } from '../netlify/lib/answers.mjs';
import { createBadgePage } from '../netlify/lib/badge-page.mjs';
import { buildTrackCatalog } from '../netlify/lib/catalog.mjs';
import { signingKeyId } from '../netlify/lib/security.mjs';

// Everything here runs on fixtures: synthetic unit content built from the real
// manifest, answers sealed with a throwaway key, a fake Supabase behind an
// injected fetch, and a fixed clock. No network, no .env.local, no real answers.

const manifest = JSON.parse(readFileSync(new URL('../content/ai-track.json', import.meta.url), 'utf8'));
const UNITS = manifest.units;
const ORIGIN = 'https://learn-as400.netlify.app';
const PROD = { deploy: { context: 'production' }, ip: '198.51.100.7' };
const DEVICE = '__Host-learn-ibmi-ai-device';
const PASSES = '__Host-learn-ibmi-ai-passes';
const USER_A = '0b5f3c1e-8d2a-4c4e-9f6b-1a2b3c4d5e6f';
const USER_B = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const START = Date.parse('2026-12-26T10:00:00.000Z');

/** A complete unit that passes parseAiUnit; quiz slots spread over its first three sections. */
function fixtureUnit(meta) {
  const sections = Array.from({ length: 6 }, (_, index) => ({
    id: `${meta.id}-part-${index + 1}`,
    heading: `Part ${index + 1}`,
    summary: 'One sentence about this part.',
    paragraphs: ['Fixture prose about APPLIB/ORDERS on the DEV partition.'],
    ...(index === 0 ? { code: 'dcl-s total packed(9:2);', codeLabel: 'Fully free RPG' } : {}),
    ...(index === 1 ? { compare: { label: 'Same logic', left: { label: 'Fixed format', code: 'C                   EVAL      X = 1' }, right: { label: 'Fully free', code: 'x = 1;' } } } : {}),
    ...(index === 2 ? { flow: ['Read: the source', 'Check: the compile listing'] } : {}),
    ...(index === 3 ? { diagram: { type: 'loop', label: 'Agent loop', nodes: ['Plan', 'Act', 'Check'] } } : {}),
    ...(index === 4 ? { ibmiLens: { title: 'On IBM i', text: 'Try it in TESTLIB first.' } } : {}),
  }));
  return {
    id: meta.id,
    intro: 'Fixture intro.',
    outcomes: ['You can do one thing.', 'You can do another.', 'You can do a third.'],
    takeaways: ['One.', 'Two.', 'Three.'],
    sections,
    tryIt: { title: 'Try it', steps: ['Step one.', 'Step two.'], check: 'It works.' },
    references: [1, 2, 3, 4].map((n) => ({ label: `Reference ${n}`, url: `https://www.ibm.com/docs/en/i/7.5?topic=${n}`, why: 'Background.' })),
    revision: { points: ['One.', 'Two.', 'Three.'], mistake: 'A mistake.', scenario: 'A scenario.', answer: 'An answer.' },
    quiz: {
      slots: Array.from({ length: meta.questionCount }, (_, index) => ({
        id: `${meta.id}-s${index + 1}`,
        sectionId: sections[index % 3].id,
        variants: ['a', 'b'].map((letter) => ({ id: `${meta.id}-q${index + 1}${letter}`, question: `Fixture question ${index + 1}${letter}?`, options: ['Alpha', 'Bravo', 'Charlie', 'Delta'] })),
      })),
    },
  };
}

const CONTENT = Object.fromEntries(UNITS.map((meta) => [meta.id, parseAiUnit(fixtureUnit(meta), meta)]));
const ANSWERS = {};
for (const unit of Object.values(CONTENT)) {
  unit.quiz.slots.forEach((slot, slotIndex) =>
    slot.variants.forEach((variant, variantIndex) => {
      ANSWERS[variant.id] = { correct: (slotIndex + variantIndex) % 4, explanation: `Fixture explanation for ${variant.id}, written only for these tests.` };
    }),
  );
}
const CATALOG = buildTrackCatalog(manifest, CONTENT);
const KEY = randomBytes(32).toString('base64');
const SEALED = encryptAnswers(KEY, ANSWERS);
const SECRET = randomBytes(32).toString('base64url');
const NEW_SECRET = randomBytes(32).toString('base64url');
const SUPABASE_URL = 'https://fixture-project.supabase.co';
const PUBLISHABLE = `sb_publishable_${'p'.repeat(32)}`;
const SECRET_KEY = `sb_secret_${'s'.repeat(32)}`;
const BASE_ENV = { AI_ANSWERS_KEY: KEY, ASSESSMENT_SIGNING_SECRET: SECRET };
const FULL_ENV = { ...BASE_ENV, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, SUPABASE_SECRET_KEY: SECRET_KEY };

function makeClock(start = START) {
  const clock = { t: start, now: () => clock.t, advance: (ms) => (clock.t += ms) };
  return clock;
}

/** In-memory Supabase: Auth user lookup, admin delete and the badges table over PostgREST. */
function fakeSupabase() {
  const users = new Map();
  const rows = [];
  const calls = [];
  const state = { mode: 'up', hideSelects: 0, ids: 0 };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  async function fetch(input, init = {}) {
    const url = new URL(String(input));
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    calls.push({ method, path: url.pathname, params: url.searchParams, headers });
    assert.equal(url.origin, SUPABASE_URL);
    assert.ok(init.signal instanceof AbortSignal, 'every Supabase call carries a timeout signal');
    if (state.mode === 'down') throw new TypeError('fetch failed');
    if (state.mode === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
    if (state.mode === 'error') return json(503, { message: 'Service unavailable' });
    if (url.pathname === '/auth/v1/user') {
      if (headers.get('apikey') !== PUBLISHABLE) return json(401, { msg: 'Invalid API key' });
      const user = users.get(/^Bearer (.+)$/.exec(headers.get('authorization') || '')?.[1]);
      return user ? json(200, user) : json(401, { code: 401, msg: 'invalid JWT' });
    }
    if (headers.get('apikey') !== SECRET_KEY || headers.has('authorization')) return json(401, { message: 'secret key on apikey only' });
    if (url.pathname.startsWith('/auth/v1/admin/users/') && method === 'DELETE') {
      const id = decodeURIComponent(url.pathname.split('/').pop());
      for (const [token, user] of users) if (user.id === id) users.delete(token);
      for (let index = rows.length - 1; index >= 0; index -= 1) if (rows[index].recipient_user_id === id) rows.splice(index, 1);
      return json(200, {});
    }
    if (url.pathname !== '/rest/v1/badges') return json(404, { message: 'Not found' });
    const filters = [...url.searchParams].filter(([name]) => !['select', 'limit', 'order'].includes(name));
    for (const [, value] of filters) assert.ok(value.startsWith('eq.'), 'only eq filters are used');
    const matches = (row) => filters.every(([name, value]) => row[name] !== undefined && row[name] !== null && String(row[name]) === value.slice(3));
    const columns = (url.searchParams.get('select') || '*').split(',');
    const pick = (row) => (columns[0] === '*' ? { ...row } : Object.fromEntries(columns.map((column) => [column, row[column] ?? null])));
    if (method === 'GET') {
      if (state.hideSelects > 0) {
        state.hideSelects -= 1;
        return json(200, []);
      }
      let found = rows.filter(matches);
      if (url.searchParams.get('order') === 'issued_at.asc') found = [...found].sort((a, b) => a.issued_at.localeCompare(b.issued_at));
      const limit = Number(url.searchParams.get('limit') || 0);
      return json(200, (limit ? found.slice(0, limit) : found).map(pick));
    }
    if (method === 'POST') {
      assert.equal(headers.get('prefer'), 'return=representation');
      const row = JSON.parse(init.body);
      const clash =
        (row.claim_nonce && rows.some((other) => other.claim_nonce === row.claim_nonce)) ||
        (row.recipient_user_id && rows.some((other) => other.recipient_user_id === row.recipient_user_id && other.track_id === row.track_id && other.course_id === row.course_id));
      if (clash) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint' });
      if (!(row.score >= 80 && row.score <= 100)) return json(400, { code: '23514', message: 'check constraint' });
      state.ids += 1;
      const stored = { public_id: `fx${String(state.ids).padStart(14, '0')}`, issued_at: new Date(START + state.ids * 1000).toISOString(), recipient_email: null, ...row };
      rows.push(stored);
      return json(201, [pick(stored)]);
    }
    if (method === 'DELETE') {
      for (let index = rows.length - 1; index >= 0; index -= 1) if (matches(rows[index])) rows.splice(index, 1);
      return new Response(null, { status: 204 });
    }
    return json(405, { message: 'Method not allowed' });
  }
  return { fetch, users, rows, calls, setMode: (mode) => (state.mode = mode), hideNextSelects: (count) => (state.hideSelects = count) };
}

function makeApi({ env = FULL_ENV, db = fakeSupabase(), clock = makeClock(), sealed = SEALED } = {}) {
  const logs = [];
  const api = createAiApi({ env, fetch: db.fetch, sealed, catalog: CATALOG, now: clock.now, log: (line) => logs.push(line) });
  return { api, db, clock, logs };
}

/** A browser with a cookie jar talking to the handler. */
function browser(api, { origin = ORIGIN, context = PROD } = {}) {
  const jar = new Map();
  async function send(path, { method, body, raw, token, headers = {}, originHeader = origin } = {}) {
    const hasBody = body !== undefined || raw !== undefined;
    const verb = method || (hasBody ? 'POST' : 'GET');
    const sent = new Headers(headers);
    if (hasBody && !sent.has('content-type')) sent.set('content-type', 'application/json');
    if (verb === 'POST' && originHeader !== null && !sent.has('origin')) sent.set('origin', originHeader);
    if (token) sent.set('authorization', `Bearer ${token}`);
    if (jar.size) sent.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await api(new Request(`${origin}/api/ai/${path}`, { method: verb, headers: sent, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), context);
    const cookies = response.headers.getSetCookie();
    for (const line of cookies) {
      const [pair] = line.split(';');
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    const text = await response.text();
    return { status: response.status, headers: response.headers, cookies, data: text ? JSON.parse(text) : null };
  }
  return { send, jar };
}

const correctAnswers = (start) => start.questions.map((question) => ({ questionId: question.questionId, choice: ANSWERS[question.questionId].correct }));
const wrongAt = (start, indexes) =>
  start.questions.map((question, index) => ({ questionId: question.questionId, choice: (ANSWERS[question.questionId].correct + (indexes.includes(index) ? 1 : 0)) % 4 }));
const tokenPayload = (token) => JSON.parse(Buffer.from(token.split('.')[2], 'base64url').toString('utf8'));

async function passUnit(client, unitId, { answers = correctAnswers, ...extra } = {}) {
  const start = await client.send('quiz/start', { body: { unitId, ...extra } });
  assert.equal(start.status, 200, `start ${unitId}: ${JSON.stringify(start.data)}`);
  const result = await client.send('quiz/submit', { body: { attempt: start.data.attempt, answers: answers(start.data) } });
  assert.equal(result.status, 200, `submit ${unitId}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.passed, true);
  return result.data;
}

function linkedInUser(id, identityData, extra = {}) {
  return {
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'learner@example.com',
    last_sign_in_at: new Date(START).toISOString(),
    user_metadata: { name: 'Edited Metadata Name', full_name: 'Edited Metadata Name' },
    identities: [{ provider: 'linkedin_oidc', identity_data: identityData }],
    ...extra,
  };
}

const aiRow = (fields) => ({
  public_id: 'fxrow00000000001',
  recipient_user_id: USER_A,
  recipient_name: 'Ada Lovelace',
  recipient_email: null,
  track_id: 'ai-for-ibm-i',
  course_id: 'new-ai-paradigm',
  score: 100,
  correct_count: 5,
  question_count: 5,
  claim_nonce: null,
  issued_at: '2026-12-20T10:00:00.000Z',
  ...fields,
});

test('answers are sealed with AES-256-GCM and open only with the same key', () => {
  assert.equal(SEALED.v, 1);
  assert.equal(SEALED.alg, 'A256GCM');
  assert.equal(SEALED.kid, createHash('sha256').update(`learn-ibmi-ai-answers:${KEY}`).digest('hex').slice(0, 8));
  assert.equal(answersKeyId(KEY), SEALED.kid);
  assert.deepEqual(decryptAnswers(KEY, SEALED), ANSWERS);
  const other = randomBytes(32).toString('base64');
  assert.throws(() => decryptAnswers(other, SEALED), /not the key/);
  assert.throws(() => decryptAnswers(other, { ...SEALED, kid: answersKeyId(other) }), /could not be decrypted/, 'an edited kid does not help');
  const flipped = Buffer.from(SEALED.data, 'base64');
  flipped[0] ^= 1;
  assert.throws(() => decryptAnswers(KEY, { ...SEALED, data: flipped.toString('base64') }), /could not be decrypted/);
  assert.throws(() => encryptAnswers(randomBytes(16).toString('base64'), ANSWERS), /32 random bytes/);
  assert.throws(() => encryptAnswers(KEY, { 'new-ai-paradigm-q1a': { correct: 4, explanation: 'x' } }), /0-3/);
  assert.notEqual(encryptAnswers(KEY, ANSWERS).iv, SEALED.iv, 'a fresh IV for every seal');
  assert.ok(!JSON.stringify(SEALED).includes('Fixture explanation'), 'no plaintext in the sealed object');
});

test('config reports grading and claiming only when every setting is present, and only public values', async () => {
  const wrongKey = randomBytes(32).toString('base64');
  const cases = [
    [{}, false, false],
    [{ AI_ANSWERS_KEY: KEY }, false, false],
    [{ ASSESSMENT_SIGNING_SECRET: SECRET }, false, false],
    [{ ...BASE_ENV, AI_ANSWERS_KEY: wrongKey }, false, false],
    [{ ...BASE_ENV, ASSESSMENT_SIGNING_SECRET: 'short-secret' }, false, false],
    [BASE_ENV, true, false],
    [{ ...FULL_ENV, SUPABASE_SECRET_KEY: undefined }, true, false],
    [{ ...FULL_ENV, SUPABASE_URL: 'http://fixture-project.supabase.co' }, true, false],
    [{ ...FULL_ENV, SUPABASE_PUBLISHABLE_KEY: SECRET_KEY }, true, false],
    [FULL_ENV, true, true],
  ];
  for (const [env, grading, claiming] of cases) {
    const { api } = makeApi({ env });
    const { status, data } = await browser(api).send('config');
    assert.equal(status, 200);
    assert.equal(data.grading, grading, JSON.stringify(Object.keys(env)));
    assert.equal(data.claiming, claiming, JSON.stringify(Object.keys(env)));
    assert.equal(data.issuer, 'learn-ibmi');
    if (!claiming) assert.deepEqual(Object.keys(data).sort(), ['claiming', 'grading', 'issuer']);
    const text = JSON.stringify(data);
    for (const secret of [KEY, wrongKey, SECRET, SECRET_KEY]) assert.ok(!text.includes(secret), 'no secret value is ever returned');
  }
  const { api } = makeApi({ env: { ...FULL_ENV, LINKEDIN_ORGANIZATION_ID: '12345678', BADGE_ISSUER_NAME: ' learn-ibmi\u0007 test ' } });
  const response = await browser(api).send('config');
  assert.deepEqual(response.data, { grading: true, claiming: true, supabaseUrl: SUPABASE_URL, supabasePublishableKey: PUBLISHABLE, linkedinOrganizationId: '12345678', issuer: 'learn-ibmi test' });
  const expected = { 'cache-control': 'no-store', vary: 'Authorization, Cookie', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'content-type': 'application/json; charset=utf-8' };
  for (const [name, value] of Object.entries(expected)) assert.equal(response.headers.get(name), value, name);
  const head = await browser(api).send('config', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.data, null);
});

test('the answer key is decrypted once per function instance', async () => {
  let reads = 0;
  const counted = new Proxy(SEALED, {
    get(target, property) {
      reads += 1;
      return target[property];
    },
  });
  const { api } = makeApi({ env: BASE_ENV, sealed: counted });
  const client = browser(api);
  await client.send('config');
  const afterFirst = reads;
  assert.ok(afterFirst > 0);
  await client.send('config');
  await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } });
  await client.send('config');
  assert.equal(reads, afterFirst);
});

test('the device cookie is __Host- and Secure on https, plain on http localhost, and sent only when missing', async () => {
  const { api } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  const first = await client.send('config');
  assert.equal(first.cookies.length, 1);
  assert.match(first.cookies[0], /^__Host-learn-ibmi-ai-device=[0-9a-f]{32}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/);
  assert.equal((await client.send('config')).cookies.length, 0, 'not re-sent while valid');
  client.jar.set(DEVICE, 'NOT-HEX');
  const replaced = await client.send('progress');
  assert.match(replaced.cookies[0] || '', /^__Host-learn-ibmi-ai-device=[0-9a-f]{32};/, 'replaced when malformed');
  const missing = await browser(api).send('nope');
  assert.equal(missing.status, 404);
  assert.equal(missing.cookies.length, 1, 'set on any response');
  const local = await browser(api, { origin: 'http://localhost:8888', context: { deploy: { context: 'dev' } } }).send('config');
  assert.match(local.cookies[0], /^learn-ibmi-ai-device=[0-9a-f]{32}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax$/);
});

test('Unit 1 starts with no proof; Unit 2 is locked until Unit 1 is passed', async () => {
  const { api, clock } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  const start = await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } });
  assert.equal(start.status, 200);
  assert.deepEqual(Object.keys(start.data).sort(), ['attempt', 'expiresAt', 'passMark', 'questions', 'total', 'unitId']);
  assert.equal(start.data.unitId, 'new-ai-paradigm');
  assert.equal(start.data.total, 5);
  assert.equal(start.data.passMark, passMark(5));
  assert.equal(start.data.expiresAt, new Date(clock.t + 45 * 60 * 1000).toISOString());
  start.data.questions.forEach((question, index) => {
    const slot = CATALOG.units[0].slots[index];
    assert.deepEqual(Object.keys(question).sort(), ['order', 'questionId', 'slotId']);
    assert.equal(question.slotId, slot.id);
    assert.ok(slot.variants.includes(question.questionId));
    assert.deepEqual([...question.order].sort((a, b) => a - b), [0, 1, 2, 3]);
  });
  const attempt = tokenPayload(start.data.attempt);
  assert.equal(attempt.typ, 'attempt');
  assert.equal(attempt.exp - attempt.iat, 45 * 60);
  assert.deepEqual(attempt.q, start.data.questions.map((question) => [question.questionId, question.slotId, question.order]));
  assert.ok(!JSON.stringify(start.data).includes('Fixture explanation'));
  const locked = await client.send('quiz/start', { body: { unitId: 'generative-ai' } });
  assert.equal(locked.status, 403);
  assert.equal(locked.data.error, 'locked');
  assert.equal(locked.data.requires, 'new-ai-paradigm');
  assert.match(locked.data.message, /Unit 1/);
  assert.equal((await client.send('quiz/start', { body: { unitId: 'agentic-ai' } })).status, 404, 'unknown unit');
  assert.equal((await client.send('quiz/start', { body: { unitId: 7 } })).status, 400, 'wrong type');
  assert.equal((await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm', receipt: 12 } })).status, 400, 'wrong receipt type');
  const off = makeApi({ env: { ASSESSMENT_SIGNING_SECRET: SECRET } });
  const unavailable = await browser(off.api).send('quiz/start', { body: { unitId: 'new-ai-paradigm' } });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.data.error, 'grading_unavailable');
});

test('a failed attempt returns only the score and sections to re-read, sets no pass cookie, and can be retried', async () => {
  const { api } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  await client.send('config');
  const section = (n) => `new-ai-paradigm-part-${n}`;
  const plans = [
    [[0, 3], 3, [section(1)]],
    [[4, 2], 3, [section(3), section(2)]],
    [[0, 1, 2, 3, 4], 0, [section(1), section(2), section(3)]],
  ];
  const attempts = new Set();
  for (const [wrong, correct, reviewSections] of plans) {
    const start = await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } });
    assert.equal(start.status, 200, 'a retry is always allowed');
    attempts.add(start.data.attempt);
    const result = await client.send('quiz/submit', { body: { attempt: start.data.attempt, answers: wrongAt(start.data, wrong) } });
    assert.equal(result.status, 200);
    assert.deepEqual(Object.keys(result.data).sort(), ['correct', 'passMark', 'passed', 'reviewSections', 'total']);
    assert.deepEqual(result.data, { passed: false, correct, total: 5, passMark: 4, reviewSections }, 'unique section ids in slot order');
    assert.deepEqual(result.cookies, [], 'no pass cookie and nothing else on a fail');
    assert.ok(!JSON.stringify(result.data).includes('-q'), 'no question ids, so no per-question marks');
  }
  assert.equal(attempts.size, 3, 'every retry draws a new attempt');
  assert.deepEqual((await client.send('progress')).data, { passes: {} });
  await passUnit(client, 'new-ai-paradigm');
});

test('a pass returns the review, a receipt and the pass cookie; progress reads the cookie back', async () => {
  const { api, clock } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  const start = await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } });
  const answers = wrongAt(start.data, [2]);
  const result = await client.send('quiz/submit', { body: { attempt: start.data.attempt, answers } });
  assert.equal(result.status, 200);
  const data = result.data;
  assert.deepEqual(Object.keys(data).sort(), ['correct', 'passMark', 'passed', 'passedAt', 'receipt', 'review', 'total']);
  assert.equal(data.passed, true);
  assert.equal(data.correct, 4);
  assert.equal(data.total, 5);
  assert.equal(data.passMark, 4);
  assert.equal(data.passedAt, new Date(clock.t).toISOString());
  assert.deepEqual(data.review.map((item) => item.questionId), start.data.questions.map((question) => question.questionId), 'review in the order presented');
  data.review.forEach((item, index) => {
    assert.deepEqual(Object.keys(item).sort(), ['chosen', 'correct', 'explanation', 'questionId']);
    assert.equal(item.chosen, answers[index].choice);
    assert.equal(item.correct, ANSWERS[item.questionId].correct);
    assert.equal(item.explanation, ANSWERS[item.questionId].explanation);
  });
  const receipt = tokenPayload(data.receipt);
  assert.deepEqual(Object.keys(receipt).sort(), ['at', 'aud', 'c', 'ctx', 'dev', 'exp', 'iat', 'n', 't', 'typ', 'unit']);
  assert.equal(receipt.typ, 'receipt');
  assert.equal(receipt.unit, 'new-ai-paradigm');
  assert.equal(receipt.aud, ORIGIN);
  assert.equal(receipt.ctx, 'production');
  assert.equal(receipt.exp - receipt.iat, 7 * 24 * 60 * 60);
  assert.match(receipt.n, /^[0-9a-f]{32}$/);
  assert.match(receipt.dev, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(data.receipt.split('.')[1], signingKeyId(SECRET));
  const cookie = result.cookies.find((line) => line.startsWith(`${PASSES}=`));
  assert.match(cookie, /^__Host-learn-ibmi-ai-passes=v1\.[0-9a-f]{8}\.[^;]+; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/);
  const passes = tokenPayload(client.jar.get(PASSES));
  assert.equal(passes.typ, 'passes');
  assert.deepEqual(passes.passes['new-ai-paradigm'], { c: 4, t: 5, at: data.passedAt, n: receipt.n });
  assert.deepEqual((await client.send('progress')).data, { passes: { 'new-ai-paradigm': { correct: 4, total: 5, passedAt: data.passedAt } } });
  clock.advance(60_000);
  const better = await passUnit(client, 'new-ai-paradigm');
  clock.advance(60_000);
  await passUnit(client, 'new-ai-paradigm', { answers: (next) => wrongAt(next, [0]) });
  assert.deepEqual((await client.send('progress')).data.passes['new-ai-paradigm'], { correct: 5, total: 5, passedAt: better.passedAt }, 'a lower later pass keeps the better one');
});

test('Unit 2 then starts with the pass cookie, a receipt from this device, or a claimed badge', async () => {
  const { api, db } = makeApi();
  const client = browser(api);
  const pass = await passUnit(client, 'new-ai-paradigm');
  assert.equal((await client.send('quiz/start', { body: { unitId: 'generative-ai' } })).status, 200, 'pass cookie');
  const sameDevice = browser(api);
  sameDevice.jar.set(DEVICE, client.jar.get(DEVICE));
  assert.equal((await sameDevice.send('quiz/start', { body: { unitId: 'generative-ai' } })).status, 403, 'cookie cleared and no receipt');
  assert.equal((await sameDevice.send('quiz/start', { body: { unitId: 'generative-ai', receipt: pass.receipt } })).status, 200, 'receipt on the same device');
  assert.equal((await sameDevice.send('quiz/start', { body: { unitId: 'prompting', receipt: pass.receipt } })).status, 403, 'a Unit 1 receipt opens only Unit 2');
  const otherDevice = browser(api);
  assert.equal((await otherDevice.send('quiz/start', { body: { unitId: 'generative-ai', receipt: pass.receipt } })).status, 403, 'receipts are bound to their device');
  db.users.set('token-a', linkedInUser(USER_A, { name: 'Ada Lovelace' }));
  db.rows.push(aiRow({ course_id: 'new-ai-paradigm' }));
  const signedIn = browser(api);
  assert.equal((await signedIn.send('quiz/start', { body: { unitId: 'generative-ai' }, token: 'token-a' })).status, 200, 'a claimed Unit 1 badge');
  assert.equal((await signedIn.send('quiz/start', { body: { unitId: 'generative-ai' }, token: 'token-unknown' })).status, 403, 'an invalid token is simply no proof');
  assert.equal((await signedIn.send('quiz/start', { body: { unitId: 'prompting' }, token: 'token-a' })).status, 403, 'only the previous unit counts');
  const badgeCheck = db.calls.find((call) => call.path === '/rest/v1/badges');
  assert.equal(badgeCheck.params.get('recipient_user_id'), `eq.${USER_A}`);
  assert.equal(badgeCheck.params.get('track_id'), 'eq.ai-for-ibm-i');
  assert.equal(badgeCheck.params.get('course_id'), 'eq.new-ai-paradigm');
});

test('attempt tokens are refused when tampered, expired, or from another device, origin or deploy', async () => {
  const { api, clock } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  const start = (await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } })).data;
  const answers = correctAnswers(start);
  const submit = (who, attempt, list = answers) => who.send('quiz/submit', { body: { attempt, answers: list } });
  const [version, kid, payload, signature] = start.attempt.split('.');
  const longer = Buffer.from(JSON.stringify({ ...tokenPayload(start.attempt), exp: tokenPayload(start.attempt).exp + 3600 })).toString('base64url');
  const forgeries = [
    `${version}.${kid}.${longer}.${signature}`,
    `${version}.${kid}.${payload}.${signature.slice(0, -2)}${signature.endsWith('AA') ? 'BB' : 'AA'}`,
    `${version}.00000000.${payload}.${signature}`,
    `v2.${kid}.${payload}.${signature}`,
    `${payload}.${signature}`,
  ];
  for (const forged of forgeries) {
    const response = await submit(client, forged);
    assert.equal(response.status, 400, forged.slice(0, 24));
    assert.equal(response.data.error, 'bad_request');
  }
  assert.equal((await submit(browser(api), start.attempt)).status, 400, 'another device');
  const preview = browser(api, { origin: 'https://deploy-preview-7--learn-as400.netlify.app' });
  preview.jar.set(DEVICE, client.jar.get(DEVICE));
  assert.equal((await submit(preview, start.attempt)).status, 400, 'another origin');
  const branch = browser(api, { context: { deploy: { context: 'deploy-preview' } } });
  branch.jar.set(DEVICE, client.jar.get(DEVICE));
  assert.equal((await submit(branch, start.attempt)).status, 400, 'another deploy context');
  const receipt = (await passUnit(browser(api), 'new-ai-paradigm')).receipt;
  assert.equal((await submit(client, receipt)).status, 400, 'a receipt is not an attempt');
  assert.equal((await submit(client, start.attempt, [...answers.slice(0, 4), answers[0]])).status, 400, 'a duplicate answer');
  assert.equal((await submit(client, start.attempt, answers.slice(0, 4))).status, 400, 'a missing answer');
  assert.equal((await submit(client, start.attempt, answers.map((item, index) => (index ? item : { ...item, choice: 4 })))).status, 400, 'choice out of range');
  assert.equal((await submit(client, start.attempt, answers.map((item, index) => (index ? item : { ...item, choice: '1' })))).status, 400, 'choice not an integer');
  assert.equal((await submit(client, start.attempt, answers.map((item, index) => (index ? item : { ...item, questionId: 'mcp-q1a' })))).status, 400, 'a question not in the attempt');
  clock.advance(45 * 60 * 1000 + 1000);
  const expired = await submit(client, start.attempt);
  assert.equal(expired.status, 410);
  assert.equal(expired.data.error, 'attempt_expired');
});

test('signing-secret rotation: tokens signed with the previous secret still verify; retired ones do not', async () => {
  const clock = makeClock();
  const db = fakeSupabase();
  const before = makeApi({ env: BASE_ENV, db, clock });
  const client = browser(before.api);
  const pass = await passUnit(client, 'new-ai-paradigm');
  const start = (await client.send('quiz/start', { body: { unitId: 'generative-ai' } })).data;
  const original = new Map(client.jar);
  const rotated = makeApi({ env: { ...BASE_ENV, ASSESSMENT_SIGNING_SECRET: NEW_SECRET, ASSESSMENT_SIGNING_SECRET_PREVIOUS: SECRET }, db, clock });
  const after = browser(rotated.api);
  for (const [name, value] of original) after.jar.set(name, value);
  assert.deepEqual(Object.keys((await after.send('progress')).data.passes), ['new-ai-paradigm'], 'the old pass cookie still reads');
  const fresh = await after.send('quiz/start', { body: { unitId: 'generative-ai' } });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.data.attempt.split('.')[1], signingKeyId(NEW_SECRET), 'new tokens are signed with the new secret');
  const submitted = await after.send('quiz/submit', { body: { attempt: start.attempt, answers: correctAnswers(start) } });
  assert.equal(submitted.status, 200, 'an attempt started before the rotation can still be submitted');
  assert.equal(after.jar.get(PASSES).split('.')[1], signingKeyId(NEW_SECRET));
  assert.deepEqual(Object.keys((await after.send('progress')).data.passes).sort(), ['generative-ai', 'new-ai-paradigm'], 'passes merge into the re-signed cookie');
  const retired = makeApi({ env: { ...BASE_ENV, ASSESSMENT_SIGNING_SECRET: NEW_SECRET }, db, clock });
  const late = browser(retired.api);
  for (const [name, value] of original) late.jar.set(name, value);
  assert.deepEqual((await late.send('progress')).data, { passes: {} });
  assert.equal((await late.send('quiz/start', { body: { unitId: 'generative-ai', receipt: pass.receipt } })).status, 403);
  const noSecret = makeApi({ env: { AI_ANSWERS_KEY: KEY } });
  const progress = await browser(noSecret.api).send('progress');
  assert.equal(progress.status, 503);
  assert.equal(progress.data.error, 'grading_unavailable');
});

test('POST guard: cross-origin 403, non-JSON 415, oversize 413, malformed 400; unknown route 404; wrong method 405', async () => {
  const { api } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  const body = { unitId: 'new-ai-paradigm' };
  const cross = await client.send('quiz/start', { body, originHeader: 'https://evil.example' });
  assert.equal(cross.status, 403);
  assert.equal(cross.data.error, 'cross_origin');
  assert.equal((await client.send('quiz/start', { body, originHeader: 'null' })).status, 403);
  assert.equal((await client.send('quiz/start', { body, originHeader: null })).status, 403, 'no Origin and no Sec-Fetch-Site');
  assert.equal((await client.send('quiz/start', { body, originHeader: null, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await client.send('quiz/start', { body, originHeader: null, headers: { 'sec-fetch-site': 'same-origin' } })).status, 200);
  assert.equal((await client.send('claim', { body, originHeader: 'https://evil.example', token: 'any' })).status, 403, 'bearer routes are guarded too');
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
    const response = await client.send('quiz/start', { raw: JSON.stringify(body), headers: { 'content-type': type } });
    assert.equal(response.status, 415, type);
    assert.equal(response.data.error, 'json_required');
  }
  assert.equal((await client.send('quiz/start', { raw: JSON.stringify(body), headers: { 'content-type': 'application/json; charset=utf-8' } })).status, 200);
  const big = await client.send('quiz/start', { raw: JSON.stringify({ ...body, pad: 'x'.repeat(5000) }) });
  assert.equal(big.status, 413, 'actual length');
  assert.equal(big.data.error, 'too_large');
  assert.equal((await client.send('quiz/start', { raw: JSON.stringify(body), headers: { 'content-length': '5000' } })).status, 413, 'declared length');
  for (const raw of ['{', '[]', '"text"', 'null', '{"unitId": 5}', '']) {
    const response = await client.send('quiz/start', { raw });
    assert.equal(response.status, 400, raw);
    assert.equal(response.data.error, 'bad_request');
  }
  assert.equal((await client.send('quiz/submit', { body: { attempt: 5, answers: [] } })).status, 400);
  assert.equal((await client.send('quiz/submit', { body: { attempt: 'x', answers: 'all of them' } })).status, 400);
  const unknown = await client.send('quiz/peek');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.data.error, 'not_found');
  assert.equal((await client.send('constructor')).status, 404);
  const wrongMethod = await client.send('quiz/start');
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.data.error, 'method_not_allowed');
  assert.equal(wrongMethod.headers.get('allow'), 'POST');
  const postConfig = await client.send('config', { method: 'POST', body: {} });
  assert.equal(postConfig.status, 405);
  assert.equal(postConfig.headers.get('allow'), 'GET, HEAD');
  for (const response of [cross, big, unknown, wrongMethod]) {
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex');
    assert.equal(typeof response.data.message, 'string');
  }
});

test('each device gets at most 20 quiz starts and 30 submits per 10 minutes', async () => {
  const { api, clock } = makeApi({ env: BASE_ENV });
  const client = browser(api);
  await client.send('config');
  for (let count = 0; count < 20; count += 1) assert.equal((await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } })).status, 200);
  const limited = await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } });
  assert.equal(limited.status, 429);
  assert.equal(limited.data.error, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  const neighbour = browser(api);
  await neighbour.send('config');
  assert.equal((await neighbour.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } })).status, 200, 'another device is not affected');
  clock.advance(10 * 60 * 1000 + 1);
  assert.equal((await client.send('quiz/start', { body: { unitId: 'new-ai-paradigm' } })).status, 200, 'the window slides');
  for (let count = 0; count < 30; count += 1) assert.equal((await client.send('quiz/submit', { body: { attempt: 'x', answers: [] } })).status, 400);
  assert.equal((await client.send('quiz/submit', { body: { attempt: 'x', answers: [] } })).status, 429);
});

test('claim needs a bearer token, a LinkedIn identity and a pass on this device, and takes the LinkedIn name as plain text', async () => {
  const { api, db } = makeApi();
  const client = browser(api);
  const pass = await passUnit(client, 'new-ai-paradigm');
  const claim = (token, body = { unitId: 'new-ai-paradigm' }, who = client) => who.send('claim', { body, token });
  const anonymous = await claim(undefined);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.data.error, 'sign_in_required');
  assert.equal((await claim('token-unknown')).data.error, 'sign_in_required');
  db.users.set('token-email', { ...linkedInUser(USER_B, { name: 'Email Person' }), identities: [{ provider: 'email', identity_data: { email: 'b@example.com', name: 'Email Person' } }] });
  const email = await claim('token-email');
  assert.equal(email.status, 401);
  assert.equal(email.data.error, 'not_linkedin');
  const hostile = '  Zoe\u0308 <script>alert(1)</script>\u0000 O\u2019Brien & "Co"\u202E\n\tSmith  ';
  db.users.set('token-a', linkedInUser(USER_A, { name: hostile, given_name: 'Zoe', family_name: 'Smith' }));
  const locked = await claim('token-a', { unitId: 'new-ai-paradigm' }, browser(api));
  assert.equal(locked.status, 403, 'no pass on a new device');
  assert.equal(locked.data.error, 'locked');
  assert.equal((await claim('token-a', { unitId: 'generative-ai' })).status, 403, 'a unit not passed here');
  assert.equal((await claim('token-a', { unitId: 'ai-for-ibm-i-developer' })).status, 404, 'the capstone is never claimed directly');
  const claimed = await claim('token-a');
  assert.equal(claimed.status, 200);
  const name = 'Zo\u00eb <script>alert(1)</script> O\u2019Brien & "Co" Smith';
  const { badge } = claimed.data;
  assert.deepEqual(badge, {
    publicId: badge.publicId,
    courseId: 'new-ai-paradigm',
    trackId: 'ai-for-ibm-i',
    issuedAt: badge.issuedAt,
    recipientName: name,
    correctCount: 5,
    questionCount: 5,
    verifyUrl: `${ORIGIN}/badge/${badge.publicId}`,
  });
  assert.equal(claimed.data.alreadyClaimed, false);
  assert.equal(claimed.data.capstone, undefined);
  const row = db.rows.find((item) => item.public_id === badge.publicId);
  assert.equal(row.recipient_name, name, 'stored as plain text: NFC, controls and bidi marks removed, HTML characters kept');
  assert.equal(row.recipient_email, null);
  assert.equal(row.recipient_user_id, USER_A);
  assert.equal(row.score, 100);
  assert.equal(row.claim_nonce, tokenPayload(pass.receipt).n, 'the pass nonce becomes the claim nonce');
  const userCall = db.calls.findLast((call) => call.path === '/auth/v1/user');
  assert.equal(userCall.headers.get('apikey'), PUBLISHABLE);
  assert.equal(userCall.headers.get('authorization'), 'Bearer token-a');
  for (const call of db.calls.filter((item) => item.path.startsWith('/rest/'))) {
    assert.equal(call.headers.get('apikey'), SECRET_KEY);
    assert.equal(call.headers.has('authorization'), false, 'the user token is never forwarded to service calls');
    assert.ok(call.params.get('select') && !call.params.get('select').includes('recipient_email'), 'explicit columns, never the email');
  }
});

test('the badge name comes from given and family name when needed, is capped at 120 characters, and must exist', async () => {
  const { api, db } = makeApi();
  const cases = [
    ['token-given', { given_name: 'Grace', family_name: 'Hopper' }, 200, 'Grace Hopper'],
    ['token-long', { name: `${'Long '.repeat(30)}Name` }, 200, `${'Long '.repeat(24)}`.trim()],
    ['token-empty', { name: ' \u0000\u202E ', given_name: '', family_name: '' }, 400, ''],
  ];
  for (const [index, [token, identityData, status, expected]] of cases.entries()) {
    db.users.set(token, linkedInUser(index ? USER_B : USER_A, identityData));
    const client = browser(api);
    await passUnit(client, 'new-ai-paradigm');
    const response = await client.send('claim', { body: { unitId: 'new-ai-paradigm' }, token });
    assert.equal(response.status, status, token);
    if (status === 200) {
      assert.equal(response.data.badge.recipientName, expected);
      assert.ok(Array.from(response.data.badge.recipientName).length <= 120);
      db.rows.length = 0;
    }
  }
});

test('claiming again returns the same badge; another account cannot reuse the pass and never sees its id', async () => {
  const { api, db } = makeApi();
  const client = browser(api);
  const pass = await passUnit(client, 'new-ai-paradigm');
  db.users.set('token-a', linkedInUser(USER_A, { name: 'Ada Lovelace' }));
  db.users.set('token-b', linkedInUser(USER_B, { name: 'Bea Other' }));
  const first = await client.send('claim', { body: { unitId: 'new-ai-paradigm', receipt: pass.receipt }, token: 'token-a' });
  assert.equal(first.status, 200);
  const again = await client.send('claim', { body: { unitId: 'new-ai-paradigm', receipt: pass.receipt }, token: 'token-a' });
  assert.equal(again.status, 200);
  assert.equal(again.data.alreadyClaimed, true);
  assert.equal(again.data.badge.publicId, first.data.badge.publicId);
  assert.equal(db.rows.length, 1);
  for (const body of [{ unitId: 'new-ai-paradigm' }, { unitId: 'new-ai-paradigm', receipt: pass.receipt }]) {
    const other = await client.send('claim', { body, token: 'token-b' });
    assert.equal(other.status, 409);
    assert.equal(other.data.error, 'claimed_by_other');
    assert.ok(!JSON.stringify(other.data).includes(first.data.badge.publicId), "the other account's badge id is never returned");
  }
  assert.equal(db.rows.length, 1);
  const second = await passUnit(client, 'new-ai-paradigm');
  const own = await client.send('claim', { body: { unitId: 'new-ai-paradigm', receipt: second.receipt }, token: 'token-b' });
  assert.equal(own.status, 200, 'a fresh pass can be claimed on the second account');
  assert.notEqual(own.data.badge.publicId, first.data.badge.publicId);
  assert.equal(own.data.badge.recipientName, 'Bea Other');
  db.hideNextSelects(1);
  const raced = await client.send('claim', { body: { unitId: 'new-ai-paradigm', receipt: pass.receipt }, token: 'token-a' });
  assert.equal(raced.status, 200, 'a unique violation on the caller’s own row returns that row');
  assert.equal(raced.data.badge.publicId, first.data.badge.publicId);
  assert.equal(raced.data.alreadyClaimed, true);
});

test('the capstone is issued once, when the account holds all six unit badges', async () => {
  const { api, db } = makeApi();
  const client = browser(api);
  db.users.set('token-a', linkedInUser(USER_A, { name: 'Ada Lovelace' }));
  let result;
  for (const [index, unit] of UNITS.entries()) {
    const pass = await passUnit(client, unit.id);
    result = await client.send('claim', { body: { unitId: unit.id, receipt: pass.receipt }, token: 'token-a' });
    assert.equal(result.status, 200, unit.id);
    assert.equal(result.data.badge.courseId, unit.id);
    if (index < UNITS.length - 1) assert.equal(result.data.capstone, undefined, `no capstone after ${unit.id}`);
  }
  const { capstone } = result.data;
  assert.equal(capstone.courseId, 'ai-for-ibm-i-developer');
  assert.equal(capstone.trackId, 'ai-for-ibm-i');
  assert.equal(capstone.correctCount, 6);
  assert.equal(capstone.questionCount, 6);
  assert.equal(capstone.recipientName, 'Ada Lovelace');
  assert.equal(capstone.verifyUrl, `${ORIGIN}/badge/${capstone.publicId}`);
  const row = db.rows.find((item) => item.course_id === 'ai-for-ibm-i-developer');
  assert.equal(row.score, 100);
  assert.equal(row.claim_nonce, null);
  const again = await client.send('claim', { body: { unitId: 'mcp' }, token: 'token-a' });
  assert.equal(again.data.alreadyClaimed, true);
  assert.equal(again.data.capstone, undefined, 'not issued twice');
  assert.equal(db.rows.filter((item) => item.course_id === 'ai-for-ibm-i-developer').length, 1);
  const mine = await client.send('my-badges', { token: 'token-a' });
  assert.deepEqual(mine.data.badges.map((item) => item.courseId), [...UNITS.map((unit) => unit.id), 'ai-for-ibm-i-developer']);
});

test("my-badges lists only this account's AI track badges", async () => {
  const { api, db } = makeApi();
  db.users.set('token-a', linkedInUser(USER_A, { name: 'Ada Lovelace' }));
  db.rows.push(
    aiRow({ public_id: 'fxmine0000000002', course_id: 'generative-ai', issued_at: '2026-12-21T10:00:00.000Z', correct_count: 9, question_count: 10, score: 90 }),
    aiRow({ public_id: 'fxmine0000000001', course_id: 'new-ai-paradigm', issued_at: '2026-12-20T10:00:00.000Z' }),
    aiRow({ public_id: 'fxtheirs00000001', recipient_user_id: USER_B, recipient_name: 'Bea Other' }),
    { public_id: 'a'.repeat(32), recipient_email: 'learner@example.com', course_id: 'rpgle-foundations', score: 90, claim_nonce: 'c'.repeat(32), issued_at: '2026-09-23T10:00:00.000Z' },
  );
  const client = browser(api);
  const mine = await client.send('my-badges', { token: 'token-a' });
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.data.badges, [
    { publicId: 'fxmine0000000001', courseId: 'new-ai-paradigm', trackId: 'ai-for-ibm-i', issuedAt: '2026-12-20T10:00:00.000Z', recipientName: 'Ada Lovelace', correctCount: 5, questionCount: 5, verifyUrl: `${ORIGIN}/badge/fxmine0000000001` },
    { publicId: 'fxmine0000000002', courseId: 'generative-ai', trackId: 'ai-for-ibm-i', issuedAt: '2026-12-21T10:00:00.000Z', recipientName: 'Ada Lovelace', correctCount: 9, questionCount: 10, verifyUrl: `${ORIGIN}/badge/fxmine0000000002` },
  ]);
  assert.equal((await client.send('my-badges')).status, 401);
  assert.equal((await client.send('my-badges', { token: 'token-unknown' })).status, 401);
  const off = makeApi({ env: BASE_ENV });
  const unavailable = await browser(off.api).send('my-badges', { token: 'token-a' });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.data.error, 'claiming_unavailable');
});

test('deleting the account needs a sign-in within 15 minutes, then removes the badges and then the user', async () => {
  const { api, db, clock } = makeApi();
  db.users.set('token-stale', linkedInUser(USER_A, { name: 'Ada' }, { last_sign_in_at: new Date(clock.t - 16 * 60 * 1000).toISOString() }));
  db.users.set('token-fresh', linkedInUser(USER_A, { name: 'Ada' }, { last_sign_in_at: new Date(clock.t - 60 * 1000).toISOString() }));
  db.rows.push(aiRow({ public_id: 'fxmine0000000001' }), aiRow({ public_id: 'fxtheirs00000001', recipient_user_id: USER_B }));
  const client = browser(api);
  const stale = await client.send('account/delete', { body: { confirm: 'DELETE' }, token: 'token-stale' });
  assert.equal(stale.status, 401);
  assert.equal(stale.data.error, 'stale_sign_in');
  assert.equal((await client.send('account/delete', { body: { confirm: 'yes' }, token: 'token-fresh' })).status, 400);
  assert.equal((await client.send('account/delete', { body: { confirm: 'DELETE' } })).status, 401);
  assert.equal(db.calls.filter((call) => call.method === 'DELETE').length, 0, 'nothing deleted yet');
  const deleted = await client.send('account/delete', { body: { confirm: 'DELETE' }, token: 'token-fresh' });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.data, { deleted: true });
  const deletes = db.calls.filter((call) => call.method === 'DELETE');
  assert.deepEqual(deletes.map((call) => call.path), ['/rest/v1/badges', `/auth/v1/admin/users/${USER_A}`], 'badges first, then the user');
  assert.equal(deletes[0].params.get('recipient_user_id'), `eq.${USER_A}`);
  for (const call of deletes) {
    assert.equal(call.headers.get('apikey'), SECRET_KEY);
    assert.equal(call.headers.has('authorization'), false);
  }
  assert.deepEqual(db.rows.map((row) => row.public_id), ['fxtheirs00000001']);
});

test('a Supabase outage is a 503, never a lock, a sign-in error or a lost pass', async () => {
  for (const mode of ['down', 'timeout', 'error']) {
    const { api, db, logs } = makeApi();
    const client = browser(api);
    const pass = await passUnit(client, 'new-ai-paradigm');
    db.users.set('token-a', linkedInUser(USER_A, { name: 'Ada Lovelace' }));
    db.setMode(mode);
    const claim = await client.send('claim', { body: { unitId: 'new-ai-paradigm', receipt: pass.receipt }, token: 'token-a' });
    assert.equal(claim.status, 503, mode);
    assert.equal(claim.data.error, 'storage_unavailable');
    assert.equal((await client.send('my-badges', { token: 'token-a' })).status, 503);
    assert.equal((await client.send('account/delete', { body: { confirm: 'DELETE' }, token: 'token-a' })).status, 503);
    assert.equal((await browser(api).send('quiz/start', { body: { unitId: 'generative-ai' }, token: 'token-a' })).status, 503, 'the badge check cannot run');
    assert.equal((await client.send('quiz/start', { body: { unitId: 'generative-ai' }, token: 'token-a' })).status, 200, 'a pass on this device needs no database');
    assert.ok(logs.length > 0);
    for (const line of logs) for (const secret of ['token-a', 'Ada', SECRET_KEY, PUBLISHABLE, 'learner@example.com']) assert.ok(!line.includes(secret), `log line leaks ${secret}`);
  }
  const unconfigured = makeApi({ env: BASE_ENV });
  const claim = await browser(unconfigured.api).send('claim', { body: { unitId: 'new-ai-paradigm' }, token: 'token-a' });
  assert.equal(claim.status, 503);
  assert.equal(claim.data.error, 'claiming_unavailable');
});

function badgePageWith(rows, { env = FULL_ENV, mode } = {}) {
  const db = fakeSupabase();
  db.rows.push(...rows);
  if (mode) db.setMode(mode);
  const logs = [];
  const page = createBadgePage({ env, fetch: db.fetch, catalog: CATALOG, log: (line) => logs.push(line) });
  return { page, db, logs };
}
const visit = (page, id, { method = 'GET' } = {}) => page(new Request(`${ORIGIN}/badge/${id}`, { method }), { params: { id } });
const CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

test('the badge page escapes a hostile name everywhere and sends its own strict headers', async () => {
  const hostile = '<img src=x onerror=alert(1)> "Eve" & \'Co\' </title><script>alert(2)</script>';
  const { page } = badgePageWith([aiRow({ public_id: 'fxhostile0000001', recipient_name: hostile, correct_count: 4, question_count: 5, score: 80, issued_at: '2026-12-26T10:00:00.000Z' })]);
  const response = await visit(page, 'fxhostile0000001');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(!/<script/i.test(html), 'no script element at all');
  assert.ok(!html.includes('<img'), 'no injected element');
  assert.ok(!html.includes('"Eve"'), 'quotes are escaped');
  const escaped = '&lt;img src=x onerror=alert(1)&gt; &quot;Eve&quot; &amp; &#39;Co&#39; &lt;/title&gt;&lt;script&gt;alert(2)&lt;/script&gt;';
  assert.ok(html.includes(`Awarded to <strong>${escaped}</strong>`));
  assert.ok(html.includes(`<meta property="og:title" content="Basic IBM i AI Knowledge badge awarded to ${escaped}">`), 'escaped inside attributes too');
  assert.ok(html.includes(`<title>Basic IBM i AI Knowledge badge awarded to ${escaped} · learn-ibmi</title>`));
  for (const text of [
    '<meta name="robots" content="noindex">',
    'Verified badge',
    '<h1>Basic IBM i AI Knowledge</h1>',
    'AI for IBM i Developer / Engineer',
    'Issued by learn-ibmi on 26 December 2026',
    'Passed the unit quiz, 4 of 5',
    '<code>fxhostile0000001</code>',
    'href="/ai-for-ibm-i/new-ai-paradigm/"',
    'href="/ai-for-ibm-i/"',
    'Name comes from the learner&#39;s LinkedIn account when they claimed. A learning milestone, not a certification.',
    `<meta property="og:image" content="${ORIGIN}/og/ai-for-ibm-i/new-ai-paradigm.png">`,
    `<meta property="og:url" content="${ORIGIN}/badge/fxhostile0000001">`,
    '<svg',
  ]) {
    assert.ok(html.includes(text), text);
  }
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'x-robots-tag': 'noindex',
    'cache-control': 'public, max-age=300',
    'content-security-policy': CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  };
  for (const [name, value] of Object.entries(headers)) assert.equal(response.headers.get(name), value, name);
  const head = await visit(page, 'fxhostile0000001', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const post = await visit(page, 'fxhostile0000001', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});

test('the badge page shows the capstone and older academy badges', async () => {
  const { page } = badgePageWith([
    aiRow({ public_id: 'fxcapstone000001', course_id: 'ai-for-ibm-i-developer', correct_count: 6, question_count: 6 }),
    { public_id: 'b'.repeat(32), recipient_email: 'learner@example.com', course_id: 'rpgle-foundations', score: 90, claim_nonce: 'c'.repeat(32), issued_at: '2026-09-23T10:00:00.000Z', track_id: null, recipient_name: null },
  ]);
  const capstone = await (await visit(page, 'fxcapstone000001')).text();
  assert.ok(capstone.includes('<h1>AI for IBM i Developer</h1>'));
  assert.ok(capstone.includes('Holds all six Part 1 badges'));
  assert.ok(!capstone.includes('Passed the unit quiz'));
  assert.ok(capstone.includes(`/og/ai-for-ibm-i/ai-for-ibm-i-developer.png`));
  const academy = await visit(page, 'b'.repeat(32));
  assert.equal(academy.status, 200);
  const html = await academy.text();
  assert.ok(html.includes('<h1>RPGLE foundations</h1>'));
  assert.ok(html.includes('<p class="sub">learn-ibmi academy</p>'));
  assert.ok(html.includes('<title>RPGLE foundations badge awarded to l***@example.com · learn-ibmi</title>'));
  assert.ok(!html.includes('badge badge'));
  assert.ok(html.includes('Awarded to <strong>l***@example.com</strong>'));
  assert.ok(html.includes('Passed the final assessment with a score of 90%'));
  assert.ok(html.includes('Issued by learn-ibmi on 23 September 2026'));
  assert.ok(!html.includes('learner@example.com'), 'never the full email');
  assert.ok(!html.includes('og:image'), 'no unit image for an academy badge');
});

test('the badge page: 404 without a lookup for malformed ids, 404 for a miss, 503 when Supabase is missing or failing', async () => {
  const { page, db } = badgePageWith([]);
  for (const id of ['abc', 'x'.repeat(65), 'bad id', '%3Cscript%3E', 'a.b.c.d.e.f', '']) {
    const response = await visit(page, id);
    assert.equal(response.status, 404, id);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex');
  }
  assert.equal(db.calls.length, 0, 'no database call for a malformed id');
  const miss = await visit(page, 'fxmissing0000001');
  assert.equal(miss.status, 404);
  assert.match(await miss.text(), /No badge with this ID/);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].params.get('public_id'), 'eq.fxmissing0000001');
  assert.equal(db.calls[0].headers.get('apikey'), SECRET_KEY);
  for (const mode of ['down', 'timeout', 'error']) {
    const failing = badgePageWith([aiRow({ public_id: 'fxreal0000000001' })], { mode });
    const response = await visit(failing.page, 'fxreal0000000001');
    assert.equal(response.status, 503, mode);
    assert.equal(response.headers.get('retry-after'), '120');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(await response.text(), /temporarily unavailable/i);
    assert.equal(failing.logs.length, 1);
  }
  const unconfigured = createBadgePage({ env: {}, fetch: () => assert.fail('no lookup without settings'), catalog: CATALOG });
  assert.equal((await visit(unconfigured, 'fxmissing0000001')).status, 503);
});

test('keep-alive makes one tiny read when Supabase is configured and logs only ok or failed', async () => {
  const db = fakeSupabase();
  const logs = [];
  const run = createKeepAlive({ env: { SUPABASE_URL, SUPABASE_SECRET_KEY: SECRET_KEY }, fetch: db.fetch, log: (line) => logs.push(line) });
  assert.equal((await run()).status, 204);
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].path, '/rest/v1/badges');
  assert.equal(db.calls[0].params.toString(), 'select=public_id&limit=1');
  db.setMode('error');
  await run();
  db.setMode('down');
  await run();
  assert.deepEqual(logs, ['ok', 'failed: 503', 'failed: network']);
  const idle = createKeepAlive({ env: {}, fetch: () => assert.fail('no call without settings'), log: (line) => logs.push(line) });
  await idle();
  assert.equal(logs.length, 3);
});

test('scripts/ai-answers.mjs seals, refreshes and opens fixture answers without printing the key', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'learn-ibmi-ai-answers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../scripts/ai-answers.mjs', import.meta.url));
  const manifestFile = join(dir, 'ai-track.json');
  const contentDir = join(dir, 'content');
  const answersDir = join(dir, 'answers');
  const out = join(dir, 'lib', 'ai-answers.enc.mjs');
  mkdirSync(contentDir);
  mkdirSync(answersDir);
  const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  writeJson(manifestFile, manifest);
  const unitAnswers = (unitId) => Object.fromEntries(Object.entries(ANSWERS).filter(([id]) => CATALOG.units.find((unit) => unit.id === unitId).slots.some((slot) => slot.variants.includes(id))));
  for (const unit of UNITS) {
    writeJson(join(contentDir, `${unit.id}.json`), CONTENT[unit.id]);
    writeJson(join(answersDir, `${unit.id}.json`), unitAnswers(unit.id));
  }
  const run = (command, { key = KEY, extra = [] } = {}) => {
    const result = spawnSync(process.execPath, [script, command, '--manifest', manifestFile, '--content-dir', contentDir, '--answers-dir', answersDir, '--out', out, '--dotenv', join(dir, 'missing.env'), ...extra], {
      encoding: 'utf8',
      env: { ...process.env, AI_ANSWERS_KEY: key },
    });
    assert.ok(!`${result.stdout}${result.stderr}`.includes(KEY), 'the key is never printed');
    assert.ok(!`${result.stdout}${result.stderr}`.includes('Fixture explanation'), 'explanations are never printed');
    return result;
  };
  const load = async () => import(`${pathToFileURL(out).href}?v=${Math.random()}`);

  const sealed = run('encrypt');
  assert.equal(sealed.status, 0, sealed.stderr);
  const text = readFileSync(out, 'utf8');
  assert.ok(text.startsWith('// Generated by scripts/ai-answers.mjs. Do not edit.\n'));
  assert.ok(!text.includes('Fixture explanation') && !text.includes('"correct"') && !text.includes('"options"'), 'no answers or option text in the module');
  const first = await load();
  assert.deepEqual(first.trackCatalog, CATALOG);
  assert.deepEqual(decryptAnswers(KEY, first.sealedAnswers), ANSWERS);
  assert.equal(first.sealedAnswers.kid, answersKeyId(KEY));
  assert.match(run('encrypt').stdout, /Unchanged/);
  assert.equal(readFileSync(out, 'utf8'), text, 'an unchanged key is not rewritten');

  writeJson(manifestFile, { ...manifest, units: manifest.units.map((unit, index) => (index ? unit : { ...unit, shortTitle: 'Renamed unit' })) });
  const refreshed = run('structure', { key: '' });
  assert.equal(refreshed.status, 0, refreshed.stderr);
  const second = await load();
  assert.equal(second.trackCatalog.units[0].shortTitle, 'Renamed unit');
  assert.deepEqual(second.sealedAnswers, first.sealedAnswers, 'structure keeps the sealed answers as they were');
  writeJson(manifestFile, manifest);
  assert.equal(run('structure', { key: '' }).status, 0);

  const unit1 = CONTENT['new-ai-paradigm'];
  const renamed = structuredClone(unit1);
  renamed.quiz.slots[0].variants[0].id = 'new-ai-paradigm-q1z';
  writeJson(join(contentDir, 'new-ai-paradigm.json'), renamed);
  const idsChanged = run('structure', { key: '' });
  assert.equal(idsChanged.status, 1);
  assert.match(idsChanged.stderr, /question ids changed \(added: new-ai-paradigm-q1z; removed: new-ai-paradigm-q1a\)/);
  const reordered = structuredClone(unit1);
  reordered.quiz.slots[1].variants[1].options = ['Bravo', 'Alpha', 'Charlie', 'Delta'];
  writeJson(join(contentDir, 'new-ai-paradigm.json'), reordered);
  const optionsChanged = run('structure', { key: '' });
  assert.equal(optionsChanged.status, 1);
  assert.match(optionsChanged.stderr, /Options changed for new-ai-paradigm-q2b/);
  writeJson(join(contentDir, 'new-ai-paradigm.json'), unit1);

  rmSync(join(answersDir, 'mcp.json'));
  writeJson(join(answersDir, 'tools.json'), { ...unitAnswers('tools'), 'tools-q1a': { correct: 'b', explanation: 'x' } });
  const opened = run('decrypt');
  assert.equal(opened.status, 1, 'a changed answer file is left alone');
  assert.match(opened.stderr, /tools\.json/);
  assert.deepEqual(JSON.parse(readFileSync(join(answersDir, 'mcp.json'), 'utf8')), unitAnswers('mcp'), 'a missing file is written back');
  assert.equal(run('decrypt', { extra: ['--force'] }).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(answersDir, 'tools.json'), 'utf8')), unitAnswers('tools'));
  assert.equal(run('decrypt', { key: randomBytes(32).toString('base64') }).status, 1, 'a wrong key cannot decrypt');

  const broken = { ...unitAnswers('prompting') };
  delete broken['prompting-q1a'];
  broken['prompting-q2a'] = { correct: 5, explanation: 'Fixture explanation that is fine.' };
  broken['prompting-q3a'] = { correct: 1, explanation: '   ' };
  broken['prompting-q99a'] = { correct: 1, explanation: 'Fixture explanation for nothing.' };
  broken['prompting-q4a'] = { correct: 1, explanation: 'Fixture explanation with a note.', note: 'not sealed' };
  broken['prompting-q4b'] = [1, 'Fixture explanation in an array.'];
  writeJson(join(answersDir, 'prompting.json'), broken);
  const refused = run('encrypt');
  assert.equal(refused.status, 1);
  const problems = ['prompting-q1a: has no answer', 'prompting-q2a: correct must be a whole number 0-3', 'prompting-q3a: explanation is empty', 'prompting-q99a: in', 'prompting-q4a: may only have', 'prompting-q4b: must be an object'];
  for (const problem of problems) {
    assert.ok(refused.stderr.includes(problem), problem);
  }
  writeFileSync(join(answersDir, 'prompting.json'), `{ "prompting-q1a": { "correct": 1, "explanation": "One." }, "prompting-q1a": { "correct": 2, "explanation": "Two." } }`);
  assert.match(run('encrypt').stderr, /prompting-q1a: answered more than once/);
  writeJson(join(answersDir, 'prompting.json'), { ...unitAnswers('prompting'), 'prompting-q1a': { correct: 0, explanation: 'Option B is right because it is the second option listed.' } });
  const warned = run('encrypt');
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stderr, /warning: prompting-q1a: the explanation seems to name an option/);
  const missingKey = run('encrypt', { key: '' });
  assert.equal(missingKey.status, 1);
  assert.match(missingKey.stderr, /AI_ANSWERS_KEY is not set/);
});

test('readAnswersKey prefers the environment, then reads an AI_ANSWERS_KEY= line from the given dotenv file', async (t) => {
  const { readAnswersKey } = await import('../scripts/ai-answers.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'learn-ibmi-ai-dotenv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'fixture.env');
  const fromFile = (text) => {
    writeFileSync(file, text);
    return readAnswersKey({ env: {}, envFile: file });
  };
  assert.equal(fromFile(`OTHER=1\nAI_ANSWERS_KEY=${KEY}\n`), KEY);
  assert.equal(fromFile(`# comment\r\nexport AI_ANSWERS_KEY = "${KEY}"\r\n`), KEY);
  assert.equal(fromFile(`AI_ANSWERS_KEY='${KEY}'`), KEY);
  assert.equal(fromFile('# AI_ANSWERS_KEY=commented-out\nNOT_AI_ANSWERS_KEY=other\n'), '');
  assert.equal(readAnswersKey({ env: { AI_ANSWERS_KEY: ` ${KEY} ` }, envFile: file }), KEY, 'the environment wins and is trimmed');
  assert.equal(readAnswersKey({ env: {}, envFile: join(dir, 'missing.env') }), '');
});

const generated = new URL('../netlify/lib/ai-answers.enc.mjs', import.meta.url);

test('the function entry points export their handlers and Netlify config', { skip: !existsSync(generated) && 'netlify/lib/ai-answers.enc.mjs is created by npm run answers:encrypt' }, async () => {
  const api = await import('../netlify/functions/ai-api.mjs');
  assert.deepEqual(api.config, { path: '/api/ai/*', rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] } });
  assert.equal(typeof api.default, 'function');
  assert.equal(typeof api.createAiApi, 'function');
  const page = await import('../netlify/functions/badge-page.mjs');
  assert.deepEqual(page.config, { path: ['/badge/:id', '/badge/:id/'], rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] } });
  assert.equal(typeof page.default, 'function');
  const { trackCatalog, sealedAnswers } = await import('../netlify/lib/ai-answers.enc.mjs');
  assert.equal(sealedAnswers.alg, 'A256GCM');
  assert.ok(!JSON.stringify(trackCatalog).includes('explanation'));
});

test('keep-alive is a daily scheduled function', async () => {
  const keepAlive = await import('../netlify/functions/keep-alive.mjs');
  assert.deepEqual(keepAlive.config, { schedule: '@daily' });
  assert.equal(typeof keepAlive.default, 'function');
});
