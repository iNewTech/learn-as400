// LinkedIn sign-in through Supabase Auth, used only to put a name on claimed
// badges. supabase-js is imported on demand, so it lands in its own chunk and
// loads only when someone signs in, returns from LinkedIn or already has a
// session in this tab. The session lives in sessionStorage: closing the tab
// signs the learner out, and nothing outlives the visit in localStorage.
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AuthSession, AuthUser, SupabaseClient } from '@supabase/supabase-js';
import manifest from '@/content/ai-track.json';
import { AI_AUTH_RETURN_KEY, AI_AUTH_SETTLED_EVENT, isAiId } from '@/lib/ai-track.mjs';
import { BADGE_ISSUER } from '@/lib/ai-badge.mjs';
import { AiApiError, getConfig, type AiConfig } from './api';

export const AI_AUTH_STORAGE_KEY = 'learn-as400-ai-auth';

const CONFIG_FAILED = 'The quiz service could not be reached. Check your connection and try again.';
const CLAIMING_OFF = "Badge claiming isn't set up yet. Your pass is saved on this device; come back to claim it later.";
const STORAGE_BLOCKED = 'LinkedIn sign-in needs this browser to allow site storage for this tab. Allow it, then try again.';
const SIGN_IN_START_FAILED = 'LinkedIn sign-in could not start. Check your connection and try again.';
const SIGN_IN_CANCELLED = 'LinkedIn sign-in was cancelled. You can try again whenever you are ready.';
const SIGN_IN_FAILED = 'LinkedIn sign-in did not finish. Please try again.';
const SIGN_IN_NETWORK = 'LinkedIn sign-in could not be completed. Check your connection and try again.';

/** A sign-in problem with a message that is safe to show as is. */
export class AiAuthError extends Error {
  code: 'unconfigured' | 'storage' | 'oauth';
  constructor(code: AiAuthError['code'], message: string) {
    super(message);
    this.name = 'AiAuthError';
    this.code = code;
  }
}

/** Plain-English message for any error from the AI track services. */
export function aiErrorMessage(error: unknown, fallback: string): string {
  if ((error instanceof AiApiError || error instanceof AiAuthError) && error.message) return error.message;
  return fallback;
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// GET /api/ai/config, fetched once per page and shared by the quiz, the claim
// panel, the badge card and the account panel.

const OFF_CONFIG: AiConfig = { grading: false, claiming: false, issuer: BADGE_ISSUER };
let configPromise: Promise<AiConfig> | null = null;
let configValue: AiConfig | null = null;

const configText = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

function supabaseOrigin(value: unknown): string | undefined {
  const text = configText(value);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? text.replace(/\/+$/, '') : undefined;
  } catch {
    return undefined;
  }
}

/** Keep only well-formed public values; claiming also needs the Supabase URL and key. */
export function cleanAiConfig(raw: unknown): AiConfig {
  const value = raw && typeof raw === 'object' ? (raw as Partial<AiConfig>) : {};
  const supabaseUrl = supabaseOrigin(value.supabaseUrl);
  const supabasePublishableKey = configText(value.supabasePublishableKey);
  const organizationId = configText(value.linkedinOrganizationId);
  return {
    grading: value.grading === true,
    claiming: value.claiming === true && Boolean(supabaseUrl && supabasePublishableKey),
    supabaseUrl,
    supabasePublishableKey,
    linkedinOrganizationId: organizationId && /^\d{1,20}$/.test(organizationId) ? organizationId : undefined,
    issuer: configText(value.issuer) ?? BADGE_ISSUER,
  };
}

/**
 * The cached config. A static host without the functions answers 404, which
 * the API client reports as grading_unavailable: that is cached as "off". A
 * network failure is not cached, so the next call asks again.
 */
export function loadAiConfig(): Promise<AiConfig> {
  if (!configPromise) {
    configPromise = getConfig()
      .then(cleanAiConfig, (error: unknown) => {
        if (error instanceof AiApiError && error.code === 'grading_unavailable') return OFF_CONFIG;
        configPromise = null;
        throw error;
      })
      .then((config) => {
        configValue = config;
        return config;
      });
  }
  return configPromise;
}

export type AiConfigState = { status: 'loading' } | { status: 'ready'; config: AiConfig } | { status: 'error'; message: string };

/** The shared config for a component, with a retry for network failures. */
export function useAiConfig(): { state: AiConfigState; retry: () => void } {
  const [state, setState] = useState<AiConfigState>(() => (configValue ? { status: 'ready', config: configValue } : { status: 'loading' }));
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    loadAiConfig().then(
      (config) => {
        if (live) setState((current) => (current.status === 'ready' && current.config === config ? current : { status: 'ready', config }));
      },
      (error: unknown) => {
        if (live) setState({ status: 'error', message: aiErrorMessage(error, CONFIG_FAILED) });
      },
    );
    return () => {
      live = false;
    };
  }, [round]);
  const retry = () => {
    setState({ status: 'loading' });
    setRound((value) => value + 1);
  };
  return { state, retry };
}

// ---------------------------------------------------------------------------
// Session store: one module-level snapshot shared through useSyncExternalStore.

export type AuthStatus = 'loading' | 'unconfigured' | 'signed-out' | 'signed-in' | 'error';
export type AuthSessionState = {
  status: AuthStatus;
  /** Supabase access token for the Authorization header. */
  token: string | null;
  /** Name from the LinkedIn identity, for display only (the server reads its own copy). */
  name: string;
  userId: string | null;
  error?: string;
};

const LOADING: AuthSessionState = { status: 'loading', token: null, name: '', userId: null };
const SIGNED_OUT: AuthSessionState = { status: 'signed-out', token: null, name: '', userId: null };
const UNCONFIGURED: AuthSessionState = { status: 'unconfigured', token: null, name: '', userId: null };

let sessionState: AuthSessionState = LOADING;
let sessionStarted = false;
let completing = false;
const sessionListeners = new Set<() => void>();

function setSessionState(next: AuthSessionState) {
  const current = sessionState;
  if (current.status === next.status && current.token === next.token && current.name === next.name && current.userId === next.userId && current.error === next.error) return;
  sessionState = next;
  for (const listener of sessionListeners) listener();
}

/** Same rules as the server: NFC, no control characters, collapsed spaces, at most 120 characters. */
export function cleanDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** The learner's name from the LinkedIn identity only (never user_metadata). */
export function linkedInName(user: Pick<AuthUser, 'identities'> | null | undefined): string {
  const identity = user?.identities?.find((item) => item.provider === 'linkedin_oidc');
  const data: Record<string, unknown> = identity?.identity_data ?? {};
  const full = cleanDisplayName(data.name);
  if (full) return full;
  return cleanDisplayName([data.given_name, data.family_name].filter((part) => typeof part === 'string').join(' '));
}

function stateFromSession(session: AuthSession | null): AuthSessionState {
  if (!session?.access_token || !session.user) return SIGNED_OUT;
  return { status: 'signed-in', token: session.access_token, name: linkedInName(session.user), userId: session.user.id };
}

function hasStoredSession(): boolean {
  try {
    return Boolean(tabStorage()?.getItem(AI_AUTH_STORAGE_KEY));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// The Supabase client, created once (and only when claiming is configured).

let clientPromise: Promise<SupabaseClient | null> | null = null;

async function createAuthClient(): Promise<SupabaseClient | null> {
  const config = await loadAiConfig();
  if (!config.claiming || !config.supabaseUrl || !config.supabasePublishableKey) return null;
  const storage = tabStorage();
  if (!storage) throw new AiAuthError('storage', STORAGE_BLOCKED);
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: {
      flowType: 'pkce',
      storage,
      storageKey: AI_AUTH_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  client.auth.onAuthStateChange((_event, session) => {
    // While a LinkedIn return is being finished, an empty first session is not news.
    if (!session && completing) return;
    setSessionState(stateFromSession(session));
  });
  return client;
}

/** The Supabase client, or null when badge claiming is not configured. */
export function getAuthClient(): Promise<SupabaseClient | null> {
  if (!clientPromise) {
    clientPromise = createAuthClient().catch((error: unknown) => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}

/**
 * A current access token, refreshed when needed, or null when nobody is
 * signed in. Without a stored session this never loads supabase-js.
 */
export async function getAccessToken(): Promise<string | null> {
  if (!clientPromise && !hasStoredSession()) return null;
  const client = await getAuthClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

async function settleSessionState() {
  try {
    const client = clientPromise ? await clientPromise : null;
    if (!client) {
      setSessionState(configValue?.claiming ? SIGNED_OUT : UNCONFIGURED);
      return;
    }
    const { data } = await client.auth.getSession();
    setSessionState(stateFromSession(data.session));
  } catch {
    setSessionState(SIGNED_OUT);
  }
}

async function startSession() {
  try {
    const config = await loadAiConfig();
    if (!config.claiming) {
      setSessionState(UNCONFIGURED);
      return;
    }
    if (isAuthReturnUrl()) {
      await completeSignInFromUrl();
      return;
    }
    if (!clientPromise && !hasStoredSession()) {
      setSessionState(SIGNED_OUT);
      return;
    }
    // The client's auth listener reports the stored session (INITIAL_SESSION).
    const client = await getAuthClient();
    if (!client) setSessionState(UNCONFIGURED);
  } catch (error) {
    sessionStarted = false;
    setSessionState({ ...LOADING, status: 'error', error: aiErrorMessage(error, CONFIG_FAILED) });
  }
}

function subscribeSession(listener: () => void) {
  sessionListeners.add(listener);
  if (!sessionStarted) {
    sessionStarted = true;
    void startSession();
  }
  return () => {
    sessionListeners.delete(listener);
  };
}

const readSessionState = () => sessionState;
const readLoadingState = () => LOADING;

/** `{ status, token, name, userId }` for the current tab. */
export function useAuthSession(): AuthSessionState {
  return useSyncExternalStore(subscribeSession, readSessionState, readLoadingState);
}

/** Ask again after an error (for example the config request failed). */
export function retryAuthSession() {
  sessionStarted = true;
  setSessionState(LOADING);
  void startSession();
}

// ---------------------------------------------------------------------------
// Sign in, finish the LinkedIn return, sign out.

/** Read the `{ unitId, at }` marker written before the LinkedIn redirect; '' means the hub. */
export function parseAuthReturnMarker(raw: string | null | undefined): { unitId: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    const unitId = value && typeof value === 'object' ? (value as { unitId?: unknown }).unitId : undefined;
    return { unitId: isAiId(unitId) && manifest.units.some((unit) => unit.id === unitId) ? unitId : '' };
  } catch {
    return null;
  }
}

/** The static-entry rule: `ai-auth` in the query, or `code`/`error` while a return marker exists. */
export function isAuthReturnSearch(search: string, hasReturnMarker: boolean): boolean {
  const params = new URLSearchParams(search);
  return params.has('ai-auth') || (hasReturnMarker && (params.has('code') || params.has('error')));
}

export function isAuthReturnUrl(): boolean {
  if (typeof window === 'undefined') return false;
  let marker = false;
  try {
    marker = tabStorage()?.getItem(AI_AUTH_RETURN_KEY) != null;
  } catch {
    marker = false;
  }
  return isAuthReturnSearch(window.location.search, marker);
}

/** A fixed, friendly message for an OAuth error. The provider's own text is never shown. */
export function friendlyAuthError(code: string | null, description: string | null): string {
  const text = `${code || ''} ${description || ''}`.toLowerCase();
  return /access_denied|cancel|denied|declined/.test(text) ? SIGN_IN_CANCELLED : SIGN_IN_FAILED;
}

/**
 * Store where to come back to, then send the browser to LinkedIn. Pass '' to
 * return to the hub. Resolves as the page starts to navigate away.
 */
export async function signInWithLinkedIn(unitId: string): Promise<void> {
  const client = await getAuthClient();
  if (!client) throw new AiAuthError('unconfigured', CLAIMING_OFF);
  const storage = tabStorage();
  if (!storage) throw new AiAuthError('storage', STORAGE_BLOCKED);
  try {
    storage.setItem(AI_AUTH_RETURN_KEY, JSON.stringify({ unitId: isAiId(unitId) ? unitId : '', at: Date.now() }));
  } catch {
    throw new AiAuthError('storage', STORAGE_BLOCKED);
  }
  const { error } = await client.auth.signInWithOAuth({
    provider: 'linkedin_oidc',
    options: { redirectTo: `${window.location.origin}/?ai-auth=1`, scopes: 'openid profile email' },
  });
  if (error) {
    try {
      storage.removeItem(AI_AUTH_RETURN_KEY);
    } catch {
      // Nothing to undo.
    }
    throw new AiAuthError('oauth', SIGN_IN_START_FAILED);
  }
}

export type SignInCompletion =
  | { status: 'none' }
  | { status: 'signed-in'; name: string; unitId: string }
  | { status: 'error'; message: string; unitId: string };

let completion: Promise<SignInCompletion> | null = null;

async function runCompletion(): Promise<SignInCompletion> {
  if (!isAuthReturnUrl()) return { status: 'none' };
  const params = new URLSearchParams(window.location.search);
  const storage = tabStorage();
  let marker: string | null = null;
  try {
    marker = storage?.getItem(AI_AUTH_RETURN_KEY) ?? null;
  } catch {
    marker = null;
  }
  const unitId = parseAuthReturnMarker(marker)?.unitId ?? '';
  const code = params.get('code');
  const oauthError = params.get('error');
  const oauthDescription = params.get('error_description');
  completing = true;
  let outcome: SignInCompletion;
  try {
    if (oauthError || oauthDescription) {
      outcome = { status: 'error', message: friendlyAuthError(oauthError, oauthDescription), unitId };
    } else if (!code) {
      outcome = { status: 'error', message: SIGN_IN_FAILED, unitId };
    } else {
      const client = await getAuthClient();
      if (!client) {
        outcome = { status: 'error', message: CLAIMING_OFF, unitId };
      } else {
        const { data, error } = await client.auth.exchangeCodeForSession(code);
        outcome = error || !data.session ? { status: 'error', message: SIGN_IN_FAILED, unitId } : { status: 'signed-in', name: linkedInName(data.session.user), unitId };
      }
    }
  } catch {
    outcome = { status: 'error', message: SIGN_IN_NETWORK, unitId };
  }
  // Always: drop the query (the code is single use), forget the marker,
  // settle the session and tell static-entry that analytics may load.
  try {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
  } catch {
    // The URL stays as it is; the code has been used either way.
  }
  try {
    storage?.removeItem(AI_AUTH_RETURN_KEY);
  } catch {
    // Storage is blocked; nothing was kept.
  }
  completing = false;
  await settleSessionState();
  window.dispatchEvent(new Event(AI_AUTH_SETTLED_EVENT));
  return outcome;
}

/**
 * Finish a LinkedIn return once per page load. Safe to call from several
 * places (and twice under StrictMode): every caller shares one result.
 */
export function completeSignInFromUrl(): Promise<SignInCompletion> {
  if (!completion) completion = runCompletion();
  return completion;
}

/** Sign out of this tab only. The badges themselves are never touched. */
export async function signOut(): Promise<void> {
  let client: SupabaseClient | null = null;
  try {
    client = clientPromise || hasStoredSession() ? await getAuthClient() : null;
  } catch {
    client = null;
  }
  if (client) {
    try {
      await client.auth.signOut({ scope: 'local' });
    } catch {
      // The local session is removed before the network call.
    }
  }
  try {
    tabStorage()?.removeItem(AI_AUTH_STORAGE_KEY);
  } catch {
    // Storage is blocked; there is nothing stored.
  }
  setSessionState(configValue && !configValue.claiming ? UNCONFIGURED : SIGNED_OUT);
}
