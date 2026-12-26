import { useEffect } from 'react';
import { mergeServerPasses } from '@/lib/ai-track.mjs';
import { getServerProgress } from './api';
import { updateAiProgress } from './store';

let restoreStarted = false;

/**
 * Once per page load, fold in the passes this device's signed pass cookie
 * holds, so clearing site data other than cookies does not relock units.
 * Failures are silent: the quiz service may simply not be configured.
 */
export function useServerPassRestore() {
  useEffect(() => {
    if (restoreStarted) return;
    restoreStarted = true;
    getServerProgress()
      .then(({ passes }) => {
        if (passes && Object.keys(passes).length) updateAiProgress((progress) => mergeServerPasses(progress, passes));
      })
      .catch(() => undefined);
  }, []);
}
