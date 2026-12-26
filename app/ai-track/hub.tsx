import { ArrowRight, Check, Lock } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import manifest from '@/content/ai-track.json';
import { aiTrackHash, previousUnit, publishedUnits, unitState } from '@/lib/ai-track.mjs';
import { AccountPanel } from './account';
import { BadgeEmblem } from './badge-emblem';
import { AiDiagram } from './diagram';
import { useAiProgress } from './store';
import type { AiManifestUnit } from './types';
import { useRouteFocus } from './unit-page';

const HOW_IT_WORKS = [
  'Read: each unit is one page with IBM i examples, simple diagrams and a short task to try.',
  'Quiz: answer one question at a time. Score at least 80% to pass; retry as often as you like.',
  'Unlock: passing a unit opens the next one.',
  'Claim (optional): sign in with LinkedIn once to put your name on a badge with its own verify page.',
  'Capstone: hold all six Part 1 badges and the AI for IBM i Developer badge is added for you.',
];

type CardState = 'passed' | 'open' | 'locked';
type UnitRecord = { bestScore: number; total: number; passedAt?: string };

function CardStatus({ unit, state, record, claimed }: { unit: AiManifestUnit; state: CardState; record?: UnitRecord; claimed: boolean }) {
  if (state === 'passed') {
    const score = record?.passedAt ? `Passed ${record.bestScore} of ${record.total}` : 'Passed';
    return (
      <p className="ai-card-status ai-card-status--passed">
        <Check size={15} aria-hidden="true" /> {score} ·{' '}
        {claimed ? <span>Badge claimed</span> : <a href={aiTrackHash(unit.id, 'unit-quiz')}>Claim your badge</a>}
      </p>
    );
  }
  if (state === 'open') {
    return (
      <p className="ai-card-status ai-card-status--open">
        <a href={aiTrackHash(unit.id)}>
          Start unit <ArrowRight size={15} aria-hidden="true" />
        </a>
        {record && <span>Best so far {record.bestScore} of {record.total}</span>}
      </p>
    );
  }
  const before = previousUnit(manifest.units, unit.id);
  return (
    <p className="ai-card-status ai-card-status--locked">
      <Lock size={15} aria-hidden="true" /> Locked: pass Unit {before?.order ?? unit.order - 1} first
    </p>
  );
}

/** The track landing page: progress, the six units in order, the capstone and the account panel. */
export function AiHub({ missingUnit }: { missingUnit?: string }) {
  const progress = useAiProgress();
  const { track } = manifest;
  const { capstone, nextPart } = track;
  const units = publishedUnits(manifest.units);
  const cards = units.map((unit) => {
    const state = unitState(manifest.units, progress, unit.id);
    return { unit, state: (state === 'soon' ? 'locked' : state) as CardState };
  });
  const passedCount = cards.filter((card) => card.state === 'passed').length;
  const claimedCount = capstone.requires.filter((id) => progress.badges[id]).length;
  const capstoneBadge = progress.badges[capstone.id];
  useRouteFocus('hub', 'ai-hub-title');

  return (
    <div className="ai-hub">
      {missingUnit && (
        <output className="notice ai-missing">
          There is no unit called “{missingUnit}” in this version of the track. Pick a unit from the list below.
        </output>
      )}
      <header className="ai-hub-head">
        <p className="eyebrow">AI TRACK · PART {track.part}</p>
        <h1 id="ai-hub-title" tabIndex={-1}>
          {track.title}
        </h1>
        <p className="ai-hub-subtitle">{track.subtitle}</p>
        <p className="ai-hub-intro">{track.hubIntro}</p>
        <div className="ai-hub-progress">
          <p>
            <strong>
              {passedCount} of {units.length}
            </strong>{' '}
            units passed · <strong>{claimedCount}</strong> {claimedCount === 1 ? 'badge' : 'badges'} claimed
          </p>
          <Progress
            value={units.length ? (100 * passedCount) / units.length : 0}
            aria-label="AI track units passed"
            getAriaValueText={() => `${passedCount} of ${units.length} units passed`}
          />
        </div>
      </header>

      <ol className="ai-unit-cards" aria-label={`Part ${track.part} units`}>
        {cards.map(({ unit, state }) => (
          <li className={`ai-unit-card ai-unit-card--${state}`} key={unit.id}>
            <BadgeEmblem badgeId={unit.id} state={state === 'passed' ? 'earned' : state} width={76} decorative />
            <div className="ai-unit-card-body">
              <p className="ai-unit-card-meta">
                Unit {unit.order} · {unit.level} · {unit.minutes} min · {unit.questionCount} questions
              </p>
              <h2>
                <a href={aiTrackHash(unit.id)}>{unit.title}</a>
              </h2>
              <p className="ai-unit-card-summary">{unit.summary}</p>
              <p className="ai-unit-card-badge">
                Badge: <strong>{unit.badge.name}</strong>
              </p>
              <CardStatus unit={unit} state={state} record={progress.units[unit.id]} claimed={Boolean(progress.badges[unit.id])} />
            </div>
          </li>
        ))}
      </ol>

      <section className={`ai-capstone${capstoneBadge ? ' is-earned' : ''}`}>
        <BadgeEmblem badgeId={capstone.id} state={capstoneBadge ? 'earned' : 'locked'} width={96} decorative />
        <div>
          <p className="eyebrow">CAPSTONE BADGE</p>
          <h2>{capstone.name}</h2>
          <p>{capstone.summary}</p>
          <p className="ai-capstone-count">
            <strong>
              {claimedCount} of {capstone.requires.length}
            </strong>{' '}
            badges claimed{capstoneBadge ? ' · capstone earned' : ''}
          </p>
          {capstoneBadge && (
            <a href={`/badge/${capstoneBadge.publicId}`} target="_blank" rel="noopener noreferrer">
              Open the capstone verify page <span aria-hidden="true">↗</span>
            </a>
          )}
        </div>
      </section>

      <section className="ai-how">
        <h2>How it works</h2>
        <AiDiagram flow={HOW_IT_WORKS} flowLabel="From reading a unit to holding its badge" />
        <p className="ai-how-note">Reading and quizzes need no account. Badges are learning milestones, not certifications.</p>
      </section>

      <AccountPanel />

      <section className="ai-next-part">
        <h2 className="ai-next-part-label">
          {nextPart.title} · {nextPart.label}
        </h2>
        <p>{nextPart.summary}</p>
        <p className="ai-next-part-topics">Topics: {nextPart.topics.join(' · ')}</p>
        <p className="ai-next-part-topics">Capstone: {nextPart.capstone}</p>
      </section>
    </div>
  );
}
