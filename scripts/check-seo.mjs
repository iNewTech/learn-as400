import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { AI_TRACK_ID, aiTrackPath, nextUnit, previousUnit, publishedUnits } from '../lib/ai-track.mjs';

const origin = 'https://learn-as400.netlify.app';
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultDist = join(repoRoot, 'netlify-dist');
const defaultAiContentDir = join(repoRoot, 'content', 'ai-track');
const decode = (text) => text.replaceAll('&amp;', '&');
const escHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hrefs = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((match) => decode(match[1]));
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
// Server routes that static pages must never link to.
const BLOCKED_PATH = /^\/(?:api|badge|\.netlify)(?:\/|$)/;
// Traces of a rendered answer key: the study guide's answer block and raw answer fields.
const ANSWER_MARKERS = [/Show answer key/i, /<ol type="A">/i, /class="answer"/, /\bdata-(?:correct|answer)\b/i, /"(?:correct|correctIndex|answerIndex|explanation|rationale)"\s*:/];
// Built files the explanation scan reads.
const SCANNED_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.json', '.css', '.map', '.txt', '.xml', '.svg', '.webmanifest']);

/** Slot and variant ids of a unit content file, when it is there to read. */
function quizIds(aiContentDir, unitId) {
  const file = join(aiContentDir, `${unitId}.json`);
  if (!existsSync(file)) return [];
  const slots = JSON.parse(readFileSync(file, 'utf8')).quiz?.slots;
  return Array.isArray(slots) ? slots.flatMap((slot) => [slot?.id, ...(slot?.variants || []).map((variant) => variant?.id)]).filter((id) => typeof id === 'string' && id) : [];
}

function checkAiPages({ dist, urls, sitemap, read, aiContentDir }) {
  const manifest = JSON.parse(readFileSync(join(repoRoot, 'content', 'ai-track.json'), 'utf8'));
  const published = publishedUnits(manifest.units);
  const hubPath = aiTrackPath();
  const hubUrl = `${origin}${hubPath}`;
  assert(urls.includes(hubUrl), `Sitemap must list the AI track hub ${hubPath}`);
  const hub = read(hubPath);
  const hubLinks = hrefs(hub);
  assert(hubLinks.includes(`/#${AI_TRACK_ID}`), `${hubPath}: missing link into the interactive track (/#${AI_TRACK_ID})`);
  const collection = [...hub.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].flatMap((match) => JSON.parse(match[1])).find((item) => item['@type'] === 'CollectionPage');
  assert.equal(collection?.hasPart?.filter((part) => part['@type'] === 'Course').length, published.length, `${hubPath}: CollectionPage must list every published unit as a Course`);
  for (const marker of ANSWER_MARKERS) assert(!marker.test(hub), `${hubPath}: contains an answer marker ${marker}`);
  for (const unit of published) {
    const path = aiTrackPath(unit.id);
    const url = `${origin}${path}`;
    assert(urls.includes(url), `Sitemap must list ${path}`);
    assert(sitemap.includes(`<loc>${url}</loc><lastmod>${unit.updatedAt}</lastmod>`), `${path}: sitemap lastmod must be ${unit.updatedAt}`);
    assert(hubLinks.includes(path), `${hubPath}: missing link to ${path}`);
    const html = read(path);
    const links = hrefs(html);
    assert(html.includes(escHtml(unit.badge.name)), `${path}: missing the badge name "${unit.badge.name}"`);
    assert(html.includes('<svg'), `${path}: missing the badge emblem`);
    assert(links.some((href) => href === `/#${AI_TRACK_ID}/${unit.id}` || href.startsWith(`/#${AI_TRACK_ID}/${unit.id}/`)), `${path}: missing link into the interactive track (/#${AI_TRACK_ID}/${unit.id})`);
    assert(links.includes(hubPath), `${path}: missing link to the AI track hub`);
    for (const neighbour of [previousUnit(published, unit.id), nextUnit(published, unit.id)].filter(Boolean)) {
      assert(links.includes(aiTrackPath(neighbour.id)), `${path}: missing link to the neighbouring unit ${aiTrackPath(neighbour.id)}`);
    }
    for (const marker of ANSWER_MARKERS) assert(!marker.test(html), `${path}: contains an answer marker ${marker}`);
    for (const id of quizIds(aiContentDir, unit.id)) assert(!html.includes(id), `${path}: shows quiz item ${id}`);
    const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
    assert.equal(image, `${origin}/og/${AI_TRACK_ID}/${unit.id}.png`, `${path}: og:image must be the unit's share image`);
    assert(existsSync(join(dist, 'og', AI_TRACK_ID, `${unit.id}.png`)), `${path}: share image /og/${AI_TRACK_ID}/${unit.id}.png is missing; run node scripts/render-ai-og.mjs`);
    const course = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].flatMap((match) => JSON.parse(match[1])).find((item) => item['@type'] === 'Course');
    assert(course?.provider?.name === 'learn-ibmi' && course.educationalLevel === unit.level && course.timeRequired === `PT${unit.minutes}M` && course.isPartOf?.url === hubUrl, `${path}: Course structured data needs provider, educationalLevel, timeRequired and isPartOf`);
  }
  return published.length + 1;
}

/**
 * The crawlable-page checks. Throws an AssertionError on the first problem.
 * `dist` is the built site; `aiContentDir` holds the AI unit files whose quiz
 * ids must never appear on a page.
 */
export function checkSeo({ dist = defaultDist, aiContentDir = defaultAiContentDir } = {}) {
  const root = dist;
  const sitemap = readFileSync(resolve(root, 'sitemap.xml'), 'utf8');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert(urls.length > 1, 'Sitemap must contain real pages');
  assert.equal(new Set(urls).size, urls.length, 'Duplicate sitemap URLs');
  const titleSet = new Set();
  const descriptions = new Set();
  const pageFile = (path) => resolve(root, `.${path}`, path.endsWith('/') ? 'index.html' : '');
  const read = (path) => readFileSync(pageFile(path), 'utf8');
  // The home page, the two library indexes and the AI hub carry no Quick Revision of their own.
  const revisionExempt = ['/', '/topics/', '/blogs/', aiTrackPath()];

  for (const url of urls) {
    const page = new URL(url);
    assert.equal(page.origin, origin);
    assert.equal(page.hash, '', 'Sitemap must not contain hash routes');
    const file = pageFile(page.pathname);
    assert(existsSync(file), `Missing HTML for ${url}`);
    const html = readFileSync(file, 'utf8');
    if (!revisionExempt.includes(page.pathname)) {
      const revision = html.indexOf('<details class="quick-revision">');
      assert(revision >= 0, `${url}: missing revision recap`);
      const checkpoint = html.indexOf('<h2>Practice checkpoint</h2>');
      if (checkpoint >= 0) assert(revision < checkpoint, `${url}: revision must precede the checkpoint`);
    }
    if (page.pathname.startsWith('/blogs/') && page.pathname !== '/blogs/') {
      assert(html.includes('In 30 seconds'), `${url}: missing overview`);
      assert(html.includes('aria-label="Article sections"'), `${url}: missing contents navigation`);
      assert(html.includes('min read'), `${url}: missing reading estimate`);
      assert(html.includes('class="blog-next-article"'), `${url}: missing next article`);
      assert(!html.includes('class="learning-section"'), `${url}: stale article renderer`);
    }
    if (page.pathname.startsWith('/guides/sql-file-ops/')) {
      assert(html.includes('<h2>Practice checkpoint</h2>'), `${url}: missing reference quiz`);
      assert(html.includes('Answer these questions in the interactive study app'), `${url}: missing interactive practice link`);
    }
    const canonicals = [...html.matchAll(/<link rel="canonical" href="([^"]+)"/g)];
    assert.equal(canonicals.length, 1, `${url}: requires exactly one canonical`);
    assert.equal(canonicals[0][1], url, `${url}: canonical mismatch`);
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1, `${url}: requires one main heading`);
    assert(!/<meta[^>]+content="[^"]*noindex/i.test(html), `${url}: unexpectedly excluded from indexing`);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    assert(title && description, `${url}: missing title or description`);
    assert(!titleSet.has(title), `${url}: duplicate title`);
    assert(!descriptions.has(description), `${url}: duplicate description`);
    titleSet.add(title);
    descriptions.add(description);
    for (const match of html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)) JSON.parse(match[1]);
    for (const match of html.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
      const target = new URL(decode(match[1]), url);
      if (target.origin !== origin) continue;
      assert(!BLOCKED_PATH.test(target.pathname), `${url}: links to ${target.pathname}; pages must not link to /api/, /badge/ or /.netlify/`);
      assert(existsSync(pageFile(target.pathname)), `${url}: broken internal link ${target.pathname}`);
      // Root fragments are the interactive app's routes; reader-page anchors must exist.
      if (target.hash && target.pathname !== '/') {
        const targetHtml = readFileSync(pageFile(target.pathname), 'utf8');
        assert(targetHtml.includes(`id="${target.hash.slice(1)}"`), `${url}: missing anchor ${target.href}`);
      }
    }
  }
  const library = read('/topics/');
  for (const url of urls) {
    const path = new URL(url).pathname;
    if (path !== '/topics/') assert(library.includes(`href="${path}"`), `Topic library does not link to ${path}`);
  }
  const aiPages = checkAiPages({ dist: root, urls, sitemap, read, aiContentDir });
  // No page, listed in the sitemap or not, may send readers to the functions, badge pages or Netlify internals.
  for (const file of walk(root).filter((path) => path.endsWith('.html'))) {
    const pagePath = `/${relative(root, file).split(sep).join('/')}`.replace(/(^|\/)index\.html$/, '$1');
    for (const href of hrefs(readFileSync(file, 'utf8'))) {
      const target = URL.canParse(href, `${origin}${pagePath}`) ? new URL(href, `${origin}${pagePath}`) : null;
      assert(!(target?.origin === origin && BLOCKED_PATH.test(target.pathname)), `${pagePath}: links to ${target?.pathname}; pages must not link to /api/, /badge/ or /.netlify/`);
    }
  }
  const privacyFile = pageFile('/privacy/');
  assert(existsSync(privacyFile), 'Missing privacy page');
  assert(!urls.includes(`${origin}/privacy/`), 'The privacy page stays out of the sitemap');
  const privacy = readFileSync(privacyFile, 'utf8');
  assert.equal((privacy.match(/<h1[ >]/g) || []).length, 1, 'Privacy page requires one main heading');
  assert(privacy.includes(`<link rel="canonical" href="${origin}/privacy/">`), 'Privacy page canonical mismatch');
  assert(privacy.includes('<meta name="robots" content="noindex,follow">'), 'Privacy page must stay out of search results');
  for (const name of ['Microsoft Clarity', 'Netlify', 'LinkedIn', 'Supabase']) assert(privacy.includes(name), `Privacy page must name ${name}`);
  for (const match of privacy.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
    const target = new URL(decode(match[1]), `${origin}/privacy/`);
    if (target.origin === origin) assert(existsSync(pageFile(target.pathname)), `Privacy page: broken internal link ${target.pathname}`);
  }
  assert(readFileSync(resolve(root, 'robots.txt'), 'utf8').includes(`${origin}/sitemap.xml`));
  return { pages: urls.length, aiPages };
}

/** AI_ANSWERS_KEY from the environment or a line in .env.local; '' when absent. Never logged. */
export function readAnswersKey({ env = process.env, envFile = join(repoRoot, '.env.local') } = {}) {
  const fromEnv = typeof env.AI_ANSWERS_KEY === 'string' ? env.AI_ANSWERS_KEY.trim() : '';
  if (fromEnv || !existsSync(envFile)) return fromEnv;
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?AI_ANSWERS_KEY\s*=\s*(.*)$/.exec(line);
    if (match) return match[1].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return '';
}

/**
 * Every place a quiz explanation of 25 or more characters shows up in a built
 * file, as written, HTML-escaped or JSON-escaped. Reports question ids and
 * files only, never the explanation text.
 */
export function findExplanationLeaks(dist, answers) {
  const needles = Object.entries(answers || {}).flatMap(([questionId, entry]) => {
    const text = typeof entry?.explanation === 'string' ? entry.explanation.trim() : '';
    return text.length < 25 ? [] : [...new Set([text, escHtml(text), JSON.stringify(text).slice(1, -1)])].map((form) => ({ questionId, form }));
  });
  const leaks = new Map();
  for (const file of walk(dist)) {
    if (!SCANNED_EXTENSIONS.has(extname(file))) continue;
    const content = readFileSync(file, 'utf8');
    for (const { questionId, form } of needles) {
      const where = relative(dist, file).split(sep).join('/');
      if (content.includes(form)) leaks.set(`${questionId} ${where}`, { questionId, file: where });
    }
  }
  return [...leaks.values()];
}

/**
 * With AI_ANSWERS_KEY present, open the encrypted answer key and fail if any
 * explanation reached the built site. Skips (with a reason) when the key or
 * the generated module is missing, so it also runs before the backend exists.
 */
export async function checkAnswerLeaks({ dist = defaultDist, key = readAnswersKey(), encFile = join(repoRoot, 'netlify', 'lib', 'ai-answers.enc.mjs'), answersModule = join(repoRoot, 'netlify', 'lib', 'answers.mjs') } = {}) {
  if (!key) return { status: 'skipped', reason: 'AI_ANSWERS_KEY is not set' };
  if (!existsSync(encFile)) return { status: 'skipped', reason: 'netlify/lib/ai-answers.enc.mjs is not generated yet' };
  assert(existsSync(answersModule), 'netlify/lib/answers.mjs is missing, so the encrypted answer key cannot be opened');
  // Imported here, not at the top, so the page checks run before the backend files exist.
  const { decryptAnswers } = await import(pathToFileURL(answersModule).href);
  const { sealedAnswers } = await import(pathToFileURL(encFile).href);
  let answers;
  try {
    answers = decryptAnswers(key, sealedAnswers);
  } catch {
    throw new Error('AI_ANSWERS_KEY does not open netlify/lib/ai-answers.enc.mjs. Re-run npm run answers:encrypt with the current key.');
  }
  const explanations = Object.values(answers || {}).filter((entry) => typeof entry?.explanation === 'string' && entry.explanation.trim().length >= 25).length;
  assert(explanations > 0, 'The encrypted answer key holds no explanations to scan for');
  const leaks = findExplanationLeaks(dist, answers);
  assert.equal(leaks.length, 0, `Quiz explanations reached the built site: ${leaks.map((leak) => `${leak.questionId} in ${leak.file}`).join(', ')}`);
  return { status: 'checked', explanations };
}

const isMain = (() => {
  try {
    return realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (isMain) {
  // --dist and --ai-content exist for checking a scratch build; the build uses the defaults.
  const { values } = parseArgs({ options: { dist: { type: 'string' }, 'ai-content': { type: 'string' } } });
  const dist = values.dist ? resolve(values.dist) : defaultDist;
  const summary = checkSeo({ dist, aiContentDir: values['ai-content'] ? resolve(values['ai-content']) : defaultAiContentDir });
  const answers = await checkAnswerLeaks({ dist });
  console.log(`SEO checks passed: ${summary.pages} crawlable HTML pages, unique metadata, canonicals, structured data and internal links.`);
  console.log(`AI track: ${summary.aiPages} pages checked; answer-leak scan ${answers.status === 'checked' ? `passed for ${answers.explanations} explanations` : `skipped (${answers.reason})`}.`);
}
