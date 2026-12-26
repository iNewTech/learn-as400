import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, RefreshCw, RotateCcw, X } from 'lucide-react';
import manifest from '@/content/ai-track.json';
import { AI_QUIZ_DRAFT_PREFIX, OPTIONS_PER_QUESTION, aiTrackHash, isUnitPassed, passMark, previousUnit, recordAttempt } from '@/lib/ai-track.mjs';
import { MarkdownInline, ScrollableBlogCode } from '../content-blocks';
import { AiApiError, startQuiz, submitQuiz, type QuizAnswer, type QuizFail, type QuizPass, type QuizStart } from './api';
import { aiErrorMessage, getAccessToken, useAiConfig } from './auth';
import { ClaimPanel } from './claim';
import { updateAiProgress, useAiProgress } from './store';
import type { AiManifestUnit, AiQuizVariant, AiUnit } from './types';
import './ai-quiz.css';

const GRADING_OFF = "Quiz checking isn't available yet. Keep reading; the quiz will open once it is switched on.";
const START_FAILED = 'The quiz could not be started. Please try again.';
const SUBMIT_FAILED = 'Your answers could not be checked. They are still here, so you can try again.';
const EXPIRED = 'This attempt expired after 45 minutes, so it can no longer be checked. Start again for a fresh set of questions.';
const INVALID = 'This attempt can no longer be checked. Start again for a fresh set of questions.';
const OUTDATED = 'This quiz changed since the page loaded. Reload the page to get the latest version, then start again.';
/** A saved attempt with less time than this left is dropped rather than restored. */
const DRAFT_MARGIN_MS = 60_000;

/** The server's own message for specific errors; ours for a generic server failure. */
const quizErrorMessage = (error: unknown, fallback: string) => (error instanceof AiApiError && error.code === 'server_error' ? fallback : aiErrorMessage(error, fallback));

export type QuizAnswers = Record<string, number>;
/** The saved attempt: the server's start reply, the ORIGINAL option index per question, and the question shown. */
export type QuizDraft = { start: QuizStart; answers: QuizAnswers; index: number };

/** Every variant of the unit by question id. */
export function quizVariants(unit: AiUnit): Map<string, AiQuizVariant> {
  const variants = new Map<string, AiQuizVariant>();
  for (const slot of unit.quiz.slots) for (const variant of slot.variants) variants.set(variant.id, variant);
  return variants;
}

const isChoice = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < OPTIONS_PER_QUESTION;

function isOrder(order: unknown): order is number[] {
  if (!Array.isArray(order) || order.length !== OPTIONS_PER_QUESTION) return false;
  const seen = new Set<number>();
  for (const value of order) {
    if (!isChoice(value) || seen.has(value)) return false;
    seen.add(value);
  }
  return true;
}

/** A start reply this page can show: the right unit, known question ids and a full shuffle per question. */
export function isQuizStartFor(start: unknown, unit: AiUnit, variants: Map<string, AiQuizVariant> = quizVariants(unit)): start is QuizStart {
  if (!start || typeof start !== 'object') return false;
  const value = start as Partial<QuizStart>;
  if (typeof value.attempt !== 'string' || !value.attempt || value.unitId !== unit.id) return false;
  if (typeof value.expiresAt !== 'string' || Number.isNaN(Date.parse(value.expiresAt))) return false;
  if (typeof value.passMark !== 'number' || !Number.isInteger(value.passMark)) return false;
  if (!Array.isArray(value.questions) || value.questions.length === 0 || value.questions.length !== value.total) return false;
  const seen = new Set<string>();
  for (const question of value.questions) {
    if (!question || typeof question.questionId !== 'string' || !variants.has(question.questionId) || seen.has(question.questionId) || !isOrder(question.order)) return false;
    seen.add(question.questionId);
  }
  return true;
}

export const quizDraftKey = (unitId: string) => `${AI_QUIZ_DRAFT_PREFIX}${unitId}`;

/**
 * Read a saved attempt. Anything malformed, for another unit, or about to
 * expire gives null. The index never points past the first unanswered question.
 */
export function parseQuizDraft(raw: string | null | undefined, unit: AiUnit, now: number = Date.now()): QuizDraft | null {
  if (!raw || raw.length > 64_000) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const { start, answers, index } = value as { start?: unknown; answers?: unknown; index?: unknown };
  if (!isQuizStartFor(start, unit)) return null;
  if (Date.parse(start.expiresAt) - now < DRAFT_MARGIN_MS) return null;
  const saved = answers && typeof answers === 'object' ? (answers as Record<string, unknown>) : {};
  const clean: QuizAnswers = {};
  for (const question of start.questions) {
    const choice = saved[question.questionId];
    if (isChoice(choice)) clean[question.questionId] = choice;
  }
  const firstOpen = start.questions.findIndex((question) => clean[question.questionId] === undefined);
  const limit = firstOpen === -1 ? start.questions.length - 1 : firstOpen;
  const wanted = typeof index === 'number' && Number.isInteger(index) ? index : 0;
  return { start, answers: clean, index: Math.min(Math.max(wanted, 0), limit) };
}

/** Section links for a failed attempt: known sections only, each once, in the order given. */
export function reviewSectionLinks(unit: AiUnit, sectionIds: readonly string[]): Array<{ id: string; heading: string }> {
  const links: Array<{ id: string; heading: string }> = [];
  for (const id of sectionIds) {
    const section = unit.sections.find((item) => item.id === id);
    if (section && !links.some((link) => link.id === id)) links.push({ id, heading: section.heading });
  }
  return links;
}

type LooseResult = { passed?: unknown; correct?: unknown; total?: unknown; passMark?: unknown; review?: unknown; reviewSections?: unknown };

export function isQuizResult(value: unknown): value is QuizFail | QuizPass {
  if (!value || typeof value !== 'object') return false;
  const result = value as LooseResult;
  if (typeof result.passed !== 'boolean' || !Number.isInteger(result.correct) || !Number.isInteger(result.total) || !Number.isInteger(result.passMark)) return false;
  return result.passed ? Array.isArray(result.review) : Array.isArray(result.reviewSections);
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readDraft(unit: AiUnit): QuizDraft | null {
  try {
    return parseQuizDraft(tabStorage()?.getItem(quizDraftKey(unit.id)), unit);
  } catch {
    return null;
  }
}

function saveDraft(unitId: string, draft: QuizDraft) {
  try {
    tabStorage()?.setItem(quizDraftKey(unitId), JSON.stringify(draft));
  } catch {
    // Storage is full or blocked: the attempt simply is not restored after a reload.
  }
}

function clearDraft(unitId: string) {
  try {
    tabStorage()?.removeItem(quizDraftKey(unitId));
  } catch {
    // Nothing was saved.
  }
}

/** A section link that still moves focus when the address already points at that section. */
function followSectionLink(event: MouseEvent<HTMLAnchorElement>, sectionId: string) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (window.location.hash !== event.currentTarget.getAttribute('href')) return;
  const target = document.getElementById(sectionId);
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

type StartProblem =
  | { kind: 'error'; message: string }
  | { kind: 'locked'; requires?: string }
  | { kind: 'unavailable' }
  | { kind: 'expired' }
  | { kind: 'invalid' }
  | { kind: 'outdated' };

type View =
  | { kind: 'intro' }
  | { kind: 'question'; draft: QuizDraft; busy: boolean; error?: string }
  | { kind: 'failed'; result: QuizFail }
  | { kind: 'passed'; result: QuizPass };

function ProblemNotice({ problem, unitId }: { problem: StartProblem; unitId: string }) {
  if (problem.kind === 'locked') {
    const before = manifest.units.find((unit) => unit.id === problem.requires) ?? previousUnit(manifest.units, unitId);
    return (
      <div className="ai-quiz-problem" role="alert">
        <p>
          {before ? `The quiz service needs proof that you passed Unit ${before.order}: ${before.shortTitle} on this device. ` : 'The quiz service needs proof that you passed the previous unit on this device. '}
          Pass that quiz here first, or <a href={aiTrackHash()}>sign in on the AI track page</a> if you already claimed its badge.
        </p>
        {before && (
          <a className="secondary" href={aiTrackHash(before.id, 'unit-quiz')}>
            Go to the Unit {before.order} quiz <ArrowRight size={16} aria-hidden="true" />
          </a>
        )}
      </div>
    );
  }
  if (problem.kind === 'outdated') {
    return (
      <div className="ai-quiz-problem" role="alert">
        <p>{OUTDATED}</p>
        <button type="button" className="secondary" onClick={() => window.location.reload()}>
          <RefreshCw size={16} aria-hidden="true" /> Reload the page
        </button>
      </div>
    );
  }
  const message = problem.kind === 'error' ? problem.message : problem.kind === 'unavailable' ? GRADING_OFF : problem.kind === 'expired' ? EXPIRED : INVALID;
  return (
    <div className="ai-quiz-problem" role="alert">
      <p>{message}</p>
    </div>
  );
}

/**
 * The unit quiz: one question at a time from a server-drawn attempt, graded
 * by the server. Only the active question is in the DOM, focus moves to each
 * new question, and results are announced in a live region.
 */
export function SlideQuiz({ unit, meta, nextUnit }: { unit: AiUnit; meta: AiManifestUnit; nextUnit?: AiManifestUnit }) {
  const progress = useAiProgress();
  const { state: config, retry: retryConfig } = useAiConfig();
  const variants = useMemo(() => quizVariants(unit), [unit]);
  const [view, setView] = useState<View>(() => {
    const draft = readDraft(unit);
    return draft ? { kind: 'question', draft, busy: false } : { kind: 'intro' };
  });
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<StartProblem | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusPending = useRef(false);

  const total = unit.quiz.slots.length;
  const mark = passMark(total);
  const previous = previousUnit(manifest.units, unit.id);
  const record = progress.units[unit.id];
  const passed = isUnitPassed(progress, unit.id);
  const grading = config.status === 'ready' && config.config.grading;
  const focusKey = view.kind === 'question' ? `question-${view.draft.index}` : `${view.kind}-${problem?.kind ?? 'none'}`;

  // Move focus to the new heading after a user action changed the view; never on page load.
  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    headingRef.current?.focus();
  }, [focusKey]);

  const begin = async () => {
    if (starting) return;
    setStarting(true);
    setProblem(null);
    const receipt = previous ? progress.units[previous.id]?.receipt : undefined;
    try {
      const token = await getAccessToken().catch(() => null);
      const start = await startQuiz(unit.id, { receipt, token: token ?? undefined });
      if (!isQuizStartFor(start, unit, variants)) {
        setProblem({ kind: 'outdated' });
        return;
      }
      const draft: QuizDraft = { start, answers: {}, index: 0 };
      saveDraft(unit.id, draft);
      focusPending.current = true;
      setAnnouncement('');
      setView({ kind: 'question', draft, busy: false });
    } catch (error) {
      if (error instanceof AiApiError && error.code === 'locked') setProblem({ kind: 'locked', requires: error.requires });
      else if (error instanceof AiApiError && error.code === 'grading_unavailable') setProblem({ kind: 'unavailable' });
      else setProblem({ kind: 'error', message: quizErrorMessage(error, START_FAILED) });
    } finally {
      setStarting(false);
    }
  };

  const choose = (questionId: string, choice: number) => {
    if (view.kind !== 'question' || view.busy) return;
    const draft: QuizDraft = { ...view.draft, answers: { ...view.draft.answers, [questionId]: choice } };
    saveDraft(unit.id, draft);
    setView({ kind: 'question', draft, busy: false });
  };

  const move = (step: number) => {
    if (view.kind !== 'question' || view.busy) return;
    const index = Math.min(Math.max(view.draft.index + step, 0), view.draft.start.questions.length - 1);
    if (index === view.draft.index) return;
    const draft: QuizDraft = { ...view.draft, index };
    saveDraft(unit.id, draft);
    focusPending.current = true;
    setView({ kind: 'question', draft, busy: false });
  };

  const submit = async () => {
    if (view.kind !== 'question' || view.busy) return;
    const { draft } = view;
    const answers: QuizAnswer[] = [];
    for (const question of draft.start.questions) {
      const choice = draft.answers[question.questionId];
      if (!isChoice(choice)) return;
      answers.push({ questionId: question.questionId, choice });
    }
    setView({ kind: 'question', draft, busy: true });
    setAnnouncement('Checking your answers…');
    try {
      const result = await submitQuiz(draft.start.attempt, answers);
      if (!isQuizResult(result)) throw new AiApiError(500, 'server_error', SUBMIT_FAILED);
      try {
        updateAiProgress((current) =>
          recordAttempt(current, {
            unitId: unit.id,
            correct: result.correct,
            total: result.total,
            at: result.passed ? result.passedAt : new Date().toISOString(),
            receipt: result.passed ? result.receipt : undefined,
          }),
        );
      } catch {
        // A quiz length outside 4-10 is not saved; the result still shows.
      }
      clearDraft(unit.id);
      focusPending.current = true;
      setProblem(null);
      setAnnouncement(
        result.passed
          ? `Answers checked: you passed with ${result.correct} of ${result.total}. Your answer review and badge claim follow.`
          : `Answers checked: you scored ${result.correct} of ${result.total}. You need at least ${result.passMark} of ${result.total} to pass.`,
      );
      setView(result.passed ? { kind: 'passed', result } : { kind: 'failed', result });
    } catch (error) {
      setAnnouncement('');
      if (error instanceof AiApiError && (error.code === 'attempt_expired' || error.code === 'bad_request')) {
        clearDraft(unit.id);
        focusPending.current = true;
        setProblem({ kind: error.code === 'attempt_expired' ? 'expired' : 'invalid' });
        setView({ kind: 'intro' });
        return;
      }
      setView({ kind: 'question', draft, busy: false, error: quizErrorMessage(error, SUBMIT_FAILED) });
    }
  };

  const startButton = (label: string, primary: boolean) => (
    <div className="ai-quiz-actions">
      <button type="button" className={primary ? 'primary' : 'secondary'} onClick={begin} aria-disabled={starting || undefined}>
        {primary ? null : <RotateCcw size={16} aria-hidden="true" />}
        {starting ? 'Starting…' : label}
        {primary ? <ArrowRight size={16} aria-hidden="true" /> : null}
      </button>
    </div>
  );

  const configNotice = () => {
    if (config.status === 'loading') return <p className="ai-quiz-note">Checking the quiz service…</p>;
    if (config.status === 'error') {
      return (
        <div className="ai-quiz-problem" role="alert">
          <p>{config.message}</p>
          <button type="button" className="secondary" onClick={retryConfig}>
            <RefreshCw size={16} aria-hidden="true" /> Try again
          </button>
        </div>
      );
    }
    return grading ? null : <p className="ai-quiz-note ai-quiz-note--off">{GRADING_OFF}</p>;
  };

  let content: ReactNode;
  if (view.kind === 'question') {
    const { draft, busy, error } = view;
    const count = draft.start.questions.length;
    const question = draft.start.questions[draft.index];
    const variant = question ? variants.get(question.questionId) : undefined;
    if (!question || !variant) {
      content = <ProblemNotice problem={{ kind: 'outdated' }} unitId={unit.id} />;
    } else {
      const chosen = draft.answers[question.questionId];
      const answered = isChoice(chosen);
      const last = draft.index === count - 1;
      const position = draft.index + 1;
      content = (
        <div className="ai-quiz-card ai-quiz-question" key={question.questionId}>
          <div className="ai-quiz-progress" aria-hidden="true">
            <span className="ai-quiz-step">
              Question {position} of {count}
            </span>
            <span className="ai-quiz-bar">
              <span style={{ width: `${(position / count) * 100}%` }} />
            </span>
          </div>
          <fieldset className="ai-quiz-fieldset" disabled={busy}>
            <legend className="ai-quiz-legend">
              <h3 className="ai-quiz-prompt" ref={headingRef} tabIndex={-1}>
                <span className="ai-quiz-sr-only">
                  Question {position} of {count}:{' '}
                </span>
                <MarkdownInline text={variant.question} />
              </h3>
            </legend>
            {variant.code && (
              <div className="ai-quiz-code">
                <ScrollableBlogCode label={`Code for question ${position}`} code={variant.code} />
              </div>
            )}
            <div className="ai-quiz-options">
              {question.order.map((original) => (
                <label className="ai-quiz-option" key={original}>
                  <input type="radio" name={`ai-quiz-${question.questionId}`} value={original} checked={chosen === original} onChange={() => choose(question.questionId, original)} />
                  <span className="ai-quiz-option-text">
                    <MarkdownInline text={variant.options[original] ?? ''} />
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {error && (
            <p className="ai-quiz-problem" role="alert">
              {error}
            </p>
          )}
          <div className="ai-quiz-nav">
            <button type="button" className="secondary" onClick={() => move(-1)} disabled={draft.index === 0 || busy}>
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </button>
            {last ? (
              <button type="button" className="primary" onClick={submit} disabled={!answered} aria-disabled={busy || undefined}>
                {busy ? 'Checking…' : 'Submit answers'}
              </button>
            ) : (
              <button type="button" className="primary" onClick={() => move(1)} disabled={!answered}>
                Next <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      );
    }
  } else if (view.kind === 'failed') {
    const { result } = view;
    const links = reviewSectionLinks(unit, result.reviewSections);
    content = (
      <div className="ai-quiz-card ai-quiz-result ai-quiz-result--fail">
        <h3 className="ai-quiz-result-title" ref={headingRef} tabIndex={-1}>
          You scored {result.correct} of {result.total}.
        </h3>
        <p>
          You need at least {result.passMark} of {result.total} to pass.{passed ? ' Your earlier pass still counts.' : ''}
        </p>
        {links.length > 0 && (
          <>
            <p className="ai-quiz-sections-intro">Re-read these sections, then try again:</p>
            <ul className="ai-quiz-sections">
              {links.map((link) => (
                <li key={link.id}>
                  <a href={aiTrackHash(unit.id, link.id)} onClick={(event) => followSectionLink(event, link.id)}>
                    {link.heading}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="ai-quiz-note">Each attempt draws a fresh mix of questions.</p>
        {startButton('Try again', false)}
        {problem && <ProblemNotice problem={problem} unitId={unit.id} />}
      </div>
    );
  } else if (view.kind === 'passed') {
    const { result } = view;
    const capstone = manifest.track.capstone;
    content = (
      <div className="ai-quiz-card ai-quiz-result ai-quiz-result--pass">
        <h3 className="ai-quiz-result-title" ref={headingRef} tabIndex={-1}>
          <Check size={20} aria-hidden="true" /> You passed with {result.correct} of {result.total}.
        </h3>
        {nextUnit?.status === 'published' ? (
          <p className="ai-quiz-next">
            Unit {nextUnit.order}: {nextUnit.shortTitle} is now open.{' '}
            <a href={aiTrackHash(nextUnit.id)}>
              Go to Unit {nextUnit.order} <ArrowRight size={15} aria-hidden="true" />
            </a>
          </p>
        ) : nextUnit ? (
          <p className="ai-quiz-next">
            Unit {nextUnit.order}: {nextUnit.shortTitle} is coming soon.
          </p>
        ) : (
          <p className="ai-quiz-next">
            That was the last unit of Part 1. Claim all six badges with the same LinkedIn sign-in and the <strong>{capstone.name}</strong> capstone badge is added for you automatically.
          </p>
        )}
        <h4 className="ai-quiz-review-title">Review your answers</h4>
        <ol className="ai-quiz-review">
          {result.review.map((item, index) => {
            const variant = variants.get(item.questionId);
            if (!variant) return null;
            const right = item.chosen === item.correct;
            const chosenText = isChoice(item.chosen) ? variant.options[item.chosen] : undefined;
            const correctText = isChoice(item.correct) ? variant.options[item.correct] : undefined;
            return (
              <li key={item.questionId} className={`ai-quiz-review-item ${right ? 'is-correct' : 'is-wrong'}`}>
                <p className="ai-quiz-review-mark">
                  {right ? <Check size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
                  {right ? 'Correct' : 'Not quite'}
                </p>
                <p className="ai-quiz-review-question">
                  <span className="ai-quiz-review-number">Question {index + 1}.</span> <MarkdownInline text={variant.question} />
                </p>
                {variant.code && (
                  <div className="ai-quiz-code">
                    <ScrollableBlogCode label={`Code for question ${index + 1}`} code={variant.code} />
                  </div>
                )}
                <dl className="ai-quiz-review-answers">
                  <div>
                    <dt>Your answer</dt>
                    <dd>{chosenText ? <MarkdownInline text={chosenText} /> : 'No answer'}</dd>
                  </div>
                  {!right && correctText && (
                    <div>
                      <dt>Correct answer</dt>
                      <dd>
                        <MarkdownInline text={correctText} />
                      </dd>
                    </div>
                  )}
                </dl>
                {item.explanation && (
                  <p className="ai-quiz-review-why">
                    <MarkdownInline text={item.explanation} />
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <ClaimPanel unitId={unit.id} meta={meta} />
        {startButton('Retake the quiz', false)}
        {problem && <ProblemNotice problem={problem} unitId={unit.id} />}
      </div>
    );
  } else if (passed) {
    content = (
      <div className="ai-quiz-card ai-quiz-card--passed">
        <h3 className="ai-quiz-result-title" ref={headingRef} tabIndex={-1}>
          <Check size={20} aria-hidden="true" /> {record?.passedAt ? `You passed this unit (best ${record.bestScore} of ${record.total})` : 'You passed this unit'}
        </h3>
        <ClaimPanel unitId={unit.id} meta={meta} />
        {grading ? startButton('Retake the quiz', false) : configNotice()}
        {problem && <ProblemNotice problem={problem} unitId={unit.id} />}
      </div>
    );
  } else {
    content = (
      <div className="ai-quiz-card">
        <p>Questions come one at a time, and you can go back before you submit. Pass to open the next unit. If you miss the mark, you will see which sections to re-read before you try again.</p>
        {configNotice()}
        {grading && startButton('Start the quiz', true)}
        {problem && <ProblemNotice problem={problem} unitId={unit.id} />}
      </div>
    );
  }

  const introHeading = view.kind === 'intro' && !passed;
  return (
    <div className="ai-quiz" data-view={view.kind}>
      <div className="ai-quiz-head">
        <h2 className="ai-quiz-title" ref={introHeading ? headingRef : undefined} tabIndex={-1}>
          Unit quiz
        </h2>
        <p className="ai-quiz-meta">
          {total} questions · pass with at least {mark} of {total} · unlimited retries
        </p>
      </div>
      {content}
      <output className="ai-quiz-sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </output>
    </div>
  );
}
