import manifest from '@/content/ai-track.json';
import { parseAiUnit } from '@/lib/ai-track.mjs';
import type { AiManifestUnit, AiUnit } from './types';

// Each unit file becomes its own small chunk, fetched only when that unit's
// page (or its locked teaser) opens. The files carry questions and options but
// never answers, so loading one early gives nothing away.
const modules = import.meta.glob('../../content/ai-track/*.json');

/** Why a unit could not be shown: not in this build, download failed, or bad content. */
export type AiUnitProblem = 'missing' | 'network' | 'invalid';

export class AiUnitLoadError extends Error {
  problem: AiUnitProblem;
  constructor(problem: AiUnitProblem, message: string) {
    super(message);
    this.name = 'AiUnitLoadError';
    this.problem = problem;
  }
}

export const aiUnitMeta = (id: string): AiManifestUnit | undefined => manifest.units.find((unit) => unit.id === id);

/** Load one unit's content and check it against its manifest entry. */
export async function loadAiUnit(id: string): Promise<AiUnit> {
  const meta = aiUnitMeta(id);
  const load = meta ? modules[`../../content/ai-track/${meta.id}.json`] : undefined;
  if (!meta || !load) throw new AiUnitLoadError('missing', `Unit "${id}" is not part of this version of the site.`);
  let file: unknown;
  try {
    file = await load();
  } catch {
    throw new AiUnitLoadError('network', `Unit "${id}" could not be downloaded.`);
  }
  try {
    return parseAiUnit((file as { default: AiUnit }).default, meta);
  } catch (error) {
    throw new AiUnitLoadError('invalid', error instanceof Error ? error.message : `Unit "${id}" has invalid content.`);
  }
}
