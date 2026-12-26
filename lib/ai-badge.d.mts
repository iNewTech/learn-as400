// Types for lib/ai-badge.mjs (the runtime file stays plain JS so the Netlify
// functions, the static generator and node tests can import it without a build step).

export type BadgeLevel = 'Easy' | 'Intermediate' | 'Advanced' | 'Capstone';
export type BadgeEmblemState = 'earned' | 'open' | 'locked' | 'soon';
export type BadgeColors = { rim: string; ribbon: string; light: string };

/** The parts of the track manifest (or the functions' catalog) that badgeSpec reads. */
export type BadgeCatalog = {
  track?: { capstone?: { id: string; name: string; shortLabel: string; icon: string } | null } | null;
  units?: ReadonlyArray<{ id: string; order: number; level: string; shortTitle: string; badge: { name: string; shortLabel: string; icon: string } }> | null;
};

export type BadgeSpec = {
  id: string;
  kind: 'unit' | 'capstone';
  order: number;
  topLabel: string;
  name: string;
  shortLabel: string;
  icon: string;
  level: string;
  unitTitle: string;
  subheading: string;
};

export type BadgeShareOptions = {
  recipientName?: string | null;
  issuedAt?: string | null;
  publicId?: string | null;
  verifyUrl?: string | null;
  siteUrl?: string;
};

export const BADGE_SUBHEADING: 'AI for IBM i Developer / Engineer';
export const BADGE_ISSUER: 'learn-ibmi';
export const BADGE_NAVY: '#101e32';
export const BADGE_NOTE: 'A learning milestone, not a certification.';
export const LEVEL_COLORS: Record<BadgeLevel, BadgeColors>;
export const BADGE_STATES: BadgeEmblemState[];
export const BADGE_ICONS: string[];

export function escapeXml(value: unknown): string;
export function badgeColors(level: string): BadgeColors;
export function badgeSpec(catalog: BadgeCatalog | null | undefined, badgeId: string): BadgeSpec | null;
export function badgeLabel(spec: BadgeSpec, state?: BadgeEmblemState): string;
export function badgeEmblemSvg(spec: BadgeSpec, options?: { state?: BadgeEmblemState; width?: number }): string;
export function wrapText(value: unknown, width: number, maxLines?: number): string[];
export function formatBadgeDate(value: string | number | Date | null | undefined): string;
export function badgeShareSvg(spec: BadgeSpec, options?: BadgeShareOptions): string;
export function svgDataUrl(svg: string): string;
