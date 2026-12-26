// HTTP plumbing shared by the AI track functions: JSON responses with the
// fixed safety headers, the learner-facing error messages, the POST guard
// (same origin, JSON only, at most 4 KB) and cookie and bearer parsing.

export const MAX_BODY_BYTES = 4096;

const API_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  Vary: 'Authorization, Cookie',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
};

/** Plain-English messages for every error code the browser client knows. */
export const MESSAGES = {
  bad_request: "That request wasn't in the expected shape. Reload the page and try again.",
  sign_in_required: 'Sign in with LinkedIn to continue.',
  not_linkedin: 'Badges can only be claimed with a LinkedIn sign-in. Sign out, then sign in with LinkedIn.',
  stale_sign_in: 'For your safety, sign in with LinkedIn again, then delete your account within 15 minutes.',
  cross_origin: 'This request came from another site, so it was refused.',
  locked: 'Pass the previous unit first to unlock this one.',
  not_found: "That address isn't part of the AI track.",
  method_not_allowed: "That method isn't supported here.",
  claimed_by_other:
    'This pass was already used to claim a badge on a different LinkedIn account. Pass the quiz again while signed in to claim the badge on this account.',
  attempt_expired: 'This quiz attempt has expired. Start the quiz again.',
  too_large: 'That request is too large.',
  json_required: 'Requests must be sent as JSON.',
  rate_limited: 'Too many attempts in a short time. Wait a few minutes, then try again.',
  grading_unavailable: "Quiz checking isn't available right now. Keep reading and try again later.",
  claiming_unavailable: "Badge claiming isn't set up yet. Your pass is saved on this device; come back to claim it later.",
  storage_unavailable: 'The badge service is temporarily unavailable. Try again in a few minutes.',
  server_error: 'Something went wrong on our side. Please try again.',
};

/** Thrown by route handlers; turned into `{ error, message [, requires] }`. */
export class HttpError extends Error {
  constructor(status, code, message, { requires, headers } = {}) {
    super(message || MESSAGES[code] || MESSAGES.server_error);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.requires = requires;
    this.headers = headers;
  }
}

export function jsonResponse(status, body, { cookies = [], headers = {}, head = false } = {}) {
  const out = new Headers({ ...API_HEADERS, ...headers });
  for (const cookie of cookies) out.append('Set-Cookie', cookie);
  return new Response(head ? null : JSON.stringify(body), { status, headers: out });
}

export const errorBody = (error) => ({ error: error.code, message: error.message, ...(error.requires ? { requires: error.requires } : {}) });

/**
 * Same-origin check for POST: the Origin header must match the request's own
 * origin. When a browser leaves Origin out, Sec-Fetch-Site must say
 * same-origin. Anything else (including "null") is refused.
 */
export function isSameOrigin(req) {
  const origin = req.headers.get('origin');
  if (origin !== null) return origin === new URL(req.url).origin;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

async function readLimited(req, limit) {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(413, 'too_large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(400, 'bad_request');
  }
}

/**
 * Read a JSON object body: Content-Type must be application/json (415), the
 * declared and the actual size at most `limit` bytes (413), and the text a
 * JSON object (400). Nothing is parsed before the size is known to be small.
 */
export async function readJsonBody(req, limit = MAX_BODY_BYTES) {
  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'json_required');
  const declared = req.headers.get('content-length');
  if (declared !== null) {
    if (!/^\d{1,12}$/.test(declared.trim())) throw new HttpError(400, 'bad_request');
    if (Number(declared) > limit) throw new HttpError(413, 'too_large');
  }
  const text = await readLimited(req, limit);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_request');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'bad_request');
  return value;
}

/** Every value sent for one cookie name, in header order. */
export function readCookies(req, name) {
  const header = req.headers.get('cookie');
  if (!header) return [];
  const values = [];
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) values.push(part.slice(index + 1).trim());
  }
  return values;
}

/** Host-only, HttpOnly, SameSite=Lax cookie; Secure whenever the request was https. */
export const serializeCookie = (name, value, { maxAge, secure }) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

/** The bearer token from `Authorization: Bearer <token>`, or undefined. */
export function bearerToken(req) {
  const match = /^Bearer[ \t]+([A-Za-z0-9\-._~+/]+=*)[ \t]*$/i.exec(req.headers.get('authorization') || '');
  return match && match[1].length <= 8192 ? match[1] : undefined;
}
