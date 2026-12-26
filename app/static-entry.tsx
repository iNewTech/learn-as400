import React from 'react';
import { createRoot } from 'react-dom/client';
import manifest from '@/content/ai-track.json';
import { AI_AUTH_RETURN_KEY, AI_AUTH_SETTLED_EVENT, aiTrackHash, isAiId } from '@/lib/ai-track.mjs';
import StudyApp from './study-app';
import './globals.css';

// Defer analytics until the guide is interactive so it cannot compete with LCP.
// Only the production site is recorded: local runs and deploy previews stay out
// of the Clarity project.
const ANALYTICS_HOST = 'learn-as400.netlify.app';
let clarityLoaded = false;
const loadClarity = () => {
  if (clarityLoaded || window.location.hostname !== ANALYTICS_HOST) return;
  clarityLoaded = true;
  const clarityWindow = window as Window & {
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
  };
  clarityWindow.clarity = clarityWindow.clarity || ((...args: unknown[]) => {
    (clarityWindow.clarity!.q ||= []).push(args);
  });
  const clarityScript = document.createElement('script');
  clarityScript.async = true;
  clarityScript.src = 'https://www.clarity.ms/tag/ydjtfhzlxj';
  document.head.appendChild(clarityScript);
};
const scheduleClarity = () => {
  if ('requestIdleCallback' in window) window.requestIdleCallback(loadClarity, { timeout: 4000 });
  else globalThis.setTimeout(loadClarity, 2500);
};

// A LinkedIn sign-in for the AI track returns to /?ai-auth=1 with a one-time
// `code` (or an `error`) in the query. Show the track page the sign-in started
// from, keep the query for the AI track's auth module, and hold analytics back
// until that module has exchanged the code and removed it from the address.
const AUTH_ERROR_PARAMS = ['error', 'error_code', 'error_description'];
const hasCodeOrError = (params: URLSearchParams) => params.has('code') || params.has('error');

function authReturnUnit(raw: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    const { unitId } = JSON.parse(raw) as { unitId?: unknown };
    return isAiId(unitId) && manifest.units.some((unit) => unit.id === unitId) ? unitId : undefined;
  } catch {
    return undefined;
  }
}

function openAuthReturn(): boolean {
  const params = new URLSearchParams(window.location.search);
  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(AI_AUTH_RETURN_KEY);
  } catch {
    // Storage is blocked: only the explicit ai-auth marker can identify a return.
  }
  if (!params.has('ai-auth') && !(hasCodeOrError(params) && stored !== null)) return false;
  // Some providers report a refused sign-in in the fragment; the track's hash
  // route replaces the fragment, so carry those values over to the query.
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  let search = window.location.search;
  if (!params.has('error') && fragment.has('error')) {
    for (const name of AUTH_ERROR_PARAMS) {
      const value = fragment.get(name);
      if (value !== null) params.set(name, value);
    }
    search = `?${params.toString()}`;
  }
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${aiTrackHash(authReturnUnit(stored))}`);
  return true;
}

if (openAuthReturn()) {
  window.addEventListener(AI_AUTH_SETTLED_EVENT, scheduleClarity, { once: true });
  globalThis.setTimeout(() => {
    if (!hasCodeOrError(new URLSearchParams(window.location.search))) scheduleClarity();
  }, 20_000);
} else {
  scheduleClarity();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined), { once: true });
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StudyApp />
  </React.StrictMode>,
);
