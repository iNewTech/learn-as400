import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BADGE_ICONS, BADGE_SUBHEADING, LEVEL_COLORS, badgeEmblemSvg, badgeShareSvg, badgeSpec, wrapText } from '../lib/ai-badge.mjs';
import { diagramHtml, flowHtml, normalizeDiagram } from '../lib/ai-diagram.mjs';

const manifest = JSON.parse(readFileSync(new URL('../content/ai-track.json', import.meta.url), 'utf8'));
const ids = [...manifest.units.map((unit) => unit.id), manifest.track.capstone.id];

test('all seven Part 1 badges draw with their level colour, label and icon', () => {
  const expectedRim = { 'new-ai-paradigm': 'Easy', 'generative-ai': 'Easy', prompting: 'Intermediate', 'skills-and-knowledge': 'Intermediate', tools: 'Intermediate', mcp: 'Advanced', 'ai-for-ibm-i-developer': 'Capstone' };
  const labels = ['Basic AI', 'Gen AI', 'Prompting', 'Skills', 'Tool calling', 'MCP', 'AI developer'];
  ids.forEach((id, index) => {
    const spec = badgeSpec(manifest, id);
    assert.ok(spec, id);
    assert.ok(BADGE_ICONS.includes(spec.icon), `${id} icon ${spec.icon}`);
    const svg = badgeEmblemSvg(spec);
    assert.ok(svg.includes(`fill="${LEVEL_COLORS[expectedRim[id]].rim}"`), `${id} rim colour`);
    assert.ok(svg.includes(`>${labels[index]}<`), `${id} ribbon label`);
    assert.ok(svg.includes(BADGE_SUBHEADING), `${id} subheading in the accessible name`);
    assert.ok(svg.includes(index < 6 ? `>Unit ${index + 1}<` : '>Capstone<'));
  });
  assert.equal(badgeSpec(manifest, 'agentic-ai'), null);
});

test('locked and coming-soon emblems swap the icon and say so', () => {
  const spec = badgeSpec(manifest, 'mcp');
  assert.ok(badgeEmblemSvg(spec, { state: 'locked' }).includes('(locked)'));
  assert.ok(badgeEmblemSvg(spec, { state: 'soon' }).includes('stroke-dasharray'));
  assert.ok(badgeEmblemSvg(spec, { state: 'open' }).includes('(not earned yet)'));
});

test('every text value in the share image is escaped', () => {
  const spec = badgeSpec(manifest, 'prompting');
  const svg = badgeShareSvg(spec, { recipientName: '<script>alert("x")</script> & Co', issuedAt: '2026-12-26T00:00:00Z', publicId: 'a"b<c', verifyUrl: 'https://learn-as400.netlify.app/badge/x"y' });
  assert.ok(!svg.includes('<script>'));
  assert.ok(!svg.includes('a"b'));
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(svg.includes('26 December 2026'));
  const preview = badgeShareSvg(spec);
  assert.ok(preview.includes('Pass the unit quiz to earn this badge.'));
  assert.ok(!preview.includes('Awarded to'));
});

test('long text wraps and truncates', () => {
  assert.deepEqual(wrapText('Basic IBM i AI Knowledge', 22), ['Basic IBM i AI', 'Knowledge']);
  const lines = wrapText('a very long badge name that keeps going well past two lines of text', 12);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'));
});

test('diagrams render as ordered, escaped lists and reject bad shapes', () => {
  const html = diagramHtml({ type: 'loop', label: 'Edit <loop>', nodes: ['Ask: the model', 'Compile & test'] });
  assert.ok(html.includes('<ol class="ai-diagram-nodes">'));
  assert.ok(html.includes('<strong>Ask</strong>'));
  assert.ok(html.includes('Edit &lt;loop&gt;'));
  assert.ok(html.includes('Compile &amp; test'));
  assert.ok(diagramHtml({ type: 'lanes', label: 'Parts', nodes: ['A', 'B'] }).includes('<ul class="ai-diagram-nodes">'));
  assert.ok(flowHtml(['One', 'Two']).includes('ai-diagram--flow'));
  assert.throws(() => normalizeDiagram({ type: 'pie', label: 'x', nodes: ['a', 'b'] }));
  assert.throws(() => flowHtml(['only one']));
  assert.throws(() => flowHtml(['1', '2', '3', '4', '5', '6', '7']));
});
