import { useEffect, useId, useRef, useState } from 'react';
import { BadgeCheck, Copy, Download, ExternalLink } from 'lucide-react';
import manifest from '@/content/ai-track.json';
import { isAiId } from '@/lib/ai-track.mjs';
import { BADGE_ISSUER, BADGE_NOTE, BADGE_SUBHEADING, badgeShareSvg, badgeSpec, formatBadgeDate, svgDataUrl } from '@/lib/ai-badge.mjs';
import type { AccountBadge } from './api';
import { useAiConfig } from './auth';
import { BadgeEmblem } from './badge-emblem';
import './ai-quiz.css';

const SHARE_WIDTH = 1200;
const SHARE_HEIGHT = 630;
const LINKEDIN_ADD = 'https://www.linkedin.com/profile/add';

/** Same-origin path of a badge's verify page. */
export const badgePagePath = (publicId: string) => `/badge/${encodeURIComponent(publicId)}`;

/** The server's verify URL when it is a plain http(s) URL, else one built for this origin. */
export function badgeVerifyUrl(badge: Pick<AccountBadge, 'publicId' | 'verifyUrl'>, origin: string): string {
  try {
    const url = new URL(badge.verifyUrl);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    // Fall back to this origin.
  }
  return `${origin}${badgePagePath(badge.publicId)}`;
}

/** Download name: learn-ibmi-<course>-badge.png. */
export const badgeFileName = (courseId: string, extension = 'png') => `learn-ibmi-${isAiId(courseId) ? courseId : 'ai'}-badge.${extension}`;

/** LinkedIn's "Add licence or certification" link, prefilled. */
export function linkedInAddUrl({ name, organizationId, issuedAt, certId, certUrl }: { name: string; organizationId?: string; issuedAt: string; certId: string; certUrl: string }): string {
  const params: Array<[string, string]> = [['startTask', 'CERTIFICATION_NAME'], ['name', name]];
  if (organizationId && /^\d{1,20}$/.test(organizationId)) params.push(['organizationId', organizationId]);
  else params.push(['organizationName', BADGE_ISSUER]);
  const issued = new Date(issuedAt);
  if (!Number.isNaN(issued.getTime())) {
    params.push(['issueYear', String(issued.getUTCFullYear())], ['issueMonth', String(issued.getUTCMonth() + 1)]);
  }
  params.push(['certId', certId], ['certUrl', certUrl]);
  return `${LINKEDIN_ADD}?${params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`;
}

/** Plain text for "Copy credential details". */
export function credentialText({ name, recipientName, issuedAt, publicId, verifyUrl }: { name: string; recipientName: string; issuedAt: string; publicId: string; verifyUrl: string }): string {
  return [
    name,
    BADGE_SUBHEADING,
    `Issued by: ${BADGE_ISSUER}`,
    `Awarded to: ${recipientName}`,
    `Issued on: ${formatBadgeDate(issuedAt)}`,
    `Badge ID: ${publicId}`,
    `Verify: ${verifyUrl}`,
    BADGE_NOTE,
  ].join('\n');
}

function svgToPng(svg: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SHARE_WIDTH;
        canvas.height = SHARE_HEIGHT;
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('Canvas is not available.'));
          return;
        }
        context.drawImage(image, 0, 0, SHARE_WIDTH, SHARE_HEIGHT);
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The PNG could not be created.'))), 'image/png');
      } catch (error) {
        reject(error instanceof Error ? error : new Error('The PNG could not be created.'));
      }
    };
    image.onerror = () => reject(new Error('The badge image could not be drawn.'));
    image.src = svgDataUrl(svg);
  });
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  // appendChild, not append: the Cloudflare worker types in tsconfig shadow Element.append.
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

type CopyState = 'idle' | 'copied' | 'manual';
type ImageState = 'idle' | 'working' | 'png' | 'svg' | 'error';

/** A claimed badge with its sharing tools. */
export function BadgeCard({ badge }: { badge: AccountBadge }) {
  const { state: config } = useAiConfig();
  const [copy, setCopy] = useState<CopyState>('idle');
  const [image, setImage] = useState<ImageState>('idle');
  const titleId = useId();
  const detailsRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (copy === 'manual') detailsRef.current?.select();
  }, [copy]);

  const spec = badgeSpec(manifest, badge.courseId);
  if (!spec) return null;
  const capstone = badge.courseId === manifest.track.capstone.id;
  const issued = formatBadgeDate(badge.issuedAt);
  const verifyUrl = badgeVerifyUrl(badge, window.location.origin);
  const organizationId = config.status === 'ready' ? config.config.linkedinOrganizationId : undefined;
  const details = credentialText({ name: spec.name, recipientName: badge.recipientName, issuedAt: badge.issuedAt, publicId: badge.publicId, verifyUrl });
  const linkedIn = linkedInAddUrl({ name: `${spec.name} (${BADGE_SUBHEADING})`, organizationId, issuedAt: badge.issuedAt, certId: badge.publicId, certUrl: verifyUrl });
  const score = capstone
    ? 'Holds all six Part 1 badges'
    : Number.isInteger(badge.correctCount) && Number.isInteger(badge.questionCount)
      ? `Passed the unit quiz, ${badge.correctCount} of ${badge.questionCount}`
      : 'Passed the unit quiz';

  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopy('copied');
      window.setTimeout(() => setCopy((current) => (current === 'copied' ? 'idle' : current)), 4000);
    } catch {
      // No clipboard access (plain http or a blocked permission): show the text to copy by hand.
      setCopy('manual');
    }
  };

  const downloadImage = async () => {
    if (image === 'working') return;
    setImage('working');
    const svg = badgeShareSvg(spec, { recipientName: badge.recipientName, issuedAt: badge.issuedAt, publicId: badge.publicId, verifyUrl });
    try {
      saveBlob(await svgToPng(svg), badgeFileName(badge.courseId));
      setImage('png');
    } catch {
      try {
        saveBlob(new Blob([svg], { type: 'image/svg+xml' }), badgeFileName(badge.courseId, 'svg'));
        setImage('svg');
      } catch {
        setImage('error');
      }
    }
  };

  const status =
    copy === 'copied'
      ? 'Credential details copied.'
      : image === 'png'
        ? 'Badge image downloaded.'
        : image === 'svg'
          ? 'This browser could not make a PNG, so the badge was downloaded as an SVG image instead.'
          : image === 'error'
            ? 'The badge image could not be downloaded in this browser.'
            : '';

  return (
    <article className="ai-badge-card" aria-labelledby={titleId}>
      <p className="ai-badge-pill">
        <BadgeCheck size={15} aria-hidden="true" /> Verified badge
      </p>
      <div className="ai-badge-card-main">
        <BadgeEmblem badgeId={badge.courseId} state="earned" width={112} decorative />
        <div className="ai-badge-card-facts">
          <p className="ai-badge-card-name" id={titleId}>
            {spec.name}
          </p>
          <p className="ai-badge-card-sub">{BADGE_SUBHEADING}</p>
          <dl>
            <div>
              <dt>Awarded to</dt>
              <dd data-clarity-mask="true">{badge.recipientName}</dd>
            </div>
            <div>
              <dt>Issued by</dt>
              <dd>
                {BADGE_ISSUER}
                {issued ? ` · ${issued}` : ''}
              </dd>
            </div>
            <div>
              <dt>Result</dt>
              <dd>{score}</dd>
            </div>
            <div>
              <dt>Badge ID</dt>
              <dd data-clarity-mask="true">
                <code>{badge.publicId}</code>
              </dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="ai-badge-card-actions">
        <button type="button" className="secondary" onClick={copyDetails}>
          <Copy size={16} aria-hidden="true" /> {copy === 'copied' ? 'Copied' : 'Copy credential details'}
        </button>
        <a className="secondary" href={linkedIn} target="_blank" rel="noopener noreferrer">
          Add to LinkedIn <ExternalLink size={14} aria-hidden="true" />
          <span className="ai-quiz-sr-only"> (opens in a new tab)</span>
        </a>
        <button type="button" className="secondary" onClick={downloadImage} aria-disabled={image === 'working' || undefined}>
          <Download size={16} aria-hidden="true" /> {image === 'working' ? 'Preparing image…' : 'Download PNG'}
        </button>
        {/* oxlint-disable-next-line next/no-html-link-for-pages -- The verify page is a Netlify function, not a client route. */}
        <a className="secondary" href={badgePagePath(badge.publicId)} target="_blank" rel="noopener">
          Verify page <ExternalLink size={14} aria-hidden="true" />
          <span className="ai-quiz-sr-only"> (opens in a new tab)</span>
        </a>
      </div>
      {copy === 'manual' && (
        <div className="ai-badge-card-copy">
          <label htmlFor={`${titleId}-details`}>Copying is blocked in this browser. Select the text below and copy it yourself.</label>
          <textarea id={`${titleId}-details`} ref={detailsRef} readOnly rows={8} value={details} />
        </div>
      )}
      <output className="ai-quiz-sr-only" aria-live="polite">
        {status}
      </output>
      {(image === 'svg' || image === 'error') && <p className="ai-badge-card-note">{status}</p>}
      <p className="ai-badge-card-foot">Name comes from your LinkedIn account when you claim. {BADGE_NOTE}</p>
    </article>
  );
}

/** A claimed badge known only from this browser's record: emblem, date and the verify link. */
export function ClaimedBadgeSummary({ badgeId, publicId, issuedAt }: { badgeId: string; publicId: string; issuedAt: string }) {
  const spec = badgeSpec(manifest, badgeId);
  if (!spec) return null;
  const issued = formatBadgeDate(issuedAt);
  return (
    <div className="ai-badge-compact">
      <BadgeEmblem badgeId={badgeId} state="earned" width={56} decorative />
      <div className="ai-badge-compact-body">
        <p className="ai-badge-compact-name">
          <BadgeCheck size={15} aria-hidden="true" /> {spec.name} badge claimed
        </p>
        {issued && <p className="ai-badge-compact-date">Issued {issued}</p>}
        {/* oxlint-disable-next-line next/no-html-link-for-pages -- The verify page is a Netlify function, not a client route. */}
        <a href={badgePagePath(publicId)} target="_blank" rel="noopener">
          Open the verify page <ExternalLink size={14} aria-hidden="true" />
          <span className="ai-quiz-sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </div>
  );
}
