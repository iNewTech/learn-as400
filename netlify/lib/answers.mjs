// AES-256-GCM sealing for the AI track answer key. The plaintext
// ({ questionId: { correct, explanation } }) exists only in the git-ignored
// private/ai-track-answers/*.json files and in function memory after a
// successful decrypt. The key is AI_ANSWERS_KEY: base64 of 32 random bytes.
// Error messages never include the key or any answer.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALG = 'A256GCM';
const KID_PREFIX = 'learn-ibmi-ai-answers:';
const QUESTION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function keyBytes(keyB64) {
  if (typeof keyB64 !== 'string' || !keyB64.trim()) throw new Error('AI_ANSWERS_KEY is not set.');
  const text = keyB64.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) throw new Error('AI_ANSWERS_KEY must be base64 text.');
  const bytes = Buffer.from(text, 'base64');
  if (bytes.length !== 32) throw new Error('AI_ANSWERS_KEY must be the base64 of exactly 32 random bytes.');
  return bytes;
}

/** First 8 hex characters of sha256('learn-ibmi-ai-answers:' + key), the key in canonical base64. */
export function answersKeyId(keyB64) {
  const canonical = keyBytes(keyB64).toString('base64');
  return createHash('sha256').update(`${KID_PREFIX}${canonical}`).digest('hex').slice(0, 8);
}

/** Throws unless `answers` is `{ questionId: { correct: 0-3, explanation: text } }`. */
export function checkAnswers(answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new Error('Answers must be an object keyed by question id.');
  for (const [id, entry] of Object.entries(answers)) {
    if (id.length > 64 || !QUESTION_ID.test(id)) throw new Error(`"${id.slice(0, 70)}" is not a valid question id.`);
    if (!entry || typeof entry !== 'object' || !Number.isInteger(entry.correct) || entry.correct < 0 || entry.correct > 3) throw new Error(`Answer ${id} needs correct as a whole number 0-3.`);
    if (typeof entry.explanation !== 'string' || !entry.explanation.trim()) throw new Error(`Answer ${id} needs an explanation.`);
  }
  return answers;
}

// The key id is bound into the ciphertext, so a module whose kid was edited fails to open.
const additionalData = (kid) => Buffer.from(`${KID_PREFIX}v1:${kid}`, 'utf8');

/** Seal the merged answers. A fresh random 12-byte IV is used for every call. */
export function encryptAnswers(keyB64, answers) {
  const key = keyBytes(keyB64);
  const kid = answersKeyId(keyB64);
  checkAnswers(answers);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(additionalData(kid));
  const data = Buffer.concat([cipher.update(JSON.stringify(answers), 'utf8'), cipher.final()]);
  return { v: 1, alg: ALG, kid, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

/** Open sealed answers. Throws on a wrong key, an edited module or damaged data. */
export function decryptAnswers(keyB64, sealed) {
  if (!sealed || typeof sealed !== 'object' || sealed.v !== 1 || sealed.alg !== ALG) throw new Error('The sealed answer key has an unknown format.');
  const key = keyBytes(keyB64);
  const kid = answersKeyId(keyB64);
  if (sealed.kid !== kid) throw new Error('AI_ANSWERS_KEY is not the key these answers were sealed with.');
  const iv = Buffer.from(String(sealed.iv), 'base64');
  const tag = Buffer.from(String(sealed.tag), 'base64');
  if (iv.length !== 12 || tag.length !== 16 || typeof sealed.data !== 'string') throw new Error('The sealed answer key is damaged.');
  let text;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAAD(additionalData(kid));
    decipher.setAuthTag(tag);
    text = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('The answer key could not be decrypted: wrong key or damaged data.');
  }
  let answers;
  try {
    answers = JSON.parse(text);
  } catch {
    // JSON.parse messages quote the input, which here is the plaintext key.
    throw new Error('The sealed answer key is damaged.');
  }
  return checkAnswers(answers);
}
