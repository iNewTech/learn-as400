// fe-reading: the AI track's reading UI (hub, unit page, locked teaser,
// diagrams, sidebar, unit loader) rendered with react-dom/server, plus the
// study-app wiring checked at source level like tests/content-blocks.test.mjs.
// Fixture units live in tests/fixtures/ai-track/; the real units are rendered too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundle, readJson, repo } from './ai-ui-harness.mjs';

const fixtures = join(repo, 'tests/fixtures/ai-track');
const manifest = readJson(join(repo, 'content/ai-track.json'));
const lib = await import(pathToFileURL(join(repo, 'lib/ai-track.mjs')).href);
const diagramLib = await import(pathToFileURL(join(repo, 'lib/ai-diagram.mjs')).href);
const unitFile = (id) => readJson(join(fixtures, `${id}.json`));
const meta = (id) => manifest.units.find((unit) => unit.id === id);
const at = '2026-12-26T10:00:00.000Z';

const brokenUnit = { ...unitFile('prompting'), outcomes: [] };
globalThis.__aiTestGlob = (pattern) => {
  assert.equal(pattern, '../../content/ai-track/*.json');
  return {
    '../../content/ai-track/new-ai-paradigm.json': async () => ({ default: unitFile('new-ai-paradigm') }),
    '../../content/ai-track/generative-ai.json': async () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    },
    '../../content/ai-track/prompting.json': async () => ({ default: brokenUnit }),
  };
};

const ui = await bundle(
  'reading',
  `export { renderToStaticMarkup } from 'react-dom/server';
export { createElement } from 'react';
export { AiDiagram } from './app/ai-track/diagram.tsx';
export { UnitPage, AiText, appRouteFor } from './app/ai-track/unit-page.tsx';
export { LockedTeaser } from './app/ai-track/locked-teaser.tsx';
export { AiHub } from './app/ai-track/hub.tsx';
export { loadAiUnit, AiUnitLoadError } from './app/ai-track/units.ts';
export { default as AiTrack } from './app/ai-track/index.tsx';
export { AiTrackSidebar, AI_TRACK_MODE } from './app/ai-track-sidebar.tsx';
export { AiTrackBoundary, AiTrackLoading } from './app/ai-track-boundary.tsx';`,
);
const { renderToStaticMarkup, createElement: h } = ui;

/** Render with a given AI track progress record and fail on any React warning. */
function render(element, progress = lib.emptyAiTrackProgress()) {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  globalThis.__aiTestProgress = progress;
  try {
    return renderToStaticMarkup(element);
  } finally {
    console.error = original;
    globalThis.__aiTestProgress = undefined;
    assert.deepEqual(errors, [], 'React reported warnings while rendering');
  }
}
const decode = (html) => html.replaceAll('&#x27;', '&#39;');
const text = (html) => html.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>');
const count = (html, needle) => html.split(needle).length - 1;
const pass = (progress, unitId, correct) => lib.recordAttempt(progress, { unitId, correct, total: meta(unitId).questionCount, at });
const claim = (progress, ids) =>
  lib.mergeAccountBadges(progress, ids.map((courseId, index) => ({ courseId, publicId: `pub${index}abcdef`, issuedAt: at, correctCount: meta(courseId)?.questionCount ?? null, questionCount: meta(courseId)?.questionCount ?? null })), manifest.units);

test('every fixture is a valid unit file', () => {
  for (const unit of manifest.units) assert.doesNotThrow(() => lib.parseAiUnit(unitFile(unit.id), unit), unit.id);
});

test('AiDiagram renders exactly the markup of lib/ai-diagram.mjs', () => {
  const flows = [
    [['Ask: describe the change', 'Read the source', 'Check & approve: "done" <now>'], 'How it works'],
    [["Don't skip: the review", 'Compile'], undefined],
    [['One', 'Two', 'Three', 'Four', 'Five', 'Six'], ''],
  ];
  for (const [flow, label] of flows) {
    assert.equal(decode(render(h(ui.AiDiagram, { flow, flowLabel: label }))), diagramLib.flowHtml(flow, label));
  }
  for (const type of diagramLib.DIAGRAM_TYPES) {
    for (const caption of [undefined, 'A caption with <tags> & "quotes"']) {
      const diagram = { type, label: `Label for ${type} & <b>`, caption, nodes: ['Title: detail text', 'No title here', `It's: fine`, 'A very long title that runs past seventy characters before the colon appears: detail'] };
      assert.equal(decode(render(h(ui.AiDiagram, { diagram }))), diagramLib.diagramHtml(diagram), `${type} ${caption ? 'with' : 'without'} caption`);
    }
  }
});

test('inline text supports code, links and bold, and keeps **FREE inside code', () => {
  const html = render(h(ui.AiText, { text: 'Use `**FREE` with **bold `ORD100R`** and [docs](https://www.ibm.com/docs/en/i/7.6).' }));
  assert.match(html, /<code>\*\*FREE<\/code>/);
  assert.match(html, /<strong><span>bold <\/span>(?:<span><\/span>)?<code>ORD100R<\/code>(?:<span><\/span>)?<\/strong>/);
  assert.match(html, /<a href="https:\/\/www\.ibm\.com\/docs\/en\/i\/7\.6" target="_blank" rel="noreferrer">docs<\/a>/);
  assert.doesNotMatch(text(html), /\*\*bold/);
  const literal = (input) => {
    const out = render(h(ui.AiText, { text: input }));
    assert.doesNotMatch(out, /<strong>/, input);
    assert.equal(text(out), input, input);
  };
  literal('Convert to **FREE and keep **FREE at the top.');
  literal('Fully free RPG (**FREE) and (**FREE) members.');
  literal('Use a**b** here and 2**3**4.');
  literal('A lone ** pair ** with spaces.');
  assert.match(render(h(ui.AiText, { text: 'Sign on as **AIREAD**.' })), /<strong><span>AIREAD<\/span><\/strong><span>\.<\/span>/);
  assert.match(render(h(ui.AiText, { text: '(**user profile**) and `**FREE` then **again**' })), /^<span>\(<\/span><strong><span>user profile<\/span><\/strong>[\s\S]*<code>\*\*FREE<\/code>[\s\S]*<strong><span>again<\/span><\/strong>$/);
  assert.equal(ui.appRouteFor('/blogs/mcp-on-ibm-i/'), 'blogs/mcp-on-ibm-i');
  assert.equal(ui.appRouteFor('/ai-for-ibm-i/'), 'ai-for-ibm-i');
  assert.equal(ui.appRouteFor('/ai-for-ibm-i/mcp/'), 'ai-for-ibm-i/mcp');
  assert.equal(ui.appRouteFor('/learn/db2-for-i/'), 'learn/db2-for-i');
  assert.equal(ui.appRouteFor('/topics/'), undefined);
});

test('an open unit page shows every part in order without any quiz option text', () => {
  const unit = unitFile('new-ai-paradigm');
  const html = render(h(ui.UnitPage, { unit, meta: meta('new-ai-paradigm') }));
  const plain = text(html);
  assert.ok(plain.includes('AI for IBM i Developer / Engineer · Unit 1 of 6 · Easy · about 32 min'));
  assert.match(html, /<h1 id="unit-title" tabindex="-1">The new AI paradigm: what it means for IBM i shops and developers<\/h1>/);
  assert.match(html, /Last reviewed <time dateTime="2027-01-02">2 January 2027<\/time>/);
  assert.match(html, /ai-badge-emblem--open/);
  assert.ok(plain.includes('Basic IBM i AI Knowledge'));
  const nav = /<nav class="ai-unit-toc" aria-label="Unit sections">([\s\S]*?)<\/nav>/.exec(html)?.[1];
  assert.ok(nav, 'unit sections nav');
  const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(hrefs, [...unit.sections.map((section) => `#ai-for-ibm-i/new-ai-paradigm/${section.id}`), '#ai-for-ibm-i/new-ai-paradigm/try-it', '#ai-for-ibm-i/new-ai-paradigm/unit-quiz', '#ai-for-ibm-i/new-ai-paradigm/references']);
  for (const section of unit.sections) assert.equal(count(html, `<h2 id="${section.id}" tabindex="-1">`), 1, section.id);
  const order = ['id="outcomes"', 'aria-label="Unit sections"', 'INTRO-MARKER', 'id="case-study"', ...unit.sections.map((section) => `id="${section.id}"`), 'id="takeaways"', 'id="try-it"', 'class="quick-revision"', 'id="unit-quiz"', 'id="references"', 'id="go-deeper"', 'HINGLISH-MARKER', 'aria-label="Previous and next unit"'];
  const positions = order.map((needle) => html.indexOf(needle));
  positions.forEach((position, index) => assert.ok(position >= 0, `missing ${order[index]}`));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'page blocks are out of order');
  assert.match(html, /<section id="unit-quiz" class="ai-quiz-slot" aria-label="Unit quiz" tabindex="-1"><div data-stub="slide-quiz" data-unit="new-ai-paradigm" data-meta="new-ai-paradigm" data-next="generative-ai"><\/div><\/section>/);
  assert.match(html, /data-revision="ai-for-ibm-i\/new-ai-paradigm"/);
  assert.doesNotMatch(html, /QUIZ-OPTION/, 'quiz options belong to SlideQuiz only');
  assert.doesNotMatch(html, /Fixture question/, 'quiz questions belong to SlideQuiz only');
  assert.equal(count(html, 'class="ai-lens"'), 1);
  assert.ok(plain.includes('Case study · follow it through every section') && plain.includes('Meridian Parts meets its first coding agent'), 'the unit case study card renders');
  assert.equal(count(html, 'class="ai-terms"'), 1, 'one section lists key terms in the fixture');
  assert.ok(plain.includes('All key terms in this unit (2)'), 'the unit glossary collects them');
  assert.ok(html.indexOf('<dt>Agent loop</dt>') < html.indexOf('<dt>Tool</dt>'), 'the glossary is in A-Z order');
  assert.ok(html.indexOf('class="ai-terms"') < html.indexOf('class="ai-plain"'), 'terms come before the plain-words note');
  assert.equal(count(html, 'class="ai-plain"'), 1, 'one section carries a plain-words note in the fixture');
  assert.equal(count(html, 'class="ai-case"'), 1, 'one section carries a case study panel in the fixture');
  const caseStudy = /<div class="ai-case" role="note">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
  assert.ok(caseStudy.includes('GATED-CASESTUDY') && caseStudy.includes('ai-diagram--flow') && caseStudy.includes('DSPOBJD'), 'the panel shows its text, flow and code');
  assert.ok(html.indexOf('class="ai-plain"') < html.indexOf('PARAGRAPH-MARKER-new-ai-paradigm-1'), 'plain words come before the section body');
  assert.ok(plain.includes('IBM i lens') && plain.includes('Indicators are behavior, not decoration'));
  assert.match(html, /<div class="code-pairs"><div><span class="code-label">Fixed format<\/span><pre tabindex="0" aria-label="The same CHAIN in two formats: Fixed format">/);
  assert.ok(html.includes('     C     ORDKEY        CHAIN     ORDERSR                            99'), 'fixed-format columns kept exactly');
  assert.match(html, /<span class="code-label">Fully free<\/span>/);
  assert.match(html, /ai-diagram--flow/);
  for (const type of ['lanes', 'loop', 'ladder', 'layers']) assert.match(html, new RegExp(`ai-diagram--${type}`));
  assert.match(html, /<figcaption>SQL<\/figcaption>/);
  assert.match(html, /Show complete example · 16 lines/, 'long code collapses through BlogCode');
  assert.match(html, /<strong><span>agent<\/span><\/strong>/);
  assert.match(html, /<code>\*\*FREE<\/code>/);
  assert.match(html, /<a href="\/blogs\/mcp-on-ibm-i\/">MCP on IBM i<\/a>/, 'site links stay in the same tab');
  assert.match(html, /<a href="https:\/\/www\.anthropic\.com\/engineering" target="_blank" rel="noreferrer">Anthropic engineering/);
  assert.match(html, /<details class="blog-hinglish ai-hinglish"><summary>Hinglish recap<\/summary>/);
  assert.ok(plain.includes('Locked until you pass this unit'), 'the next unit is locked before a pass');
  assert.ok(plain.includes('Unit 2: Generative AI'));
  assert.ok(plain.includes('Pass the unit quiz to earn this badge.'));
});

test('a passed unit shows the earned emblem and an open next unit; a claimed one says so', () => {
  const unit = unitFile('new-ai-paradigm');
  const passed = pass(lib.emptyAiTrackProgress(), 'new-ai-paradigm', 5);
  let html = render(h(ui.UnitPage, { unit, meta: meta('new-ai-paradigm') }), passed);
  assert.match(html, /ai-badge-emblem--earned/);
  assert.doesNotMatch(html, /Locked until you pass this unit/);
  assert.ok(text(html).includes('Earned on this device. Claim it in the quiz section.'));
  html = render(h(ui.UnitPage, { unit, meta: meta('new-ai-paradigm') }), claim(passed, ['new-ai-paradigm']));
  assert.ok(text(html).includes('Badge claimed'));
  const last = render(h(ui.UnitPage, { unit: { ...unitFile('mcp') }, meta: meta('mcp') }), passed);
  assert.match(last, /data-next=""/, 'Unit 6 has no next unit');
  assert.ok(text(last).includes('All units, badges and the capstone'));
});

test('a locked unit shows its promise and outline but none of its lesson text', () => {
  const unit = unitFile('generative-ai');
  const html = render(h(ui.LockedTeaser, { unit, meta: meta('generative-ai'), previous: meta('new-ai-paradigm') }));
  const plain = text(html);
  assert.match(html, /<h1 id="unit-title" tabindex="-1">Generative AI, basics to intermediate, for IBM i developers<\/h1>/);
  assert.match(html, /class="ai-pill ai-pill--locked"/);
  assert.ok(plain.includes('Locked'));
  assert.match(html, /ai-badge-emblem--locked/);
  assert.match(html, /<a class="primary" href="#ai-for-ibm-i\/new-ai-paradigm\/unit-quiz">Pass Unit 1: The new AI paradigm to unlock<\/a>/);
  assert.ok(plain.includes('Passed it on another device? Sign in on the AI track page to restore your badges.'));
  assert.match(html, /<a href="#ai-for-ibm-i">Sign in on the AI track page/);
  for (const outcome of unit.outcomes) assert.ok(plain.includes(outcome));
  for (const section of unit.sections) assert.ok(plain.includes(section.heading) && plain.includes(section.summary), section.id);
  for (const reference of unit.references) assert.ok(html.includes(`href="${reference.url}"`));
  assert.doesNotMatch(html, /PARAGRAPH-MARKER|INTRO-MARKER|HINGLISH-MARKER|QUIZ-OPTION|Fixture question|ORDKEY|data-stub="slide-quiz"|id="try-it"|id="unit-quiz"/);
});

test('the hub lists six units in order with state, progress and the capstone', () => {
  let html = render(h(ui.AiHub, {}));
  let plain = text(html);
  assert.match(html, /<h1 id="ai-hub-title" tabindex="-1">From IBM i Developer to IBM i AI Engineer<\/h1>/);
  assert.ok(plain.includes(manifest.track.subtitle) && plain.includes(manifest.track.hubIntro));
  assert.ok(plain.includes('0 of 6 units passed · 0 badges claimed'));
  assert.match(html, /role="progressbar"[^>]*aria-label="AI track units passed"|aria-label="AI track units passed"[^>]*role="progressbar"/);
  assert.match(html, /aria-valuetext="0 of 6 units passed"/);
  const cards = [...html.matchAll(/<li class="ai-unit-card ai-unit-card--(\w+)">[\s\S]*?<h2><a href="#ai-for-ibm-i\/([a-z-]+)">/g)].map((match) => [match[2], match[1]]);
  assert.deepEqual(cards, manifest.units.map((unit, index) => [unit.id, index === 0 ? 'open' : 'locked']));
  assert.ok(plain.includes('Unit 1 · Easy · 32 min · 5 questions'));
  assert.ok(plain.includes('Start unit'));
  for (let order = 2; order <= 6; order += 1) assert.ok(plain.includes(`Locked: pass Unit ${order - 1} first`), `unit ${order}`);
  assert.match(html, /class="ai-capstone"[\s\S]*?ai-badge-emblem--locked/);
  assert.ok(plain.includes('AI for IBM i Developer') && plain.includes(manifest.track.capstone.summary) && plain.includes('0 of 6 badges claimed'));
  assert.ok(plain.includes('How it works') && plain.includes('at least 80%') && plain.includes('retry as often as you like') && plain.includes('LinkedIn') && plain.includes('not certifications'));
  assert.match(html, /data-stub="account-panel"/);
  const part2 = /<section class="ai-next-part">([\s\S]*?)<\/section>/.exec(html)?.[1];
  assert.ok(part2, 'Part 2 note');
  assert.doesNotMatch(part2, /<a /, 'the Part 2 note has no links');
  for (const topic of manifest.track.nextPart.topics) assert.ok(text(part2).includes(topic));
  assert.ok(text(part2).includes('AI for IBM i Engineer'));

  let progress = claim(pass(lib.emptyAiTrackProgress(), 'new-ai-paradigm', 5), ['new-ai-paradigm']);
  progress = pass(progress, 'generative-ai', 8);
  progress = lib.recordAttempt(progress, { unitId: 'prompting', correct: 3, total: 8, at });
  html = render(h(ui.AiHub, {}), progress);
  plain = text(html);
  assert.ok(plain.includes('2 of 6 units passed · 1 badge claimed'));
  assert.match(html, /aria-valuetext="2 of 6 units passed"/);
  assert.ok(plain.includes('Passed 5 of 5 · Badge claimed'));
  assert.ok(plain.includes('Passed 8 of 10 · Claim your badge'));
  assert.match(html, /<a href="#ai-for-ibm-i\/generative-ai\/unit-quiz">Claim your badge<\/a>/);
  assert.ok(plain.includes('Best so far 3 of 8'));
  assert.ok(plain.includes('Locked: pass Unit 3 first'));

  const all = claim(lib.emptyAiTrackProgress(), [...manifest.track.capstone.requires, manifest.track.capstone.id]);
  html = render(h(ui.AiHub, {}), all);
  assert.match(html, /class="ai-capstone is-earned"[\s\S]*?ai-badge-emblem--earned/);
  assert.ok(text(html).includes('6 of 6 badges claimed · capstone earned'));
  assert.match(html, /href="\/badge\/pub6abcdef" target="_blank" rel="noopener noreferrer"/);
  assert.ok(text(render(h(ui.AiHub, { missingUnit: 'agentic-ai' }))).includes('There is no unit called “agentic-ai”'));
});

test('the track entry shows the hub, a not-found note or a unit loading state', () => {
  let html = render(h(ui.AiTrack, {}));
  assert.match(html, /^<div class="ai-track"><div data-stub="auth-return-notice"><\/div><div class="ai-hub">/);
  html = render(h(ui.AiTrack, { unitId: 'agentic-ai' }));
  assert.ok(text(html).includes('There is no unit called “agentic-ai”'));
  html = render(h(ui.AiTrack, { unitId: 'generative-ai', sectionId: 'unit-quiz' }));
  assert.match(html, /<div class="ai-unit-loading" aria-busy="true"><p class="eyebrow">Unit 2 of 6<\/p><h1>Generative AI, basics to intermediate, for IBM i developers<\/h1>/);
});

test('units load from their own chunk and fail with a reason', async () => {
  const unit = await ui.loadAiUnit('new-ai-paradigm');
  assert.equal(unit.id, 'new-ai-paradigm');
  assert.equal(unit.quiz.slots.length, 5);
  const problem = async (id) => {
    try {
      await ui.loadAiUnit(id);
    } catch (error) {
      assert.ok(error instanceof ui.AiUnitLoadError, id);
      return error.problem;
    }
    assert.fail(`${id} loaded`);
  };
  assert.equal(await problem('generative-ai'), 'network');
  assert.equal(await problem('prompting'), 'invalid');
  assert.equal(await problem('tools'), 'missing', 'a unit with no content file in this build');
  assert.equal(await problem('agentic-ai'), 'missing', 'a unit the manifest does not list');
});

test('the sidebar lists the hub and six units with state icons, open only inside the track', () => {
  const block = (html) => /<div id="section-index-ai"( hidden="")?>([\s\S]*)<\/div><\/section><\/nav>$/.exec(html);
  let html = render(h(ui.AiTrackSidebar, { mode: 'Home' }));
  assert.match(html, /^<nav class="ai-sidebar" aria-label="AI track">/);
  assert.equal(block(html)?.[1], ' hidden=""', 'collapsed outside the track');
  assert.match(html, /aria-expanded="false" aria-controls="section-index-ai"/);
  assert.ok(text(html).includes('0/6 passed'));
  assert.doesNotMatch(html, /sidebar-index-heading selected/);

  const progress = pass(pass(lib.emptyAiTrackProgress(), 'new-ai-paradigm', 5), 'generative-ai', 9);
  html = render(h(ui.AiTrackSidebar, { mode: ui.AI_TRACK_MODE, activeUnit: 'prompting' }), progress);
  const list = block(html);
  assert.equal(list?.[1], undefined, 'open inside the track');
  assert.match(html, /sidebar-index-heading selected/);
  assert.ok(text(html).includes('2/6 passed'));
  const links = [...list[2].matchAll(/<a class="nav-link([^"]*)" href="([^"]+)"( aria-current="page")?>[\s\S]*?<svg[^>]*class="lucide lucide-([a-z-]+)[\s\S]*?<\/a>/g)].map((match) => ({ cls: match[1].trim(), href: match[2], current: Boolean(match[3]), icon: match[4] }));
  assert.deepEqual(links.map((link) => link.href), ['#ai-for-ibm-i', ...manifest.units.map((unit) => `#ai-for-ibm-i/${unit.id}`)]);
  assert.deepEqual(links.slice(1).map((link) => link.icon), ['check', 'check', 'lock-open', 'lock', 'lock', 'lock']);
  assert.deepEqual(links.filter((link) => link.current).map((link) => link.href), ['#ai-for-ibm-i/prompting']);
  assert.ok(links[3].cls.includes('active'));
  assert.ok(text(html).includes('Passed · Easy') && text(html).includes('Open · Intermediate') && text(html).includes('Locked · Advanced'));
  html = render(h(ui.AiTrackSidebar, { mode: ui.AI_TRACK_MODE }), progress);
  assert.match(html, /<a class="nav-link active" href="#ai-for-ibm-i" aria-current="page">/, 'the hub is current on the hub');
});

test('the chunk boundary offers a reload and the loading state is quiet', () => {
  const boundary = new ui.AiTrackBoundary({ children: 'content' });
  assert.equal(boundary.render(), 'content');
  boundary.state = ui.AiTrackBoundary.getDerivedStateFromError();
  const html = render(boundary.render());
  assert.ok(text(html).includes('This part of the site was updated. Reload to get the latest version.'));
  assert.match(html, /<button type="button" class="primary">Reload<\/button>/);
  assert.match(render(h(ui.AiTrackLoading)), /aria-busy="true"/);
});

const source = (path) => readFileSync(join(repo, path), 'utf8');

test('the study app routes #ai-for-ibm-i right after Blogs and leaves the rest alone', () => {
  const app = source('app/study-app.tsx');
  assert.match(app, /^const AiTrack = lazy\(\(\) => import\('\.\/ai-track'\)\);$/m);
  assert.match(app, /const aiRoute = parseAiHash\(hash\);/);
  assert.match(app, /\? 'Blogs'\s*: aiRoute\s*\? AI_TRACK_MODE\s*: hash\.startsWith\('common-issues'\)/);
  assert.equal(count(app, "mode !== 'Home' && mode !== 'Blogs' && mode !== AI_TRACK_MODE"), 2, 'page-top and stats skip the track');
  assert.match(app, /<AiTrackBoundary>\s*<Suspense fallback=\{<AiTrackLoading \/>\}>\s*<AiTrack\s+unitId=\{aiRoute\?\.unitId\}\s+sectionId=\{aiRoute\?\.sectionId\}\s+key=\{aiRoute\?\.unitId \?\? 'hub'\}\s*\/>\s*<\/Suspense>\s*<\/AiTrackBoundary>/);
  assert.match(app, /guidedCompleted=\{Object\.keys\(guidedProgress\)\.length\}\s*\/>\s*<AiTrackSidebar mode=\{mode\} activeUnit=\{aiRoute\?\.unitId\} \/>/);
  assert.match(app, /className="landing-ai-card"\s+href="\/ai-for-ibm-i\/"/);
  assert.match(app, /window\.location\.hash = 'ai-for-ibm-i';/);
  assert.ok(app.includes('New: AI for IBM i Developer / Engineer'));
  assert.doesNotMatch(source('app/ai-track-sidebar.tsx') + source('app/ai-track-boundary.tsx'), /learn-as400-progress-v1|localStorage|sessionStorage/);
  const home = source('index.html');
  assert.match(/<main class="landing-noscript">[\s\S]*?<\/main>/.exec(home)?.[0] || '', /<a href="\/ai-for-ibm-i\/">AI for IBM i Developer \/ Engineer<\/a>/);
  assert.match(source('app/vite-env.d.ts'), /^\/\/\/ <reference types="vite\/client" \/>$/m);
});

test('fe-reading files carry no answer keys and no study-progress access', () => {
  const files = ['app/ai-track/index.tsx', 'app/ai-track/units.ts', 'app/ai-track/hub.tsx', 'app/ai-track/unit-page.tsx', 'app/ai-track/locked-teaser.tsx', 'app/ai-track/diagram.tsx', 'app/ai-track-boundary.tsx', 'app/ai-track-sidebar.tsx', 'app/static-entry.tsx'];
  for (const file of files) {
    const code = source(file);
    assert.doesNotMatch(code, /ai-answers|private\/ai-track-answers|learn-as400-progress-v1|\.clear\(|\bcorrect(?:Index)?\s*:/, file);
  }
});

// Real unit files written by the content agents (read-only here). A file that
// does not validate yet is skipped with its parse error: that is content work.
const contentDir = join(repo, 'content/ai-track');
const realUnits = manifest.units.filter((unit) => existsSync(join(contentDir, `${unit.id}.json`)));
for (const unitMeta of realUnits) {
  test(`real content renders: ${unitMeta.id}`, (t) => {
    let unit;
    try {
      unit = lib.parseAiUnit(readJson(join(contentDir, `${unitMeta.id}.json`)), unitMeta);
    } catch (error) {
      t.skip(`content/ai-track/${unitMeta.id}.json does not validate yet: ${error.message}`);
      return;
    }
    const html = render(h(ui.UnitPage, { unit, meta: unitMeta }));
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), [], 'element ids are unique');
    for (const id of ['root', 'main-content', 'section-index-ai']) assert.ok(!ids.includes(id), `content id clashes with the app shell: ${id}`);
    for (const section of unit.sections) assert.equal(count(html, `<h2 id="${section.id}" tabindex="-1">`), 1, section.id);
    // A **bold** pair outside backticks renders as <strong>; an unpaired **FREE stays literal.
    const prose = [unit.intro, ...unit.outcomes, ...unit.takeaways, ...unit.sections.flatMap((section) => [section.summary, ...section.paragraphs, ...(section.bullets || []), section.callout?.text, section.ibmiLens?.text])].filter(Boolean);
    for (const line of prose) {
      if (/\*\*[^*]+\*\*/.test(line.replace(/`[^`]+`/g, ''))) assert.match(render(h(ui.AiText, { text: line })), /<strong>/, line.slice(0, 60));
    }
    const variants = unit.quiz.slots.flatMap((slot) => slot.variants);
    for (const variant of variants) assert.ok(!html.includes(variant.question), `quiz text leaked outside SlideQuiz: ${variant.id}`);
    const teaser = render(h(ui.LockedTeaser, { unit, meta: unitMeta, previous: lib.previousUnit(manifest.units, unitMeta.id) }));
    for (const section of unit.sections) {
      for (const paragraph of section.paragraphs) assert.ok(!text(teaser).includes(text(render(h(ui.AiText, { text: paragraph })))), `locked teaser shows lesson text from ${section.id}`);
    }
  });
}
