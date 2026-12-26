// Scheduled Netlify Function: one tiny Supabase read a day, so a free-tier
// project is not paused for inactivity (paused projects break verify links
// and claims). It logs only "ok" or "failed: <status>", never keys or rows.

import { envReader } from '../lib/env.mjs';
import { createSupabase, supabaseSettings } from '../lib/supabase.mjs';

export const config = { schedule: '@daily' };

export function createKeepAlive({ env, fetch: fetchImpl = globalThis.fetch, log = console.log } = {}) {
  const read = envReader(env);
  return async function keepAlive() {
    const settings = supabaseSettings(read);
    if (settings.url && settings.secretKey) {
      try {
        await createSupabase(settings, fetchImpl).selectBadges({}, { columns: 'public_id', limit: 1 });
        log('ok');
      } catch (error) {
        log(`failed: ${error?.status || 'error'}`);
      }
    }
    return new Response(null, { status: 204 });
  };
}

export default createKeepAlive();
