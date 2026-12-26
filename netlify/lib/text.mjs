// Text cleaning for names and labels that end up on badges.

const CONTROL_AND_BIDI = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/**
 * NFC, whitespace collapsed to single spaces, control characters and bidi
 * override marks removed, at most `max` characters (code points). The result
 * is plain text: it is stored and returned as is, and escaped only where a
 * page renders it.
 */
export function cleanText(value, max = 120) {
  const text = String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(CONTROL_AND_BIDI, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  return Array.from(text).slice(0, max).join('').trim();
}
