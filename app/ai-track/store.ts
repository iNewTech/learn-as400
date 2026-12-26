import { useMemo, useSyncExternalStore } from 'react';
import {
  AI_TRACK_CHANGE_EVENT,
  AI_TRACK_STORAGE_KEY,
  aiTrackStorageKeys,
  readAiTrackProgress,
  serializeAiTrackProgress,
  type AiTrackProgress,
} from '@/lib/ai-track.mjs';

// AI track progress lives under its own localStorage key. The snapshot is the
// raw string (a parsed object would be a new value on every read and loop the
// store); parsing happens in render through useMemo.
let memoryCopy: string | null = null;

function snapshot(): string | null {
  try {
    return window.localStorage.getItem(AI_TRACK_STORAGE_KEY) ?? memoryCopy;
  } catch {
    return memoryCopy;
  }
}

function subscribe(callback: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === AI_TRACK_STORAGE_KEY) callback();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(AI_TRACK_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(AI_TRACK_CHANGE_EVENT, callback);
  };
}

export function useAiProgress(): AiTrackProgress {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => readAiTrackProgress(raw), [raw]);
}

/** Apply an update to the saved record and notify every subscriber. */
export function updateAiProgress(update: (progress: AiTrackProgress) => AiTrackProgress): AiTrackProgress {
  const next = update(readAiTrackProgress(snapshot()));
  const raw = serializeAiTrackProgress(next);
  memoryCopy = raw;
  try {
    window.localStorage.setItem(AI_TRACK_STORAGE_KEY, raw);
  } catch {
    // Storage is full or blocked: progress lasts for this page session only.
  }
  window.dispatchEvent(new Event(AI_TRACK_CHANGE_EVENT));
  return next;
}

/** Remove only the AI track's own keys; never calls clear(). */
export function resetAiProgress() {
  const keys = aiTrackStorageKeys();
  memoryCopy = null;
  try {
    for (const key of keys.local) window.localStorage.removeItem(key);
    for (const key of keys.session) window.sessionStorage.removeItem(key);
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index);
      if (key && keys.sessionPrefixes.some((prefix) => key.startsWith(prefix))) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Nothing more to remove when storage is blocked.
  }
  window.dispatchEvent(new Event(AI_TRACK_CHANGE_EVENT));
}

export const storageAvailable = () => {
  try {
    const probe = '__learn-as400-ai-probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
};
