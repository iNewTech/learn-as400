// Test helper (not a test file): bundles the AI track's reading TSX with esbuild
// so node:test can render it with react-dom/server. The quiz modules, the
// progress store and the sidebar context are replaced by small stand-ins so the
// reading UI is tested alone. Used by ai-reading.test.mjs and ai-static-entry.test.mjs.
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const repo = resolve(join(import.meta.dirname, '..'));
const outDir = join(tmpdir(), 'learn-ai-reading-bundles');
const esbuildModule = await import(pathToFileURL(join(repo, 'node_modules/esbuild/lib/main.js')).href);
const esbuild = esbuildModule.build ? esbuildModule : esbuildModule.default;

const STUBS = {
  'slide-quiz': `import { createElement } from 'react';
export function SlideQuiz({ unit, meta, nextUnit }) {
  return createElement('div', { 'data-stub': 'slide-quiz', 'data-unit': unit.id, 'data-meta': meta.id, 'data-next': nextUnit ? nextUnit.id : '' });
}`,
  claim: `import { createElement } from 'react';
export function AuthReturnNotice() { return createElement('div', { 'data-stub': 'auth-return-notice' }); }
export function ClaimPanel() { return null; }`,
  account: `import { createElement } from 'react';
export function AccountPanel() { return createElement('div', { 'data-stub': 'account-panel' }); }`,
  store: `import { readAiTrackProgress } from ${JSON.stringify(join(repo, 'lib/ai-track.mjs'))};
export function useAiProgress() { return globalThis.__aiTestProgress || readAiTrackProgress(null); }
export function updateAiProgress() { throw new Error('updateAiProgress is not used by the reading UI'); }
export function resetAiProgress() {}
export const storageAvailable = () => true;`,
  sidebar: `export function useSidebar() {
  return { setOpenMobile: (open) => (globalThis.__aiSidebarCalls ||= []).push(open) };
}`,
};

const stubPlugin = {
  name: 'fe-reading-stubs',
  setup(build) {
    build.onResolve({ filter: /^\.\/(slide-quiz|claim|account|store)$/ }, (args) =>
      args.importer.includes('/app/ai-track/') ? { path: args.path.slice(2), namespace: 'stub' } : undefined,
    );
    build.onResolve({ filter: /^\.\/ai-track\/store$/ }, (args) => (args.importer.endsWith('/app/ai-track-sidebar.tsx') ? { path: 'store', namespace: 'stub' } : undefined));
    build.onResolve({ filter: /^@\/components\/ui\/sidebar$/ }, () => ({ path: 'sidebar', namespace: 'stub' }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path], loader: 'js', resolveDir: repo }));
    // import.meta.glob is a Vite feature; tests supply the module map.
    build.onLoad({ filter: /\/app\/ai-track\/units\.ts$/ }, (args) => ({
      contents: readFileSync(args.path, 'utf8').replace('import.meta.glob(', 'globalThis.__aiTestGlob('),
      loader: 'ts',
    }));
    build.onResolve({ filter: /^@\// }, (args) => build.resolve(`./${args.path.slice(2)}`, { kind: args.kind, resolveDir: repo }));
  },
};

/** Bundle `entry` (ESM source text resolved from the repo root) and import it. */
export async function bundle(name, entry, options = {}) {
  mkdirSync(outDir, { recursive: true });
  const outfile = join(outDir, `${name}-${process.pid}.${options.format === 'iife' ? 'js' : 'mjs'}`);
  await esbuild.build({
    stdin: { contents: entry, resolveDir: repo, loader: 'tsx', sourcefile: `${name}-entry.tsx` },
    bundle: true,
    outfile,
    format: options.format || 'esm',
    platform: options.platform || 'node',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': JSON.stringify(options.nodeEnv || 'development') },
    logLevel: 'silent',
    // react-dom/server's CommonJS build requires Node built-ins at runtime.
    banner: options.format === 'iife' ? undefined : { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    plugins: [...(options.plugins || []), stubPlugin],
  });
  return options.format === 'iife' ? readFileSync(outfile, 'utf8') : import(`${pathToFileURL(outfile).href}?v=${Date.now()}`);
}

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
