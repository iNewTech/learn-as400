import type { ReactNode } from 'react';
import { codePresentation } from '@/lib/blog-reading.mjs';

// Reading blocks shared by the blog reader and other long-form pages.

export type BlogLink = { label: string; url: string };
export type BlogSection = {
  id: string;
  summary: string;
  codePreview?: string;
  codeLabel?: string;
  codeNote?: string;
  callout?: { label: string; text: string };
  heading: string;
  paragraphs: string[];
  markdown?: string;
  bullets?: string[];
  code?: string;
  flow?: string[];
  links?: BlogLink[];
  hinglish?: string;
};
export type Blog = {
  id: string;
  title: string;
  topic: string;
  publishedAt: string;
  author: string;
  excerpt: string;
  repository?: string;
  takeaways: string[];
  sections: BlogSection[];
};

export function MarkdownInline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, index) => {
        const code = /^`([^`]+)`$/.exec(part);
        if (code) return <code key={index}>{code[1]}</code>;
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
        if (link)
          return (
            <a key={index} href={link[2]} target="_blank" rel="noreferrer">
              {link[1]}
            </a>
          );
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}

export function MarkdownBlock({ source }: { source: string }) {
  const lines = source.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let code: string[] = [];
  let inCode = false;
  const flushList = () => {
    if (!list.length) return;
    blocks.push(
      <ul key={`list-${blocks.length}`}>
        {list.map((item) => (
          <li key={item}>
            <MarkdownInline text={item} />
          </li>
        ))}
      </ul>,
    );
    list = [];
  };
  lines.forEach((line, index) => {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        blocks.push(
          <pre className="blog-code" key={`code-${index}`}>
            <code>{code.join('\n')}</code>
          </pre>,
        );
        code = [];
      }
      inCode = !inCode;
      return;
    }
    if (inCode) {
      code.push(line);
      return;
    }
    const item = /^\s*[-*]\s+(.+)$/.exec(line);
    if (item) {
      list.push(item[1]);
      return;
    }
    flushList();
    if (!line.trim()) return;
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const Tag = heading[1].length === 1 ? 'h3' : 'h4';
      blocks.push(
        <Tag key={`heading-${index}`}>
          <MarkdownInline text={heading[2]} />
        </Tag>,
      );
    } else {
      blocks.push(
        <p key={`paragraph-${index}`}>
          <MarkdownInline text={line} />
        </p>,
      );
    }
  });
  flushList();
  return <div className="blog-markdown">{blocks}</div>;
}

export function ScrollableBlogCode({ label, code }: { label: string; code: string }) {
  // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard focus allows horizontal scrolling of long source lines.
  return <pre tabIndex={0} aria-label={label}><code>{code}</code></pre>;
}

export function BlogCode({ code, preview, label = 'Code example', note }: {
  code: string; preview?: string; label?: string; note?: string;
}) {
  const shown = codePresentation(code, preview);
  return <figure className="blog-code-sample">
    <figcaption>{label}{shown.collapsible && <span>Excerpt · expand for the complete example</span>}</figcaption>
    <ScrollableBlogCode label={`${label}${shown.collapsible ? ' excerpt' : ''}`} code={shown.preview} />
    {shown.collapsible && <details className="blog-full-code">
      <summary>Show complete example · {shown.full.split('\n').length} lines</summary>
      <ScrollableBlogCode label={`${label} complete example`} code={shown.full} />
    </details>}
    {note && <p className="blog-code-note"><strong>What to check:</strong> {note}</p>}
  </figure>;
}
