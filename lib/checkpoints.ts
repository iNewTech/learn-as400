import { lessonQuiz } from './learning.mjs';

// Saved quiz progress (the study app's localStorage record) is keyed by these
// checkpoint ids, and a checkpoint counts as passed when the saved score equals its
// quiz length. Renaming an id or changing a quiz length quietly resets what learners
// have already passed, so tests/progress-isolation.test.mjs freezes both.

type ScenarioData = typeof import('../content/scenarios.json');
type CodingData = typeof import('../content/coding-exercises.json');
type Quizzed = { id: string; quiz: unknown[] };

// Each case file asks at least five checkpoint questions, cycling through its own bank.
export function caseScenarios(scenarioRaw: ScenarioData) {
  return scenarioRaw.scenarios.map((scenario) => ({
    ...scenario,
    quiz: Array.from({ length: Math.max(5, scenario.quiz.length) }, (_, index) => ({
      ...scenario.quiz[index % scenario.quiz.length],
      question: scenario.quiz[index % scenario.quiz.length].question + (index >= scenario.quiz.length ? ` (check ${index + 1})` : ''),
    })),
  }));
}

export function drillChallenges(scenarioRaw: ScenarioData, codingRaw: CodingData) {
  return scenarioRaw.challenges.length ? scenarioRaw.challenges : codingRaw.questions.slice(0, 8).map((question, index) => ({
    id: `drill-${question.id}`,
    title: question.topic || `Code decision ${index + 1}`,
    area: 'RPGLE / CLLE', level: question.level, prompt: question.question,
    code: question.freeFormat || question.example || question.fixedFormat || '',
    language: question.fixedFormat ? 'RPGLE' : 'CLLE',
    options: ['Validate the normal and failure paths before writing', 'Ignore the boundary case', 'Grant broad authority', 'Retry forever'], correct: 0,
    explanation: 'A production-ready exercise must account for normal, boundary, and failure behavior. Use the requirements and IBM references to refine the implementation.',
    tests: (question.testCases || []).slice(0, 3).map((item) => ({ input: item, expected: 'Documented outcome on your IBM i test system', why: 'This case checks behavior that the browser cannot execute.' })),
    sources: question.sources || [],
  }));
}

export function drillCheckpoint<T extends { title: string; prompt: string }>(challenges: T[]) {
  return {
    id: 'code-drills',
    title: 'Code decision drills',
    quiz: challenges.map((item) => ({
      ...item,
      question: `${item.title}: ${item.prompt}`,
    })),
  };
}

// Every checkpoint that can hold saved progress, in the order the app counts them.
export function studyCheckpoints({ chapters, referenceQuizzes, issueSections, scenarios, drill, lessons }: {
  chapters: Quizzed[];
  referenceQuizzes?: Record<string, unknown[]>;
  issueSections: Quizzed[];
  scenarios: Quizzed[];
  drill: Quizzed;
  lessons: { id: string; chapterIds: string[] }[];
}): Quizzed[] {
  return [
    ...chapters,
    ...Object.entries(referenceQuizzes || {}).map(([tab, quiz]) => ({ id: `sql-file-ops/${tab}`, quiz })),
    ...issueSections,
    ...scenarios,
    drill,
    ...lessons.map((lesson) => ({
      id: `lesson-${lesson.id}`,
      quiz: lessonQuiz(lesson, chapters),
    })),
  ];
}
