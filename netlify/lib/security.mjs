// Signed tokens, device ids and the in-memory brake for the AI track.
//
// Token format: v1.<kid>.<base64url(payload JSON)>.<base64url(HMAC-SHA256)>.
// The HMAC key is HMAC-SHA256(secret, 'learn-ibmi-ai-v1'), a signer name of
// its own, so proofs from the older academy site never verify here. `kid` is
// the first 8 hex characters of sha256('learn-ibmi-ai-signing:' + secret):
// new tokens are signed with ASSESSMENT_SIGNING_SECRET, and tokens signed
// with ASSESSMENT_SIGNING_SECRET_PREVIOUS keep verifying during a rotation.
// Every payload carries typ, aud (request origin), ctx (deploy context), dev
// (device hash), iat and exp, and verification checks all of them.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const SIGNER = 'learn-ibmi-ai-v1';
const KID_PREFIX = 'learn-ibmi-ai-signing:';
const TOKEN_SHAPE = /^v1\.([0-9a-f]{8})\.([A-Za-z0-9_-]{2,6000})\.([A-Za-z0-9_-]{43})$/;
const CLOCK_SKEW_SECONDS = 300;

export const MIN_SECRET_BYTES = 32;
export const DEVICE_COOKIE = 'learn-ibmi-ai-device';
export const PASSES_COOKIE = 'learn-ibmi-ai-passes';
/** 400 days, the longest lifetime browsers accept for a cookie. */
export const COOKIE_MAX_AGE = 34_560_000;
export const DEVICE_ID = /^[0-9a-f]{32}$/;

/** `__Host-` names need Secure, which needs https; plain http (localhost) gets the bare name. */
export const cookieName = (base, secure) => (secure ? `__Host-${base}` : base);

const sha256 = (value) => createHash('sha256').update(value).digest();

/** Device claim in tokens: the device id is never put in a token as is. */
export const deviceClaim = (deviceId) => sha256(String(deviceId)).toString('base64url').slice(0, 22);

export const signingKeyId = (secret) => sha256(`${KID_PREFIX}${secret}`).toString('hex').slice(0, 8);

export const secretUsable = (secret) => typeof secret === 'string' && Buffer.byteLength(secret, 'utf8') >= MIN_SECRET_BYTES;

const keyFor = (secret) => ({ kid: signingKeyId(secret), key: createHmac('sha256', secret).update(SIGNER).digest() });

/**
 * Signing keys for this request: [current, previous?]. The first one signs;
 * any of them verifies. Null when the current secret is missing or shorter
 * than 32 bytes, which switches quiz grading off.
 */
export function signingKeys(current, previous) {
  if (!secretUsable(current)) return null;
  const keys = [keyFor(current)];
  if (secretUsable(previous) && previous !== current) keys.push(keyFor(previous));
  return keys;
}

const mac = (key, head) => createHmac('sha256', key).update(head).digest('base64url');

export function signToken(keys, payload) {
  const [{ kid, key }] = keys;
  const head = `v1.${kid}.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;
  return `${head}.${mac(key, head)}`;
}

const INVALID = Object.freeze({ ok: false, reason: 'invalid' });
const EXPIRED = Object.freeze({ ok: false, reason: 'expired' });

function sameText(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Check a token against `{ typ, aud, ctx, dev, now }` (now in seconds).
 * Returns { ok: true, payload }, { ok: false, reason: 'expired' } for a
 * genuine token past its exp, or { ok: false, reason: 'invalid' }.
 */
export function verifyToken(keys, token, expected) {
  if (!keys || typeof token !== 'string') return INVALID;
  const match = TOKEN_SHAPE.exec(token);
  if (!match) return INVALID;
  const [, kid, body, signature] = match;
  const head = `v1.${kid}.${body}`;
  // Every candidate key is compared in constant time; the kid only narrows the set.
  let verified = false;
  for (const entry of keys) if (entry.kid === kid && sameText(mac(entry.key, head), signature)) verified = true;
  if (!verified) return INVALID;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return INVALID;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return INVALID;
  const { typ, aud, ctx, dev, iat, exp } = payload;
  if (typ !== expected.typ || aud !== expected.aud || ctx !== expected.ctx || dev !== expected.dev) return INVALID;
  if (!Number.isInteger(iat) || !Number.isInteger(exp) || exp <= iat || iat > expected.now + CLOCK_SKEW_SECONDS) return INVALID;
  if (exp <= expected.now) return EXPIRED;
  return { ok: true, payload };
}

/**
 * Sliding-window counter per key, kept in this function instance's memory.
 * It is a second brake behind Netlify's own rate limit, not a guarantee.
 */
export function createLimiter({ limit, windowMs, maxKeys = 10_000 }) {
  const hits = new Map();
  return {
    take(key, now) {
      const recent = (hits.get(key) || []).filter((time) => time > now - windowMs);
      hits.delete(key);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { ok: false, retryAfter: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > maxKeys) hits.delete(hits.keys().next().value);
      return { ok: true };
    },
  };
}
