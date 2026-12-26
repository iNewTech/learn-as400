// The /api/ai/* router behind netlify/functions/ai-api.mjs: quiz start and
// submit, pass progress, badge claims, account badges and account deletion.
// app/ai-track/api.ts holds the browser side of the same wire types.
//
// Fixes carried over from the academy port: retries are unlimited (no
// completion cookie, no 409 after one fail); a fail returns only the score
// and the sections to re-read; the answer key is sealed and graded by the
// question ids inside the signed attempt; receipts and pass cookies are bound
// to this device, origin and deploy context; a claim nonce found on another
// user's row is a 409, never that user's badge; badge names come from the
// LinkedIn identity, never from user_metadata.

import { randomBytes as cryptoRandomBytes, randomInt as cryptoRandomInt } from 'node:crypto';
import { BADGE_ISSUER } from '../../lib/ai-badge.mjs';
import { AI_TRACK_ID, MAX_QUESTIONS, MIN_QUESTIONS, OPTIONS_PER_QUESTION, isAiId, isPassed, passMark } from '../../lib/ai-track.mjs';
import { decryptAnswers } from './answers.mjs';
import { catalogQuestionIds, findPublishedUnit, prerequisiteOf } from './catalog.mjs';
import { envReader } from './env.mjs';
import { HttpError, bearerToken, errorBody, isSameOrigin, jsonResponse, readCookies, readJsonBody, serializeCookie } from './http.mjs';
import { COOKIE_MAX_AGE, DEVICE_COOKIE, DEVICE_ID, PASSES_COOKIE, cookieName, createLimiter, deviceClaim, signToken, signingKeys, verifyToken } from './security.mjs';
import { BADGE_COLUMNS, SupabaseError, createSupabase, supabaseSettings } from './supabase.mjs';
import { cleanText } from './text.mjs';

const ATTEMPT_SECONDS = 45 * 60;
const RECEIPT_SECONDS = 7 * 24 * 60 * 60;
const RECENT_SIGN_IN_MS = 15 * 60 * 1000;
const LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_PASSES_COOKIE = 3800;
const MAX_PROOF_TEXT = 4096;
const PASS_NONCE = /^[0-9a-f]{32}$/;

const linkedInIdentity = (user) => (Array.isArray(user?.identities) ? user.identities.find((identity) => identity?.provider === 'linkedin_oidc') : undefined);

/** The LinkedIn identity's own name (or given + family name). user_metadata is never read: learners can edit it. */
function linkedInName(identity) {
  const data = identity?.identity_data;
  if (!data || typeof data !== 'object') return '';
  const text = (value) => (typeof value === 'string' ? value : '');
  return cleanText(text(data.name).trim() ? data.name : `${text(data.given_name)} ${text(data.family_name)}`);
}

/** A pass as stored in the pass cookie and receipts: { c, t, at, n }. */
function cleanPass(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const { c, t, at, n } = entry;
  if (!Number.isInteger(t) || t < MIN_QUESTIONS || t > MAX_QUESTIONS || !isPassed(c, t)) return null;
  if (typeof at !== 'string' || at.length > 40 || Number.isNaN(Date.parse(at)) || typeof n !== 'string' || !PASS_NONCE.test(n)) return null;
  return { c, t, at, n };
}

const isPermutation = (order) =>
  Array.isArray(order) && order.length === OPTIONS_PER_QUESTION && [...order].sort((a, b) => a - b).every((value, index) => value === index);

/** The `q` list of a verified attempt token, or null when it is malformed. */
function attemptQuestions(payload) {
  const { unit, q } = payload;
  if (!isAiId(unit) || !Array.isArray(q) || q.length < MIN_QUESTIONS || q.length > MAX_QUESTIONS) return null;
  const seen = new Set();
  for (const entry of q) {
    if (!Array.isArray(entry) || entry.length !== 3) return null;
    const [questionId, slotId, order] = entry;
    if (!isAiId(questionId) || !isAiId(slotId) || seen.has(questionId) || !isPermutation(order)) return null;
    seen.add(questionId);
  }
  return q;
}

/** answers must name each question of the attempt exactly once with a choice 0-3 (the ORIGINAL option index). */
function readChoices(answers, questions) {
  const invalid = () => new HttpError(400, 'bad_request', 'Answer every question once, then submit.');
  if (answers.length !== questions.length) throw invalid();
  const expected = new Set(questions.map(([questionId]) => questionId));
  const chosen = new Map();
  for (const item of answers) {
    const valid =
      item &&
      typeof item === 'object' &&
      typeof item.questionId === 'string' &&
      expected.has(item.questionId) &&
      !chosen.has(item.questionId) &&
      Number.isInteger(item.choice) &&
      item.choice >= 0 &&
      item.choice < OPTIONS_PER_QUESTION;
    if (!valid) throw invalid();
    chosen.set(item.questionId, item.choice);
  }
  return chosen;
}

function optionalProof(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > MAX_PROOF_TEXT) throw new HttpError(400, 'bad_request');
  return value;
}

function accountBadge(row, origin) {
  const issued = new Date(row.issued_at);
  return {
    publicId: row.public_id,
    courseId: row.course_id,
    trackId: row.track_id,
    issuedAt: Number.isNaN(issued.getTime()) ? String(row.issued_at) : issued.toISOString(),
    recipientName: typeof row.recipient_name === 'string' ? row.recipient_name : '',
    correctCount: Number.isInteger(row.correct_count) ? row.correct_count : null,
    questionCount: Number.isInteger(row.question_count) ? row.question_count : null,
    verifyUrl: `${origin}/badge/${encodeURIComponent(row.public_id)}`,
  };
}

/**
 * Build the handler. Everything external is injected so tests run with a
 * fake fetch, a fixed clock and a throwaway key:
 * - env: object or `(name) => value` (default Netlify.env, then process.env)
 * - fetch: used only for Supabase
 * - sealed, catalog: sealedAnswers and trackCatalog from ai-answers.enc.mjs
 * - now: () => milliseconds; randomBytes(n) and randomInt(max) as in node:crypto
 * - log: receives one short line per failure (never keys, tokens, names or emails)
 */
export function createAiApi({
  env,
  fetch: fetchImpl = globalThis.fetch,
  sealed,
  catalog,
  now = Date.now,
  randomBytes = cryptoRandomBytes,
  randomInt = cryptoRandomInt,
  log = console.error,
} = {}) {
  const read = envReader(env);
  const startLimiter = createLimiter({ limit: 20, windowMs: LIMIT_WINDOW_MS });
  const submitLimiter = createLimiter({ limit: 30, windowMs: LIMIT_WINDOW_MS });
  let opened = { key: undefined, answers: null };

  function logFailure(where, error) {
    const detail = error instanceof SupabaseError ? `${error.kind}${error.status ? ` ${error.status}` : ''}` : error?.name || 'Error';
    const frames = error instanceof SupabaseError ? '' : ` ${String(error?.stack || '').split('\n').slice(1, 3).map((line) => line.trim()).join(' ')}`;
    log(`ai-api: ${where} failed (${detail})${frames}`.trimEnd());
  }

  /** The decrypted key, opened once per instance (and again only if the key value changes). */
  function answerKey() {
    const key = read('AI_ANSWERS_KEY');
    if (!key || !sealed || !catalog) return null;
    if (opened.key !== key) {
      let answers = null;
      try {
        answers = decryptAnswers(key, sealed);
        if (!catalogQuestionIds(catalog).every((id) => Object.hasOwn(answers, id))) answers = null;
      } catch {
        answers = null;
      }
      opened = { key, answers };
    }
    return opened.answers;
  }

  const keys = () => signingKeys(read('ASSESSMENT_SIGNING_SECRET'), read('ASSESSMENT_SIGNING_SECRET_PREVIOUS'));

  function grading() {
    const signing = keys();
    const answers = signing && answerKey();
    return signing && answers ? { keys: signing, answers } : null;
  }

  function supabase() {
    const settings = supabaseSettings(read);
    return settings.url && settings.publishableKey && settings.secretKey ? createSupabase(settings, fetchImpl) : null;
  }

  const expect = (state, typ) => ({ typ, aud: state.origin, ctx: state.ctx, dev: state.dev, now: state.nowSec });
  const claims = (state, typ, lifetime) => ({ typ, aud: state.origin, ctx: state.ctx, dev: state.dev, iat: state.nowSec, exp: state.nowSec + lifetime });

  function brake(limiter, state) {
    // Without a device cookie yet, the client address stands in for the device.
    const key = !state.knownDevice && state.ip ? `ip:${state.ip}` : `device:${state.deviceId}`;
    const result = limiter.take(key, state.nowMs);
    if (!result.ok) throw new HttpError(429, 'rate_limited', undefined, { headers: { 'Retry-After': String(result.retryAfter) } });
  }

  /** Passes from this device's pass cookie (signed, same device, origin and deploy context). */
  function readPasses(state, signing) {
    for (const value of readCookies(state.req, cookieName(PASSES_COOKIE, state.secure))) {
      const checked = verifyToken(signing, value, expect(state, 'passes'));
      if (!checked.ok || !checked.payload.passes || typeof checked.payload.passes !== 'object') continue;
      const passes = {};
      for (const [unitId, entry] of Object.entries(checked.payload.passes)) {
        const pass = isAiId(unitId) ? cleanPass(entry) : null;
        if (pass) passes[unitId] = pass;
      }
      return passes;
    }
    return {};
  }

  function receiptPass(state, signing, receipt, unitId) {
    if (!receipt) return null;
    const checked = verifyToken(signing, receipt, expect(state, 'receipt'));
    return checked.ok && checked.payload.unit === unitId ? cleanPass(checked.payload) : null;
  }

  function passesCookie(state, signing, passes, keepId) {
    let entries = Object.entries(passes);
    let token = '';
    for (;;) {
      token = signToken(signing, { ...claims(state, 'passes', COOKIE_MAX_AGE), passes: Object.fromEntries(entries) });
      if (token.length <= MAX_PASSES_COOKIE || entries.length <= 1) break;
      // Keep the cookie under the browser limit: drop the oldest other pass.
      const others = entries.filter(([id]) => id !== keepId).sort(([, a], [, b]) => Date.parse(a.at) - Date.parse(b.at));
      entries = entries.filter(([id]) => id !== others[0][0]);
    }
    return serializeCookie(cookieName(PASSES_COOKIE, state.secure), token, { maxAge: COOKIE_MAX_AGE, secure: state.secure });
  }

  async function signedInUser(db, token) {
    try {
      return await db.getUser(token);
    } catch (error) {
      if (error instanceof SupabaseError && error.kind === 'unauthorized') {
        throw new HttpError(401, 'sign_in_required', 'Your sign-in has expired or was signed out. Sign in with LinkedIn again.');
      }
      throw error;
    }
  }

  async function userBadge(db, userId, courseId) {
    const [row] = await db.selectBadges({ recipient_user_id: userId, track_id: AI_TRACK_ID, course_id: courseId }, { limit: 1 });
    return row;
  }

  /** A pass cookie entry, a receipt (both bound to this device) or a claimed badge. */
  async function holdsPass(state, signing, unitId, receipt) {
    if (readPasses(state, signing)[unitId] || receiptPass(state, signing, receipt, unitId)) return true;
    const token = bearerToken(state.req);
    const db = token ? supabase() : null;
    if (!db) return false;
    let user;
    try {
      user = await db.getUser(token);
    } catch (error) {
      if (error instanceof SupabaseError && error.kind === 'unauthorized') return false;
      throw error;
    }
    const rows = await db.selectBadges({ recipient_user_id: user.id, track_id: AI_TRACK_ID, course_id: unitId }, { columns: 'public_id', limit: 1 });
    return rows.length > 0;
  }

  /** After a unique violation: the caller's own row, or 409 when another account used this pass. */
  async function claimedAfterConflict(db, userId, unitId, nonce) {
    const mine = await userBadge(db, userId, unitId);
    if (mine) return mine;
    const [byNonce] = await db.selectBadges({ claim_nonce: nonce }, { columns: `${BADGE_COLUMNS},recipient_user_id`, limit: 1 });
    if (byNonce && byNonce.recipient_user_id === userId) return byNonce;
    if (byNonce) throw new HttpError(409, 'claimed_by_other');
    throw new SupabaseError('unavailable', 409);
  }

  /** Issue the capstone once the account holds every required badge. Failure never undoes the unit claim. */
  async function issueCapstone(db, userId, name) {
    const capstone = catalog?.track?.capstone;
    if (!capstone?.id || !Array.isArray(capstone.requires) || !capstone.requires.length) return undefined;
    try {
      const rows = await db.selectBadges({ recipient_user_id: userId, track_id: AI_TRACK_ID }, { columns: 'course_id', limit: 200 });
      const held = new Set(rows.map((row) => row.course_id));
      if (held.has(capstone.id) || !capstone.requires.every((id) => held.has(id))) return undefined;
      const count = capstone.requires.length;
      try {
        return await db.insertBadge({
          recipient_user_id: userId,
          recipient_name: name,
          recipient_email: null,
          track_id: AI_TRACK_ID,
          course_id: capstone.id,
          score: 100,
          correct_count: count,
          question_count: count,
          claim_nonce: null,
        });
      } catch (error) {
        if (error instanceof SupabaseError && error.kind === 'conflict') return await userBadge(db, userId, capstone.id);
        throw error;
      }
    } catch (error) {
      logFailure('capstone', error);
      return undefined;
    }
  }

  function issuerName() {
    return cleanText(read('BADGE_ISSUER_NAME') || '', 80) || BADGE_ISSUER;
  }

  // GET config: public settings only.
  function config() {
    const ready = grading();
    const settings = supabaseSettings(read);
    const claiming = Boolean(ready && settings.url && settings.publishableKey && settings.secretKey);
    const body = { grading: Boolean(ready), claiming };
    if (claiming) {
      body.supabaseUrl = settings.url;
      body.supabasePublishableKey = settings.publishableKey;
    }
    const organization = read('LINKEDIN_ORGANIZATION_ID');
    if (organization && /^\d{1,20}$/.test(organization)) body.linkedinOrganizationId = organization;
    body.issuer = issuerName();
    return body;
  }

  // GET progress: passes from the pass cookie, so cleared site storage does not relock units.
  function progress(state) {
    const signing = keys();
    if (!signing) throw new HttpError(503, 'grading_unavailable');
    const passes = {};
    for (const [unitId, pass] of Object.entries(readPasses(state, signing))) passes[unitId] = { correct: pass.c, total: pass.t, passedAt: pass.at };
    return { passes };
  }

  // POST quiz/start { unitId, receipt? }
  async function start(state, body) {
    brake(startLimiter, state);
    if (typeof body.unitId !== 'string') throw new HttpError(400, 'bad_request');
    const receipt = optionalProof(body.receipt);
    const unit = findPublishedUnit(catalog, body.unitId);
    if (!unit) throw new HttpError(404, 'not_found', "That unit isn't available.");
    const ready = grading();
    if (!ready) throw new HttpError(503, 'grading_unavailable');
    const before = prerequisiteOf(catalog, unit.id);
    if (before && !(await holdsPass(state, ready.keys, before.id, receipt))) {
      throw new HttpError(403, 'locked', `Pass Unit ${before.order}: ${before.shortTitle} first. This unit opens once you do.`, { requires: before.id });
    }
    const shuffled = () => {
      const order = [0, 1, 2, 3];
      for (let index = order.length - 1; index > 0; index -= 1) {
        const pick = randomInt(index + 1);
        [order[index], order[pick]] = [order[pick], order[index]];
      }
      return order;
    };
    const q = unit.slots.map((slot) => [slot.variants[randomInt(slot.variants.length)], slot.id, shuffled()]);
    const payload = { ...claims(state, 'attempt', ATTEMPT_SECONDS), unit: unit.id, q };
    return {
      attempt: signToken(ready.keys, payload),
      unitId: unit.id,
      total: q.length,
      passMark: passMark(q.length),
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      questions: q.map(([questionId, slotId, order]) => ({ slotId, questionId, order })),
    };
  }

  // POST quiz/submit { attempt, answers: [{ questionId, choice }] }
  async function submit(state, body) {
    brake(submitLimiter, state);
    const ready = grading();
    if (!ready) throw new HttpError(503, 'grading_unavailable');
    const { attempt, answers } = body;
    if (typeof attempt !== 'string' || !Array.isArray(answers)) throw new HttpError(400, 'bad_request');
    const checked = verifyToken(ready.keys, attempt, expect(state, 'attempt'));
    if (!checked.ok && checked.reason === 'expired') throw new HttpError(410, 'attempt_expired');
    const questions = checked.ok ? attemptQuestions(checked.payload) : null;
    if (!questions) throw new HttpError(400, 'bad_request', "This quiz attempt isn't valid on this device. Start the quiz again.");
    const unit = findPublishedUnit(catalog, checked.payload.unit);
    const slots = new Map((unit?.slots || []).map((slot) => [slot.id, slot]));
    if (!unit || questions.some(([questionId, slotId]) => !slots.get(slotId)?.variants.includes(questionId) || !Object.hasOwn(ready.answers, questionId))) {
      throw new HttpError(410, 'attempt_expired', 'This quiz was updated while you were taking it. Start it again.');
    }
    const chosen = readChoices(answers, questions);
    let correct = 0;
    const missed = new Set();
    for (const [questionId, slotId] of questions) {
      if (chosen.get(questionId) === ready.answers[questionId].correct) correct += 1;
      else missed.add(slotId);
    }
    const total = questions.length;
    if (!isPassed(correct, total)) {
      // No per-question marks, answers or explanations, and no pass cookie.
      const reviewSections = [...new Set(unit.slots.filter((slot) => missed.has(slot.id)).map((slot) => slot.sectionId))];
      return { passed: false, correct, total, passMark: passMark(total), reviewSections };
    }
    const passedAt = new Date(state.nowMs).toISOString();
    const pass = { c: correct, t: total, at: passedAt, n: randomBytes(16).toString('hex') };
    const passes = readPasses(state, ready.keys);
    const kept = passes[unit.id];
    if (!kept || kept.t !== total || correct >= kept.c) passes[unit.id] = pass;
    state.cookies.push(passesCookie(state, ready.keys, passes, unit.id));
    const receipt = signToken(ready.keys, { ...claims(state, 'receipt', RECEIPT_SECONDS), unit: unit.id, ...pass });
    const review = questions.map(([questionId]) => ({
      questionId,
      chosen: chosen.get(questionId),
      correct: ready.answers[questionId].correct,
      explanation: ready.answers[questionId].explanation,
    }));
    return { passed: true, correct, total, passMark: passMark(total), passedAt, receipt, review };
  }

  // POST claim { unitId, receipt? } + Bearer
  async function claim(state, body) {
    if (typeof body.unitId !== 'string') throw new HttpError(400, 'bad_request');
    const receipt = optionalProof(body.receipt);
    const signing = keys();
    const db = signing ? supabase() : null;
    if (!db) throw new HttpError(503, 'claiming_unavailable');
    const unit = findPublishedUnit(catalog, body.unitId);
    if (!unit) throw new HttpError(404, 'not_found', "That unit isn't available.");
    const token = bearerToken(state.req);
    if (!token) throw new HttpError(401, 'sign_in_required');
    const user = await signedInUser(db, token);
    const identity = linkedInIdentity(user);
    if (!identity) throw new HttpError(401, 'not_linkedin');
    const name = linkedInName(identity);
    if (!name) throw new HttpError(400, 'bad_request', 'Your LinkedIn account has no name to put on the badge. Add your name on LinkedIn, then sign in again.');
    const pass = receiptPass(state, signing, receipt, unit.id) || readPasses(state, signing)[unit.id];
    if (!pass) throw new HttpError(403, 'locked', "Pass this unit's quiz on this device first, then claim the badge.", { requires: unit.id });
    let badge = await userBadge(db, user.id, unit.id);
    let alreadyClaimed = Boolean(badge);
    if (!badge) {
      try {
        badge = await db.insertBadge({
          recipient_user_id: user.id,
          recipient_name: name,
          recipient_email: null,
          track_id: AI_TRACK_ID,
          course_id: unit.id,
          score: Math.round((100 * pass.c) / pass.t),
          correct_count: pass.c,
          question_count: pass.t,
          claim_nonce: pass.n,
        });
      } catch (error) {
        if (!(error instanceof SupabaseError) || error.kind !== 'conflict') throw error;
        badge = await claimedAfterConflict(db, user.id, unit.id, pass.n);
        alreadyClaimed = true;
      }
    }
    const capstone = await issueCapstone(db, user.id, name);
    return { badge: accountBadge(badge, state.origin), ...(capstone ? { capstone: accountBadge(capstone, state.origin) } : {}), alreadyClaimed };
  }

  // GET my-badges + Bearer
  async function myBadges(state) {
    const db = supabase();
    if (!db) throw new HttpError(503, 'claiming_unavailable');
    const token = bearerToken(state.req);
    if (!token) throw new HttpError(401, 'sign_in_required');
    const user = await signedInUser(db, token);
    const rows = await db.selectBadges({ recipient_user_id: user.id, track_id: AI_TRACK_ID }, { order: 'issued_at.asc', limit: 200 });
    return { badges: rows.map((row) => accountBadge(row, state.origin)) };
  }

  // POST account/delete { confirm: 'DELETE' } + Bearer, within 15 minutes of signing in
  async function deleteAccount(state, body) {
    const db = supabase();
    if (!db) throw new HttpError(503, 'claiming_unavailable');
    if (body.confirm !== 'DELETE') throw new HttpError(400, 'bad_request', 'Confirm with the word DELETE.');
    const token = bearerToken(state.req);
    if (!token) throw new HttpError(401, 'sign_in_required');
    const user = await signedInUser(db, token);
    const signedInAt = Date.parse(user.last_sign_in_at);
    if (!Number.isFinite(signedInAt) || state.nowMs - signedInAt > RECENT_SIGN_IN_MS) throw new HttpError(401, 'stale_sign_in');
    await db.deleteBadgesOf(user.id);
    await db.deleteUser(user.id);
    return { deleted: true };
  }

  const routes = new Map([
    ['config', ['GET', config]],
    ['progress', ['GET', progress]],
    ['my-badges', ['GET', myBadges]],
    ['quiz/start', ['POST', start]],
    ['quiz/submit', ['POST', submit]],
    ['claim', ['POST', claim]],
    ['account/delete', ['POST', deleteAccount]],
  ]);

  function toHttpError(error) {
    if (error instanceof HttpError) return error;
    if (error instanceof SupabaseError) {
      logFailure('storage', error);
      return new HttpError(503, 'storage_unavailable', undefined, { headers: { 'Retry-After': '60' } });
    }
    logFailure('request', error);
    return new HttpError(500, 'server_error');
  }

  return async function handleAiApi(req, context) {
    const url = new URL(req.url);
    const secure = url.protocol === 'https:';
    const nowMs = now();
    const deviceName = cookieName(DEVICE_COOKIE, secure);
    const known = readCookies(req, deviceName).find((value) => DEVICE_ID.test(value));
    const deviceId = known || randomBytes(16).toString('hex');
    const state = {
      req,
      secure,
      origin: url.origin,
      ctx: context?.deploy?.context || 'dev',
      ip: typeof context?.ip === 'string' ? context.ip : undefined,
      nowMs,
      nowSec: Math.floor(nowMs / 1000),
      deviceId,
      knownDevice: Boolean(known),
      dev: deviceClaim(deviceId),
      // The device cookie goes out on any response when it was missing or malformed.
      cookies: known ? [] : [serializeCookie(deviceName, deviceId, { maxAge: COOKIE_MAX_AGE, secure })],
    };
    const head = req.method === 'HEAD';
    try {
      const name = /^\/api\/ai\/([a-z/-]+?)\/?$/.exec(url.pathname)?.[1];
      const route = name ? routes.get(name) : undefined;
      if (!route) throw new HttpError(404, 'not_found');
      const [method, run] = route;
      if (req.method !== method && !(head && method === 'GET')) {
        throw new HttpError(405, 'method_not_allowed', undefined, { headers: { Allow: method === 'GET' ? 'GET, HEAD' : 'POST' } });
      }
      let body;
      if (method === 'POST') {
        if (!isSameOrigin(req)) throw new HttpError(403, 'cross_origin');
        body = await readJsonBody(req);
      }
      return jsonResponse(200, await run(state, body), { cookies: state.cookies, head });
    } catch (error) {
      const failure = toHttpError(error);
      return jsonResponse(failure.status, errorBody(failure), { cookies: state.cookies, headers: failure.headers, head });
    }
  };
}
