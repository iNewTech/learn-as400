import { useEffect, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react';
import manifest from '@/content/ai-track.json';
import { formatBadgeDate } from '@/lib/ai-badge.mjs';
import { aiTrackHash, nextUnit, previousUnit, publishedUnits, unitState, unitTerms } from '@/lib/ai-track.mjs';
import { BlogCode, MarkdownInline, ScrollableBlogCode } from '../content-blocks';
import { QuickRevision } from '../quick-revision';
import { BadgeEmblem } from './badge-emblem';
import { AiDiagram } from './diagram';
import { SlideQuiz } from './slide-quiz';
import { useAiProgress } from './store';
import type { AiCompare, AiManifestUnit, AiSection, AiTerm, AiUnit } from './types';

export const UNIT_COUNT = publishedUnits(manifest.units).length;

/**
 * Inline text: `code` and [links](url) through the shared MarkdownInline, plus
 * **bold**. Code spans are matched first, so `**FREE` inside backticks stays code.
 */
export function AiText({ text }: { text: string }) {
  return (
    <>
      {inlineParts(text).map((part, index) =>
        part.bold ? (
          <strong key={index}>
            <MarkdownInline text={part.text} />
          </strong>
        ) : (
          <MarkdownInline key={index} text={part.text} />
        ),
      )}
    </>
  );
}

// Code spans and links are tokens too, so a ** inside them is never bold. Bold
// needs a non-space after the opening ** and before the closing **, and no
// letter, digit or * touching either side (checked by hand: Safari 16.0 cannot
// parse lookbehind), so an unpaired **FREE stays literal, as in CommonMark.
const INLINE_TOKEN = /`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^\s*](?:[^*]*[^\s*])?\*\*(?![\w*])/g;

function inlineParts(text: string): Array<{ text: string; bold: boolean }> {
  const parts: Array<{ text: string; bold: boolean }> = [];
  let plain = '';
  let last = 0;
  for (const match of text.matchAll(INLINE_TOKEN)) {
    const token = match[0];
    const start = match.index ?? 0;
    plain += text.slice(last, start);
    last = start + token.length;
    if (token.startsWith('**') && !(start > 0 && /[\w*]/.test(text[start - 1]))) {
      if (plain) parts.push({ text: plain, bold: false });
      parts.push({ text: token.slice(2, -2), bold: true });
      plain = '';
    } else {
      plain += token;
    }
  }
  plain += text.slice(last);
  if (plain) parts.push({ text: plain, bold: false });
  return parts;
}

/** Text split into paragraphs on line breaks, each rendered with AiText. */
export function AiParagraphs({ text }: { text: string }) {
  const paragraphs = text.split(/\r?\n/).filter((line) => line.trim());
  return (
    <>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>
          <AiText text={paragraph} />
        </p>
      ))}
    </>
  );
}

// Site pages that the single-page app can also show; a plain click stays in
// the app, while a new-tab click or a crawler gets the static page.
const APP_ROUTES: Array<[RegExp, (match: RegExpExecArray) => string]> = [
  [/^\/ai-for-ibm-i\/(?:([a-z0-9-]+)\/)?$/, (match) => aiTrackHash(match[1]).slice(1)],
  [/^\/blogs\/$/, () => 'blogs'],
  [/^\/blogs\/([a-z0-9-]+)\/$/, (match) => `blogs/${match[1]}`],
  [/^\/learn\/([a-z0-9-]+)\/$/, (match) => `learn/${match[1]}`],
];

export function appRouteFor(url: string): string | undefined {
  for (const [pattern, route] of APP_ROUTES) {
    const match = pattern.exec(url);
    if (match) return route(match);
  }
  return undefined;
}

const plainClick = (event: MouseEvent) => !(event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

/** A link from unit content: external links open a new tab; site links stay in the app when they can. */
export function TrackLink({ url, children }: { url: string; children: ReactNode }) {
  if (!url.startsWith('/')) {
    return (
      <a href={url} target="_blank" rel="noreferrer">
        {children} <span aria-hidden="true">↗</span>
      </a>
    );
  }
  const route = appRouteFor(url);
  return (
    <a
      href={url}
      onClick={(event) => {
        if (!route || !plainClick(event)) return;
        event.preventDefault();
        window.location.hash = route;
      }}
    >
      {children}
    </a>
  );
}

/** Move focus to an element and, for an in-page target, scroll it into view. */
export function focusAiTarget(id: string, scroll: boolean) {
  const target = document.getElementById(id);
  if (!target) return false;
  target.focus({ preventScroll: true });
  if (scroll) target.scrollIntoView({ block: 'start' });
  return true;
}

/**
 * After a route change, focus the requested section (and scroll to it) or the
 * page heading. It waits a frame so the study app's scroll-to-top runs first.
 */
export function useRouteFocus(routeKey: string, headingId: string, sectionId?: string) {
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (!(sectionId && focusAiTarget(sectionId, true))) focusAiTarget(headingId, false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [routeKey, headingId, sectionId]);
}

/** A link to a spot on this unit page that still works when the hash already points there. */
function SectionLink({ unitId, targetId, children }: { unitId: string; targetId: string; children: ReactNode }) {
  const href = aiTrackHash(unitId, targetId);
  return (
    <a
      href={href}
      onClick={(event) => {
        if (window.location.hash !== href || !plainClick(event)) return;
        event.preventDefault();
        focusAiTarget(targetId, true);
      }}
    >
      {children}
    </a>
  );
}

export function UnitEyebrow({ meta }: { meta: AiManifestUnit }) {
  return (
    <p className="eyebrow ai-eyebrow">
      {manifest.track.subtitle} · Unit {meta.order} of {UNIT_COUNT} · {meta.level} · about {meta.minutes} min
    </p>
  );
}

export function ReferenceList({ unit }: { unit: AiUnit }) {
  return (
    <section className="sources ai-references">
      <h2 id="references" tabIndex={-1}>
        References
      </h2>
      <p>Primary sources for this unit. Products and specifications change, so check the version that matches your system.</p>
      <ul>
        {unit.references.map((reference, index) => (
          <li key={`${index}-${reference.url}`}>
            <a href={reference.url} target="_blank" rel="noreferrer">
              {reference.label} <span aria-hidden="true">↗</span>
            </a>
            <span>{reference.why}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OutcomeList({ unit }: { unit: AiUnit }) {
  return (
    <section className="ai-outcomes">
      <h2 id="outcomes" tabIndex={-1}>
        By the end of this unit
      </h2>
      <ul>
        {unit.outcomes.map((outcome, index) => (
          <li key={index}>
            <AiText text={outcome} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function CodeCompare({ compare }: { compare: AiCompare }) {
  return (
    <div className="lesson-code-block ai-compare">
      <strong>{compare.label}</strong>
      <div className="code-pairs">
        <div>
          <span className="code-label">{compare.left.label}</span>
          <ScrollableBlogCode label={`${compare.label}: ${compare.left.label}`} code={compare.left.code} />
        </div>
        <div>
          <span className="code-label">{compare.right.label}</span>
          <ScrollableBlogCode label={`${compare.label}: ${compare.right.label}`} code={compare.right.code} />
        </div>
      </div>
      {compare.note && (
        <p className="blog-code-note">
          <AiText text={compare.note} />
        </p>
      )}
    </div>
  );
}

function TermList({ terms }: { terms: AiTerm[] }) {
  return (
    <dl>
      {terms.map((item) => (
        <div key={item.term}>
          <dt>{item.term}</dt>
          <dd>
            <AiText text={item.definition} />
            <span className="ai-term-example">
              <b>On IBM i:</b> <AiText text={item.example} />
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function UnitSection({ section, index }: { section: AiSection; index: number }) {
  return (
    <section className="blog-section ai-section">
      <span className="blog-section-number">{String(index + 1).padStart(2, '0')}</span>
      <h2 id={section.id} tabIndex={-1}>
        {section.heading}
      </h2>
      <p className="blog-section-summary">
        <AiText text={section.summary} />
      </p>
      {section.terms && (
        <div className="ai-terms" role="note">
          <p className="ai-terms-kicker">Key terms</p>
          <TermList terms={section.terms} />
        </div>
      )}
      {section.plain && (
        <div className="ai-plain" role="note">
          <p className="ai-plain-kicker">In plain words</p>
          <p>
            <AiText text={section.plain} />
          </p>
        </div>
      )}
      {section.paragraphs.map((paragraph, paragraphIndex) => (
        <p key={paragraphIndex}>
          <AiText text={paragraph} />
        </p>
      ))}
      {section.bullets && (
        <ul>
          {section.bullets.map((bullet, bulletIndex) => (
            <li key={bulletIndex}>
              <AiText text={bullet} />
            </li>
          ))}
        </ul>
      )}
      {section.callout && (
        <div className="blog-callout" role="note">
          <strong>{section.callout.label}</strong>
          <p>
            <AiText text={section.callout.text} />
          </p>
        </div>
      )}
      {section.code && <BlogCode code={section.code} label={section.codeLabel} note={section.codeNote} />}
      {section.compare && <CodeCompare compare={section.compare} />}
      {section.flow && <AiDiagram flow={section.flow} flowLabel={section.flowLabel} />}
      {section.diagram && <AiDiagram diagram={section.diagram} />}
      {section.ibmiLens && (
        <div className="ai-lens" role="note">
          <p className="ai-lens-kicker">IBM i lens</p>
          <strong>{section.ibmiLens.title}</strong>
          <p>
            <AiText text={section.ibmiLens.text} />
          </p>
        </div>
      )}
      {section.caseStudy && (
        <div className="ai-case" role="note">
          <p className="ai-case-kicker">Case study</p>
          <strong>{section.caseStudy.label}</strong>
          {section.caseStudy.paragraphs.map((paragraph, paragraphIndex) => (
            <p key={paragraphIndex}>
              <AiText text={paragraph} />
            </p>
          ))}
          {section.caseStudy.code && <BlogCode code={section.caseStudy.code} label={section.caseStudy.codeLabel} />}
          {section.caseStudy.flow && <AiDiagram flow={section.caseStudy.flow} flowLabel={section.caseStudy.flowLabel} />}
        </div>
      )}
      {section.links && section.links.length > 0 && (
        <div className="blog-links" aria-label="Section links">
          {section.links.map((link, linkIndex) => (
            <TrackLink key={`${linkIndex}-${link.url}`} url={link.url}>
              {link.label}
            </TrackLink>
          ))}
        </div>
      )}
    </section>
  );
}

/** The full reading page for an open or passed unit. */
export function UnitPage({ unit, meta, sectionId }: { unit: AiUnit; meta: AiManifestUnit; sectionId?: string }) {
  const progress = useAiProgress();
  const passed = unitState(manifest.units, progress, meta.id) === 'passed';
  const claimed = Boolean(progress.badges[meta.id]);
  const previous = previousUnit(manifest.units, meta.id);
  const following = nextUnit(manifest.units, meta.id);
  const next = following?.status === 'published' ? following : undefined;
  const nextLocked = next ? unitState(manifest.units, progress, next.id) === 'locked' : false;
  const reviewed = formatBadgeDate(meta.updatedAt) || meta.updatedAt;
  useRouteFocus(unit.id, 'unit-title', sectionId);

  return (
    <article className="ai-unit blog-article blog-reader" aria-labelledby="unit-title">
      <a className="lab-back" href={aiTrackHash()}>
        ← AI track: all units
      </a>
      <header className="ai-unit-head">
        <div className="ai-unit-head-copy">
          <UnitEyebrow meta={meta} />
          <h1 id="unit-title" tabIndex={-1}>
            {meta.title}
          </h1>
          <p className="ai-unit-summary">{meta.summary}</p>
          <p className="ai-unit-reviewed">
            Last reviewed <time dateTime={meta.updatedAt}>{reviewed}</time>
          </p>
        </div>
        <div className="ai-unit-badge">
          <BadgeEmblem badgeId={meta.id} state={passed ? 'earned' : 'open'} width={104} decorative />
          <div>
            <strong>{meta.badge.name}</strong>
            <span>{manifest.track.subtitle}</span>
            <small>{claimed ? 'Badge claimed' : passed ? 'Earned on this device. Claim it in the quiz section.' : 'Pass the unit quiz to earn this badge.'}</small>
          </div>
        </div>
      </header>

      <OutcomeList unit={unit} />

      <nav className="ai-unit-toc" aria-label="Unit sections">
        <p className="ai-toc-title">In this unit</p>
        <ol>
          {unit.sections.map((section) => (
            <li key={section.id}>
              <SectionLink unitId={unit.id} targetId={section.id}>
                {section.heading}
              </SectionLink>
            </li>
          ))}
          <li>
            <SectionLink unitId={unit.id} targetId="try-it">
              Try it yourself
            </SectionLink>
          </li>
          <li>
            <SectionLink unitId={unit.id} targetId="unit-quiz">
              Unit quiz
            </SectionLink>
          </li>
          <li>
            <SectionLink unitId={unit.id} targetId="references">
              References
            </SectionLink>
          </li>
        </ol>
      </nav>

      <div className="ai-intro">
        <AiParagraphs text={unit.intro} />
      </div>

      {unit.caseStudy && (
        <section className="ai-case-intro" aria-labelledby="case-study">
          <p className="ai-kicker">Case study · follow it through every section</p>
          <h2 id="case-study" tabIndex={-1}>
            {unit.caseStudy.title}
          </h2>
          {unit.caseStudy.paragraphs.map((paragraph, index) => (
            <p key={index}>
              <AiText text={paragraph} />
            </p>
          ))}
          <ul className="ai-case-facts">
            {unit.caseStudy.facts.map((fact, index) => (
              <li key={index}>
                <AiText text={fact} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {unitTerms(unit).length > 0 && (
        <details className="ai-glossary">
          <summary>All key terms in this unit ({unitTerms(unit).length})</summary>
          <TermList terms={unitTerms(unit)} />
        </details>
      )}

      {unit.sections.map((section, index) => (
        <UnitSection key={section.id} section={section} index={index} />
      ))}

      <section className="blog-overview ai-takeaways">
        <h2 id="takeaways" tabIndex={-1}>
          Key takeaways
        </h2>
        <ul>
          {unit.takeaways.map((takeaway, index) => (
            <li key={index}>
              <AiText text={takeaway} />
            </li>
          ))}
        </ul>
      </section>

      <section className="ai-try-it">
        <p className="ai-kicker">Try it yourself</p>
        <h2 id="try-it" tabIndex={-1}>
          {unit.tryIt.title}
        </h2>
        <ol>
          {unit.tryIt.steps.map((step, index) => (
            <li key={index}>
              <AiText text={step} />
            </li>
          ))}
        </ol>
        <p className="ai-try-check">
          <strong>Check:</strong> <AiText text={unit.tryIt.check} />
        </p>
      </section>

      <QuickRevision bite={unit.revision} pageId={`ai-for-ibm-i/${unit.id}`} />

      <section id="unit-quiz" className="ai-quiz-slot" aria-label="Unit quiz" tabIndex={-1}>
        <SlideQuiz unit={unit} meta={meta} nextUnit={next} />
      </section>

      <ReferenceList unit={unit} />

      {unit.goDeeper && unit.goDeeper.length > 0 && (
        <section className="ai-go-deeper">
          <h2 id="go-deeper" tabIndex={-1}>
            Go deeper
          </h2>
          <ul>
            {unit.goDeeper.map((link, index) => (
              <li key={`${index}-${link.url}`}>
                <TrackLink url={link.url}>{link.label}</TrackLink>
                {link.why && <span>{link.why}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {unit.hinglish && (
        <details className="blog-hinglish ai-hinglish">
          <summary>Hinglish recap</summary>
          <p>
            <AiText text={unit.hinglish} />
          </p>
        </details>
      )}

      <nav className="ai-unit-nav" aria-label="Previous and next unit">
        {previous ? (
          <a className="ai-unit-nav-link" href={aiTrackHash(previous.id)}>
            <span>
              <ArrowLeft size={14} aria-hidden="true" /> Previous unit
            </span>
            <strong>
              Unit {previous.order}: {previous.shortTitle}
            </strong>
          </a>
        ) : (
          <a className="ai-unit-nav-link" href={aiTrackHash()}>
            <span>
              <ArrowLeft size={14} aria-hidden="true" /> AI track
            </span>
            <strong>All units and badges</strong>
          </a>
        )}
        {next ? (
          <a className={`ai-unit-nav-link ai-unit-nav-next${nextLocked ? ' is-locked' : ''}`} href={aiTrackHash(next.id)}>
            <span>
              Next unit <ArrowRight size={14} aria-hidden="true" />
            </span>
            <strong>
              Unit {next.order}: {next.shortTitle}
            </strong>
            {nextLocked && (
              <small>
                <Lock size={13} aria-hidden="true" /> Locked until you pass this unit
              </small>
            )}
          </a>
        ) : (
          <a className="ai-unit-nav-link ai-unit-nav-next" href={aiTrackHash()}>
            <span>
              AI track <ArrowRight size={14} aria-hidden="true" />
            </span>
            <strong>All units, badges and the capstone</strong>
          </a>
        )}
      </nav>

      <p className="notice blog-disclaimer ai-disclaimer">
        Independent learning material, not affiliated with IBM. Check commands, product behavior and security settings against current documentation and your own IBM i before acting on them. Badges are learning milestones, not certifications.
      </p>
    </article>
  );
}
