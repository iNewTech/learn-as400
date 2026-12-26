import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readProgress } from '../lib/quiz.ts';
import { caseScenarios, drillChallenges, drillCheckpoint, studyCheckpoints } from '../lib/checkpoints.ts';

const read = (name) => JSON.parse(readFileSync(new URL(`../content/${name}.json`, import.meta.url)));
const baseline = JSON.parse(readFileSync(new URL('./fixtures/checkpoint-baseline.json', import.meta.url))).checkpoints;
const scenarioRaw = read('scenarios');
const codingRaw = read('coding-exercises');
// Mirrors app/study-data.ts, which the last test below keeps in step.
const chapters = [...read('chapters'), read('common-issues'), codingRaw];
const checkpoints = studyCheckpoints({
  chapters,
  referenceQuizzes: read('sql-file-reference').quizzes,
  issueSections: read('issue-checkpoints'),
  scenarios: caseScenarios(scenarioRaw),
  drill: drillCheckpoint(drillChallenges(scenarioRaw, codingRaw)),
  lessons: read('lessons'),
});

test('saved-progress checkpoints keep their ids, order and question counts', () => {
  assert.deepEqual(
    checkpoints.map((item) => ({ id: item.id, questions: item.quiz.length })),
    baseline,
    'A checkpoint id or question count changed. Learners lose saved progress for it; update tests/fixtures/checkpoint-baseline.json only on purpose.',
  );
  assert.equal(new Set(checkpoints.map((item) => item.id)).size, checkpoints.length);
});

test('a fully passed progress record survives a reload unchanged', () => {
  const passed = Object.fromEntries(checkpoints.map((item) => [item.id, item.quiz.length]));
  assert.deepEqual(readProgress(JSON.stringify(passed), checkpoints), passed);
});

test('entries that are not study checkpoints never enter quiz progress', () => {
  const raw = JSON.stringify({
    'ibm-i-basics': 5,
    'new-ai-paradigm': 5,
    'ai-for-ibm-i/new-ai-paradigm': 5,
    __proto__: 5,
    'lesson-rpg-development': 99,
  });
  assert.deepEqual(readProgress(raw, checkpoints), { 'ibm-i-basics': 5 });
});

test('only the study app touches the quiz progress key, and nothing clears all storage', () => {
  const files = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|mjs|js)$/.test(name) ? [path] : [];
  });
  const root = new URL('..', import.meta.url).pathname;
  const sources = ['app', 'lib', 'components', 'public', 'scripts'].flatMap((dir) => files(join(root, dir)));
  const users = sources.filter((path) => readFileSync(path, 'utf8').includes('learn-as400-progress-v1'));
  assert.deepEqual(users.map((path) => path.slice(root.length)), ['app/study-app.tsx']);
  for (const path of sources) assert(!/\b(?:localStorage|sessionStorage)\.clear\(/.test(readFileSync(path, 'utf8')), path);
  const studyData = readFileSync(join(root, 'app/study-data.ts'), 'utf8');
  assert(studyData.includes('export const chapters = [...raw, commonRaw, codingRaw];'));
  assert(studyData.includes('export const scenarios = caseScenarios(scenarioRaw);'));
  assert(studyData.includes('export const challenges = drillChallenges(scenarioRaw, codingRaw);'));
});
