// AI track diagrams are ordered HTML lists styled by app/ai-track/ai-diagram.css,
// so they read in order with a screen reader, print cleanly, need no script
// and look the same in the React page and the static page. A node written as
// "Title: detail" shows the title in bold.

export const DIAGRAM_TYPES = ['loop', 'lanes', 'layers', 'ladder'];
export const MAX_DIAGRAM_NODES = 6;

const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function splitNode(value) {
  const node = String(value);
  const colon = node.indexOf(': ');
  return colon > 0 && colon <= 70 ? { title: node.slice(0, colon), detail: node.slice(colon + 2) } : { title: '', detail: node };
}

export function normalizeFlow(flow) {
  if (!Array.isArray(flow) || flow.length < 2 || flow.length > MAX_DIAGRAM_NODES) throw new Error('A flow needs 2-6 steps.');
  return flow.map(splitNode);
}

export function normalizeDiagram(diagram) {
  if (!diagram || !DIAGRAM_TYPES.includes(diagram.type)) throw new Error(`Unknown diagram type "${diagram?.type}".`);
  if (!Array.isArray(diagram.nodes) || diagram.nodes.length < 2 || diagram.nodes.length > MAX_DIAGRAM_NODES) throw new Error('A diagram needs 2-6 nodes.');
  return { type: diagram.type, label: String(diagram.label || ''), caption: diagram.caption ? String(diagram.caption) : '', nodes: diagram.nodes.map(splitNode) };
}

/** Short words that tell a screen reader how to read each layout. */
export const DIAGRAM_HINTS = {
  loop: 'A loop: after the last step, start again at step 1.',
  lanes: 'Side-by-side parts that work together.',
  layers: 'Layers from top to bottom; each one sits on the next.',
  ladder: 'A ladder from the first rung to the last.',
};

const nodeHtml = (node) => `${node.title ? `<strong>${esc(node.title)}</strong> ` : ''}<span>${esc(node.detail)}</span>`;

export function flowHtml(flow, label = 'Steps in order') {
  const steps = normalizeFlow(flow);
  return `<figure class="ai-diagram ai-diagram--flow"><figcaption class="ai-diagram-label">${esc(label)}</figcaption><ol class="ai-diagram-nodes">${steps.map((step) => `<li class="ai-diagram-node">${nodeHtml(step)}</li>`).join('')}</ol></figure>`;
}

export function diagramHtml(diagram) {
  const model = normalizeDiagram(diagram);
  const list = model.type === 'lanes' ? 'ul' : 'ol';
  return `<figure class="ai-diagram ai-diagram--${model.type}"><figcaption class="ai-diagram-label">${esc(model.label)}</figcaption><p class="ai-diagram-hint">${esc(DIAGRAM_HINTS[model.type])}</p><${list} class="ai-diagram-nodes">${model.nodes.map((node) => `<li class="ai-diagram-node">${nodeHtml(node)}</li>`).join('')}</${list}>${model.type === 'loop' ? '<p class="ai-diagram-return" aria-hidden="true">Back to step 1</p>' : ''}${model.caption ? `<p class="ai-diagram-caption">${esc(model.caption)}</p>` : ''}</figure>`;
}
