// AI track quiz UI: pure helpers and server-rendered markup of the quiz, claim,
// badge and account components (bundled with esbuild, rendered with react-dom/server).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(repo, 'content/ai-track.json'), 'utf8'));
const unit = JSON.parse(readFileSync(path.join(repo, 'tests/fixtures/ai-track/quiz-unit.json'), 'utf8'));
const meta = manifest.units.find((item) => item.id === unit.id);
const UNIT = unit.id;

class MemoryStorage {
  #items = new Map();
  get length() {
    return this.#items.size;
  }
  key(index) {
    return [...this.#items.keys()][index] ?? null;
  }
  getItem(key) {
    return this.#items.has(key) ? this.#items.get(key) : null;
  }
  setItem(key, value) {
    this.#items.set(key, String(value));
  }
  removeItem(key) {
    this.#items.delete(key);
  }
  clear() {
    this.#items.clear();
  }
}

const fakeWindow = {
  sessionStorage: new MemoryStorage(),
  localStorage: new MemoryStorage(),
  location: { origin: 'https://learn-as400.netlify.app', host: 'learn-as400.netlify.app', pathname: '/', search: '', hash: `#ai-for-ibm-i/${UNIT}` },
  history: { state: null, replaceState() {} },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {
    return true;
  },
};
globalThis.window = fakeWindow;

let q;
before(async () => {
  const { build } = await import(pathToFileURL(path.join(repo, 'node_modules/esbuild/lib/main.js')).href);
  const outdir = path.join(tmpdir(), 'learn-ai-quiz-bundles');
  mkdirSync(outdir, { recursive: true });
  const outfile = path.join(outdir, `entry-${process.pid}.mjs`);
  const entry = [
    "export * from './app/ai-track/slide-quiz';",
    "export * from './app/ai-track/badge';",
    "export * from './app/ai-track/claim';",
    "export * from './app/ai-track/account';",
    "export * as auth from './app/ai-track/auth';",
    "export { AiApiError } from './app/ai-track/api';",
    "export { renderToStaticMarkup } from 'react-dom/server';",
    "export { createElement } from 'react';",
  ].join('\n');
  await build({
    stdin: { contents: entry, resolveDir: repo, loader: 'tsx', sourcefile: 'ai-quiz-ui-entry.tsx' },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    jsx: 'automatic',
    tsconfig: path.join(repo, 'tsconfig.json'),
    nodePaths: [path.join(repo, 'node_modules')],
    loader: { '.css': 'empty' },
    external: ['@supabase/supabase-js'],
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'silent',
  });
  q = await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
});

const order = { 'new-ai-paradigm-q1a': [2, 0, 3, 1], 'new-ai-paradigm-q2b': [3, 0, 2, 1], 'new-ai-paradigm-q3a': [0, 1, 2, 3], 'new-ai-paradigm-q4b': [1, 3, 0, 2], 'new-ai-paradigm-q5a': [3, 2, 1, 0] };
const slotOf = (id) => id.replace(/-q(\d)[ab]$/, '-s$1');
function start(overrides = {}) {
  const questions = Object.entries(order).map(([questionId, list]) => ({ slotId: slotOf(questionId), questionId, order: list }));
  return { attempt: 'v1.test.attempt', unitId: UNIT, total: questions.length, passMark: 4, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), questions, ...overrides };
}
const ids = Object.keys(order);
const count = (html, needle) => html.split(needle).length - 1;
const render = (component, props) => q.renderToStaticMarkup(q.createElement(component, props));

test('the fixture is a valid unit for new-ai-paradigm', async () => {
  const { parseAiUnit } = await import(pathToFileURL(path.join(repo, 'lib/ai-track.mjs')).href);
  assert.doesNotThrow(() => parseAiUnit(unit, meta));
});

test('isQuizStartFor accepts a good start and rejects wrong units, ids, shuffles and totals', () => {
  assert.equal(q.isQuizStartFor(start(), unit), true);
  assert.equal(q.isQuizStartFor(start({ unitId: 'mcp' }), unit), false);
  assert.equal(q.isQuizStartFor(start({ total: 4 }), unit), false);
  assert.equal(q.isQuizStartFor(start({ attempt: '' }), unit), false);
  assert.equal(q.isQuizStartFor(start({ expiresAt: 'not a date' }), unit), false);
  const unknown = start();
  unknown.questions[0] = { ...unknown.questions[0], questionId: 'new-ai-paradigm-q9z' };
  assert.equal(q.isQuizStartFor(unknown, unit), false);
  const repeated = start();
  repeated.questions[1] = { ...repeated.questions[0] };
  assert.equal(q.isQuizStartFor(repeated, unit), false);
  for (const bad of [[0, 1, 2], [0, 1, 2, 2], [0, 1, 2, 4], [0, 1, 2, 1.5], ['0', 1, 2, 3]]) {
    const shuffled = start();
    shuffled.questions[0] = { ...shuffled.questions[0], order: bad };
    assert.equal(q.isQuizStartFor(shuffled, unit), false, `order ${JSON.stringify(bad)}`);
  }
});

test('parseQuizDraft restores a live draft and clamps the index to the first open question', () => {
  const raw = JSON.stringify({ start: start(), answers: { [ids[0]]: 2 }, index: 4 });
  const draft = q.parseQuizDraft(raw, unit);
  assert.ok(draft);
  assert.equal(draft.index, 1, 'cannot jump past the first unanswered question');
  assert.deepEqual(draft.answers, { [ids[0]]: 2 });
  const full = Object.fromEntries(ids.map((id) => [id, 1]));
  assert.equal(q.parseQuizDraft(JSON.stringify({ start: start(), answers: full, index: 9 }), unit).index, 4);
  assert.equal(q.parseQuizDraft(JSON.stringify({ start: start(), answers: full, index: -3 }), unit).index, 0);
});

test('parseQuizDraft drops expired, foreign, malformed and oversized drafts and bad answers', () => {
  const now = Date.now();
  assert.equal(q.parseQuizDraft(JSON.stringify({ start: start({ expiresAt: new Date(now + 30_000).toISOString() }), answers: {}, index: 0 }), unit, now), null, 'under a minute left');
  assert.equal(q.parseQuizDraft(JSON.stringify({ start: start({ unitId: 'tools' }), answers: {}, index: 0 }), unit), null);
  assert.equal(q.parseQuizDraft('{not json', unit), null);
  assert.equal(q.parseQuizDraft('', unit), null);
  assert.equal(q.parseQuizDraft(null, unit), null);
  assert.equal(q.parseQuizDraft('x'.repeat(64_001), unit), null);
  const draft = q.parseQuizDraft(JSON.stringify({ start: start(), answers: { [ids[0]]: 7, [ids[1]]: '2', [ids[2]]: 1.5, unknown: 1, [ids[3]]: 3 }, index: 0 }), unit);
  assert.deepEqual(draft.answers, { [ids[3]]: 3 });
});

test('reviewSectionLinks keeps known sections once, in the order given', () => {
  assert.deepEqual(q.reviewSectionLinks(unit, ['risks', 'nope', 'what-changed', 'risks']), [
    { id: 'risks', heading: 'Risks to name on day one' },
    { id: 'what-changed', heading: 'What changed' },
  ]);
  assert.deepEqual(q.reviewSectionLinks(unit, []), []);
});

test('isQuizResult checks the pass and fail shapes', () => {
  assert.equal(q.isQuizResult({ passed: false, correct: 2, total: 5, passMark: 4, reviewSections: ['risks'] }), true);
  assert.equal(q.isQuizResult({ passed: true, correct: 5, total: 5, passMark: 4, passedAt: 'x', receipt: 'r', review: [] }), true);
  assert.equal(q.isQuizResult({ passed: true, correct: 5, total: 5, passMark: 4 }), false);
  assert.equal(q.isQuizResult({ passed: 'yes', correct: 5, total: 5, passMark: 4, review: [] }), false);
  assert.equal(q.isQuizResult(null), false);
});

test('linkedInAddUrl prefills a certification with the organization id or the issuer name', () => {
  const withOrg = new URL(q.linkedInAddUrl({ name: 'MCP (AI for IBM i Developer / Engineer)', organizationId: '12345', issuedAt: '2026-12-26T10:00:00Z', certId: 'abc123DEF', certUrl: 'https://learn-as400.netlify.app/badge/abc123DEF' }));
  assert.equal(withOrg.origin + withOrg.pathname, 'https://www.linkedin.com/profile/add');
  assert.equal(withOrg.searchParams.get('startTask'), 'CERTIFICATION_NAME');
  assert.equal(withOrg.searchParams.get('name'), 'MCP (AI for IBM i Developer / Engineer)');
  assert.equal(withOrg.searchParams.get('organizationId'), '12345');
  assert.equal(withOrg.searchParams.get('organizationName'), null);
  assert.equal(withOrg.searchParams.get('issueYear'), '2026');
  assert.equal(withOrg.searchParams.get('issueMonth'), '12');
  assert.equal(withOrg.searchParams.get('certId'), 'abc123DEF');
  assert.equal(withOrg.searchParams.get('certUrl'), 'https://learn-as400.netlify.app/badge/abc123DEF');
  const raw = q.linkedInAddUrl({ name: 'A B', issuedAt: '2027-01-01T00:30:00Z', certId: 'x', certUrl: 'https://e.test/badge/x', organizationId: 'not-digits' });
  assert.match(raw, /name=A%20B/, 'spaces are %20, not +');
  const named = new URL(raw);
  assert.equal(named.searchParams.get('organizationName'), 'learn-ibmi');
  assert.equal(named.searchParams.get('organizationId'), null);
  assert.equal(named.searchParams.get('issueMonth'), '1');
});

test('credentialText, badgeFileName and badgeVerifyUrl', () => {
  const text = q.credentialText({ name: 'MCP', recipientName: 'Asha Rao', issuedAt: '2026-12-26T10:00:00Z', publicId: 'abc123DEF', verifyUrl: 'https://learn-as400.netlify.app/badge/abc123DEF' });
  for (const part of ['MCP', 'AI for IBM i Developer / Engineer', 'Issued by: learn-ibmi', 'Awarded to: Asha Rao', 'Issued on: 26 December 2026', 'Badge ID: abc123DEF', 'Verify: https://learn-as400.netlify.app/badge/abc123DEF', 'not a certification']) {
    assert.ok(text.includes(part), part);
  }
  assert.equal(q.badgeFileName('mcp'), 'learn-ibmi-mcp-badge.png');
  assert.equal(q.badgeFileName('../evil'), 'learn-ibmi-ai-badge.png');
  assert.equal(q.badgeFileName('tools', 'svg'), 'learn-ibmi-tools-badge.svg');
  assert.equal(q.badgeVerifyUrl({ publicId: 'abc123', verifyUrl: 'https://learn-as400.netlify.app/badge/abc123' }, 'https://x.test'), 'https://learn-as400.netlify.app/badge/abc123');
  assert.equal(q.badgeVerifyUrl({ publicId: 'abc123', verifyUrl: 'javascript:alert(1)' }, 'https://x.test'), 'https://x.test/badge/abc123');
  assert.equal(q.badgePagePath('a/b'), '/badge/a%2Fb');
});

test('auth helpers: return detection, return marker, OAuth errors and display names', () => {
  const { auth } = q;
  assert.equal(auth.isAuthReturnSearch('?ai-auth=1&code=abc', false), true);
  assert.equal(auth.isAuthReturnSearch('?code=abc', true), true);
  assert.equal(auth.isAuthReturnSearch('?error=access_denied', true), true);
  assert.equal(auth.isAuthReturnSearch('?code=abc', false), false);
  assert.equal(auth.isAuthReturnSearch('', true), false);
  assert.deepEqual(auth.parseAuthReturnMarker(JSON.stringify({ unitId: 'mcp', at: 1 })), { unitId: 'mcp' });
  assert.deepEqual(auth.parseAuthReturnMarker(JSON.stringify({ unitId: '', at: 1 })), { unitId: '' });
  assert.deepEqual(auth.parseAuthReturnMarker(JSON.stringify({ unitId: 'not-a-unit' })), { unitId: '' });
  assert.deepEqual(auth.parseAuthReturnMarker(JSON.stringify({ unitId: '../x' })), { unitId: '' });
  assert.equal(auth.parseAuthReturnMarker('{bad'), null);
  assert.equal(auth.parseAuthReturnMarker(null), null);
  assert.match(auth.friendlyAuthError('access_denied', 'The user cancelled'), /cancelled/);
  const other = auth.friendlyAuthError('server_error', '<script>alert(1)</script> Click http://evil.test');
  assert.match(other, /did not finish/);
  assert.ok(!other.includes('evil'), 'the provider text is never echoed');
  const identities = (data) => ({ identities: [{ provider: 'email', identity_data: { name: 'Wrong Provider' } }, { provider: 'linkedin_oidc', identity_data: data }] });
  assert.equal(auth.linkedInName(identities({ name: '  Asha \u0007 Rao\n ' })), 'Asha Rao');
  assert.equal(auth.linkedInName(identities({ given_name: 'Asha', family_name: 'Rao' })), 'Asha Rao');
  assert.equal(auth.linkedInName({ identities: [], user_metadata: { name: 'Metadata Name' } }), '', 'never user_metadata');
  assert.equal(auth.linkedInName(identities({ name: 'x'.repeat(200) })).length, 120);
  assert.equal(auth.cleanDisplayName('Cafe\u0301'), 'Caf\u00e9', 'NFC');
});

test('cleanAiConfig keeps only safe public values', () => {
  const { auth } = q;
  assert.deepEqual(auth.cleanAiConfig({ grading: true, claiming: true, supabaseUrl: 'https://abc.supabase.co/', supabasePublishableKey: 'sb_publishable_x', linkedinOrganizationId: '123', issuer: 'learn-ibmi' }), {
    grading: true,
    claiming: true,
    supabaseUrl: 'https://abc.supabase.co',
    supabasePublishableKey: 'sb_publishable_x',
    linkedinOrganizationId: '123',
    issuer: 'learn-ibmi',
  });
  assert.equal(auth.cleanAiConfig({ grading: true, claiming: true, supabasePublishableKey: 'k' }).claiming, false, 'no URL, no claiming');
  assert.equal(auth.cleanAiConfig({ grading: true, claiming: true, supabaseUrl: 'http://abc.supabase.co', supabasePublishableKey: 'k' }).claiming, false, 'plain http only for localhost');
  assert.equal(auth.cleanAiConfig({ grading: true, claiming: true, supabaseUrl: 'http://localhost:54321', supabasePublishableKey: 'k' }).claiming, true);
  assert.equal(auth.cleanAiConfig({ linkedinOrganizationId: 'abc' }).linkedinOrganizationId, undefined);
  assert.equal(auth.cleanAiConfig(null).issuer, 'learn-ibmi');
  assert.equal(auth.cleanAiConfig({ grading: 'yes' }).grading, false);
});

test('claimErrorMessage explains each claim error', () => {
  const error = (code, message = 'server text') => new q.AiApiError(400, code, message);
  assert.match(q.claimErrorMessage(error('locked')), /on this device/);
  assert.match(q.claimErrorMessage(error('claimed_by_other')), /different LinkedIn account/);
  assert.match(q.claimErrorMessage(error('not_linkedin')), /LinkedIn sign-in/);
  assert.match(q.claimErrorMessage(error('sign_in_required')), /expired/);
  assert.match(q.claimErrorMessage(error('claiming_unavailable')), /isn't set up yet/);
  assert.match(q.claimErrorMessage(error('network')), /could not be reached/);
  assert.equal(q.claimErrorMessage(error('rate_limited', 'Too many requests. Wait a minute.')), 'Too many requests. Wait a minute.');
  assert.match(q.claimErrorMessage(new Error('boom')), /Something went wrong/);
});

test('SlideQuiz start card: h2, quiz facts, no question in the DOM yet', () => {
  fakeWindow.sessionStorage.clear();
  const html = render(q.SlideQuiz, { unit, meta, nextUnit: manifest.units[1] });
  assert.match(html, /<h2[^>]*tabindex="-1"[^>]*>Unit quiz<\/h2>/);
  assert.ok(html.includes('5 questions · pass with at least 4 of 5 · unlimited retries'));
  assert.ok(html.includes('Checking the quiz service…'), 'config is still loading on first render');
  assert.equal(count(html, '<fieldset'), 0);
  assert.match(html, /<output[^>]*aria-live="polite"/, 'a live region for results is always present');
});

test('SlideQuiz restores a saved attempt with only the active question, as a radio group in server order', () => {
  fakeWindow.sessionStorage.clear();
  fakeWindow.sessionStorage.setItem(q.quizDraftKey(UNIT), JSON.stringify({ start: start(), answers: { [ids[0]]: 2 }, index: 1 }));
  const html = render(q.SlideQuiz, { unit, meta, nextUnit: manifest.units[1] });
  assert.equal(count(html, '<fieldset'), 1, 'one question at a time');
  assert.match(html, /<legend class="ai-quiz-legend"><h3 class="ai-quiz-prompt" tabindex="-1">/, 'the question heading is the legend');
  assert.ok(html.includes('Question 2 of 5: '), 'position for screen readers');
  assert.ok(html.includes('Fixture question 2b?'));
  for (const other of ['Fixture question 1a', 'Fixture question 3a', 'Fixture question 4b', 'Fixture question 5a']) assert.ok(!html.includes(other), `${other} is not in the DOM`);
  const values = [...html.matchAll(/<input type="radio" name="ai-quiz-new-ai-paradigm-q2b" value="(\d)"/g)].map((match) => Number(match[1]));
  assert.deepEqual(values, [3, 0, 2, 1], 'radio values are the original indexes in the server order');
  const texts = [...html.matchAll(/<span class="ai-quiz-option-text"><span>([^<]+)<\/span>/g)].map((match) => match[1]);
  assert.deepEqual(texts, ['Delta 2b', 'Alpha 2b', 'Charlie 2b', 'Bravo 2b']);
  assert.ok(!/checked=""/.test(html), 'question 2 is not answered yet');
  assert.match(html, /<button type="button" class="primary" disabled="">Next/, 'Next waits for an answer');
  assert.match(html, /<button type="button" class="secondary">.*Back<\/button>/, 'Back is available on question 2');
});

test('SlideQuiz shows code, inline code and the checked answer, and Submit on the last question', () => {
  fakeWindow.sessionStorage.clear();
  fakeWindow.sessionStorage.setItem(q.quizDraftKey(UNIT), JSON.stringify({ start: start(), answers: { [ids[0]]: 0 }, index: 0 }));
  const first = render(q.SlideQuiz, { unit, meta });
  assert.match(first, /<pre tabindex="0" aria-label="Code for question 1"><code>dcl-s total packed\(9:2\);\ntotal = 0;<\/code><\/pre>/);
  assert.ok(first.includes('<code>dcl-s</code>'), 'backticks in the question render as code');
  assert.match(first, /name="ai-quiz-new-ai-paradigm-q1a" checked="" value="0"/);
  assert.equal(count(first, 'checked=""'), 1, 'only the saved answer is checked');
  assert.match(first, /<button type="button" class="secondary" disabled="">.*Back/, 'no Back on question 1');
  const answers = Object.fromEntries(ids.map((id) => [id, 1]));
  fakeWindow.sessionStorage.setItem(q.quizDraftKey(UNIT), JSON.stringify({ start: start(), answers, index: 4 }));
  const last = render(q.SlideQuiz, { unit, meta });
  assert.match(last, /<button type="button" class="primary">Submit answers<\/button>/);
  assert.ok(!last.includes('>Next'), 'no Next on the last question');
  fakeWindow.sessionStorage.clear();
});

test('BadgeCard shows the verified badge facts, masks personal fields and links out safely', () => {
  const badge = { publicId: 'abc123DEF456', courseId: UNIT, trackId: 'ai-for-ibm-i', issuedAt: '2026-12-26T10:00:00Z', recipientName: 'Asha Rao', correctCount: 5, questionCount: 5, verifyUrl: 'https://learn-as400.netlify.app/badge/abc123DEF456' };
  const html = render(q.BadgeCard, { badge });
  for (const part of ['Verified badge', 'Basic IBM i AI Knowledge', 'AI for IBM i Developer / Engineer', 'learn-ibmi · 26 December 2026', 'Passed the unit quiz, 5 of 5', 'Name comes from your LinkedIn account when you claim. A learning milestone, not a certification.', 'Copy credential details', 'Download PNG']) {
    assert.ok(html.includes(part), part);
  }
  assert.match(html, /<dt>Awarded to<\/dt><dd data-clarity-mask="true">Asha Rao<\/dd>/);
  assert.match(html, /<dt>Badge ID<\/dt><dd data-clarity-mask="true"><code>abc123DEF456<\/code><\/dd>/);
  assert.match(html, /href="https:\/\/www\.linkedin\.com\/profile\/add\?startTask=CERTIFICATION_NAME&amp;name=Basic%20IBM%20i%20AI%20Knowledge[^"]*organizationName=learn-ibmi[^"]*certId=abc123DEF456[^"]*" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /href="\/badge\/abc123DEF456" target="_blank" rel="noopener"/);
  const capstone = render(q.BadgeCard, { badge: { ...badge, courseId: 'ai-for-ibm-i-developer', correctCount: 6, questionCount: 6 } });
  assert.ok(capstone.includes('Holds all six Part 1 badges'));
  assert.ok(capstone.includes('AI for IBM i Developer'));
  assert.equal(render(q.BadgeCard, { badge: { ...badge, courseId: 'unknown-course' } }), '');
});

test('ClaimedBadgeSummary links to the verify page in a new tab', () => {
  const html = render(q.ClaimedBadgeSummary, { badgeId: 'mcp', publicId: 'zzz999yyy', issuedAt: '2026-12-01T00:00:00Z' });
  assert.ok(html.includes('MCP badge claimed'));
  assert.ok(html.includes('Issued 1 December 2026'));
  assert.match(html, /href="\/badge\/zzz999yyy" target="_blank" rel="noopener"/);
});

test('ClaimPanel and AccountPanel render their loading states with the right headings', () => {
  const claim = render(q.ClaimPanel, { unitId: UNIT, meta });
  assert.match(claim, /<h4 tabindex="-1">Claim your badge<\/h4>/);
  assert.ok(claim.includes('Basic IBM i AI Knowledge · AI for IBM i Developer / Engineer'));
  assert.ok(claim.includes('Checking badge claiming…'));
  const account = render(q.AccountPanel, {});
  assert.match(account, /<section class="ai-account" aria-labelledby="[^"]+"><h2 id="[^"]+" tabindex="-1">Badges and sign-in<\/h2>/);
  assert.ok(account.includes('Checking sign-in…'));
  assert.ok(account.includes('Reset AI track progress on this browser'));
  assert.ok(!account.includes('ai-link-button--danger'), 'the delete button is only offered when signed in');
  assert.equal(count(account, '<dialog'), 2, 'native dialogs for the two confirms');
});

test('AuthReturnNotice shows only on an auth return', () => {
  fakeWindow.location.search = '';
  assert.equal(render(q.AuthReturnNotice, {}), '');
  fakeWindow.location.search = '?ai-auth=1&code=abc';
  const html = render(q.AuthReturnNotice, {});
  assert.ok(html.includes('Finishing LinkedIn sign-in…'));
  assert.match(html, /<output class="ai-auth-notice-text" aria-live="polite">/);
  fakeWindow.location.search = '?code=abc';
  assert.equal(render(q.AuthReturnNotice, {}), '', 'a bare code without the marker is not ours');
  fakeWindow.sessionStorage.setItem('learn-as400-ai-auth-return', JSON.stringify({ unitId: 'mcp', at: Date.now() }));
  assert.ok(render(q.AuthReturnNotice, {}).includes('Finishing LinkedIn sign-in…'));
  fakeWindow.sessionStorage.clear();
  fakeWindow.location.search = '';
});

test('no answer keys or explanations are shipped in the fe-quiz sources', () => {
  for (const file of ['slide-quiz.tsx', 'claim.tsx', 'account.tsx', 'badge.tsx', 'auth.ts', 'ai-quiz.css']) {
    const source = readFileSync(path.join(repo, 'app/ai-track', file), 'utf8');
    assert.ok(!/ai-answers|private\/ai-track-answers|correctIndex|answerIndex/.test(source), file);
  }
});
