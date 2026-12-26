// One source for the AI track badge art. The React emblem, the PNG download,
// the verify page and the OG image script all draw from these SVG strings,
// and every text value is escaped here. Icon paths are copied from
// lucide-react 1.31.0 (ISC licence) so the server needs no React.

export const BADGE_SUBHEADING = 'AI for IBM i Developer / Engineer';
export const BADGE_ISSUER = 'learn-ibmi';
export const BADGE_NAVY = '#101e32';
export const BADGE_NOTE = 'A learning milestone, not a certification.';
export const LEVEL_COLORS = {
  Easy: { rim: '#378ADD', ribbon: '#185FA5', light: '#B5D4F4' },
  Intermediate: { rim: '#1D9E75', ribbon: '#0F6E56', light: '#9FE1CB' },
  Advanced: { rim: '#7F77DD', ribbon: '#534AB7', light: '#CECBF6' },
  Capstone: { rim: '#EF9F27', ribbon: '#854F0B', light: '#FAC775' },
};
export const BADGE_STATES = ['earned', 'open', 'locked', 'soon'];
const FONT = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const ICONS = {
  "compass": [["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"}]],
  "brain-circuit": [["path",{"d":"M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"}],["path",{"d":"M9 13a4.5 4.5 0 0 0 3-4"}],["path",{"d":"M6.003 5.125A3 3 0 0 0 6.401 6.5"}],["path",{"d":"M3.477 10.896a4 4 0 0 1 .585-.396"}],["path",{"d":"M6 18a4 4 0 0 1-1.967-.516"}],["path",{"d":"M12 13h4"}],["path",{"d":"M12 18h6a2 2 0 0 1 2 2v1"}],["path",{"d":"M12 8h8"}],["path",{"d":"M16 8V5a2 2 0 0 1 2-2"}],["circle",{"cx":"16","cy":"13","r":".5"}],["circle",{"cx":"18","cy":"3","r":".5"}],["circle",{"cx":"20","cy":"21","r":".5"}],["circle",{"cx":"20","cy":"8","r":".5"}]],
  "message-square-text": [["path",{"d":"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"}],["path",{"d":"M7 11h10"}],["path",{"d":"M7 15h6"}],["path",{"d":"M7 7h8"}]],
  "book-open-check": [["path",{"d":"M12 5v16"}],["path",{"d":"m16 12 2 2 4-4"}],["path",{"d":"M22 6V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2h4.001A2 2 0 0022 17v-1.344"}]],
  "wrench": [["path",{"d":"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"}]],
  "plug-zap": [["path",{"d":"M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z"}],["path",{"d":"m2 22 3-3"}],["path",{"d":"M7.5 13.5 10 11"}],["path",{"d":"M10.5 16.5 13 14"}],["path",{"d":"m18 3-4 4h6l-4 4"}]],
  "award": [["path",{"d":"m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"}],["circle",{"cx":"12","cy":"8","r":"6"}]],
  "lock": [["rect",{"width":"18","height":"11","x":"3","y":"11","rx":"2","ry":"2"}],["path",{"d":"M7 11V7a5 5 0 0 1 10 0v4"}]],
  "clock": [["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 6v6l4 2"}]],
};

export const BADGE_ICONS = Object.keys(ICONS);

export function escapeXml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export const badgeColors = (level) => LEVEL_COLORS[level] || LEVEL_COLORS.Easy;

/**
 * Display facts for one badge id. `catalog` is the track manifest
 * (content/ai-track.json) or the functions' generated catalog, which has the
 * same shape: { track: { capstone }, units: [...] }.
 */
export function badgeSpec(catalog, badgeId) {
  const unit = catalog?.units?.find((item) => item.id === badgeId);
  if (unit) return { id: unit.id, kind: 'unit', order: unit.order, topLabel: `Unit ${unit.order}`, name: unit.badge.name, shortLabel: unit.badge.shortLabel, icon: unit.badge.icon, level: unit.level, unitTitle: unit.shortTitle, subheading: BADGE_SUBHEADING };
  const capstone = catalog?.track?.capstone;
  if (capstone && capstone.id === badgeId) return { id: capstone.id, kind: 'capstone', order: 0, topLabel: 'Capstone', name: capstone.name, shortLabel: capstone.shortLabel, icon: capstone.icon, level: 'Capstone', unitTitle: capstone.name, subheading: BADGE_SUBHEADING };
  return null;
}

function stateStyle(colors, state) {
  if (state === 'open') return { outer: colors.light, inner: '#f8fafc', top: colors.ribbon, icon: colors.rim, ribbon: colors.ribbon, ribbonText: '#ffffff', issuer: '#4a5b70' };
  if (state === 'locked') return { outer: '#c5cdd8', inner: '#eef1f5', top: '#4a5b70', icon: '#6b7a90', iconName: 'lock', ribbon: '#d5dce5', ribbonText: '#3d4c60', issuer: '#4a5b70' };
  if (state === 'soon') return { outer: 'none', dashed: '#8a98ab', inner: '#f4f6f9', top: '#4a5b70', icon: '#6b7a90', iconName: 'clock', ribbon: '#e3e8ee', ribbonText: '#3d4c60', issuer: '#4a5b70' };
  return { outer: colors.rim, inner: BADGE_NAVY, top: colors.light, icon: '#ffffff', ribbon: colors.ribbon, ribbonText: '#ffffff', issuer: '#dbe5f2' };
}

function iconMarkup(name, color, cx, cy, size) {
  const nodes = ICONS[name] || ICONS.award;
  const shapes = nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${escapeXml(value)}"`).join(' ')}/>`).join('');
  return `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</g>`;
}

export function badgeLabel(spec, state = 'earned') {
  const suffix = state === 'locked' ? ' (locked)' : state === 'soon' ? ' (coming soon)' : state === 'open' ? ' (not earned yet)' : '';
  return `${spec.name} badge, ${spec.subheading}${suffix}`;
}

/** Shapes inside the 150 x 172 emblem, without the outer <svg>. */
function emblemBody(spec, state) {
  const style = stateStyle(badgeColors(spec.level), state);
  const outer = style.dashed ? `fill="none" stroke="${style.dashed}" stroke-width="2.5" stroke-dasharray="7 5"` : `fill="${style.outer}"`;
  return [
    `<polygon points="75,4 145,44 145,128 75,168 5,128 5,44" ${outer}/>`,
    `<polygon points="75,12 138,48 138,124 75,160 12,124 12,48" fill="${style.inner}"/>`,
    `<text x="75" y="42" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" letter-spacing="0.4" fill="${style.top}">${escapeXml(spec.topLabel)}</text>`,
    iconMarkup(style.iconName || spec.icon, style.icon, 75, 72, 34),
    `<rect x="0" y="101" width="150" height="27" rx="3" fill="${style.ribbon}"/>`,
    `<text x="75" y="119" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="500" fill="${style.ribbonText}">${escapeXml(spec.shortLabel)}</text>`,
    `<text x="75" y="142" text-anchor="middle" font-family="${FONT}" font-size="11" fill="${style.issuer}">${BADGE_ISSUER}</text>`,
  ].join('');
}

/** The hexagon emblem. `state` is earned, open, locked or soon. */
export function badgeEmblemSvg(spec, { state = 'earned', width = 150 } = {}) {
  const safeState = BADGE_STATES.includes(state) ? state : 'earned';
  const label = escapeXml(badgeLabel(spec, safeState));
  const height = Math.round((width * 172) / 150);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 172" width="${width}" height="${height}" role="img" aria-label="${label}"><title>${label}</title>${emblemBody(spec, safeState)}</svg>`;
}

/** Split text into at most `maxLines` lines of about `width` characters. */
export function wrapText(value, width, maxLines = 2) {
  const words = String(value ?? '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, Math.max(1, width - 1))}…`;
    return kept;
  }
  return lines.map((line) => (line.length > width ? `${line.slice(0, width - 1)}…` : line));
}

export function formatBadgeDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/**
 * 1200 x 630 share image. With a recipient it is the learner's own copy;
 * without one it is the static link-preview image for the unit.
 */
export function badgeShareSvg(spec, { recipientName, issuedAt, publicId, verifyUrl, siteUrl = 'learn-as400.netlify.app' } = {}) {
  const colors = badgeColors(spec.level);
  const text = (x, y, size, fill, value, weight = 400, extra = '') => `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}"${extra}>${escapeXml(value)}</text>`;
  const parts = [
    `<rect width="1200" height="630" fill="#0b1626"/>`,
    `<rect width="1200" height="10" fill="${colors.rim}"/>`,
    `<svg x="90" y="108" width="360" height="413" viewBox="0 0 150 172">${emblemBody(spec, 'earned')}</svg>`,
  ];
  let y = 170;
  parts.push(text(520, y, 22, colors.light, recipientName ? 'VERIFIED BADGE · LEARN-IBMI' : 'BADGE · LEARN-IBMI', 600, ' letter-spacing="2"'));
  for (const line of wrapText(spec.name, 22)) {
    y += 66;
    parts.push(text(520, y, 56, '#ffffff', line, 700));
  }
  y += 50;
  parts.push(text(520, y, 26, '#dbe5f2', spec.subheading));
  if (recipientName) {
    y += 62;
    parts.push(text(520, y, 22, colors.light, 'Awarded to', 600));
    y += 44;
    parts.push(text(520, y, 34, '#ffffff', wrapText(recipientName, 30, 1)[0] || '', 600));
    const issued = [formatBadgeDate(issuedAt) && `Issued ${formatBadgeDate(issuedAt)}`, publicId && `ID ${String(publicId).slice(0, 12)}`].filter(Boolean).join(' · ');
    if (issued) {
      y += 44;
      parts.push(text(520, y, 22, '#9fb3c8', issued));
    }
    if (verifyUrl) {
      y += 40;
      parts.push(text(520, y, 20, colors.light, wrapText(String(verifyUrl).replace(/^https?:\/\//, ''), 56, 1)[0]));
    }
  } else {
    y += 64;
    parts.push(text(520, y, 26, '#dbe5f2', spec.kind === 'capstone' ? 'Claim all six Part 1 badges to earn it.' : 'Pass the unit quiz to earn this badge.'));
    y += 40;
    parts.push(text(520, y, 20, colors.light, `${siteUrl}/ai-for-ibm-i/`));
  }
  parts.push(text(520, 575, 20, '#9fb3c8', BADGE_NOTE));
  const label = escapeXml(recipientName ? `${spec.name} badge awarded to ${recipientName}` : `${spec.name} badge`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630" role="img" aria-label="${label}"><title>${label}</title>${parts.join('')}</svg>`;
}

export const svgDataUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
