import raw from '@/content/chapters.json';
import commonRaw from '@/content/common-issues.json';
import codingRaw from '@/content/coding-exercises.json';
import scenarioRaw from '@/content/scenarios.json';
import issueRaw from '@/content/issue-checkpoints.json';
import referenceRaw from '@/content/sql-file-reference.json';
import lessonRaw from '@/content/lessons.json';
import { caseScenarios, drillChallenges } from '@/lib/checkpoints';

export const chapters = [...raw, commonRaw, codingRaw];
export const lessons = lessonRaw;

export const scenarios = caseScenarios(scenarioRaw);
export const challenges = drillChallenges(scenarioRaw, codingRaw);
export const issueSections = issueRaw;
export const referenceData = referenceRaw;
