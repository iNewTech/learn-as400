import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LogIn, RefreshCw, X } from 'lucide-react';
import manifest from '@/content/ai-track.json';
import { aiTrackHash, mergeAccountBadges } from '@/lib/ai-track.mjs';
import { BADGE_SUBHEADING } from '@/lib/ai-badge.mjs';
import { AiApiError, claimBadge, type AccountBadge, type ClaimResult } from './api';
import { aiErrorMessage, completeSignInFromUrl, getAccessToken, isAuthReturnUrl, retryAuthSession, signInWithLinkedIn, signOut, useAuthSession, type SignInCompletion } from './auth';
import { forgetAccountBadges, rememberAccountBadges, useAccountBadges, useBadgeAutoRestore } from './account';
import { BadgeCard, ClaimedBadgeSummary } from './badge';
import { BadgeEmblem } from './badge-emblem';
import { updateAiProgress, useAiProgress } from './store';
import type { AiManifestUnit } from './types';
import './ai-quiz.css';

const CLAIMING_OFF = "Badge claiming isn't set up yet. Your pass is saved on this device; come back to claim it later.";
const LINKEDIN_NOTE = 'LinkedIn is used only to put your name on the badge. Your email never appears on it.';
const SIGN_IN_AGAIN = 'Your LinkedIn sign-in has expired. Sign in again to claim your badge.';
const SOMETHING_WRONG = 'Something went wrong. Please try again.';

/** What to tell the learner when a claim fails, by API error code. */
export function claimErrorMessage(error: unknown): string {
  const code = error instanceof AiApiError ? error.code : '';
  switch (code) {
    case 'locked':
      return 'The badge service could not find a pass for this unit on this device. Pass the quiz in this browser first, then claim.';
    case 'claimed_by_other':
      return 'This pass was already used to claim the badge for a different LinkedIn account. Retake the quiz to earn a fresh pass, then claim again.';
    case 'not_linkedin':
      return 'Badges can only be claimed with a LinkedIn sign-in. Choose Claim with LinkedIn and sign in with your LinkedIn account.';
    case 'sign_in_required':
    case 'stale_sign_in':
      return SIGN_IN_AGAIN;
    case 'claiming_unavailable':
      return CLAIMING_OFF;
    case 'network':
      return 'The badge service could not be reached. Check your connection and try again.';
    default:
      return aiErrorMessage(error, SOMETHING_WRONG);
  }
}

const isBadge = (value: AccountBadge | undefined): value is AccountBadge => Boolean(value);

type ClaimState =
  | { kind: 'idle' }
  | { kind: 'redirecting' }
  | { kind: 'claiming' }
  | { kind: 'claimed'; result: ClaimResult }
  | { kind: 'error'; message: string };

/** Claim the badge for a passed unit: LinkedIn sign-in, then one POST /api/ai/claim. */
export function ClaimPanel({ unitId, meta }: { unitId: string; meta: AiManifestUnit }) {
  const session = useAuthSession();
  const progress = useAiProgress();
  const accountBadges = useAccountBadges(session.userId);
  useBadgeAutoRestore(session);
  const [state, setState] = useState<ClaimState>({ kind: 'idle' });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusPending = useRef(false);
  const held = progress.badges[unitId];
  const result = state.kind === 'claimed' ? state.result : null;
  const fullBadge = result?.badge ?? accountBadges[unitId];
  const claimedView = Boolean(result || held);

  // After a claim or a sign-out the button that had focus is gone: move focus to the panel heading.
  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    headingRef.current?.focus();
  }, [state.kind, claimedView, session.status]);

  // Coming back from LinkedIn with the Back button restores this page from the
  // back-forward cache with "Opening LinkedIn…" still showing: reset it.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setState((current) => (current.kind === 'redirecting' ? { kind: 'idle' } : current));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const startSignIn = async () => {
    if (state.kind === 'redirecting') return;
    setState({ kind: 'redirecting' });
    try {
      await signInWithLinkedIn(unitId);
    } catch (error) {
      setState({ kind: 'error', message: aiErrorMessage(error, SOMETHING_WRONG) });
    }
  };

  const claim = async () => {
    if (state.kind === 'claiming') return;
    setState({ kind: 'claiming' });
    try {
      const token = await getAccessToken();
      if (!token) throw new AiApiError(401, 'sign_in_required', SIGN_IN_AGAIN);
      const claimed = await claimBadge(token, unitId, progress.units[unitId]?.receipt);
      const badges = [claimed.badge, claimed.capstone].filter(isBadge);
      updateAiProgress((current) => mergeAccountBadges(current, badges, manifest.units));
      rememberAccountBadges(session.userId, badges);
      focusPending.current = true;
      setState({ kind: 'claimed', result: claimed });
    } catch (error) {
      const code = error instanceof AiApiError ? error.code : '';
      if (code === 'sign_in_required' || code === 'stale_sign_in' || code === 'not_linkedin') {
        // The session is no use for claiming: drop it so "Claim with LinkedIn" shows again.
        focusPending.current = true;
        await signOut();
        forgetAccountBadges();
      }
      setState({ kind: 'error', message: claimErrorMessage(error) });
    }
  };

  const switchAccount = async () => {
    await signOut();
    forgetAccountBadges();
    focusPending.current = true;
    setState({ kind: 'idle' });
  };

  const capstone = manifest.track.capstone;
  let body: ReactNode;
  if (result) {
    body = (
      <>
        {result.alreadyClaimed && <p className="ai-claim-text">You had already claimed this badge with this LinkedIn sign-in. Here it is again.</p>}
        <BadgeCard badge={result.badge} />
        {result.capstone && (
          <>
            <p className="ai-claim-capstone">
              You now hold all six Part 1 badges, so the <strong>{capstone.name}</strong> capstone badge was added for you.
            </p>
            <BadgeCard badge={result.capstone} />
          </>
        )}
      </>
    );
  } else if (held) {
    body = fullBadge ? <BadgeCard badge={fullBadge} /> : <ClaimedBadgeSummary badgeId={unitId} publicId={held.publicId} issuedAt={held.issuedAt} />;
  } else if (session.status === 'loading') {
    body = <p className="ai-quiz-note">Checking badge claiming…</p>;
  } else if (session.status === 'unconfigured') {
    body = <p className="ai-quiz-note">{CLAIMING_OFF}</p>;
  } else if (session.status === 'error') {
    body = (
      <div className="ai-claim-problem" role="alert">
        <p>{session.error}</p>
        <button type="button" className="secondary" onClick={retryAuthSession}>
          <RefreshCw size={16} aria-hidden="true" /> Try again
        </button>
      </div>
    );
  } else if (session.status === 'signed-out') {
    body = (
      <>
        <div className="ai-claim-actions">
          <button type="button" className="primary" onClick={startSignIn} aria-disabled={state.kind === 'redirecting' || undefined}>
            <LogIn size={16} aria-hidden="true" /> {state.kind === 'redirecting' ? 'Opening LinkedIn…' : 'Claim with LinkedIn'}
          </button>
        </div>
        <p className="ai-claim-text">{LINKEDIN_NOTE}</p>
      </>
    );
  } else {
    body = (
      <>
        <div className="ai-claim-actions">
          <button type="button" className="primary" onClick={claim} aria-disabled={state.kind === 'claiming' || undefined}>
            {state.kind === 'claiming' ? (
              'Claiming your badge…'
            ) : session.name ? (
              <>
                Claim as <span data-clarity-mask="true">{session.name}</span>
              </>
            ) : (
              'Claim my badge'
            )}
          </button>
        </div>
        <p className="ai-claim-text">
          Not you?{' '}
          <button type="button" className="ai-link-button" onClick={switchAccount}>
            Sign out
          </button>
        </p>
      </>
    );
  }

  return (
    <div className={`ai-claim${claimedView ? ' is-claimed' : ''}`}>
      <div className="ai-claim-head">
        {!claimedView && <BadgeEmblem badgeId={unitId} state="open" width={64} decorative />}
        <div>
          <h4 ref={headingRef} tabIndex={-1}>
            {claimedView ? 'Your badge' : 'Claim your badge'}
          </h4>
          <p className="ai-claim-name">
            {meta.badge.name} · {BADGE_SUBHEADING}
          </p>
        </div>
      </div>
      {body}
      {state.kind === 'error' && (
        <p className="ai-claim-error" role="alert">
          {state.message}
        </p>
      )}
    </div>
  );
}

type NoticeState = { kind: 'hidden' } | { kind: 'pending' } | { kind: 'done'; result: Exclude<SignInCompletion, { status: 'none' }> };

/**
 * Shown at the top of the AI track after LinkedIn sends the learner back:
 * finishes the sign-in once, then reports success or a friendly error.
 */
export function AuthReturnNotice() {
  const [state, setState] = useState<NoticeState>(() => (isAuthReturnUrl() ? { kind: 'pending' } : { kind: 'hidden' }));
  const pending = state.kind === 'pending';
  useEffect(() => {
    if (!pending) return;
    let live = true;
    completeSignInFromUrl().then(
      (result) => {
        if (live) setState(result.status === 'none' ? { kind: 'hidden' } : { kind: 'done', result });
      },
      () => {
        if (live) setState({ kind: 'done', result: { status: 'error', message: 'LinkedIn sign-in did not finish. Please try again.', unitId: '' } });
      },
    );
    return () => {
      live = false;
    };
  }, [pending]);

  if (state.kind === 'hidden') return null;

  const dismiss = () => {
    setState({ kind: 'hidden' });
    // The dismiss button disappears with the notice; hand focus to the page heading.
    const heading = document.querySelector<HTMLElement>('.ai-track h1');
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  };

  const result = state.kind === 'done' ? state.result : null;
  const tone = !result ? 'pending' : result.status === 'signed-in' ? 'success' : 'error';
  const tryAgain = (unitId: string) => {
    signInWithLinkedIn(unitId).catch((error: unknown) => {
      setState({ kind: 'done', result: { status: 'error', message: aiErrorMessage(error, 'LinkedIn sign-in could not start. Check your connection and try again.'), unitId } });
    });
  };
  return (
    <div className={`ai-auth-notice ai-auth-notice--${tone}`}>
      <output className="ai-auth-notice-text" aria-live="polite">
        {!result && 'Finishing LinkedIn sign-in…'}
        {result?.status === 'signed-in' && (
          <>
            Signed in with LinkedIn{result.name ? ' as ' : ''}
            {result.name && <strong data-clarity-mask="true">{result.name}</strong>}.{' '}
            {result.unitId ? (
              <a href={aiTrackHash(result.unitId, 'unit-quiz')}>Go to your badge claim</a>
            ) : (
              'Badges you already claimed are being restored to this browser.'
            )}
          </>
        )}
        {result?.status === 'error' && result.message}
      </output>
      {result && (
        <div className="ai-auth-notice-actions">
          {result.status === 'error' && (
            <button type="button" className="secondary" onClick={() => tryAgain(result.unitId)}>
              Try again
            </button>
          )}
          <button type="button" className="ai-auth-dismiss" onClick={dismiss}>
            <X size={16} aria-hidden="true" /> Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
