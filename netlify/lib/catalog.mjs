// The public quiz structure the functions grade against (trackCatalog in the
// generated netlify/lib/ai-answers.enc.mjs): unit metadata, slots and
// question ids, never option text and never answers. scripts/ai-answers.mjs
// builds it with buildTrackCatalog; the functions read it with the helpers.

import { createHash } from 'node:crypto';
import { isAiId, previousUnit } from '../../lib/ai-track.mjs';

/**
 * `manifest` is content/ai-track.json; `contentById` maps each published
 * unit id to its parsed content file. Units keep manifest order; planned
 * units (or published units without content) get no slots.
 */
export function buildTrackCatalog(manifest, contentById = {}) {
  const { id, title, capstone } = manifest.track;
  return {
    track: {
      id,
      title,
      capstone: { id: capstone.id, name: capstone.name, shortLabel: capstone.shortLabel, icon: capstone.icon, requires: [...capstone.requires] },
    },
    units: manifest.units.map((unit) => {
      const content = unit.status === 'published' ? contentById[unit.id] : undefined;
      return {
        id: unit.id,
        order: unit.order,
        status: unit.status,
        title: unit.title,
        shortTitle: unit.shortTitle,
        level: unit.level,
        minutes: unit.minutes,
        badge: { name: unit.badge.name, shortLabel: unit.badge.shortLabel, icon: unit.badge.icon },
        questionCount: unit.questionCount,
        slots: content ? content.quiz.slots.map((slot) => ({ id: slot.id, sectionId: slot.sectionId, variants: slot.variants.map((variant) => variant.id) })) : [],
      };
    }),
  };
}

/**
 * A short hash of each question's option list, in order. The structure-only
 * refresh refuses to run when one changes, because answer indexes point at
 * options by position and only the key holder can recheck them.
 */
export function optionFingerprints(contentById = {}) {
  const prints = {};
  for (const unit of Object.values(contentById)) {
    for (const slot of unit.quiz.slots) {
      for (const variant of slot.variants) prints[variant.id] = createHash('sha256').update(JSON.stringify(variant.options)).digest('hex').slice(0, 12);
    }
  }
  return prints;
}

/** Every question id in the catalog, in unit and slot order. */
export const catalogQuestionIds = (catalog) => (catalog?.units || []).flatMap((unit) => (unit.slots || []).flatMap((slot) => slot.variants));

/** A published unit that has quiz slots, or undefined. */
export function findPublishedUnit(catalog, unitId) {
  if (!isAiId(unitId)) return undefined;
  const unit = catalog?.units?.find((item) => item.id === unitId);
  return unit && unit.status === 'published' && Array.isArray(unit.slots) && unit.slots.length > 0 ? unit : undefined;
}

/** The unit that must be passed first: the one before it by `order` (as the browser decides). */
export const prerequisiteOf = (catalog, unitId) => previousUnit(catalog?.units || [], unitId);
