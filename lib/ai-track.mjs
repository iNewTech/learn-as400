// Pure rules for the gated "AI for IBM i Developer / Engineer" track: pass
// marks, saved progress, unlocks and the unit content check. No window, no env
// and no imports, so node tests, the static generator, the browser and the
// Netlify functions all share one copy. It never reads or writes the study
// app's checkpoint record.

export const AI_TRACK_ID = 'ai-for-ibm-i';
export const AI_TRACK_STORAGE_KEY = 'learn-as400-ai-track-v1';
export const AI_QUIZ_DRAFT_PREFIX = 'learn-as400-ai-quiz-';
export const AI_AUTH_RETURN_KEY = 'learn-as400-ai-auth-return';
export const AI_TRACK_CHANGE_EVENT = 'learn-as400:ai-track-change';
export const AI_AUTH_SETTLED_EVENT = 'learn-as400:ai-auth-settled';
export const MIN_QUESTIONS = 4;
export const MAX_QUESTIONS = 10;
export const OPTIONS_PER_QUESTION = 4;
export const RESERVED_SECTION_IDS = ['checkpoint', 'blog-title', 'blog-overview-title', 'unit-quiz', 'try-it', 'references', 'go-deeper', 'takeaways', 'outcomes', 'unit-title', 'quick-revision', 'root', 'main-content', 'section-index-ai', 'ai-hub-title'];

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;
const MAX_TRACKED = 40;
const MAX_RAW = 64_000;

export const isAiId = (value) => typeof value === 'string' && value.length <= 64 && ID_PATTERN.test(value);

/** Fewest correct answers that pass: at least 80%, so ceil(0.8 x total). */
export function passMark(total) {
  if (!Number.isInteger(total) || total < 1) throw new RangeError('A quiz needs a whole, positive number of questions.');
  return Math.ceil((total * 4) / 5);
}

/** Integer form of correct / total >= 0.8, shared with the server. */
export function isPassed(correct, total) {
  return Number.isInteger(correct) && Number.isInteger(total) && total > 0 && correct >= 0 && correct <= total && correct * 5 >= total * 4;
}

export const emptyAiTrackProgress = () => ({ v: 1, units: {}, badges: {} });

const validTime = (value) => typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));

function cleanUnitRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const { bestScore, total, passedAt, receipt } = record;
  if (!Number.isInteger(total) || total < MIN_QUESTIONS || total > MAX_QUESTIONS) return null;
  if (!Number.isInteger(bestScore) || bestScore < 0 || bestScore > total) return null;
  const clean = { bestScore, total };
  // A pass is only believed when the stored best score supports it.
  if (validTime(passedAt) && isPassed(bestScore, total)) clean.passedAt = passedAt;
  if (typeof receipt === 'string' && receipt.length > 0 && receipt.length <= 2048) clean.receipt = receipt;
  return clean;
}

function cleanBadge(badge) {
  if (!badge || typeof badge !== 'object') return null;
  if (typeof badge.publicId !== 'string' || !PUBLIC_ID_PATTERN.test(badge.publicId) || !validTime(badge.issuedAt)) return null;
  return { publicId: badge.publicId, issuedAt: badge.issuedAt };
}

/**
 * Parse the saved record (the raw localStorage string). Anything malformed is
 * dropped quietly; records for unit ids this build does not know are kept,
 * because a later part of the track may add them.
 */
export function readAiTrackProgress(raw) {
  const progress = emptyAiTrackProgress();
  if (typeof raw !== 'string' || !raw || raw.length > MAX_RAW) return progress;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return progress;
  }
  if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) return progress;
  const units = parsed.units && typeof parsed.units === 'object' ? Object.entries(parsed.units) : [];
  for (const [id, record] of units.slice(0, MAX_TRACKED)) {
    const clean = isAiId(id) ? cleanUnitRecord(record) : null;
    if (clean) progress.units[id] = clean;
  }
  const badges = parsed.badges && typeof parsed.badges === 'object' ? Object.entries(parsed.badges) : [];
  for (const [id, badge] of badges.slice(0, MAX_TRACKED)) {
    const clean = isAiId(id) ? cleanBadge(badge) : null;
    if (clean) progress.badges[id] = clean;
  }
  return progress;
}

export const serializeAiTrackProgress = (progress) => JSON.stringify(progress);

/**
 * Record one graded attempt. Passes are sticky: a later fail never removes
 * one. When the quiz length changed since the saved record, a pass recorded
 * against the old length still stands.
 */
export function recordAttempt(progress, { unitId, correct, total, at, receipt }) {
  if (!isAiId(unitId)) throw new TypeError('Unknown unit id.');
  if (!Number.isInteger(total) || total < MIN_QUESTIONS || total > MAX_QUESTIONS) throw new RangeError('Quiz length is out of range.');
  if (!Number.isInteger(correct) || correct < 0 || correct > total) throw new RangeError('Score is out of range.');
  const previous = progress.units[unitId];
  const passedNow = isPassed(correct, total);
  let record;
  if (previous && previous.total === total) {
    record = { ...previous, bestScore: Math.max(previous.bestScore, correct) };
  } else if (previous?.passedAt && !passedNow) {
    record = { ...previous };
  } else {
    record = { bestScore: correct, total, ...(previous?.passedAt ? { passedAt: previous.passedAt } : {}), ...(previous?.receipt ? { receipt: previous.receipt } : {}) };
  }
  if (passedNow && !record.passedAt) record.passedAt = validTime(at) ? at : new Date(0).toISOString();
  if (passedNow && typeof receipt === 'string' && receipt) record.receipt = receipt;
  return { ...progress, units: { ...progress.units, [unitId]: record } };
}

export const isUnitPassed = (progress, unitId) => Boolean(progress.units[unitId]?.passedAt || progress.badges[unitId]);

const byOrder = (units) => [...units].sort((a, b) => a.order - b.order);

export const publishedUnits = (units) => byOrder(units).filter((unit) => unit.status === 'published');

export function previousUnit(units, unitId) {
  const ordered = byOrder(units);
  const index = ordered.findIndex((unit) => unit.id === unitId);
  return index > 0 ? ordered[index - 1] : undefined;
}

export function nextUnit(units, unitId) {
  const ordered = byOrder(units);
  const index = ordered.findIndex((unit) => unit.id === unitId);
  return index >= 0 ? ordered[index + 1] : undefined;
}

/** Unit 1 is always open; every later published unit opens once the one before it is passed. */
export function unlockedUnitIds(units, progress) {
  const open = [];
  for (const unit of byOrder(units)) {
    if (unit.status !== 'published') continue;
    const before = previousUnit(units, unit.id);
    if (!before || isUnitPassed(progress, before.id)) open.push(unit.id);
  }
  return open;
}

/** 'passed' | 'open' | 'locked' | 'soon' for the hub, sidebar and badge art. */
export function unitState(units, progress, unitId) {
  const unit = units.find((item) => item.id === unitId);
  if (!unit || unit.status !== 'published') return 'soon';
  if (isUnitPassed(progress, unitId)) return 'passed';
  return unlockedUnitIds(units, progress).includes(unitId) ? 'open' : 'locked';
}

export const earnedBadges = (progress) => Object.entries(progress.badges).map(([id, badge]) => ({ id, ...badge }));

/**
 * Fold in badges held by the signed-in account (from the my-badges call), so a
 * new browser gets the same unlocks. Unit scores come from the badge record.
 */
export function mergeAccountBadges(progress, badges, units = []) {
  let next = { ...progress, units: { ...progress.units }, badges: { ...progress.badges } };
  const known = new Set(units.map((unit) => unit.id));
  for (const badge of Array.isArray(badges) ? badges : []) {
    const clean = badge && isAiId(badge.courseId) ? cleanBadge(badge) : null;
    if (!clean) continue;
    next.badges[badge.courseId] = clean;
    const { correctCount, questionCount } = badge;
    if (known.has(badge.courseId) && isPassed(correctCount, questionCount) && questionCount >= MIN_QUESTIONS && questionCount <= MAX_QUESTIONS && !next.units[badge.courseId]?.passedAt) {
      next = recordAttempt(next, { unitId: badge.courseId, correct: correctCount, total: questionCount, at: clean.issuedAt });
    }
  }
  return next;
}

/** Fold in passes the server read from this device's signed pass cookie. */
export function mergeServerPasses(progress, passes) {
  let next = progress;
  for (const [unitId, pass] of Object.entries(passes && typeof passes === 'object' ? passes : {})) {
    if (!isAiId(unitId) || !pass || next.units[unitId]?.passedAt) continue;
    const { correct, total, passedAt } = pass;
    if (Number.isInteger(total) && total >= MIN_QUESTIONS && total <= MAX_QUESTIONS && isPassed(correct, total)) {
      next = recordAttempt(next, { unitId, correct, total, at: passedAt });
    }
  }
  return next;
}

/** The capstone needs every required unit held as a claimed badge, not just passed locally. */
export const capstoneEligible = (capstone, progress) => Boolean(capstone?.requires?.length) && capstone.requires.every((id) => Boolean(progress.badges[id]));

/** Everything "Reset AI track progress" may remove. It never calls clear(). */
export const aiTrackStorageKeys = () => ({ local: [AI_TRACK_STORAGE_KEY], session: [AI_AUTH_RETURN_KEY], sessionPrefixes: [AI_QUIZ_DRAFT_PREFIX] });

export const aiTrackPath = (unitId) => (unitId ? `/${AI_TRACK_ID}/${unitId}/` : `/${AI_TRACK_ID}/`);
export const aiTrackHash = (unitId, sectionId) => `#${[AI_TRACK_ID, unitId, sectionId].filter(Boolean).join('/')}`;

/** Read `ai-for-ibm-i[/unit[/section]]` from a hash without its leading '#'. */
export function parseAiHash(hash) {
  const [root, unitId, sectionId] = String(hash || '').replace(/^#/, '').split('/');
  if (root !== AI_TRACK_ID) return null;
  return { unitId: isAiId(unitId) ? unitId : undefined, sectionId: isAiId(sectionId) ? sectionId : undefined };
}

const fail = (unitId, message) => {
  throw new Error(`AI unit ${unitId || '(no id)'}: ${message}`);
};
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const textList = (value, min, max) => Array.isArray(value) && value.length >= min && value.length <= max && value.every(text);
const httpsUrl = (value) => typeof value === 'string' && /^https:\/\/[^\s"'<>]+$/.test(value);
const ANSWER_KEYS = ['correct', 'answer', 'answerIndex', 'correctIndex', 'explanation', 'rationale'];

const sitePath = (value) => typeof value === 'string' && /^\/[^\s"'<>]*$/.test(value) && !/^\/(?:api|badge|\.netlify)(?:\/|$)/.test(value);

function checkReferences(id, list, label, min, max, { internal = false, why = true } = {}) {
  if (!Array.isArray(list) || list.length < min || list.length > max) fail(id, `${label} needs ${min}-${max} entries.`);
  for (const item of list) {
    const urlOk = httpsUrl(item?.url) || (internal && sitePath(item?.url));
    if (!item || !text(item.label) || !urlOk || (why ? !text(item.why) : item.why !== undefined && !text(item.why))) fail(id, `${label} entries need label, a valid url${why ? ' and why' : ''}.`);
  }
}

/** Every key term of a unit in A-Z order, for the unit's glossary. */
export function unitTerms(unit) {
  return unit.sections.flatMap((section) => section.terms || []).sort((a, b) => a.term.localeCompare(b.term, 'en', { sensitivity: 'base' }));
}

/**
 * Check one unit content file against its manifest entry. Throws a readable
 * error on the first problem; returns the unit unchanged when it is valid.
 */
export function parseAiUnit(raw, meta) {
  const id = raw?.id;
  if (!raw || typeof raw !== 'object') fail(id, 'content is not an object.');
  if (!meta || meta.id !== id) fail(id, 'id does not match the manifest entry.');
  if (!text(raw.intro)) fail(id, 'intro is required.');
  if (!textList(raw.outcomes, 3, 6)) fail(id, 'outcomes needs 3-6 items.');
  if (!textList(raw.takeaways, 3, 5)) fail(id, 'takeaways needs 3-5 items.');
  if (!Array.isArray(raw.sections) || raw.sections.length < 5 || raw.sections.length > 8) fail(id, 'sections needs 5-8 entries.');
  const sectionIds = new Set();
  let lenses = 0;
  let codeBlocks = 0;
  let diagrams = 0;
  for (const section of raw.sections) {
    if (!isAiId(section?.id) || RESERVED_SECTION_IDS.includes(section.id) || sectionIds.has(section.id)) fail(id, `section id "${section?.id}" is missing, reserved or repeated.`);
    sectionIds.add(section.id);
    if (!text(section.heading) || !text(section.summary) || !textList(section.paragraphs, 1, 8)) fail(id, `section ${section.id} needs heading, summary and paragraphs.`);
    if (section.bullets !== undefined && !textList(section.bullets, 1, 10)) fail(id, `section ${section.id} bullets must be text.`);
    if (section.code !== undefined) {
      if (!text(section.code) || !text(section.codeLabel)) fail(id, `section ${section.id} code needs codeLabel.`);
      codeBlocks += 1;
    }
    if (section.compare !== undefined) {
      const { label, left, right } = section.compare || {};
      if (!text(label) || !text(left?.label) || !text(left?.code) || !text(right?.label) || !text(right?.code)) fail(id, `section ${section.id} compare needs label, left and right.`);
      codeBlocks += 1;
    }
    if (section.flow !== undefined) {
      if (!textList(section.flow, 2, 6)) fail(id, `section ${section.id} flow needs 2-6 steps.`);
      diagrams += 1;
    }
    if (section.diagram !== undefined) {
      const { type, label, nodes } = section.diagram || {};
      if (!['loop', 'lanes', 'layers', 'ladder'].includes(type) || !text(label) || !textList(nodes, 2, 6)) fail(id, `section ${section.id} diagram needs a known type, label and 2-6 nodes.`);
      diagrams += 1;
    }
    if (section.callout !== undefined && (!text(section.callout?.label) || !text(section.callout?.text))) fail(id, `section ${section.id} callout needs label and text.`);
    if (section.ibmiLens !== undefined) {
      if (!text(section.ibmiLens?.title) || !text(section.ibmiLens?.text)) fail(id, `section ${section.id} ibmiLens needs title and text.`);
      lenses += 1;
    }
    if (section.plain !== undefined && !text(section.plain)) fail(id, `section ${section.id} plain must be text.`);
    if (section.terms !== undefined) {
      const valid = Array.isArray(section.terms) && section.terms.length >= 1 && section.terms.length <= 8 && section.terms.every((item) => text(item?.term) && text(item.definition) && text(item.example));
      if (!valid) fail(id, `section ${section.id} terms needs 1-8 items with term, definition and example.`);
    }
    if (section.caseStudy !== undefined) {
      const study = section.caseStudy || {};
      if (!text(study.label) || !textList(study.paragraphs, 1, 4)) fail(id, `section ${section.id} caseStudy needs label and 1-4 paragraphs.`);
      if (study.flow !== undefined) {
        if (!textList(study.flow, 2, 6)) fail(id, `section ${section.id} caseStudy flow needs 2-6 steps.`);
        diagrams += 1;
      }
      if (study.code !== undefined) {
        if (!text(study.code) || !text(study.codeLabel)) fail(id, `section ${section.id} caseStudy code needs codeLabel.`);
        codeBlocks += 1;
      }
    }
    for (const link of section.links || []) if (!text(link?.label) || !(httpsUrl(link?.url) || sitePath(link?.url))) fail(id, `section ${section.id} has a bad link.`);
  }
  if (lenses !== 1) fail(id, 'exactly one section needs an ibmiLens.');
  if (codeBlocks < 2) fail(id, 'needs at least 2 code examples (code or compare).');
  if (diagrams < 2) fail(id, 'needs at least 2 diagrams (flow or diagram).');
  if (raw.caseStudy !== undefined) {
    const study = raw.caseStudy || {};
    if (!text(study.title) || !textList(study.paragraphs, 1, 4) || !textList(study.facts, 3, 6)) fail(id, 'caseStudy needs title, 1-4 paragraphs and 3-6 facts.');
  }
  if (!raw.tryIt || !text(raw.tryIt.title) || !textList(raw.tryIt.steps, 2, 8) || !text(raw.tryIt.check)) fail(id, 'tryIt needs title, 2-8 steps and check.');
  checkReferences(id, raw.references, 'references', 4, 8);
  if (raw.goDeeper !== undefined) checkReferences(id, raw.goDeeper, 'goDeeper', 1, 5, { internal: true, why: false });
  if (raw.hinglish !== undefined && !text(raw.hinglish)) fail(id, 'hinglish must be text.');
  const revision = raw.revision;
  if (!revision || !textList(revision.points, 3, 5) || !text(revision.mistake) || !text(revision.scenario) || !text(revision.answer)) fail(id, 'revision needs points, mistake, scenario and answer.');
  if (revision.example !== undefined && (!text(revision.example?.label) || !text(revision.example?.code))) fail(id, 'revision example needs label and code.');
  const slots = raw.quiz?.slots;
  if (!Array.isArray(slots) || slots.length !== meta.questionCount || slots.length < MIN_QUESTIONS || slots.length > MAX_QUESTIONS) fail(id, `quiz needs exactly ${meta.questionCount} slots.`);
  const seen = new Set();
  for (const slot of slots) {
    if (!isAiId(slot?.id) || seen.has(slot.id)) fail(id, `slot id "${slot?.id}" is missing or repeated.`);
    seen.add(slot.id);
    if (!sectionIds.has(slot.sectionId)) fail(id, `slot ${slot.id} points at unknown section ${slot.sectionId}.`);
    if (!Array.isArray(slot.variants) || slot.variants.length < 1 || slot.variants.length > 3) fail(id, `slot ${slot.id} needs 1-3 variants.`);
    for (const variant of slot.variants) {
      if (!isAiId(variant?.id) || seen.has(variant.id)) fail(id, `variant id "${variant?.id}" is missing or repeated.`);
      seen.add(variant.id);
      if (!text(variant.question)) fail(id, `variant ${variant.id} needs a question.`);
      if (variant.code !== undefined && !text(variant.code)) fail(id, `variant ${variant.id} code must be text.`);
      const options = variant.options;
      if (!textList(options, OPTIONS_PER_QUESTION, OPTIONS_PER_QUESTION) || new Set(options.map((option) => option.trim().toLowerCase())).size !== OPTIONS_PER_QUESTION) fail(id, `variant ${variant.id} needs 4 different options.`);
      for (const key of ANSWER_KEYS) if (key in variant || key in slot) fail(id, `variant ${variant.id} must not carry "${key}"; answers live only in the encrypted key.`);
    }
  }
  return raw;
}

/** Every question id of a unit, in slot order. */
export const unitQuestionIds = (unit) => unit.quiz.slots.flatMap((slot) => slot.variants.map((variant) => variant.id));
