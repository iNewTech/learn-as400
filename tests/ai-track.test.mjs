import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  AI_TRACK_STORAGE_KEY,
  aiTrackHash,
  aiTrackPath,
  aiTrackStorageKeys,
  capstoneEligible,
  emptyAiTrackProgress,
  isPassed,
  mergeAccountBadges,
  mergeServerPasses,
  nextUnit,
  parseAiHash,
  passMark,
  previousUnit,
  readAiTrackProgress,
  recordAttempt,
  serializeAiTrackProgress,
  unitState,
  unlockedUnitIds,
} from '../lib/ai-track.mjs';

const manifest = JSON.parse(readFileSync(new URL('../content/ai-track.json', import.meta.url), 'utf8'));
const units = manifest.units;
const at = '2026-12-26T10:00:00.000Z';

test('the pass mark is at least 80% for every allowed quiz length', () => {
  const expected = { 4: 4, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8, 10: 8 };
  for (const [total, mark] of Object.entries(expected)) {
    assert.equal(passMark(Number(total)), mark, `pass mark for ${total}`);
    assert.equal(isPassed(mark, Number(total)), true);
    assert.equal(isPassed(mark - 1, Number(total)), false);
    assert.ok((mark / Number(total)) >= 0.8);
  }
  assert.equal(isPassed(11, 10), false);
  assert.equal(isPassed(-1, 10), false);
  assert.equal(isPassed(4.5, 5), false);
  assert.throws(() => passMark(0));
});

test('saved progress drops malformed records and keeps unknown future units', () => {
  const raw = JSON.stringify({
    v: 1,
    units: {
      'new-ai-paradigm': { bestScore: 4, total: 5, passedAt: at },
      'agentic-ai': { bestScore: 7, total: 8, passedAt: at },
      'too-high': { bestScore: 9, total: 8 },
      'too-long': { bestScore: 3, total: 40 },
      'forged-pass': { bestScore: 2, total: 5, passedAt: at },
      'Bad Id': { bestScore: 4, total: 5 },
    },
    badges: { 'new-ai-paradigm': { publicId: 'abc123def456', issuedAt: at }, mcp: { publicId: '<x>', issuedAt: at } },
  });
  const progress = readAiTrackProgress(raw);
  assert.deepEqual(Object.keys(progress.units).sort(), ['agentic-ai', 'forged-pass', 'new-ai-paradigm']);
  assert.equal(progress.units['forged-pass'].passedAt, undefined, 'a pass the score does not support is ignored');
  assert.deepEqual(Object.keys(progress.badges), ['new-ai-paradigm']);
  for (const bad of [null, '', '{', '[]', '{"v":2}', 'x'.repeat(70_000)]) assert.deepEqual(readAiTrackProgress(bad), emptyAiTrackProgress());
  assert.deepEqual(readAiTrackProgress(serializeAiTrackProgress(progress)), progress);
});

test('passes are sticky and the best score is kept', () => {
  let progress = emptyAiTrackProgress();
  progress = recordAttempt(progress, { unitId: 'prompting', correct: 5, total: 8, at });
  assert.equal(progress.units.prompting.passedAt, undefined);
  progress = recordAttempt(progress, { unitId: 'prompting', correct: 7, total: 8, at, receipt: 'r1' });
  assert.equal(progress.units.prompting.passedAt, at);
  assert.equal(progress.units.prompting.receipt, 'r1');
  progress = recordAttempt(progress, { unitId: 'prompting', correct: 2, total: 8, at: '2027-01-01T00:00:00Z' });
  assert.equal(progress.units.prompting.passedAt, at, 'a later fail never removes a pass');
  assert.equal(progress.units.prompting.bestScore, 7);
  assert.throws(() => recordAttempt(progress, { unitId: 'prompting', correct: 9, total: 8, at }));
  assert.throws(() => recordAttempt(progress, { unitId: '../x', correct: 1, total: 8, at }));
});

test('a pass recorded before the quiz changed length still stands', () => {
  let progress = recordAttempt(emptyAiTrackProgress(), { unitId: 'tools', correct: 5, total: 6, at });
  progress = recordAttempt(progress, { unitId: 'tools', correct: 3, total: 8, at });
  assert.equal(progress.units.tools.passedAt, at);
  assert.deepEqual([progress.units.tools.bestScore, progress.units.tools.total], [5, 6]);
  progress = recordAttempt(progress, { unitId: 'tools', correct: 8, total: 8, at });
  assert.deepEqual([progress.units.tools.bestScore, progress.units.tools.total], [8, 8]);
});

test('units unlock one at a time in manifest order', () => {
  let progress = emptyAiTrackProgress();
  assert.deepEqual(unlockedUnitIds(units, progress), ['new-ai-paradigm']);
  assert.equal(unitState(units, progress, 'generative-ai'), 'locked');
  progress = recordAttempt(progress, { unitId: 'new-ai-paradigm', correct: 4, total: 5, at });
  assert.deepEqual(unlockedUnitIds(units, progress), ['new-ai-paradigm', 'generative-ai']);
  assert.equal(unitState(units, progress, 'new-ai-paradigm'), 'passed');
  assert.equal(unitState(units, progress, 'generative-ai'), 'open');
  const planned = units.map((unit) => (unit.id === 'generative-ai' ? { ...unit, status: 'planned' } : unit));
  assert.equal(unitState(planned, progress, 'generative-ai'), 'soon');
  assert.ok(!unlockedUnitIds(planned, progress).includes('generative-ai'));
  assert.equal(previousUnit(units, 'prompting').id, 'generative-ai');
  assert.equal(nextUnit(units, 'prompting').id, 'skills-and-knowledge');
  assert.equal(previousUnit(units, 'new-ai-paradigm'), undefined);
});

test('account badges and server passes restore unlocks on a new browser', () => {
  const restored = mergeAccountBadges(emptyAiTrackProgress(), [
    { courseId: 'new-ai-paradigm', publicId: 'abc123def456', issuedAt: at, correctCount: 5, questionCount: 5 },
    { courseId: 'generative-ai', publicId: 'abc123def457', issuedAt: at, correctCount: 9, questionCount: 10 },
    { courseId: 'ai-for-ibm-i-developer', publicId: 'abc123def458', issuedAt: at, correctCount: null, questionCount: null },
    { courseId: 'bad id', publicId: 'abc123def459', issuedAt: at },
  ], units);
  assert.deepEqual(unlockedUnitIds(units, restored), ['new-ai-paradigm', 'generative-ai', 'prompting']);
  assert.ok(restored.badges['ai-for-ibm-i-developer']);
  assert.equal(restored.badges['bad id'], undefined);
  const fromCookie = mergeServerPasses(emptyAiTrackProgress(), { 'new-ai-paradigm': { correct: 4, total: 5, passedAt: at }, prompting: { correct: 1, total: 8, passedAt: at } });
  assert.equal(fromCookie.units['new-ai-paradigm'].passedAt, at);
  assert.equal(fromCookie.units.prompting, undefined, 'a non-passing record from the server is ignored');
});

test('the capstone needs every Part 1 unit claimed as a badge', () => {
  const capstone = manifest.track.capstone;
  assert.deepEqual(capstone.requires, units.map((unit) => unit.id));
  let progress = emptyAiTrackProgress();
  for (const unit of units) progress = recordAttempt(progress, { unitId: unit.id, correct: unit.questionCount, total: unit.questionCount, at });
  assert.equal(capstoneEligible(capstone, progress), false, 'local passes alone are not enough');
  progress = mergeAccountBadges(progress, units.map((unit, index) => ({ courseId: unit.id, publicId: `badge00${index}x`, issuedAt: at })), units);
  assert.equal(capstoneEligible(capstone, progress), true);
});

test('routes, paths and reset keys stay inside the AI track', () => {
  assert.equal(aiTrackPath(), '/ai-for-ibm-i/');
  assert.equal(aiTrackPath('mcp'), '/ai-for-ibm-i/mcp/');
  assert.equal(aiTrackHash('mcp', 'mcp-security'), '#ai-for-ibm-i/mcp/mcp-security');
  assert.deepEqual(parseAiHash('ai-for-ibm-i/mcp/mcp-security'), { unitId: 'mcp', sectionId: 'mcp-security' });
  assert.deepEqual(parseAiHash('#ai-for-ibm-i'), { unitId: undefined, sectionId: undefined });
  assert.deepEqual(parseAiHash('ai-for-ibm-i/<img>'), { unitId: undefined, sectionId: undefined });
  assert.equal(parseAiHash('blogs/x'), null);
  const keys = aiTrackStorageKeys();
  assert.deepEqual(keys.local, [AI_TRACK_STORAGE_KEY]);
  assert.ok(![...keys.local, ...keys.session].includes('learn-as400-progress-v1'));
});

test('the manifest lists Part 1 in order with unique, short metadata', () => {
  assert.deepEqual(units.map((unit) => unit.order), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(units.map((unit) => unit.id), ['new-ai-paradigm', 'generative-ai', 'prompting', 'skills-and-knowledge', 'tools', 'mcp']);
  for (const field of ['id', 'seoTitle', 'metaDescription']) assert.equal(new Set(units.map((unit) => unit[field])).size, units.length, `${field} must be unique`);
  for (const unit of units) {
    assert.ok(unit.seoTitle.length <= 47, `${unit.id} seoTitle`);
    assert.ok(unit.metaDescription.length <= 155, `${unit.id} metaDescription`);
    assert.ok(unit.questionCount >= 4 && unit.questionCount <= 10, `${unit.id} questionCount`);
    assert.ok(['Easy', 'Intermediate', 'Advanced'].includes(unit.level));
  }
});
