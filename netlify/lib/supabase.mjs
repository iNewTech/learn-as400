// Minimal Supabase access for the AI track: the Auth user check and the
// badges table over PostgREST. No supabase-js on the server, no retries.
// Service calls send the secret key on the apikey header only (sb_secret_
// keys); a legacy service-role JWT also goes on Authorization, as Supabase
// requires for those. Every call times out after 5 seconds. Nothing here logs
// keys, tokens, names or emails.

const TIMEOUT_MS = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_TEXT = /^[A-Za-z0-9._-]{20,2048}$/;

/** Columns the API returns for a learner's badges. Never recipient_email. */
export const BADGE_COLUMNS = 'public_id,course_id,track_id,issued_at,recipient_name,correct_count,question_count';

/** kind: unauthorized (user token refused), conflict (unique violation), rejected (other 4xx), unavailable. */
export class SupabaseError extends Error {
  constructor(kind, status) {
    super(`Supabase request failed: ${kind}${status ? ` (${status})` : ''}.`);
    this.name = 'SupabaseError';
    this.kind = kind;
    this.status = status;
  }
}

function jwtRole(key) {
  const parts = key.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))?.role;
    return typeof role === 'string' ? role : undefined;
  } catch {
    return undefined;
  }
}

/** secret | publishable | legacy-secret | legacy-publishable | undefined. */
export function keyKind(key) {
  if (typeof key !== 'string' || !KEY_TEXT.test(key)) return undefined;
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  const role = jwtRole(key);
  if (role === 'service_role') return 'legacy-secret';
  if (role === 'anon') return 'legacy-publishable';
  return undefined;
}

function projectUrl(value) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.search || url.hash) return undefined;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

/**
 * Settings from the environment. A key in the wrong slot is dropped: a
 * secret key put in SUPABASE_PUBLISHABLE_KEY is never sent to browsers.
 */
export function supabaseSettings(read) {
  const publishableKey = read('SUPABASE_PUBLISHABLE_KEY');
  const secretKey = read('SUPABASE_SECRET_KEY');
  const publishableKind = keyKind(publishableKey);
  const secretKind = keyKind(secretKey);
  return {
    url: projectUrl(read('SUPABASE_URL')),
    publishableKey: publishableKind === 'publishable' || publishableKind === 'legacy-publishable' ? publishableKey : undefined,
    secretKey: secretKind === 'secret' || secretKind === 'legacy-secret' ? secretKey : undefined,
  };
}

export const isUserId = (value) => typeof value === 'string' && UUID.test(value);

export function createSupabase({ url, publishableKey, secretKey }, fetchImpl) {
  const service = () => (keyKind(secretKey) === 'secret' ? { apikey: secretKey } : { apikey: secretKey, Authorization: `Bearer ${secretKey}` });

  async function send(path, init) {
    try {
      return await fetchImpl(`${url}${path}`, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new SupabaseError('unavailable', error?.name === 'TimeoutError' ? 'timeout' : 'network');
    }
  }
  const discard = async (response) => {
    await response.body?.cancel().catch(() => undefined);
  };
  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      throw new SupabaseError('unavailable', response.status);
    }
  }
  const failure = (status) => new SupabaseError(status >= 500 || status === 429 ? 'unavailable' : 'rejected', status);

  return {
    /** GET /auth/v1/user with the learner's access token (a network check, so sign-outs count). */
    async getUser(token) {
      const response = await send('/auth/v1/user', { headers: { apikey: publishableKey, Authorization: `Bearer ${token}`, Accept: 'application/json' } });
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        await discard(response);
        throw new SupabaseError('unauthorized', response.status);
      }
      if (!response.ok) {
        await discard(response);
        throw failure(response.status);
      }
      const user = await readJson(response);
      if (!user || typeof user !== 'object' || !isUserId(user.id)) throw new SupabaseError('unavailable', response.status);
      return user;
    },

    /** Rows where every filter column equals its value (`col=eq.value`, URL-encoded). */
    async selectBadges(filters, { columns = BADGE_COLUMNS, limit, order } = {}) {
      const params = new URLSearchParams({ select: columns });
      for (const [column, value] of Object.entries(filters)) params.append(column, `eq.${value}`);
      if (order) params.set('order', order);
      if (limit) params.set('limit', String(limit));
      const response = await send(`/rest/v1/badges?${params}`, { headers: { ...service(), Accept: 'application/json' } });
      if (!response.ok) {
        await discard(response);
        throw failure(response.status);
      }
      const rows = await readJson(response);
      if (!Array.isArray(rows)) throw new SupabaseError('unavailable', response.status);
      return rows;
    },

    /** Insert one row and return it; a unique violation throws kind 'conflict'. */
    async insertBadge(row, { columns = BADGE_COLUMNS } = {}) {
      const response = await send(`/rest/v1/badges?${new URLSearchParams({ select: columns })}`, {
        method: 'POST',
        headers: { ...service(), 'Content-Type': 'application/json', Accept: 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      if (response.status === 409) {
        const detail = await response.json().catch(() => ({}));
        throw new SupabaseError(!detail?.code || detail.code === '23505' ? 'conflict' : 'rejected', 409);
      }
      if (!response.ok) {
        await discard(response);
        throw failure(response.status);
      }
      const rows = await readJson(response);
      if (!Array.isArray(rows) || !rows[0]) throw new SupabaseError('unavailable', response.status);
      return rows[0];
    },

    async deleteBadgesOf(userId) {
      const response = await send(`/rest/v1/badges?${new URLSearchParams({ recipient_user_id: `eq.${userId}` })}`, {
        method: 'DELETE',
        headers: { ...service(), Prefer: 'return=minimal' },
      });
      await discard(response);
      if (!response.ok) throw failure(response.status);
    },

    /** Auth admin delete; a user that is already gone counts as deleted. */
    async deleteUser(userId) {
      const response = await send(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: service() });
      await discard(response);
      if (!response.ok && response.status !== 404) throw failure(response.status);
    },
  };
}
