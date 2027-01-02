// Types for lib/ai-track.mjs (the runtime file stays plain JS so the Netlify
// functions and node tests can import it without a build step).

export type AiUnitRecord = { bestScore: number; total: number; passedAt?: string; receipt?: string };
export type AiBadgeRecord = { publicId: string; issuedAt: string };
export type AiTrackProgress = { v: 1; units: Record<string, AiUnitRecord>; badges: Record<string, AiBadgeRecord> };
export type AiUnitState = 'passed' | 'open' | 'locked' | 'soon';
export type AiOrderedUnit = { id: string; order: number; status: string };
export type AiAttempt = { unitId: string; correct: number; total: number; at?: string; receipt?: string };
export type AiAccountBadgeInput = { courseId: string; publicId: string; issuedAt: string; correctCount?: number | null; questionCount?: number | null };
export type AiServerPasses = Record<string, { correct: number; total: number; passedAt: string }>;

export const AI_TRACK_ID: 'ai-for-ibm-i';
export const AI_TRACK_STORAGE_KEY: 'learn-as400-ai-track-v1';
export const AI_QUIZ_DRAFT_PREFIX: 'learn-as400-ai-quiz-';
export const AI_AUTH_RETURN_KEY: 'learn-as400-ai-auth-return';
export const AI_TRACK_CHANGE_EVENT: 'learn-as400:ai-track-change';
export const AI_AUTH_SETTLED_EVENT: 'learn-as400:ai-auth-settled';
export const MIN_QUESTIONS: 4;
export const MAX_QUESTIONS: 10;
export const OPTIONS_PER_QUESTION: 4;
export const RESERVED_SECTION_IDS: string[];

export function isAiId(value: unknown): value is string;
export function passMark(total: number): number;
export function isPassed(correct: number, total: number): boolean;
export function emptyAiTrackProgress(): AiTrackProgress;
export function readAiTrackProgress(raw: string | null | undefined): AiTrackProgress;
export function serializeAiTrackProgress(progress: AiTrackProgress): string;
export function recordAttempt(progress: AiTrackProgress, attempt: AiAttempt): AiTrackProgress;
export function isUnitPassed(progress: AiTrackProgress, unitId: string): boolean;
export function publishedUnits<T extends AiOrderedUnit>(units: readonly T[]): T[];
export function previousUnit<T extends AiOrderedUnit>(units: readonly T[], unitId: string): T | undefined;
export function nextUnit<T extends AiOrderedUnit>(units: readonly T[], unitId: string): T | undefined;
export function unlockedUnitIds(units: readonly AiOrderedUnit[], progress: AiTrackProgress): string[];
export function unitState(units: readonly AiOrderedUnit[], progress: AiTrackProgress, unitId: string): AiUnitState;
export function earnedBadges(progress: AiTrackProgress): Array<AiBadgeRecord & { id: string }>;
export function mergeAccountBadges(progress: AiTrackProgress, badges: readonly AiAccountBadgeInput[], units?: readonly AiOrderedUnit[]): AiTrackProgress;
export function mergeServerPasses(progress: AiTrackProgress, passes: AiServerPasses): AiTrackProgress;
export function capstoneEligible(capstone: { requires: readonly string[] } | undefined, progress: AiTrackProgress): boolean;
export function aiTrackStorageKeys(): { local: string[]; session: string[]; sessionPrefixes: string[] };
export function aiTrackPath(unitId?: string): string;
export function aiTrackHash(unitId?: string, sectionId?: string): string;
export function parseAiHash(hash: string | null | undefined): { unitId?: string; sectionId?: string } | null;
export function parseAiUnit<T extends { id: string }>(raw: T, meta: { id: string; questionCount: number }): T;
export function unitQuestionIds(unit: { quiz: { slots: Array<{ variants: Array<{ id: string }> }> } }): string[];
export function unitTerms<T extends { term: string }>(unit: { sections: ReadonlyArray<{ terms?: T[] }> }): T[];
