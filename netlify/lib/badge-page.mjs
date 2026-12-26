// Server-rendered verify page for /badge/<publicId>. It prints a
// learner-supplied name on the main origin, so every value goes through
// escapeXml, the page carries no script and its own strict CSP, and search
// engines are told not to index it. A Supabase outage is a 503 ("temporarily
// unavailable"), never "not found", because real badges are linked from
// LinkedIn profiles. Rows from the older academy site (no track_id) still
// render, with a generic title and the email hint that site showed.

import { BADGE_ISSUER, BADGE_SUBHEADING, badgeEmblemSvg, badgeSpec, escapeXml as esc, formatBadgeDate } from '../../lib/ai-badge.mjs';
import { AI_TRACK_ID, aiTrackPath } from '../../lib/ai-track.mjs';
import { envReader } from './env.mjs';
import { BADGE_COLUMNS, createSupabase, supabaseSettings } from './supabase.mjs';
import { cleanText } from './text.mjs';

const PUBLIC_ID = /^[A-Za-z0-9_-]{6,64}$/;
const PAGE_COLUMNS = `${BADGE_COLUMNS},score,recipient_email`;
const CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HUB_LINK = [aiTrackPath(), 'AI for IBM i Developer / Engineer track'];
const LEGACY_COURSES = {
  'rpgle-foundations': 'RPGLE foundations',
  'rpgle-files': 'RPGLE file programming',
  'ile-rpg': 'Modern ILE RPG',
  'db2-data-design': 'Db2 for i data design',
};
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

const STYLES = [
  ':root{color-scheme:light}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:#eef2f7;color:#1b2a3d;font:16px/1.55 Inter,"Segoe UI",Helvetica,Arial,sans-serif}',
  'main{max-width:640px;margin:0 auto;padding:32px 16px 48px}',
  '.card{background:#fff;border:1px solid #d5dce5;border-radius:16px;padding:28px 22px;text-align:center}',
  '.emblem svg{width:160px;max-width:100%;height:auto}',
  '.pill{display:inline-block;margin:12px 0 4px;padding:3px 12px;border-radius:999px;background:#dff3ea;color:#0b5a41;font-size:.85rem;font-weight:600}',
  '.pill--muted{background:#e3e8ee;color:#3d4c60}',
  'h1{margin:8px 0 4px;font-size:1.75rem;line-height:1.2;color:#101e32;overflow-wrap:anywhere}',
  '.sub{margin:0 0 20px;color:#4a5b70}',
  '.facts{margin:0 auto 8px;max-width:460px;text-align:left}',
  '.facts p{margin:6px 0;overflow-wrap:anywhere}',
  'code{font:.92em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#f2f5f9;padding:1px 6px;border-radius:4px;overflow-wrap:anywhere}',
  '.links{display:flex;flex-wrap:wrap;gap:8px 20px;justify-content:center;margin:18px 0 0;padding:0;list-style:none}',
  'a{color:#185fa5;font-weight:600}',
  'a:focus-visible{outline:3px solid #378add;outline-offset:2px}',
  '.note{margin:20px 0 0;color:#4a5b70;font-size:.9rem}',
].join('');

function pageHeaders(cache, extra) {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': cache,
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    ...extra,
  };
}

const respond = (status, html, { cache, head, headers = {} }) => new Response(head ? null : html, { status, headers: pageHeaders(cache, headers) });

const meta = (property, content) => `<meta property="${esc(property)}" content="${esc(content)}">\n`;

function documentHtml({ title, description, extraHead = '', body }) {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `${extraHead}<style>${STYLES}</style>`,
    '</head>',
    '<body>',
    `<main>${body}</main>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

const linksHtml = (links) => `<ul class="links">${links.map(([href, label]) => `<li><a href="${esc(href)}">${esc(label)}</a></li>`).join('')}</ul>`;

function messagePage({ pill, heading, text }) {
  return documentHtml({
    title: `${heading} · learn-ibmi`,
    description: text,
    body: `<div class="card"><p class="pill pill--muted">${esc(pill)}</p><h1>${esc(heading)}</h1><p class="sub">${esc(text)}</p>${linksHtml([HUB_LINK])}</div>`,
  });
}

const NOT_FOUND = messagePage({
  pill: 'Not found',
  heading: 'No badge with this ID',
  text: 'Check the link: a badge ID is letters and numbers, such as a1b2c3d4e5f60718. When a learner deletes their account, their badges are removed too.',
});
const UNAVAILABLE = messagePage({
  pill: 'Temporarily unavailable',
  heading: 'Badge check temporarily unavailable',
  text: 'The badge records could not be reached just now, so this badge was not checked. Nothing is wrong with the badge itself. Try again in a few minutes.',
});
const NOT_ALLOWED = messagePage({ pill: 'Not allowed', heading: 'Method not allowed', text: 'Open this page with a normal link.' });

function emailHint(email) {
  if (typeof email !== 'string') return '';
  const at = email.indexOf('@');
  return at > 0 ? `${email.slice(0, 1)}***${email.slice(at)}` : '';
}

function courseTitle(courseId) {
  const id = String(courseId ?? '');
  if (Object.hasOwn(LEGACY_COURSES, id)) return LEGACY_COURSES[id];
  const words = id.split('-').filter(Boolean);
  return words.length ? [words[0][0].toUpperCase() + words[0].slice(1), ...words.slice(1)].join(' ') : 'Course';
}

/** What the page says about one row: an AI track unit, the capstone, or an older badge. */
function describe(row, catalog) {
  const spec = row.track_id === AI_TRACK_ID ? badgeSpec(catalog, row.course_id) : null;
  const counts = Number.isInteger(row.correct_count) && Number.isInteger(row.question_count);
  const score = Number.isInteger(row.score) ? row.score : null;
  if (spec?.kind === 'capstone') {
    const needed = catalog?.track?.capstone?.requires?.length || 6;
    return { spec, result: `Holds all ${NUMBER_WORDS[needed] || needed} Part 1 badges`, links: [HUB_LINK], ai: true };
  }
  if (spec) {
    const result = counts ? `Passed the unit quiz, ${row.correct_count} of ${row.question_count}` : `Passed the unit quiz${score === null ? '' : ` with ${score}%`}`;
    return { spec, result, links: [[aiTrackPath(spec.id), `Read the unit: ${spec.unitTitle}`], HUB_LINK], ai: true };
  }
  const legacy = !row.track_id;
  // The course title is the badge name, so titles read "RPGLE foundations badge awarded to …".
  const title = courseTitle(row.course_id);
  const subheading = legacy ? 'learn-ibmi academy' : 'learn-ibmi';
  return {
    spec: { id: String(row.course_id), kind: 'other', order: 0, topLabel: legacy ? 'Academy' : 'Badge', name: title, shortLabel: legacy ? 'Academy' : 'Badge', icon: 'award', level: 'Easy', unitTitle: title, subheading },
    result: score === null ? '' : `Passed the ${legacy ? 'final assessment' : 'quiz'} with a score of ${score}%`,
    links: [['/', 'learn-ibmi home'], HUB_LINK],
    ai: false,
  };
}

function badgeHtml(row, { origin, catalog, issuer }) {
  const id = String(row.public_id);
  const { spec, result, links, ai } = describe(row, catalog);
  const recipient = (typeof row.recipient_name === 'string' && row.recipient_name.trim()) || emailHint(row.recipient_email) || 'a learner';
  const date = formatBadgeDate(row.issued_at);
  const issued = `Issued by ${issuer}${date ? ` on ${date}` : ''}`;
  const subheading = ai ? BADGE_SUBHEADING : spec.subheading;
  const note = ai
    ? "Name comes from the learner's LinkedIn account when they claimed. A learning milestone, not a certification."
    : 'Issued by the earlier IBM i Academy site after a server-checked final assessment. A learning milestone, not a certification.';
  const pageUrl = `${origin}/badge/${encodeURIComponent(id)}`;
  const description = `${spec.name} badge (${subheading}) awarded to ${recipient}. ${issued}.`;
  let extraHead = meta('og:type', 'website') + meta('og:site_name', issuer) + meta('og:title', `${spec.name} badge awarded to ${recipient}`) + meta('og:description', description) + meta('og:url', pageUrl);
  if (ai) extraHead += meta('og:image', `${origin}/og/ai-for-ibm-i/${spec.id}.png`) + meta('og:image:width', '1200') + meta('og:image:height', '630');
  extraHead += `<meta name="twitter:card" content="${ai ? 'summary_large_image' : 'summary'}">\n`;
  const facts = [
    `<p>Awarded to <strong>${esc(recipient)}</strong></p>`,
    `<p>${esc(issued)}</p>`,
    result ? `<p>${esc(result)}</p>` : '',
    `<p>Badge ID <code>${esc(id)}</code></p>`,
  ].join('');
  const body = [
    '<article class="card">',
    `<div class="emblem">${badgeEmblemSvg(spec, { state: 'earned', width: 160 })}</div>`,
    '<p class="pill">Verified badge</p>',
    `<h1>${esc(spec.name)}</h1>`,
    `<p class="sub">${esc(subheading)}</p>`,
    `<div class="facts">${facts}</div>`,
    linksHtml(links),
    `<p class="note">${esc(note)}</p>`,
    '</article>',
  ].join('');
  return documentHtml({ title: `${spec.name} badge awarded to ${recipient} · ${issuer}`, description, extraHead, body });
}

/**
 * Build the handler. `env` (object or function), `fetch` and `catalog`
 * (trackCatalog from ai-answers.enc.mjs) are injected so tests need no
 * network and no generated module. `log` gets status-only failure lines.
 */
export function createBadgePage({ env, fetch: fetchImpl = globalThis.fetch, catalog, log = console.error } = {}) {
  const read = envReader(env);
  return async function handleBadgePage(req, context) {
    const head = req.method === 'HEAD';
    if (req.method !== 'GET' && !head) return respond(405, NOT_ALLOWED, { cache: 'no-store', head, headers: { Allow: 'GET, HEAD' } });
    const fromPath = /^\/badge\/([^/]*)\/?$/.exec(new URL(req.url).pathname)?.[1];
    const id = typeof context?.params?.id === 'string' ? context.params.id : fromPath;
    if (!id || !PUBLIC_ID.test(id)) return respond(404, NOT_FOUND, { cache: 'public, max-age=60', head });
    const settings = supabaseSettings(read);
    if (!settings.url || !settings.secretKey) return respond(503, UNAVAILABLE, { cache: 'no-store', head, headers: { 'Retry-After': '120' } });
    let rows;
    try {
      rows = await createSupabase(settings, fetchImpl).selectBadges({ public_id: id }, { columns: PAGE_COLUMNS, limit: 1 });
    } catch (error) {
      log(`badge-page: lookup failed (${error?.kind || error?.name || 'error'}${error?.status ? ` ${error.status}` : ''})`);
      return respond(503, UNAVAILABLE, { cache: 'no-store', head, headers: { 'Retry-After': '120' } });
    }
    const row = rows[0];
    if (!row || row.public_id !== id) return respond(404, NOT_FOUND, { cache: 'public, max-age=60', head });
    const issuer = cleanText(read('BADGE_ISSUER_NAME') || '', 80) || BADGE_ISSUER;
    return respond(200, badgeHtml(row, { origin: new URL(req.url).origin, catalog, issuer }), { cache: 'public, max-age=300', head });
  };
}
