// The static AI track pages, the SEO checks around them and the share images.
// Unit content here is a fixture built from the manifest, so these tests run
// before (and independently of) the real content/ai-track/*.json files.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { badgeEmblemSvg, badgeSpec } from '../lib/ai-badge.mjs';
import { diagramHtml, flowHtml } from '../lib/ai-diagram.mjs';
import { passMark, parseAiUnit, publishedUnits } from '../lib/ai-track.mjs';
import { checkAnswerLeaks, checkSeo, findExplanationLeaks } from '../scripts/check-seo.mjs';
import { aiTrackPages, generateSeoPages, loadAiTrack } from '../scripts/generate-seo-pages.mjs';
import { ogBadgeIds, renderOgPng } from '../scripts/render-ai-og.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const origin = 'https://learn-as400.netlify.app';
const manifest = JSON.parse(readFileSync(join(root, 'content', 'ai-track.json'), 'utf8'));
const published = publishedUnits(manifest.units);
const [firstUnit, ...laterUnits] = published;

const FIXED = [
  '     FORDERS    IF   E           K DISK',
  '     C     ORDNO         CHAIN     ORDERS                             99',
  '     C                   SETON                                        LR',
].join('\n');

/** A unit file that passes parseAiUnit, with a marker in every field so tests can see what renders. */
function fixtureUnit(meta) {
  const id = meta.id;
  const sections = Array.from({ length: 6 }, (_, index) => ({
    id: `${id}-part-${index + 1}`,
    heading: `HEADING-${id}-${index + 1}`,
    summary: `SUMMARY-${id}-${index + 1} in one sentence.`,
    paragraphs: [`GATED-BODY-${id}-${index + 1} reads \`APPLIB/ORDERS\` with **care**; see [the MCP4i notes](/blogs/mcp-on-ibm-i-with-rpgle/).`],
  }));
  Object.assign(sections[0], { code: `// GATED-CODE-${id}\ndcl-f ORDERS keyed usage(*input);`, codeLabel: 'Fully free RPG', codeNote: `GATED-NOTE-${id}` });
  sections[1].compare = { label: `GATED-COMPARE-${id}`, left: { label: 'Fixed format', code: FIXED }, right: { label: 'Fully free', code: '**FREE\nchain ordNo ORDERS;' } };
  Object.assign(sections[2], { flow: [`GATED-FLOW-${id}: describe the change`, 'Compile: on the DEV partition'], flowLabel: 'One safe edit' });
  sections[3].diagram = { type: 'loop', label: `GATED-DIAGRAM-${id}`, nodes: ['Edit: the source', 'Compile: CRTBNDRPG', 'Test: in TESTLIB'] };
  sections[4].ibmiLens = { title: `GATED-LENS-${id}`, text: 'Run agents against TESTLIB on the DEV partition.' };
  Object.assign(sections[5], { callout: { label: 'Watch out', text: `GATED-CALLOUT-${id}` }, links: [{ label: `GATED-LINK-${id}`, url: 'https://www.ibm.com/docs/en/i/7.5' }, { label: 'RPG learning path', url: '/learn/rpg-development/' }] });
  sections[0].terms = [{ term: `GATED-TERM-${id}`, definition: 'A **small** step.', example: 'Compile `ORD100R`.' }];
  sections[0].plain = `GATED-PLAIN-${id}: an agent does the work; a chat window only talks.`;
  sections[0].caseStudy = { label: 'At Meridian: the first run', paragraphs: [`GATED-CASESTUDY-${id} on \`ORD100R\`.`], flow: ['Ask: explain ORD100R', 'Read: the agent opens the member'], flowLabel: 'The first loop at Meridian', code: 'DSPOBJD OBJ(APPLIB/ORD100R) OBJTYPE(*PGM)', codeLabel: 'CL' };
  return {
    id,
    intro: `GATED-INTRO-${id}.\n\nA second paragraph.`,
    caseStudy: { title: 'Meridian Parts meets its first coding agent', paragraphs: [`GATED-CASE-${id}: a three-person RPG team tries an agent.`], facts: ['Shop: Meridian Parts', 'Systems: PROD and DEV', 'Member: ORD100R'] },
    outcomes: [`OUTCOME-${id} one.`, 'You can spot a risk.', 'You can verify output.'],
    takeaways: [`GATED-TAKEAWAY-${id}.`, 'Takeaway two.', 'Takeaway three.'],
    sections,
    tryIt: { title: `GATED-TRY-${id}`, steps: ['Open TESTLIB.', 'Compile ORD100R.'], check: 'The program compiles cleanly.' },
    references: [1, 2, 3, 4].map((n) => ({ label: `REFERENCE-${id}-${n}`, url: `https://www.ibm.com/docs/en/i/7.5?topic=ref-${n}`, why: `Why reference ${n} matters.` })),
    goDeeper: [{ label: `GATED-DEEPER-${id}`, url: '/blogs/mcp-on-ibm-i-with-rpgle/' }],
    hinglish: `GATED-HINGLISH-${id}`,
    revision: { points: [`REVISION-${id} one.`, 'Point two.', 'Point three.'], mistake: 'Trusting output without a compile.', scenario: 'An agent says it is done.', answer: 'Compile and test it first.' },
    quiz: {
      slots: Array.from({ length: meta.questionCount }, (_, index) => ({
        id: `${id}-s${index + 1}`,
        sectionId: sections[index % sections.length].id,
        variants: ['a', 'b'].map((letter) => ({ id: `${id}-q${index + 1}${letter}`, question: `QUIZ-QUESTION ${id} ${index + 1}${letter}?`, options: [1, 2, 3, 4].map((n) => `QUIZ-OPTION ${id} ${index + 1}${letter} ${n}`) })),
      })),
    },
  };
}

const fixtureTrack = (units = published, base = manifest) => ({ manifest: base, units: units.map((meta) => ({ meta, unit: parseAiUnit(fixtureUnit(meta), meta) })) });
const pages = new Map(aiTrackPages(fixtureTrack()).map((page) => [page.path, page.html]));
const hub = pages.get('/ai-for-ibm-i/');
const unitPage = (meta) => pages.get(`/ai-for-ibm-i/${meta.id}/`);
const hrefs = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&'));
const escHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].flatMap((match) => JSON.parse(match[1]));

test('the hub lists every published unit, the capstone and a quiet Part 2 note', () => {
  assert.deepEqual([...pages.keys()], ['/ai-for-ibm-i/', ...published.map((meta) => `/ai-for-ibm-i/${meta.id}/`)]);
  assert.ok(hub.includes(`<title>${escHtml(manifest.track.seoTitle)} | learn-ibmi</title>`));
  assert.ok(hub.includes(`<meta name="description" content="${escHtml(manifest.track.metaDescription)}">`));
  assert.ok(hub.includes(`<link rel="canonical" href="${origin}/ai-for-ibm-i/">`));
  assert.equal((hub.match(/<h1[ >]/g) || []).length, 1);
  assert.ok(hub.includes(`<h1>${escHtml(manifest.track.title)}</h1>`));
  const links = hrefs(hub);
  for (const meta of published) assert.ok(links.includes(`/ai-for-ibm-i/${meta.id}/`), `hub links ${meta.id}`);
  assert.ok(links.includes('/#ai-for-ibm-i'), 'hub links into the interactive track');
  const collection = jsonLd(hub).find((item) => item['@type'] === 'CollectionPage');
  assert.deepEqual(collection.hasPart.map((part) => [part['@type'], part.url]), published.map((meta) => ['Course', `${origin}/ai-for-ibm-i/${meta.id}/`]));
  assert.ok(hub.includes(escHtml(manifest.track.capstone.name)) && hub.includes(escHtml(manifest.track.capstone.summary)));
  const { nextPart } = manifest.track;
  const note = hub.slice(hub.indexOf('<aside class="ai-next-part"'));
  for (const text of [nextPart.label, nextPart.capstone, ...nextPart.topics]) assert.ok(note.includes(escHtml(text)), `Part 2 note mentions ${text}`);
  assert.equal(hrefs(note.slice(0, note.indexOf('</aside>'))).length, 0, 'the Part 2 note has no links');
});

test('the first unit renders in full and links to its quiz in the interactive track', () => {
  const html = unitPage(firstUnit);
  for (const marker of ['INTRO', 'CASE', 'TERM', 'PLAIN', 'BODY', 'CODE', 'NOTE', 'COMPARE', 'FLOW', 'DIAGRAM', 'LENS', 'CALLOUT', 'CASESTUDY', 'LINK', 'TAKEAWAY', 'TRY', 'DEEPER', 'HINGLISH']) {
    assert.ok(html.includes(`GATED-${marker}-${firstUnit.id}`), `Unit 1 shows its ${marker.toLowerCase()}`);
  }
  const unit = fixtureUnit(firstUnit);
  assert.ok(html.indexOf('GATED-INTRO') < html.indexOf('<section class="ai-case-intro" id="case-study">') && html.indexOf('id="case-study"') < html.indexOf(`<h2 id="${unit.sections[0].id}">`), 'the case study card sits between the intro and the first section');
  assert.ok(html.includes('<aside class="ai-terms"><p class="ai-terms-kicker">Key terms</p><dl>'), 'a section lists its key terms');
  assert.ok(html.includes('<summary>All key terms in this unit (1)</summary>') && html.includes('.ai-terms,.ai-glossary{'), 'the unit glossary and its styles are on the page');
  assert.ok(html.includes('<aside class="ai-plain"><p class="ai-plain-kicker">In plain words</p>'), 'a section opens with its plain-words note');
  assert.ok(html.includes(flowHtml(unit.sections[0].caseStudy.flow, unit.sections[0].caseStudy.flowLabel)), 'a case study flow comes from lib/ai-diagram.mjs');
  assert.ok(html.includes('.ai-case{') && html.includes('.ai-plain{'), 'the case study and plain-words styles are inlined');
  assert.ok(html.includes(diagramHtml(unit.sections[3].diagram)), 'diagram markup comes from lib/ai-diagram.mjs');
  assert.ok(html.includes(flowHtml(unit.sections[2].flow, unit.sections[2].flowLabel)), 'flow markup comes from lib/ai-diagram.mjs');
  assert.ok(html.includes('.ai-diagram-nodes{') || html.includes('.ai-diagram-nodes {'), 'the diagram stylesheet is inlined');
  assert.ok(html.includes('<div class="code-pair">') && html.includes('<h4>Fixed format</h4>') && html.includes('<h4>Fully free</h4>'));
  assert.ok(html.includes('     C     ORDNO         CHAIN     ORDERS'), 'code keeps its exact spacing');
  assert.ok(html.includes('<code>APPLIB/ORDERS</code>') && html.includes('<strong>care</strong>') && html.includes('<a href="/blogs/mcp-on-ibm-i-with-rpgle/">the MCP4i notes</a>'), 'inline markdown renders');
  for (const section of unit.sections) {
    assert.ok(html.includes(`<h2 id="${section.id}">`), `section ${section.id} has its anchor`);
    assert.ok(hrefs(html).includes(`#${section.id}`), `the contents link ${section.id}`);
  }
  for (const id of ['outcomes', 'takeaways', 'try-it', 'unit-quiz', 'references', 'go-deeper']) assert.ok(html.includes(`id="${id}"`), `#${id}`);
  assert.ok(html.includes('<details class="quick-revision">') && html.includes(`REVISION-${firstUnit.id}`));
  assert.ok(html.includes(`<a class="primary" href="/#ai-for-ibm-i/${firstUnit.id}/unit-quiz">Take the quiz in the interactive track`));
  assert.ok(html.includes(`Pass with at least ${passMark(firstUnit.questionCount)} of ${firstUnit.questionCount}`));
  assert.ok(html.indexOf('<details class="quick-revision">') < html.indexOf('id="unit-quiz"'), 'Quick Revision comes before the quiz link');
});

test('later units are teasers that keep the gated unit body out', () => {
  for (const meta of laterUnits) {
    const html = unitPage(meta);
    const gate = manifest.units.find((unit) => unit.order === meta.order - 1);
    assert.ok(html.includes(escHtml(meta.summary)), `${meta.id} summary`);
    assert.ok(html.includes(`OUTCOME-${meta.id}`) && html.includes(`REVISION-${meta.id}`) && html.includes(`REFERENCE-${meta.id}-4`), `${meta.id} outcomes, revision and references`);
    for (let index = 1; index <= 6; index += 1) {
      assert.ok(html.includes(`HEADING-${meta.id}-${index}`) && html.includes(`SUMMARY-${meta.id}-${index}`), `${meta.id} outline ${index}`);
      assert.ok(html.includes(`id="${meta.id}-part-${index}"`), `${meta.id} outline anchor ${index}`);
    }
    assert.ok(!html.includes('GATED-'), `${meta.id} teaser leaks gated content: ${html.match(/GATED-[A-Z]+/)?.[0]}`);
    assert.ok(html.includes(`<a class="primary" href="/#ai-for-ibm-i/${meta.id}">Unlock it by passing Unit ${gate.order} in the interactive track`), `${meta.id} unlock link`);
    assert.ok(hrefs(html).includes(`/ai-for-ibm-i/${gate.id}/`), `${meta.id} links the unit that unlocks it`);
    assert.ok(html.includes(`Opens after Unit ${gate.order}`));
  }
});

test('every unit page carries its badge, Course data, share image and neighbours', () => {
  published.forEach((meta, index) => {
    const html = unitPage(meta);
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1);
    assert.ok(html.includes(`<title>${escHtml(meta.seoTitle)} | learn-ibmi</title>`) && html.includes(`<link rel="canonical" href="${origin}/ai-for-ibm-i/${meta.id}/">`));
    assert.ok(html.includes(badgeEmblemSvg(badgeSpec(manifest, meta.id), { state: 'earned', width: 96 })), `${meta.id} emblem`);
    assert.ok(html.includes(`<strong>${escHtml(meta.badge.name)}</strong>`), `${meta.id} badge name`);
    assert.ok(html.includes(`<meta property="og:image" content="${origin}/og/ai-for-ibm-i/${meta.id}.png">`), `${meta.id} og:image`);
    const course = jsonLd(html).find((item) => item['@type'] === 'Course');
    assert.deepEqual(
      { name: course.name, description: course.description, provider: course.provider.name, level: course.educationalLevel, time: course.timeRequired, partOf: course.isPartOf.url },
      { name: meta.title, description: meta.metaDescription, provider: 'learn-ibmi', level: meta.level, time: `PT${meta.minutes}M`, partOf: `${origin}/ai-for-ibm-i/` },
    );
    const links = hrefs(html);
    assert.ok(links.includes('/ai-for-ibm-i/'), `${meta.id} links the hub`);
    if (index > 0) assert.ok(links.includes(`/ai-for-ibm-i/${published[index - 1].id}/`), `${meta.id} previous`);
    if (index < published.length - 1) assert.ok(links.includes(`/ai-for-ibm-i/${published[index + 1].id}/`), `${meta.id} next`);
    assert.ok(html.includes(`Unit ${meta.order} of ${published.length}`));
  });
});

test('no AI page shows quiz items or links to server routes, and unit text is escaped', () => {
  for (const [path, html] of pages) {
    assert.ok(!/QUIZ-(?:QUESTION|OPTION)/.test(html), `${path} shows quiz text`);
    assert.ok(!/-q\d+[ab]\b/.test(html) && !/-s\d+"/.test(html), `${path} shows quiz ids`);
    assert.ok(!hrefs(html).some((href) => /^\/(?:api|badge|\.netlify)\//.test(href)), `${path} links a server route`);
  }
  const unsafe = fixtureUnit(firstUnit);
  unsafe.sections[0].heading = '<script>alert(1)</script> & co';
  unsafe.sections[0].paragraphs = ['[api](/api/ai/config) [badge](/badge/abc123def) [js](javascript:alert(1)) [http](http://example.com) [ok](/topics/)'];
  const html = aiTrackPages({ manifest, units: [{ meta: firstUnit, unit: parseAiUnit(unsafe, firstUnit) }] }).find((page) => page.path === `/ai-for-ibm-i/${firstUnit.id}/`).html;
  assert.ok(!html.includes('<script>alert(1)</script>') && html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; co'));
  const anchors = hrefs(html);
  for (const blocked of ['/api/ai/config', '/badge/abc123def', 'javascript:alert(1)', 'http://example.com']) assert.ok(!anchors.includes(blocked), `${blocked} is not a link`);
  assert.ok(anchors.includes('/topics/'));
});

test('a planned unit gets no page and drops out of the hub and the neighbour links', () => {
  const planned = manifest.units[4];
  const base = { ...manifest, units: manifest.units.map((unit) => (unit.id === planned.id ? { ...unit, status: 'planned' } : unit)) };
  const track = fixtureTrack(publishedUnits(base.units), base);
  const built = new Map(aiTrackPages(track).map((page) => [page.path, page.html]));
  assert.ok(!built.has(`/ai-for-ibm-i/${planned.id}/`));
  assert.ok(!hrefs(built.get('/ai-for-ibm-i/')).includes(`/ai-for-ibm-i/${planned.id}/`));
  const before = manifest.units[3];
  const afterUnit = manifest.units[5];
  assert.ok(hrefs(built.get(`/ai-for-ibm-i/${before.id}/`)).includes(`/ai-for-ibm-i/${afterUnit.id}/`), 'the neighbour skips the planned unit');
  assert.ok(!hrefs(built.get(`/ai-for-ibm-i/${afterUnit.id}/`)).includes(`/ai-for-ibm-i/${planned.id}/`), 'no link to a page that does not exist');
});

test('a missing or invalid unit file stops the build with a clear message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-static-missing-'));
  try {
    assert.throws(() => loadAiTrack({ contentDir: dir }), new RegExp(`published unit "${firstUnit.id}" \\(Unit 1\\) has no content file`));
    writeFileSync(join(dir, `${firstUnit.id}.json`), '{ not json');
    assert.throws(() => loadAiTrack({ contentDir: dir }), /is not valid JSON/);
    writeFileSync(join(dir, `${firstUnit.id}.json`), JSON.stringify({ ...fixtureUnit(firstUnit), outcomes: [] }));
    assert.throws(() => loadAiTrack({ contentDir: dir }), /outcomes needs 3-6 items/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('the full static build with fixture units', () => {
  let work;
  let dist;
  let content;
  before(() => {
    work = mkdtempSync(join(tmpdir(), 'ai-static-build-'));
    dist = join(work, 'dist');
    content = join(work, 'content');
    mkdirSync(dist);
    mkdirSync(content);
    for (const meta of published) writeFileSync(join(content, `${meta.id}.json`), JSON.stringify(fixtureUnit(meta)));
    cpSync(join(root, 'index.html'), join(dist, 'index.html'));
    // Vite copies public/ into the build; the share images come from there.
    cpSync(join(root, 'public', 'og'), join(dist, 'og'), { recursive: true });
    generateSeoPages({ outDir: dist, aiContentDir: content });
  });
  after(() => rmSync(work, { recursive: true, force: true }));

  test('writes the AI pages, sitemap dates, the topics group and the MCP blog links', () => {
    const sitemap = readFileSync(join(dist, 'sitemap.xml'), 'utf8');
    assert.ok(sitemap.includes(`<loc>${origin}/ai-for-ibm-i/</loc><lastmod>`));
    for (const meta of published) {
      assert.ok(existsSync(join(dist, 'ai-for-ibm-i', meta.id, 'index.html')));
      assert.ok(sitemap.includes(`<loc>${origin}/ai-for-ibm-i/${meta.id}/</loc><lastmod>${meta.updatedAt}</lastmod>`), `${meta.id} sitemap date`);
    }
    const topics = readFileSync(join(dist, 'topics', 'index.html'), 'utf8');
    assert.ok(topics.includes(`<h2>${escHtml(manifest.track.subtitle)}</h2>`));
    for (const path of ['/ai-for-ibm-i/', ...published.map((meta) => `/ai-for-ibm-i/${meta.id}/`)]) assert.ok(topics.includes(`href="${path}"`), `topics links ${path}`);
    const blogs = JSON.parse(readFileSync(join(root, 'content', 'blogs.json'), 'utf8')).filter((blog) => /\bMCP\b/.test(blog.title));
    assert.ok(blogs.length >= 2, 'both MCP field notes are checked');
    for (const blog of blogs) {
      const html = readFileSync(join(dist, 'blogs', blog.id, 'index.html'), 'utf8');
      assert.ok(html.includes('<span>Related unit</span>') && hrefs(html).includes('/ai-for-ibm-i/mcp/'), `${blog.id} links the MCP unit`);
    }
  });

  test('passes the SEO checks, which reject server links, a lost badge name and a missing share image', () => {
    assert.equal(checkSeo({ dist, aiContentDir: content }).aiPages, published.length + 1);
    const mutate = (file, change, expected) => {
      const original = readFileSync(file, 'utf8');
      writeFileSync(file, change(original));
      try {
        assert.throws(() => checkSeo({ dist, aiContentDir: content }), expected);
      } finally {
        writeFileSync(file, original);
      }
    };
    const topics = join(dist, 'topics', 'index.html');
    mutate(topics, (html) => html.replace('</main>', '<a href="/badge/abc123def">badge</a></main>'), /must not link to \/api\/, \/badge\/ or \/\.netlify\//);
    mutate(join(dist, 'privacy', 'index.html'), (html) => html.replace('</main>', '<a href="/api/ai/config">api</a></main>'), /must not link/);
    const last = published.at(-1);
    mutate(join(dist, 'ai-for-ibm-i', last.id, 'index.html'), (html) => html.replaceAll(last.badge.name, 'Something else'), /missing the badge name/);
    mutate(join(dist, 'ai-for-ibm-i', firstUnit.id, 'index.html'), (html) => html.replace('</main>', `<p>${firstUnit.id}-q1a</p></main>`), /shows quiz item/);
    mutate(join(dist, 'ai-for-ibm-i', 'index.html'), (html) => html.replace(`href="/ai-for-ibm-i/${last.id}/"`, 'href="/topics/"'), new RegExp(`missing link to /ai-for-ibm-i/${last.id}/`));
    const image = join(dist, 'og', 'ai-for-ibm-i', `${firstUnit.id}.png`);
    const bytes = readFileSync(image);
    rmSync(image);
    try {
      assert.throws(() => checkSeo({ dist, aiContentDir: content }), /share image .* is missing/);
    } finally {
      writeFileSync(image, bytes);
    }
  });

  test('the answer-leak scan finds explanations in built files and skips without a key', async () => {
    const explanation = 'Keep the agent on the DEV partition so a wrong call can never touch production data.';
    const answers = { [`${firstUnit.id}-q1a`]: { correct: 2, explanation }, [`${firstUnit.id}-q1b`]: { correct: 0, explanation: 'Too short.' } };
    assert.deepEqual(findExplanationLeaks(dist, answers), []);
    const asset = join(dist, 'assets', 'chunk.js');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(asset, `export const x = ${JSON.stringify({ explanation })};`);
    const page = join(dist, 'topics', 'index.html');
    const original = readFileSync(page, 'utf8');
    writeFileSync(page, original.replace('</main>', `<p>${explanation.replace("'", '&#39;')}</p></main>`));
    try {
      assert.deepEqual(findExplanationLeaks(dist, answers).map((leak) => leak.file).sort((a, b) => a.localeCompare(b)), ['assets/chunk.js', 'topics/index.html']);
      assert.ok(findExplanationLeaks(dist, answers).every((leak) => leak.questionId === `${firstUnit.id}-q1a`), 'short explanations are not scanned');
    } finally {
      writeFileSync(page, original);
      rmSync(join(dist, 'assets'), { recursive: true, force: true });
    }
    assert.deepEqual(await checkAnswerLeaks({ dist, key: '' }), { status: 'skipped', reason: 'AI_ANSWERS_KEY is not set' });
    assert.deepEqual(await checkAnswerLeaks({ dist, key: 'unused', encFile: join(work, 'missing.mjs') }), { status: 'skipped', reason: 'netlify/lib/ai-answers.enc.mjs is not generated yet' });
  });
});

const pngSize = (bytes) => {
  assert.ok(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

test('share images exist for every published unit and the capstone at 1200 x 630', () => {
  const dir = join(root, 'public', 'og', 'ai-for-ibm-i');
  const ids = ogBadgeIds(manifest);
  assert.deepEqual(ids, [...published.map((meta) => meta.id), manifest.track.capstone.id]);
  assert.deepEqual(readdirSync(dir).sort(), ids.map((id) => `${id}.png`).sort(), 'one image per badge and no stale ones; run node scripts/render-ai-og.mjs');
  for (const id of ids) {
    const bytes = readFileSync(join(dir, `${id}.png`));
    assert.deepEqual(pngSize(bytes), [1200, 630], id);
    assert.ok(bytes.length > 10_000 && bytes.length < 400_000, `${id} is ${bytes.length} bytes`);
  }
});

test('the share image renderer draws a 1200 x 630 PNG and refuses unknown badges', () => {
  assert.deepEqual(pngSize(renderOgPng(manifest, manifest.track.capstone.id)), [1200, 630]);
  assert.throws(() => renderOgPng(manifest, 'agentic-ai'), /No badge "agentic-ai"/);
});
