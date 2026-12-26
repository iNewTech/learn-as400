#!/usr/bin/env node
// Bundle every Netlify function the way Netlify builds it (esbuild: bundle,
// node platform, ESM, node22) into a temporary folder, then import each
// bundle in a child process with an EMPTY environment. Each one must export a
// default handler function and a config object, and must answer without any
// settings: the API reports grading and claiming as off, the badge page
// returns 404 for a malformed id, the scheduled function does nothing.
// Function sources must not import JSON or the file system (nothing is read
// from disk at runtime). Usage: node scripts/check-functions.mjs [--dir <functions folder>]

import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const dirFlag = args.indexOf('--dir');
const functionsDir = dirFlag >= 0 && args[dirFlag + 1] ? resolve(args[dirFlag + 1]) : join(root, 'netlify/functions');
const libDir = join(functionsDir, '..', 'lib');
const show = (file) => relative(process.cwd(), file) || file;
const listModules = (dir) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.mjs')).map((name) => join(dir, name)) : []);

// Runs inside the child process: import one bundle and try it with no settings.
const PROBE = `
const mod = await import(process.argv[1]);
const config = mod.config && typeof mod.config === 'object' ? mod.config : null;
const report = { defaultType: typeof mod.default, config };
const paths = [].concat(config?.path ?? []).map(String);
try {
  if (paths.includes('/api/ai/*')) {
    const response = await mod.default(new Request('https://functions-check.test/api/ai/config'), { deploy: { context: 'dev' } });
    const body = await response.json();
    report.probe = { status: response.status, grading: body.grading, claiming: body.claiming, cache: response.headers.get('cache-control') };
  } else if (paths.some((path) => path.startsWith('/badge/'))) {
    const response = await mod.default(new Request('https://functions-check.test/badge/not*valid'), { params: { id: 'not*valid' } });
    report.probe = { status: response.status, type: response.headers.get('content-type') };
  } else if (config?.schedule) {
    const response = await mod.default(new Request('https://functions-check.test/.netlify/functions/scheduled', { method: 'POST', body: '{"next_run":"2026-12-27T00:00:00.000Z"}' }));
    report.probe = { status: response?.status ?? null };
  }
} catch (error) {
  report.probeError = String(error?.name || 'Error') + ': ' + String(error?.message || '');
}
console.log(JSON.stringify(report));
`;

function probeProblems(name, report) {
  const problems = [];
  if (report.defaultType !== 'function') problems.push(`${name}: the default export is ${report.defaultType}, not a function`);
  if (!report.config) problems.push(`${name}: no config export`);
  else if (!report.config.path && !report.config.schedule) problems.push(`${name}: config has neither path nor schedule`);
  if (report.probeError) problems.push(`${name}: failed with no environment set (${report.probeError})`);
  const probe = report.probe;
  const paths = [].concat(report.config?.path ?? []);
  if (paths.includes('/api/ai/*') && (probe?.status !== 200 || probe.grading !== false || probe.claiming !== false || probe.cache !== 'no-store')) {
    problems.push(`${name}: GET /api/ai/config with no settings should be 200 no-store with grading and claiming false, got ${JSON.stringify(probe)}`);
  }
  if (paths.some((path) => String(path).startsWith('/badge/')) && (probe?.status !== 404 || !String(probe.type).startsWith('text/html'))) {
    problems.push(`${name}: a malformed badge id should be a 404 HTML page, got ${JSON.stringify(probe)}`);
  }
  return problems;
}

async function main() {
  const entries = listModules(functionsDir);
  if (!entries.length) throw new Error(`No functions found in ${show(functionsDir)}.`);
  const problems = [];
  for (const file of [...entries, ...listModules(libDir)]) {
    const text = readFileSync(file, 'utf8');
    if (/\bfrom\s+['"][^'"]+\.json['"]|\bimport\(\s*['"][^'"]+\.json['"]/.test(text)) problems.push(`${show(file)} imports JSON; functions must not.`);
    if (/\bfrom\s+['"](?:node:)?fs(?:\/promises)?['"]|\brequire\(\s*['"](?:node:)?fs/.test(text)) problems.push(`${show(file)} imports the file system; functions must not read files at runtime.`);
  }
  const outDir = mkdtempSync(join(tmpdir(), 'learn-ibmi-functions-'));
  try {
    for (const entry of entries) {
      const name = basename(entry);
      const outfile = join(outDir, name);
      try {
        await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent' });
      } catch (error) {
        const text = (error.errors || []).map((item) => item.text).join('; ') || error.message;
        const hint = text.includes('ai-answers.enc.mjs') ? ' Run npm run answers:encrypt to generate netlify/lib/ai-answers.enc.mjs.' : '';
        problems.push(`${name}: esbuild could not bundle it: ${text}.${hint}`);
        continue;
      }
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', PROBE, pathToFileURL(outfile).href], { env: {}, encoding: 'utf8', timeout: 30_000 });
      const line = child.stdout.trim().split('\n').at(-1) || '';
      let report;
      try {
        report = JSON.parse(line);
      } catch {
        problems.push(`${name}: the bundle could not be imported with no environment set (${(child.stderr || '').trim().split('\n')[0] || `exit ${child.status}`})`);
        continue;
      }
      const found = probeProblems(name, report);
      problems.push(...found);
      if (!found.length) {
        const target = report.config.path ? `path ${[].concat(report.config.path).join(', ')}` : `schedule ${report.config.schedule}`;
        console.log(`ok  ${name}  (${target}; ${(statSync(outfile).size / 1024).toFixed(1)} kB bundled)`);
      }
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
  if (problems.length) {
    console.error(`check:functions found ${problems.length} problem(s):\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`All ${entries.length} functions bundle, load with no environment and export a handler and config.`);
}

main().catch((error) => {
  console.error(`check:functions failed: ${error.message}`);
  process.exitCode = 1;
});
