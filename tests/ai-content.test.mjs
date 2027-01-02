// Content checks for the AI for IBM i track: unit files, quiz structure, links,
// reference hosts, Unit 1's fixed-format columns and, where they exist on this
// machine, the answer key. A missing unit file fails here on purpose.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAiUnit, publishedUnits } from '../lib/ai-track.mjs';
import { readAnswersKey } from '../scripts/check-seo.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const readJson = (...parts) => JSON.parse(readFileSync(join(root, ...parts), 'utf8'));
const manifest = readJson('content', 'ai-track.json');
const published = publishedUnits(manifest.units);
const encFile = join(root, 'netlify', 'lib', 'ai-answers.enc.mjs');
const answersDir = join(root, 'private', 'ai-track-answers');
const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)])) : []);
const problemList = (problems) => `\n- ${problems.join('\n- ')}`;

// Each published unit, read and checked once; later tests use the units that loaded.
const loaded = published.map((meta) => {
  const file = join(root, 'content', 'ai-track', `${meta.id}.json`);
  if (!existsSync(file)) return { meta, problem: `content/ai-track/${meta.id}.json is missing: Unit ${meta.order} is published in content/ai-track.json` };
  try {
    const raw = readFileSync(file, 'utf8');
    return { meta, unit: parseAiUnit(JSON.parse(raw), meta), raw };
  } catch (error) {
    return { meta, problem: `content/ai-track/${meta.id}.json: ${error.message}` };
  }
});
const units = loaded.filter((entry) => entry.unit);
const unitById = new Map(units.map((entry) => [entry.meta.id, entry.unit]));

test('every published unit has a content file that passes the unit check', () => {
  const problems = loaded.filter((entry) => entry.problem).map((entry) => entry.problem);
  assert.deepEqual(problems, [], `AI unit files are missing or invalid:${problemList(problems)}`);
});

test('Part 1 has 47 quiz slots, two variants each, with ids unique across units', () => {
  assert.equal(published.reduce((sum, unit) => sum + unit.questionCount, 0), 47, 'Part 1 question counts in content/ai-track.json must add up to 47');
  const missing = loaded.filter((entry) => !entry.unit).map((entry) => entry.meta.id);
  assert.deepEqual(missing, [], `Slots cannot be counted while these unit files are missing or invalid: ${missing.join(', ')}`);
  const seen = new Set();
  const problems = [];
  let slots = 0;
  for (const { meta, unit } of units) {
    for (const slot of unit.quiz.slots) {
      slots += 1;
      if (slot.variants.length !== 2) problems.push(`${slot.id} has ${slot.variants.length} variants; every slot needs exactly 2`);
      for (const id of [slot.id, ...slot.variants.map((variant) => variant.id)]) {
        if (!id.startsWith(`${meta.id}-`)) problems.push(`${id} must start with "${meta.id}-" so ids stay unique across units`);
        if (seen.has(id)) problems.push(`${id} is used more than once across the track`);
        seen.add(id);
      }
    }
  }
  assert.deepEqual(problems, [], `Quiz structure problems:${problemList(problems)}`);
  assert.equal(slots, 47);
});

// Fields the unit page, the static generator and the quiz render (AiUnit in app/ai-track/types.ts).
const FIELDS = {
  unit: ['id', 'intro', 'outcomes', 'takeaways', 'sections', 'caseStudy', 'tryIt', 'references', 'goDeeper', 'hinglish', 'revision', 'quiz'],
  unitCaseStudy: ['title', 'paragraphs', 'facts'],
  section: ['id', 'heading', 'summary', 'terms', 'plain', 'paragraphs', 'bullets', 'callout', 'code', 'codeLabel', 'codeNote', 'compare', 'flow', 'flowLabel', 'diagram', 'ibmiLens', 'caseStudy', 'links'],
  term: ['term', 'definition', 'example'],
  sectionCaseStudy: ['label', 'paragraphs', 'flow', 'flowLabel', 'code', 'codeLabel'],
  callout: ['label', 'text'],
  ibmiLens: ['title', 'text'],
  compare: ['label', 'left', 'right', 'note'],
  compareSide: ['label', 'code'],
  diagram: ['type', 'label', 'caption', 'nodes'],
  link: ['label', 'url'],
  reference: ['label', 'url', 'why'],
  tryIt: ['title', 'steps', 'check'],
  revision: ['points', 'mistake', 'scenario', 'answer', 'example'],
  example: ['label', 'code'],
  quiz: ['slots'],
  slot: ['id', 'sectionId', 'variants'],
  variant: ['id', 'question', 'code', 'options'],
};
const ANSWER_FIELDS = ['correct', 'correctIndex', 'answerIndex', 'answers', 'explanation', 'explanations', 'rationale'];

test('unit files hold only fields the readers render, and no answer fields anywhere', () => {
  const problems = [];
  const only = (value, kind, where) => {
    for (const key of Object.keys(value || {})) if (!FIELDS[kind].includes(key)) problems.push(`${where}: unknown field "${key}"`);
  };
  for (const { meta, unit } of units) {
    only(unit, 'unit', meta.id);
    if (unit.caseStudy) only(unit.caseStudy, 'unitCaseStudy', `${meta.id}.caseStudy`);
    only(unit.tryIt, 'tryIt', `${meta.id}.tryIt`);
    only(unit.revision, 'revision', `${meta.id}.revision`);
    if (unit.revision.example) only(unit.revision.example, 'example', `${meta.id}.revision.example`);
    unit.references.forEach((item, index) => only(item, 'reference', `${meta.id}.references[${index}]`));
    (unit.goDeeper || []).forEach((item, index) => only(item, 'reference', `${meta.id}.goDeeper[${index}]`));
    only(unit.quiz, 'quiz', `${meta.id}.quiz`);
    for (const slot of unit.quiz.slots) {
      only(slot, 'slot', slot.id);
      for (const variant of slot.variants) only(variant, 'variant', variant.id);
    }
    for (const section of unit.sections) {
      const where = `${meta.id}/${section.id}`;
      only(section, 'section', where);
      if (section.callout) only(section.callout, 'callout', `${where}.callout`);
      if (section.ibmiLens) only(section.ibmiLens, 'ibmiLens', `${where}.ibmiLens`);
      if (section.caseStudy) only(section.caseStudy, 'sectionCaseStudy', `${where}.caseStudy`);
      for (const item of section.terms || []) only(item, 'term', `${where}.terms`);
      if (section.diagram) only(section.diagram, 'diagram', `${where}.diagram`);
      if (section.compare) {
        only(section.compare, 'compare', `${where}.compare`);
        only(section.compare.left, 'compareSide', `${where}.compare.left`);
        only(section.compare.right, 'compareSide', `${where}.compare.right`);
      }
      (section.links || []).forEach((item, index) => only(item, 'link', `${where}.links[${index}]`));
    }
    // Answers live only in the encrypted key; revision.answer is the recap's reasoning, not a quiz answer.
    const visit = (value, path) => {
      if (Array.isArray(value)) value.forEach((item, index) => visit(item, `${path}[${index}]`));
      else if (value && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) {
          if (ANSWER_FIELDS.includes(key) || (key === 'answer' && path !== 'revision')) problems.push(`${meta.id}: "${path ? `${path}.` : ''}${key}" looks like an answer field`);
          visit(item, path ? `${path}.${key}` : key);
        }
      }
    };
    visit(unit, '');
  }
  assert.deepEqual(problems, [], `Unit file field problems:${problemList(problems)}`);
});

test('every published unit follows one case study through every section, in plain words', () => {
  const problems = [];
  for (const { meta, unit } of units) {
    if (!unit.caseStudy) problems.push(`${meta.id}: no unit-level caseStudy`);
    for (const section of unit.sections) {
      if (!section.plain) problems.push(`${meta.id}/${section.id}: no "In plain words" text`);
      if (!section.caseStudy) problems.push(`${meta.id}/${section.id}: no case study panel`);
    }
  }
  assert.deepEqual(problems, [], `Case study coverage:${problemList(problems)}`);
});

test('every section of a published unit defines its key terms, once per unit', () => {
  const problems = [];
  for (const { meta, unit } of units) {
    const seen = new Set();
    for (const section of unit.sections) {
      if (!section.terms?.length) problems.push(`${meta.id}/${section.id}: no key terms`);
      for (const { term } of section.terms || []) {
        if (seen.has(term.toLowerCase())) problems.push(`${meta.id}: "${term}" is defined twice`);
        seen.add(term.toLowerCase());
      }
    }
  }
  assert.deepEqual(problems, [], `Key term coverage:${problemList(problems)}`);
});

test('manifest, content and the generated trackCatalog agree', { skip: !existsSync(encFile) && 'netlify/lib/ai-answers.enc.mjs is not generated yet' }, async () => {
  const { trackCatalog, sealedAnswers } = await import(pathToFileURL(encFile).href);
  const stale = 'netlify/lib/ai-answers.enc.mjs is stale; run npm run answers:structure (or answers:encrypt)';
  const { track } = manifest;
  assert.equal(trackCatalog?.track?.id, track.id, stale);
  assert.equal(trackCatalog.track.title, track.title, stale);
  const { id, name, shortLabel, icon, requires } = trackCatalog.track.capstone || {};
  assert.deepEqual({ id, name, shortLabel, icon, requires }, { id: track.capstone.id, name: track.capstone.name, shortLabel: track.capstone.shortLabel, icon: track.capstone.icon, requires: track.capstone.requires }, `capstone: ${stale}`);
  assert.deepEqual(trackCatalog.units.map((unit) => unit.id), manifest.units.map((unit) => unit.id), `unit ids and order: ${stale}`);
  for (const meta of manifest.units) {
    const unit = trackCatalog.units.find((item) => item.id === meta.id);
    for (const key of ['order', 'status', 'title', 'shortTitle', 'level', 'minutes', 'questionCount']) assert.equal(unit[key], meta[key], `${meta.id}.${key}: ${stale}`);
    assert.deepEqual({ name: unit.badge?.name, shortLabel: unit.badge?.shortLabel, icon: unit.badge?.icon }, { name: meta.badge.name, shortLabel: meta.badge.shortLabel, icon: meta.badge.icon }, `${meta.id}.badge: ${stale}`);
    const content = unitById.get(meta.id);
    if (meta.status === 'published' && !content) continue; // reported by the first test
    const slots = content && meta.status === 'published' ? content.quiz.slots.map((slot) => ({ id: slot.id, sectionId: slot.sectionId, variants: slot.variants.map((variant) => variant.id) })) : [];
    assert.deepEqual(unit.slots, slots, `${meta.id} slots, sections and variants: ${stale}`);
  }
  assert.equal(sealedAnswers?.v, 1);
  assert.equal(sealedAnswers.alg, 'A256GCM');
  assert.match(sealedAnswers.kid, /^[0-9a-f]{8}$/);
  for (const field of ['iv', 'tag', 'data']) assert.equal(typeof sealedAnswers[field], 'string', `sealedAnswers.${field}`);
});

// Every page the static build writes, with the anchors a link may target (null: none).
const blogs = readJson('content', 'blogs.json');
const lessons = readJson('content', 'lessons.json');
const sitePages = new Map([
  ['/topics/', null],
  ['/blogs/', null],
  ['/ai-for-ibm-i/', null],
  ...blogs.map((blog) => [`/blogs/${blog.id}/`, new Set(blog.sections.map((section) => section.id))]),
  ...lessons.map((lesson) => [`/learn/${lesson.id}/`, new Set(lesson.sections.map((_, index) => `section-${index + 1}`))]),
  ...[...readJson('content', 'chapters.json').map((chapter) => chapter.id), 'common-issues', 'coding-exercises'].map((id) => [`/${id}/`, null]),
  ...['sql', 'rpgle', 'files', 'compare', 'errors', 'codes'].map((section) => [`/guides/sql-file-ops/${section}/`, null]),
  ...published.map((meta) => [`/ai-for-ibm-i/${meta.id}/`, new Set(unitById.get(meta.id)?.sections.map((section) => section.id) || [])]),
]);

/** Why an internal link is wrong, or '' when it resolves. https links are checked elsewhere. */
function internalLinkProblem(url) {
  if (url.startsWith('https://')) return '';
  if (!url.startsWith('/') || url.startsWith('//')) return 'is neither an https:// link nor a site path';
  if (/^\/(?:api|badge|\.netlify)(?:[/?#]|$)/.test(url)) return 'points at a server route (/api/, /badge/ or /.netlify/)';
  const [path, hash, extra] = url.split('#');
  if (extra !== undefined || path.includes('?')) return 'has a stray # or a query string';
  if (path === '/') {
    // A root fragment opens the interactive app; only AI track routes are allowed.
    const [track, unitId, sectionId, more] = String(hash).split('/');
    if (track !== 'ai-for-ibm-i' || more !== undefined) return 'is a root link; only /#ai-for-ibm-i[/<unit>[/<section>]] may open the app';
    if (unitId !== undefined && !published.some((meta) => meta.id === unitId)) return `opens unknown unit "${unitId}"`;
    const sections = unitById.get(unitId)?.sections.map((section) => section.id) || [];
    if (sectionId !== undefined && ![...sections, 'unit-quiz', 'try-it', 'references'].includes(sectionId)) return `opens unknown section "${sectionId}"`;
    return '';
  }
  if (!sitePages.has(path)) return 'is not a page on this site (use /blogs/<slug>/, /learn/<lesson>/, /topics/ or /ai-for-ibm-i/<unit>/, with the trailing slash)';
  if (hash !== undefined && !sitePages.get(path)?.has(hash)) return `has an anchor #${hash} that the page does not have`;
  return '';
}

/** Every link in a unit: section links, goDeeper, references and inline [text](url) in prose. */
function unitLinks(unit) {
  const links = [];
  for (const section of unit.sections) for (const link of section.links || []) links.push({ where: `${section.id} links`, url: link.url });
  for (const link of unit.goDeeper || []) links.push({ where: 'goDeeper', url: link.url });
  for (const link of unit.references) links.push({ where: 'references', url: link.url });
  const visit = (value, path) => {
    if (typeof value === 'string') for (const match of value.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) links.push({ where: `${path} (inline)`, url: match[1] });
    else if (Array.isArray(value)) value.forEach((item, index) => visit(item, `${path}[${index}]`));
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (key !== 'code') visit(item, path ? `${path}.${key}` : key);
  };
  visit(unit, '');
  return links;
}

test('internal links in unit files point at pages that exist', () => {
  const problems = [];
  for (const { meta, unit } of units) {
    for (const { where, url } of unitLinks(unit)) {
      const problem = internalLinkProblem(url);
      if (problem) problems.push(`${meta.id} ${where}: ${url} ${problem}`);
    }
  }
  assert.deepEqual(problems, [], `Broken or forbidden internal links:${problemList(problems)}`);
});

const ALLOWED_HOSTS = ['ibm.com', 'ibm.github.io', 'github.com', 'codefori.github.io', 'mapepire-ibmi.github.io', 'modelcontextprotocol.io', 'anthropic.com', 'claude.com', 'openai.com', 'agents.md', 'agentskills.io', 'itjungle.com', 'youtube.com', 'owasp.org', 'ibm-d95bab6e.mintlify.app', 'chatgpt.com', 'w3.org', 'json-schema.org', 'ietf.org'];
const allowedHost = (host) => ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));

test('reference hosts come from the allowlist', () => {
  const problems = [];
  for (const { meta, unit } of units) {
    for (const [list, items] of [['references', unit.references], ['goDeeper', (unit.goDeeper || []).filter((item) => item.url.startsWith('https://'))]]) {
      for (const item of items) {
        const host = new URL(item.url).hostname.toLowerCase();
        if (!allowedHost(host)) problems.push(`${meta.id} ${list}: ${host} (${item.url}) is not an allowed reference host`);
      }
    }
  }
  assert.deepEqual(problems, [], `Reference hosts outside the allowlist:${problemList(problems)}`);
});

// Fixed-format RPG IV columns (1-based): C-specs and F-specs as IBM documents them.
const column = (line, at) => line[at - 1] ?? ' ';
const columns = (line, from, to) => line.slice(from - 1, to).padEnd(to - from + 1);
const INDICATOR = /^(?:0[1-9]|[1-9][0-9]|K[A-NP-Y]|L[1-9R]|MR|H[1-9]|O[A-GV]|RT|U[1-8]|1P)$/;
const EXTENDED_FACTOR_2 = new Set(['EVAL', 'EVALR', 'EVAL-CORR', 'IF', 'ELSEIF', 'DOW', 'DOU', 'WHEN', 'FOR', 'RETURN', 'CALLP', 'SORTA', 'ON-ERROR', 'DSPLY', 'XML-INTO', 'XML-SAX', 'DATA-INTO']);
const DEVICES = new Set(['DISK', 'PRINTER', 'WORKSTN', 'SPECIAL', 'SEQ']);

function cSpecProblems(line) {
  const problems = [];
  const control = columns(line, 7, 8);
  if (control.trim() && !/^(?:L[0-9R]|SR|AN|OR)$/.test(control)) problems.push('columns 7-8 must be blank or a control level');
  const conditioning = columns(line, 9, 11);
  if (conditioning.trim() && !(/^[ N]$/.test(conditioning[0]) && INDICATOR.test(conditioning.slice(1)))) problems.push('columns 9-11 must be blank or a conditioning indicator');
  const factor1 = columns(line, 12, 25);
  if (factor1.trim() && factor1[0] === ' ') problems.push('factor 1 must start in column 12');
  const opcode = columns(line, 26, 35);
  if (!opcode.trim() || opcode[0] === ' ' || column(line, 25) !== ' ') problems.push('the operation code must start in column 26');
  const operation = opcode.trim().replace(/\(.*$/, '').toUpperCase();
  const extended = EXTENDED_FACTOR_2.has(operation);
  const factor2 = extended ? columns(line, 36, 80) : columns(line, 36, 49);
  if (factor2.trim() && (factor2[0] === ' ' || column(line, 35) !== ' ')) problems.push('factor 2 must start in column 36');
  if (!extended) {
    const result = columns(line, 50, 63);
    if (result.trim() && (result[0] === ' ' || column(line, 49) !== ' ')) problems.push('the result field must start in column 50');
    for (const at of [71, 73, 75]) {
      const indicator = columns(line, at, at + 1);
      if (indicator.trim() && !INDICATOR.test(indicator)) problems.push(`columns ${at}-${at + 1} must hold a resulting indicator`);
    }
    for (const match of line.matchAll(/(?<=\s)(?:99|LR)(?=\s|$)/g)) {
      if (match.index >= 63 && match.index !== 70) problems.push(`resulting indicator ${match[0]} must sit in columns 71-72`);
    }
    if (columns(line, 77, 80).trim()) problems.push('columns 77-80 must be blank');
  }
  return problems;
}

function fSpecProblems(line) {
  const problems = [];
  if (!/^[A-Z#$@][A-Z0-9#$@_]* *$/i.test(columns(line, 7, 16))) problems.push('the file name must start in column 7 and end by column 16');
  if (!'IUOC'.includes(column(line, 17))) problems.push('the file type (I, U, O or C) belongs in column 17');
  if (!' FPSRT'.includes(column(line, 18))) problems.push('the file designation (F for full procedural) belongs in column 18');
  if (!/^[ E][ A][ AD]$/.test(columns(line, 19, 21))) problems.push('columns 19-21 hold only end-of-file, addition and sequence codes');
  if (!'EF'.includes(column(line, 22))) problems.push('the file format (E or F) belongs in column 22');
  if (column(line, 22) === 'E' && columns(line, 23, 33).trim()) problems.push('an externally described file leaves columns 23-33 blank');
  if (!' KA'.includes(column(line, 34))) problems.push('the record address type (K for keyed) belongs in column 34');
  if (!' IT'.includes(column(line, 35))) problems.push('column 35 holds only the file organization');
  if (!DEVICES.has(columns(line, 36, 42).trim()) || column(line, 36) === ' ') problems.push('the device (DISK, PRINTER, WORKSTN, SPECIAL or SEQ) must start in column 36');
  return problems;
}

test('Unit 1 fixed-format RPG keeps its column positions', () => {
  const first = published[0];
  const unit = unitById.get(first.id);
  assert(unit, `content/ai-track/${first.id}.json is missing or invalid, so its fixed-format columns cannot be checked`);
  // The fixed-format side of each compare: labelled "fixed", or RPG specs without **FREE.
  const looksFixed = (side) => /fixed/i.test(side.label) || (!/\*\*FREE/i.test(side.code) && /^[ 0-9]{5}[CF] /m.test(side.code));
  const lines = unit.sections
    .flatMap((section) => (section.compare ? [section.compare.left, section.compare.right] : []))
    .filter(looksFixed)
    .flatMap((side) => side.code.split(/\r?\n/));
  const specs = lines.filter((line) => /^[ 0-9]{5}[CF]/.test(line) && column(line, 7) !== '*');
  assert(specs.some((line) => column(line, 6) === 'C'), `${first.id}: a compare needs fixed-format C-spec lines (C in column 6) to check`);
  const problems = [];
  for (const line of lines) if (/\t/.test(line)) problems.push(`uses a tab; fixed-format columns need spaces: "${line}"`);
  for (const line of specs) {
    for (const problem of column(line, 6) === 'C' ? cSpecProblems(line) : fSpecProblems(line)) problems.push(`${problem}: "${line}"`);
  }
  assert.deepEqual(problems, [], `${first.id}: fixed-format column problems:${problemList(problems)}`);
});

// Explanations must survive the server shuffling the options for every attempt.
const POSITION_REFERENCES = [
  /\b[Oo]ptions?\s+[A-D]\b/,
  /\b[Oo]ptions?\s+[1-4]\b/,
  /\b[Oo]ptions?\s+[a-d](?=\s*(?:[.,;:!?)]|$|is\b|was\b|and\b|or\b))/,
  /\b(?:[Aa]nswer|[Cc]hoice)\s+[A-D]\b/,
  /\b(?:first|second|third|fourth|last|final|top|bottom)\s+(?:option|choice)s?\b/i,
  /(?:^|\s)\(?[A-Da-d]\)(?=[\s,.;:!?]|$)/,
  /\b[A-D]\s+is\s+(?:the\s+)?(?:correct|right|wrong|incorrect|best)\b/,
];
const publicText = [readFileSync(join(root, 'content', 'ai-track.json'), 'utf8'), ...units.map((entry) => entry.raw)].join('\n');

/** Problems with one unit's answers: coverage, indexes, explanation wording and spread. */
function answerProblems(unit, answers, label) {
  const problems = [];
  const variants = unit.quiz.slots.flatMap((slot) => slot.variants);
  const indexes = [];
  for (const variant of variants) {
    const entry = answers[variant.id];
    if (!entry || typeof entry !== 'object') {
      problems.push(`${label}: ${variant.id} has no answer`);
      continue;
    }
    for (const key of Object.keys(entry)) if (!['correct', 'explanation'].includes(key)) problems.push(`${label}: ${variant.id} has an unknown field "${key}"`);
    if (Number.isInteger(entry.correct) && entry.correct >= 0 && entry.correct <= 3) indexes.push(entry.correct);
    else problems.push(`${label}: ${variant.id} needs "correct" as a whole number 0-3`);
    const text = typeof entry.explanation === 'string' ? entry.explanation.trim() : '';
    if (!text) problems.push(`${label}: ${variant.id} needs an explanation`);
    const position = POSITION_REFERENCES.find((pattern) => pattern.test(text));
    if (position) problems.push(`${label}: ${variant.id} explanation names an option by letter or position (${position}); options are shuffled per attempt`);
    if (text.length >= 25 && publicText.includes(text)) problems.push(`${label}: ${variant.id} explanation is copied into a public content file`);
  }
  if (indexes.length > 1 && new Set(indexes).size === 1) problems.push(`${label}: every correct answer in ${unit.id} is index ${indexes[0]}; spread them across positions`);
  return problems;
}

const answerFiles = existsSync(answersDir) ? readdirSync(answersDir).filter((name) => name.endsWith('.json')) : [];

test('local answer files cover every variant with a sound explanation', { skip: answerFiles.length === 0 && 'no private/ai-track-answers/*.json on this machine' }, () => {
  const problems = [];
  for (const name of answerFiles) if (!published.some((meta) => `${meta.id}.json` === name)) problems.push(`private/ai-track-answers/${name} matches no published unit`);
  for (const { meta, unit } of units) {
    const label = `private/ai-track-answers/${meta.id}.json`;
    if (!answerFiles.includes(`${meta.id}.json`)) {
      problems.push(`${label} is missing`);
      continue;
    }
    const answers = JSON.parse(readFileSync(join(answersDir, `${meta.id}.json`), 'utf8'));
    const ids = new Set(unit.quiz.slots.flatMap((slot) => slot.variants.map((variant) => variant.id)));
    for (const id of Object.keys(answers)) if (!ids.has(id)) problems.push(`${label}: ${id} is not a question in ${meta.id}`);
    problems.push(...answerProblems(unit, answers, label));
  }
  assert.deepEqual(problems, [], `Answer file problems:${problemList(problems)}`);
});

const answersKey = readAnswersKey();

test('the encrypted answer key opens with AI_ANSWERS_KEY and matches the content', { skip: (!answersKey && 'AI_ANSWERS_KEY is not set') || (!existsSync(encFile) && 'netlify/lib/ai-answers.enc.mjs is not generated yet') }, async () => {
  // Imported only here, so this file runs before the backend modules exist.
  const { answersKeyId, decryptAnswers } = await import(pathToFileURL(join(root, 'netlify', 'lib', 'answers.mjs')).href);
  const { sealedAnswers } = await import(pathToFileURL(encFile).href);
  assert.equal(sealedAnswers.kid, answersKeyId(answersKey), 'AI_ANSWERS_KEY is not the key netlify/lib/ai-answers.enc.mjs was sealed with; re-run npm run answers:encrypt');
  const answers = decryptAnswers(answersKey, sealedAnswers);
  const problems = [];
  const known = new Set(units.flatMap(({ unit }) => unit.quiz.slots.flatMap((slot) => slot.variants.map((variant) => variant.id))));
  for (const id of Object.keys(answers)) if (!known.has(id)) problems.push(`sealed answers: ${id} is not a question in any unit file`);
  for (const { unit } of units) problems.push(...answerProblems(unit, answers, 'sealed answers'));
  // When this machine also has the plaintext files, the sealed copy must match them exactly.
  if (units.length && units.every(({ meta }) => answerFiles.includes(`${meta.id}.json`))) {
    const plaintext = Object.assign({}, ...units.map(({ meta }) => JSON.parse(readFileSync(join(answersDir, `${meta.id}.json`), 'utf8'))));
    try {
      assert.deepEqual(answers, plaintext);
    } catch {
      problems.push('sealed answers differ from private/ai-track-answers/*.json; re-run npm run answers:encrypt');
    }
  }
  assert.deepEqual(problems, [], `Encrypted answer key problems:${problemList(problems)}`);
});

test('no browser or public file mentions the private answers', () => {
  const hits = ['app', 'lib', 'public']
    .flatMap((dir) => walk(join(root, dir)))
    .filter((file) => {
      const bytes = readFileSync(file);
      return bytes.includes('ai-answers') || bytes.includes('private/ai-track-answers');
    })
    .map((file) => relative(root, file).split(sep).join('/'));
  assert.deepEqual(hits, [], 'Files under app/, lib/ or public/ must not mention ai-answers or private/ai-track-answers');
});
