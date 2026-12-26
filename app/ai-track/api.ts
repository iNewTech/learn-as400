// Browser client for the AI track functions (netlify/functions/ai-api.mjs).
// Every call is same-origin JSON with no caching; the device and pass cookies
// are HttpOnly, so this code never sees them.

export type AiConfig = {
  /** Quizzes can be graded (answer key and signing secret are set). */
  grading: boolean;
  /** Badges can be claimed (Supabase is configured). */
  claiming: boolean;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  linkedinOrganizationId?: string;
  issuer: string;
};
/** `order[k]` is the original option index shown in position k. */
export type QuizQuestion = { slotId: string; questionId: string; order: number[] };
export type QuizStart = {
  attempt: string;
  unitId: string;
  total: number;
  passMark: number;
  expiresAt: string;
  questions: QuizQuestion[];
};
/** `choice` is the ORIGINAL option index (before the display shuffle). */
export type QuizAnswer = { questionId: string; choice: number };
export type QuizFail = { passed: false; correct: number; total: number; passMark: number; reviewSections: string[] };
export type QuizReviewItem = { questionId: string; chosen: number; correct: number; explanation: string };
export type QuizPass = {
  passed: true;
  correct: number;
  total: number;
  passMark: number;
  passedAt: string;
  receipt: string;
  review: QuizReviewItem[];
};
export type ServerPasses = Record<string, { correct: number; total: number; passedAt: string }>;
export type AccountBadge = {
  publicId: string;
  courseId: string;
  trackId: string;
  issuedAt: string;
  recipientName: string;
  correctCount: number | null;
  questionCount: number | null;
  verifyUrl: string;
};
export type ClaimResult = { badge: AccountBadge; capstone?: AccountBadge; alreadyClaimed: boolean };

/**
 * Error codes the functions return as { error, message }:
 * bad_request 400, sign_in_required 401, not_linkedin 401, stale_sign_in 401,
 * cross_origin 403, locked 403 (with requires), not_found 404,
 * claimed_by_other 409, attempt_expired 410, too_large 413, json_required 415,
 * rate_limited 429, grading_unavailable 503, claiming_unavailable 503,
 * storage_unavailable 503, server_error 500, network 0 (fetch failed).
 */
export class AiApiError extends Error {
  status: number;
  code: string;
  requires?: string;
  constructor(status: number, code: string, message: string, requires?: string) {
    super(message);
    this.name = 'AiApiError';
    this.status = status;
    this.code = code;
    this.requires = requires;
  }
}

async function request<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let response: Response;
  try {
    response = await fetch(`/api/ai/${path}`, {
      method: init.method || (init.body === undefined ? 'GET' : 'POST'),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new AiApiError(0, 'network', 'The quiz service could not be reached. Check your connection and try again.');
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON replies (an HTML 404 from a static host) fall through to the error below.
  }
  if (!response.ok) {
    const code = typeof data.error === 'string' ? data.error : response.status === 404 ? 'grading_unavailable' : 'server_error';
    const message = typeof data.message === 'string' ? data.message : 'Something went wrong. Please try again.';
    throw new AiApiError(response.status, code, message, typeof data.requires === 'string' ? data.requires : undefined);
  }
  return data as T;
}

export const getConfig = () => request<AiConfig>('config');
export const startQuiz = (unitId: string, options: { receipt?: string; token?: string } = {}) =>
  request<QuizStart>('quiz/start', { body: { unitId, receipt: options.receipt }, token: options.token });
export const submitQuiz = (attempt: string, answers: QuizAnswer[]) =>
  request<QuizFail | QuizPass>('quiz/submit', { body: { attempt, answers } });
export const getServerProgress = () => request<{ passes: ServerPasses }>('progress');
export const claimBadge = (token: string, unitId: string, receipt?: string) =>
  request<ClaimResult>('claim', { body: { unitId, receipt }, token });
export const getMyBadges = (token: string) => request<{ badges: AccountBadge[] }>('my-badges', { token });
export const deleteAccount = (token: string) => request<{ deleted: true }>('account/delete', { body: { confirm: 'DELETE' }, token });
