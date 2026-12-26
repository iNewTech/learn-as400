import { useState } from 'react';
import { Check, ChevronRight, Lock, LockOpen, Map as MapIcon, Sparkles } from 'lucide-react';
import { useSidebar } from '@/components/ui/sidebar';
import manifest from '@/content/ai-track.json';
import { aiTrackHash, publishedUnits, unitState } from '@/lib/ai-track.mjs';
import { useAiProgress } from './ai-track/store';

/** The study app's mode name for every #ai-for-ibm-i route. */
export const AI_TRACK_MODE = 'AI for IBM i';

const STATE_LABEL = { passed: 'Passed', open: 'Open', locked: 'Locked', soon: 'Coming later' } as const;

/**
 * The AI track's entry in the study sidebar: the hub and each unit with its
 * passed, open or locked state. It reads only the AI track's own progress.
 */
export function AiTrackSidebar({ mode, activeUnit }: { mode: string; activeUnit?: string }) {
  const { setOpenMobile } = useSidebar();
  const progress = useAiProgress();
  const inTrack = mode === AI_TRACK_MODE;
  // Open inside the track and closed elsewhere, unless the learner toggled it on this page.
  const [choice, setChoice] = useState<{ mode: string; open: boolean } | null>(null);
  const open = choice && choice.mode === mode ? choice.open : inTrack;
  const units = publishedUnits(manifest.units);
  const passed = units.filter((unit) => unitState(manifest.units, progress, unit.id) === 'passed').length;
  const close = () => setOpenMobile(false);
  const hubActive = inTrack && !activeUnit;
  return (
    <nav className="ai-sidebar" aria-label="AI track">
      <section className="sidebar-index">
        <div className={`sidebar-index-heading ${inTrack ? 'selected' : ''}`}>
          <a
            href={aiTrackHash()}
            onClick={() => {
              setChoice({ mode: AI_TRACK_MODE, open: true });
              close();
            }}
          >
            <Sparkles size={18} />
            <span>
              AI for IBM i
              <small>
                {passed}/{units.length} passed · Developer / Engineer
              </small>
            </span>
            <span className="sidebar-count">{units.length}</span>
          </a>
          <button
            type="button"
            aria-label={`${open ? 'Collapse' : 'Expand'} AI for IBM i index`}
            aria-expanded={open}
            aria-controls="section-index-ai"
            onClick={() => setChoice({ mode, open: !open })}
          >
            <ChevronRight size={17} className={open ? 'rotated' : ''} />
          </button>
        </div>
        <div id="section-index-ai" hidden={!open}>
          <a className={`nav-link ${hubActive ? 'active' : ''}`} href={aiTrackHash()} onClick={close} aria-current={hubActive ? 'page' : undefined}>
            <span className="nav-number">
              <MapIcon size={14} aria-hidden="true" />
            </span>
            <span>
              Track overview
              <small className="nav-level">Progress, badges and how it works</small>
            </span>
          </a>
          {units.map((unit) => {
            const state = unitState(manifest.units, progress, unit.id);
            const active = inTrack && activeUnit === unit.id;
            const Icon = state === 'passed' ? Check : state === 'open' ? LockOpen : Lock;
            return (
              <a
                key={unit.id}
                className={`nav-link ai-nav-link ai-nav-link--${state} ${active ? 'active' : ''}`}
                href={aiTrackHash(unit.id)}
                onClick={close}
                aria-current={active ? 'page' : undefined}
              >
                <span className="nav-number">
                  <Icon size={14} aria-hidden="true" />
                </span>
                <span>
                  {unit.order}. {unit.shortTitle}
                  <small className="nav-level">
                    {STATE_LABEL[state]} · {unit.level}
                  </small>
                </span>
              </a>
            );
          })}
        </div>
      </section>
    </nav>
  );
}
