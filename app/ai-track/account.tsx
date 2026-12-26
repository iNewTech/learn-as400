import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ExternalLink, LogIn, LogOut, RefreshCw, Trash2 } from 'lucide-react';
import manifest from '@/content/ai-track.json';
import { earnedBadges, mergeAccountBadges } from '@/lib/ai-track.mjs';
import { badgeSpec, formatBadgeDate } from '@/lib/ai-badge.mjs';
import { AiApiError, deleteAccount, getMyBadges, type AccountBadge } from './api';
import { aiErrorMessage, getAccessToken, retryAuthSession, signInWithLinkedIn, signOut, useAuthSession, type AuthSessionState } from './auth';
import { badgePagePath } from './badge';
import { resetAiProgress, updateAiProgress, useAiProgress } from './store';
import './ai-quiz.css';

const SIGN_IN_FIRST = 'Sign in with LinkedIn first.';
const SOMETHING_WRONG = 'Something went wrong. Please try again.';
const LINKEDIN_NOTE = 'LinkedIn is used only to put your name on the badge. Your email never appears on it.';
const NOT_CONFIGURED = "Badge claiming isn't set up yet. Your progress is saved in this browser; come back to claim badges later.";
const STALE_SIGN_IN = 'For your safety, deleting needs a sign-in from the last 15 minutes. Sign in with LinkedIn again, then delete.';

// ---------------------------------------------------------------------------
// Full badge records for the signed-in account (they carry the recipient name,
// so they stay in memory for this page only and belong to one user id).

type AccountBadgeCache = { userId: string | null; badges: Readonly<Record<string, AccountBadge>> };
let accountCache: AccountBadgeCache = { userId: null, badges: {} };
const cacheListeners = new Set<() => void>();
const EMPTY_BADGES: Readonly<Record<string, AccountBadge>> = {};

function setAccountCache(next: AccountBadgeCache) {
  accountCache = next;
  for (const listener of cacheListeners) listener();
}

const subscribeCache = (listener: () => void) => {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
};
const readCache = () => accountCache;

/** Keep full badge records (from a claim or a restore) for one signed-in user. */
export function rememberAccountBadges(userId: string | null, badges: readonly AccountBadge[]) {
  if (!userId) return;
  const base = accountCache.userId === userId ? accountCache.badges : {};
  setAccountCache({ userId, badges: { ...base, ...Object.fromEntries(badges.map((badge) => [badge.courseId, badge])) } });
}

export function forgetAccountBadges() {
  setAccountCache({ userId: null, badges: {} });
}

/** Full records by course id, only for the user who is signed in now. */
export function useAccountBadges(userId: string | null): Readonly<Record<string, AccountBadge>> {
  const cache = useSyncExternalStore(subscribeCache, readCache, readCache);
  return userId && cache.userId === userId ? cache.badges : EMPTY_BADGES;
}

const isAccountBadge = (value: unknown): value is AccountBadge => {
  const badge = value as AccountBadge | null;
  return Boolean(badge && typeof badge.publicId === 'string' && typeof badge.courseId === 'string' && typeof badge.issuedAt === 'string');
};

/** GET my-badges and fold them into this browser's record. */
export async function restoreMyBadges(): Promise<AccountBadge[]> {
  const token = await getAccessToken();
  if (!token) throw new AiApiError(401, 'sign_in_required', SIGN_IN_FIRST);
  const { badges } = await getMyBadges(token);
  const list = (Array.isArray(badges) ? badges : []).filter(isAccountBadge);
  updateAiProgress((progress) => mergeAccountBadges(progress, list, manifest.units));
  return list;
}

const autoRestored = new Set<string>();

/** Restore the account's badges once per page load after a sign-in. Quiet on failure. */
export function useBadgeAutoRestore(session: AuthSessionState) {
  const { status, userId } = session;
  useEffect(() => {
    if (status !== 'signed-in' || !userId || autoRestored.has(userId)) return;
    autoRestored.add(userId);
    restoreMyBadges().then(
      (badges) => rememberAccountBadges(userId, badges),
      () => autoRestored.delete(userId),
    );
  }, [status, userId]);
}

// ---------------------------------------------------------------------------

/** A modal confirm built on <dialog>: Esc and Cancel close it, focus starts on Cancel. */
function ConfirmDialog({ open, title, confirmLabel, busy, onConfirm, onClose, children }: { open: boolean; title: string; confirmLabel: string; busy: boolean; onConfirm: () => void; onClose: () => void; children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      cancelRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);
  return (
    <dialog
      ref={dialogRef}
      className="ai-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <h3 id={titleId}>{title}</h3>
      {children}
      <div className="ai-dialog-actions">
        <button ref={cancelRef} type="button" className="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="ai-danger" onClick={onConfirm} aria-disabled={busy || undefined}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}

type Busy = null | 'sign-in' | 'restore' | 'sign-out' | 'delete';
type Notice = { tone: 'ok' | 'error'; text: string; signIn?: boolean };

/** Hub panel: sign in, restore badges, sign out, delete the account, reset this browser. */
export function AccountPanel() {
  const session = useAuthSession();
  const progress = useAiProgress();
  useBadgeAutoRestore(session);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialog, setDialog] = useState<null | 'delete' | 'reset'>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusAfterDialog = useRef(false);
  const titleId = useId();
  const held = earnedBadges(progress);
  const signedIn = session.status === 'signed-in';

  // The dialog hands focus back to the button that opened it; when that button
  // is gone (after a delete), move focus to the panel heading instead.
  useEffect(() => {
    if (dialog !== null || !focusAfterDialog.current) return;
    focusAfterDialog.current = false;
    headingRef.current?.focus();
  }, [dialog]);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const startSignIn = async () => {
    if (busy) return;
    setBusy('sign-in');
    setNotice(null);
    try {
      await signInWithLinkedIn('');
    } catch (error) {
      setBusy(null);
      setNotice({ tone: 'error', text: aiErrorMessage(error, SOMETHING_WRONG) });
    }
  };

  const restore = async () => {
    if (busy) return;
    setBusy('restore');
    setNotice(null);
    try {
      const badges = await restoreMyBadges();
      rememberAccountBadges(session.userId, badges);
      const count = badges.length;
      setNotice({ tone: 'ok', text: count ? `Restored ${count} ${count === 1 ? 'badge' : 'badges'} to this browser.` : 'This LinkedIn account has no AI track badges yet.' });
    } catch (error) {
      setNotice({ tone: 'error', text: aiErrorMessage(error, SOMETHING_WRONG) });
    } finally {
      setBusy(null);
    }
  };

  const leave = async () => {
    if (busy) return;
    setBusy('sign-out');
    await signOut();
    forgetAccountBadges();
    setBusy(null);
    setNotice({ tone: 'ok', text: 'Signed out. Your badges and progress stay in this browser.' });
    headingRef.current?.focus();
  };

  const confirmDelete = async () => {
    if (busy) return;
    setBusy('delete');
    try {
      const token = await getAccessToken();
      if (!token) throw new AiApiError(401, 'stale_sign_in', STALE_SIGN_IN);
      await deleteAccount(token);
      updateAiProgress((current) => ({ ...current, badges: {} }));
      forgetAccountBadges();
      await signOut();
      focusAfterDialog.current = true;
      setDialog(null);
      setNotice({ tone: 'ok', text: 'Your badges and your sign-in record were deleted. Quiz progress in this browser is unchanged.' });
    } catch (error) {
      setDialog(null);
      const code = error instanceof AiApiError ? error.code : '';
      if (code === 'stale_sign_in' || code === 'sign_in_required') setNotice({ tone: 'error', text: STALE_SIGN_IN, signIn: true });
      else setNotice({ tone: 'error', text: aiErrorMessage(error, SOMETHING_WRONG) });
    } finally {
      setBusy(null);
    }
  };

  const confirmReset = () => {
    resetAiProgress();
    setDialog(null);
    setNotice({ tone: 'ok', text: signedIn ? 'AI track progress on this browser was reset. You are still signed in.' : 'AI track progress on this browser was reset.' });
  };

  let body: ReactNode;
  if (session.status === 'loading') {
    body = <p className="ai-quiz-note">Checking sign-in…</p>;
  } else if (session.status === 'unconfigured') {
    body = <p className="ai-quiz-note">{NOT_CONFIGURED}</p>;
  } else if (session.status === 'error') {
    body = (
      <div className="ai-account-problem" role="alert">
        <p>{session.error}</p>
        <button type="button" className="secondary" onClick={retryAuthSession}>
          <RefreshCw size={16} aria-hidden="true" /> Try again
        </button>
      </div>
    );
  } else if (!signedIn) {
    body = (
      <>
        <p>Reading and quizzes never need an account. Sign in with LinkedIn only to claim badges, or to bring badges you already claimed to this browser.</p>
        <div className="ai-account-actions">
          <button type="button" className="primary" onClick={startSignIn} aria-disabled={busy === 'sign-in' || undefined}>
            <LogIn size={16} aria-hidden="true" /> {busy === 'sign-in' ? 'Opening LinkedIn…' : 'Sign in with LinkedIn'}
          </button>
        </div>
        <p className="ai-account-note">{LINKEDIN_NOTE}</p>
      </>
    );
  } else {
    body = (
      <>
        <p>
          Signed in with LinkedIn as <strong data-clarity-mask="true">{session.name || 'your LinkedIn account'}</strong>.
        </p>
        <div className="ai-account-actions">
          <button type="button" className="secondary" onClick={restore} aria-disabled={busy === 'restore' || undefined}>
            <RefreshCw size={16} aria-hidden="true" /> {busy === 'restore' ? 'Restoring…' : 'Restore my badges'}
          </button>
          <button type="button" className="secondary" onClick={leave} aria-disabled={busy === 'sign-out' || undefined}>
            <LogOut size={16} aria-hidden="true" /> Sign out
          </button>
        </div>
      </>
    );
  }

  return (
    <section className="ai-account" aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        Badges and sign-in
      </h2>
      {body}
      {notice && (
        <div className={`ai-account-notice ai-account-notice--${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <p>{notice.text}</p>
          {notice.signIn && (
            <button type="button" className="secondary" onClick={startSignIn} aria-disabled={busy === 'sign-in' || undefined}>
              <LogIn size={16} aria-hidden="true" /> Sign in again
            </button>
          )}
        </div>
      )}
      {held.length > 0 && (
        <div className="ai-account-badges">
          <h3>Badges claimed in this browser</h3>
          <ul>
            {held.map((badge) => {
              const spec = badgeSpec(manifest, badge.id);
              return (
                <li key={badge.id}>
                  <span className="ai-account-badge-name">{spec?.name ?? badge.id}</span>
                  <span className="ai-account-badge-date">{formatBadgeDate(badge.issuedAt)}</span>
                  {/* oxlint-disable-next-line next/no-html-link-for-pages -- The verify page is a Netlify function, not a client route. */}
                  <a href={badgePagePath(badge.publicId)} target="_blank" rel="noopener">
                    Verify page <ExternalLink size={13} aria-hidden="true" />
                    <span className="ai-quiz-sr-only"> for {spec?.name ?? badge.id} (opens in a new tab)</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="ai-account-footer">
        {signedIn && (
          <button type="button" className="ai-link-button ai-link-button--danger" onClick={() => setDialog('delete')}>
            <Trash2 size={15} aria-hidden="true" /> Delete my badges and account
          </button>
        )}
        <button type="button" className="ai-link-button" onClick={() => setDialog('reset')}>
          Reset AI track progress on this browser
        </button>
      </div>
      <ConfirmDialog open={dialog === 'delete'} title="Delete your badges and account?" confirmLabel="Delete my badges and account" busy={busy === 'delete'} onConfirm={confirmDelete} onClose={() => setDialog(null)}>
        <p>This permanently deletes every AI track badge claimed with this LinkedIn sign-in and the sign-in record itself. Their verify pages stop working, and this cannot be undone.</p>
        <p>Quiz progress saved in this browser stays. You can pass the quizzes and claim again later.</p>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'reset'} title="Reset AI track progress on this browser?" confirmLabel="Reset progress" busy={false} onConfirm={confirmReset} onClose={() => setDialog(null)}>
        <p>This clears the quiz scores, saved quiz attempts and badge records that this browser keeps for the AI track. Claimed badges stay on your LinkedIn sign-in; sign in to restore them.</p>
        <p>The quiz service also remembers passes made on this device, so units you passed here may open again on your next visit.</p>
      </ConfirmDialog>
    </section>
  );
}
