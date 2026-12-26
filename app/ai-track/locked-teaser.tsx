import { Lock } from 'lucide-react';
import manifest from '@/content/ai-track.json';
import { aiTrackHash } from '@/lib/ai-track.mjs';
import { BadgeEmblem } from './badge-emblem';
import type { AiManifestUnit, AiUnit } from './types';
import { AiText, OutcomeList, ReferenceList, UnitEyebrow, useRouteFocus } from './unit-page';

/**
 * What a locked unit shows: its promise and outline, never its lesson text.
 * The quiz stays closed on the server too; this page is only the signpost.
 */
export function LockedTeaser({ unit, meta, previous, sectionId }: { unit: AiUnit; meta: AiManifestUnit; previous?: AiManifestUnit; sectionId?: string }) {
  useRouteFocus(unit.id, 'unit-title', sectionId);
  return (
    <article className="ai-unit ai-locked blog-article blog-reader" aria-labelledby="unit-title">
      <a className="lab-back" href={aiTrackHash()}>
        ← AI track: all units
      </a>
      <header className="ai-unit-head">
        <div className="ai-unit-head-copy">
          <UnitEyebrow meta={meta} />
          <h1 id="unit-title" tabIndex={-1}>
            {meta.title}
          </h1>
          <p className="ai-pill ai-pill--locked">
            <Lock size={13} aria-hidden="true" /> Locked
          </p>
          <p className="ai-unit-summary">{meta.summary}</p>
        </div>
        <div className="ai-unit-badge">
          <BadgeEmblem badgeId={meta.id} state="locked" width={104} decorative />
          <div>
            <strong>{meta.badge.name}</strong>
            <span>{manifest.track.subtitle}</span>
            <small>Opens when the unit before it is passed.</small>
          </div>
        </div>
      </header>

      <div className="ai-locked-cta">
        {previous ? (
          <a className="primary" href={aiTrackHash(previous.id, 'unit-quiz')}>
            Pass Unit {previous.order}: {previous.shortTitle} to unlock
          </a>
        ) : (
          <a className="primary" href={aiTrackHash()}>
            See the AI track
          </a>
        )}
        <p>
          Passed it on another device? <a href={aiTrackHash()}>Sign in on the AI track page to restore your badges.</a>
        </p>
      </div>

      <OutcomeList unit={unit} />

      <section className="ai-outline">
        <h2 id="unit-outline">What this unit covers</h2>
        <ol>
          {unit.sections.map((section) => (
            <li key={section.id}>
              <strong>{section.heading}</strong>
              <span>
                <AiText text={section.summary} />
              </span>
            </li>
          ))}
        </ol>
      </section>

      <ReferenceList unit={unit} />
    </article>
  );
}
