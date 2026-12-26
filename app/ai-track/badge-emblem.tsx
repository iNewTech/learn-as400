import manifest from '@/content/ai-track.json';
import { badgeEmblemSvg, badgeLabel, badgeSpec, svgDataUrl } from '@/lib/ai-badge.mjs';

export type BadgeState = 'earned' | 'open' | 'locked' | 'soon';

/** The hexagon emblem for a unit or the capstone, drawn from lib/ai-badge.mjs. */
export function BadgeEmblem({ badgeId, state = 'earned', width = 96, decorative = false }: { badgeId: string; state?: BadgeState; width?: number; decorative?: boolean }) {
  const spec = badgeSpec(manifest, badgeId);
  if (!spec) return null;
  const height = Math.round((width * 172) / 150);
  return (
    // oxlint-disable-next-line next/no-img-element -- The emblem is an SVG data URL built at runtime; an image loader has nothing to optimize.
    <img
      className={`ai-badge-emblem ai-badge-emblem--${state}`}
      src={svgDataUrl(badgeEmblemSvg(spec, { state, width }))}
      width={width}
      height={height}
      alt={decorative ? '' : badgeLabel(spec, state)}
      decoding="async"
    />
  );
}
