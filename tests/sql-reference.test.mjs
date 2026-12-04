import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readProgress, gradeQuiz } from '../lib/quiz.ts';
const data = JSON.parse(readFileSync(new URL('../content/sql-file-reference.json', import.meta.url)));
const tabs = ['sql', 'rpgle', 'files', 'compare', 'errors', 'codes'];

test('existing six reference sections contain substantive expanded learning material', () => {
  assert(data.sqlModules.length >= 20);
  assert.equal(new Set(data.sqlModules.map((m) => m.id)).size, data.sqlModules.length);
  assert(data.rpgleGuide.length >= 20);
  assert(data.fileWorkflows.length >= 9);
  assert(data.comparisons.length >= 30);
  assert(data.errors.length >= 12);
  for (const item of [...data.sqlModules.slice(6), ...data.rpgleGuide.slice(15), ...data.fileWorkflows, ...data.errorGuides]) {
    assert(item.explanation.length >= 2, item.title);
    assert(item.explanation.join(' ').split(/\s+/).length >= 50, item.title);
    assert(item.code.length > 40 && item.expected.length > 30 && item.trap.length > 25, item.title);
    assert(item.sources.length >= 2, item.title);
    for (const source of item.sources) assert.equal(new URL(source.url).hostname, 'www.ibm.com');
  }
});
test('each existing section has distinct answerable questions with explanations', () => {
  assert.deepEqual(Object.keys(data.quizzes).sort(), [...tabs].sort());
  for (const [tab, quiz] of Object.entries(data.quizzes)) {
    assert(quiz.length >= 5, tab);
    assert.equal(new Set(quiz.map((q) => q.question)).size, quiz.length, tab);
    for (const q of quiz) {
      assert.equal(q.options.length, 4, q.question);
      assert(q.correct >= 0 && q.correct < 4 && Number.isInteger(q.correct));
      assert(q.explanation.length > 30, q.question);
    }
    assert.equal(gradeQuiz(quiz, Object.fromEntries(quiz.map((q, i) => [i, q.correct]))), quiz.length);
    assert.equal(gradeQuiz(quiz, {}), 0);
  }
});
test('adding SQL checkpoints preserves existing progress and uses separate keys', () => {
  const existing = [{ id: 'rpg-foundations', quiz: Array(10) }, { id: 'lesson-db2-for-i', quiz: Array(5) }];
  const extra = tabs.map((id) => ({ id: `sql-file-ops/${id}`, quiz: data.quizzes[id] }));
  const stored = JSON.stringify({ 'rpg-foundations': 10, 'lesson-db2-for-i': 5, 'sql-file-ops/sql': 1 });
  assert.deepEqual(readProgress(stored, [...existing, ...extra]), { 'rpg-foundations': 10, 'lesson-db2-for-i': 5, 'sql-file-ops/sql': 1 });
});
test('backwards keyed comparison distinguishes inclusive and strict boundaries', () => {
  const setgt = data.fileOps.find((op) => op.opcode === 'SETGT');
  assert.match(setgt.sql, /<=/);
  const previous = data.comparisons.find((item) => item.when === 'Find the previous key');
  assert.match(previous.rpg, /SETLL/);
  assert.match(previous.sql, /< :key/);
});
