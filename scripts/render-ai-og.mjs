// Renders the 1200 x 630 link-preview images for the AI track: one per
// published unit plus the capstone, drawn from the same badge art as the site
// (lib/ai-badge.mjs). Run it after a badge name, label, icon or level changes,
// then commit the PNGs in public/og/ai-for-ibm-i/. The static pages and the
// badge verify page point og:image at these files.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { badgeShareSvg, badgeSpec } from '../lib/ai-badge.mjs';
import { AI_TRACK_ID, publishedUnits } from '../lib/ai-track.mjs';

// Loaded through createRequire rather than `import`: resvg's type definitions
// pull every @types/node declaration into oxlint's type-aware pass, which then
// reports each bare test() call in tests/ as a floating promise.
const { Resvg } = createRequire(import.meta.url)('@resvg/resvg-js');

const defaultOutDir = fileURLToPath(new URL(`../public/og/${AI_TRACK_ID}/`, import.meta.url));
const readManifest = () => JSON.parse(readFileSync(new URL('../content/ai-track.json', import.meta.url), 'utf8'));

/** Badge ids that get a share image: every published unit, then the capstone. */
export const ogBadgeIds = (manifest) => [...publishedUnits(manifest.units).map((unit) => unit.id), manifest.track.capstone.id];

/** One badge's share image as PNG bytes. */
export function renderOgPng(manifest, badgeId) {
  const spec = badgeSpec(manifest, badgeId);
  if (!spec) throw new Error(`No badge "${badgeId}" in content/ai-track.json.`);
  const resvg = new Resvg(badgeShareSvg(spec), {
    fitTo: { mode: 'original' },
    // The SVG asks for Inter, then common system sans-serif faces.
    font: { loadSystemFonts: true, defaultFontFamily: 'Helvetica', sansSerifFamily: 'Helvetica' },
  });
  return resvg.render().asPng();
}

export function renderAiOgImages({ manifest = readManifest(), outDir = defaultOutDir } = {}) {
  mkdirSync(outDir, { recursive: true });
  return ogBadgeIds(manifest).map((id) => {
    const png = renderOgPng(manifest, id);
    const file = join(outDir, `${id}.png`);
    writeFileSync(file, png);
    return { id, file, bytes: png.length };
  });
}

const isMain = (() => {
  try {
    return realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (isMain) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  for (const image of renderAiOgImages(values.out ? { outDir: resolve(values.out) } : {})) {
    console.log(`${image.file} (${Math.round(image.bytes / 1024)} KB)`);
  }
}
