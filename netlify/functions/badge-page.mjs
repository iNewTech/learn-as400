// Netlify Function (v2) that renders the public verify page /badge/<publicId>.
// The page logic lives in netlify/lib/badge-page.mjs; the badge names and
// icons come from the public trackCatalog in the generated answers module.

import { trackCatalog } from '../lib/ai-answers.enc.mjs';
import { createBadgePage } from '../lib/badge-page.mjs';

export { createBadgePage };

export const config = {
  path: ['/badge/:id', '/badge/:id/'],
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const handler = createBadgePage({ catalog: trackCatalog });

export default async function badgePage(req, context) {
  return handler(req, context);
}
