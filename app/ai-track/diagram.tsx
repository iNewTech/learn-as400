import { DIAGRAM_HINTS, normalizeDiagram, normalizeFlow } from '@/lib/ai-diagram.mjs';
import type { AiDiagram as AiDiagramData } from './types';

// The same markup and classes as flowHtml() and diagramHtml() in
// lib/ai-diagram.mjs, so the React page and the static pages share
// ai-diagram.css and read the same way with a screen reader.

type DiagramNode = { title: string; detail: string };

function NodeText({ node }: { node: DiagramNode }) {
  return (
    <>
      {node.title ? (
        <>
          <strong>{node.title}</strong>{' '}
        </>
      ) : null}
      <span>{node.detail}</span>
    </>
  );
}

type FlowProps = { flow: string[]; flowLabel?: string; diagram?: undefined };
type DiagramProps = { diagram: AiDiagramData; flow?: undefined; flowLabel?: undefined };

export function AiDiagram(props: FlowProps | DiagramProps) {
  if (props.flow) {
    const steps: DiagramNode[] = normalizeFlow(props.flow);
    return (
      <figure className="ai-diagram ai-diagram--flow">
        <figcaption className="ai-diagram-label">{props.flowLabel ?? 'Steps in order'}</figcaption>
        <ol className="ai-diagram-nodes">
          {steps.map((step, index) => (
            <li className="ai-diagram-node" key={index}>
              <NodeText node={step} />
            </li>
          ))}
        </ol>
      </figure>
    );
  }
  const type = props.diagram.type;
  const model = normalizeDiagram(props.diagram);
  const nodes: DiagramNode[] = model.nodes;
  const items = nodes.map((node, index) => (
    <li className="ai-diagram-node" key={index}>
      <NodeText node={node} />
    </li>
  ));
  return (
    <figure className={`ai-diagram ai-diagram--${type}`}>
      <figcaption className="ai-diagram-label">{model.label}</figcaption>
      <p className="ai-diagram-hint">{DIAGRAM_HINTS[type]}</p>
      {type === 'lanes' ? <ul className="ai-diagram-nodes">{items}</ul> : <ol className="ai-diagram-nodes">{items}</ol>}
      {type === 'loop' ? (
        <p className="ai-diagram-return" aria-hidden="true">
          Back to step 1
        </p>
      ) : null}
      {model.caption ? <p className="ai-diagram-caption">{model.caption}</p> : null}
    </figure>
  );
}
