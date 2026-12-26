import { Component, useEffect, useState, type ReactNode } from 'react';
import manifest from '@/content/ai-track.json';
import { aiTrackHash, previousUnit, publishedUnits, unitState } from '@/lib/ai-track.mjs';
import { AuthReturnNotice } from './claim';
import { AiHub } from './hub';
import { LockedTeaser } from './locked-teaser';
import { useServerPassRestore } from './restore';
import { useAiProgress } from './store';
import type { AiManifestUnit, AiUnit } from './types';
import { UnitPage, UNIT_COUNT } from './unit-page';
import { AiUnitLoadError, loadAiUnit } from './units';
import './ai-diagram.css';
import './ai-track.css';

/** Catches render errors inside the track so one bad unit never blanks the study app. */
class TrackErrorBoundary extends Component<{ children: ReactNode; quiet?: boolean }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <div className="ai-track-problem" role="alert">
        <h1>Something went wrong on this page.</h1>
        <p>Your saved progress is safe. Go back to the track, or reload if this keeps happening.</p>
        <p className="ai-track-problem-actions">
          <a className="primary" href={aiTrackHash()}>
            Back to the AI track
          </a>
          <button type="button" className="secondary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </p>
      </div>
    );
  }
}

type Loaded = { unit: AiUnit; problem?: undefined } | { unit?: undefined; problem: AiUnitLoadError };

function UnitLoading({ meta }: { meta: AiManifestUnit }) {
  return (
    <div className="ai-unit-loading" aria-busy="true">
      <p className="eyebrow">
        Unit {meta.order} of {UNIT_COUNT}
      </p>
      <h1>{meta.title}</h1>
      <p>Loading the unit…</p>
    </div>
  );
}

function UnitUnavailable({ meta, problem }: { meta: AiManifestUnit; problem: AiUnitLoadError }) {
  return (
    <div className="ai-track-problem" role="alert">
      <h1>{meta.title}</h1>
      {problem.problem === 'network' ? (
        <>
          <p>This part of the site was updated. Reload to get the latest version.</p>
          <p className="ai-track-problem-actions">
            <button type="button" className="primary" onClick={() => window.location.reload()}>
              Reload
            </button>
          </p>
        </>
      ) : (
        <>
          <p>{problem.problem === 'missing' ? 'This unit is not available in this version of the site yet.' : 'This unit could not be shown. Please try again later.'}</p>
          <p className="ai-track-problem-actions">
            <a className="primary" href={aiTrackHash()}>
              Back to the AI track
            </a>
          </p>
        </>
      )}
    </div>
  );
}

function UnitRoute({ meta, sectionId }: { meta: AiManifestUnit; sectionId?: string }) {
  const progress = useAiProgress();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadAiUnit(meta.id).then(
      (unit) => {
        if (!cancelled) setLoaded({ unit });
      },
      (error: unknown) => {
        if (!cancelled) setLoaded({ problem: error instanceof AiUnitLoadError ? error : new AiUnitLoadError('invalid', String(error)) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [meta.id]);

  if (!loaded) return <UnitLoading meta={meta} />;
  if (loaded.problem) return <UnitUnavailable meta={meta} problem={loaded.problem} />;
  if (unitState(manifest.units, progress, meta.id) === 'locked') {
    return <LockedTeaser unit={loaded.unit} meta={meta} previous={previousUnit(manifest.units, meta.id)} sectionId={sectionId} />;
  }
  return <UnitPage unit={loaded.unit} meta={meta} sectionId={sectionId} />;
}

/**
 * The gated AI track: the hub at #ai-for-ibm-i, a unit at
 * #ai-for-ibm-i/<unit> and a spot on it at #ai-for-ibm-i/<unit>/<section>.
 * The study app keys this component by unit, so each unit mounts fresh.
 */
export default function AiTrack({ unitId, sectionId }: { unitId?: string; sectionId?: string }) {
  useServerPassRestore();
  const meta = unitId ? publishedUnits(manifest.units).find((unit) => unit.id === unitId) : undefined;
  return (
    <div className="ai-track">
      <TrackErrorBoundary quiet>
        <AuthReturnNotice />
      </TrackErrorBoundary>
      <TrackErrorBoundary>{meta ? <UnitRoute meta={meta} sectionId={sectionId} /> : <AiHub missingUnit={unitId} />}</TrackErrorBoundary>
    </div>
  );
}
