// Netlify Function (v2) for every /api/ai/* route of the AI track. The
// router lives in netlify/lib/ai-api.mjs; createAiApi is re-exported so tests
// and scripts can build it with their own env, fetch, clock and answer key.
// The sealed answers and public catalog come from the generated module
// (npm run answers:encrypt), bundled at deploy time: nothing is read from
// disk at runtime.

import { createAiApi } from '../lib/ai-api.mjs';
import { sealedAnswers, trackCatalog } from '../lib/ai-answers.enc.mjs';

export { createAiApi };

export const config = {
  path: '/api/ai/*',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const handler = createAiApi({ sealed: sealedAnswers, catalog: trackCatalog });

export default async function aiApi(req, context) {
  return handler(req, context);
}
