// An estimate for reading, not time required to install or run the examples.
export function readingMinutes(blog) {
  const sections = blog.sections || [];
  const prose = [blog.excerpt || '', ...(blog.takeaways || []), ...sections.flatMap((section) => [section.summary || '', ...(section.paragraphs || []), ...(section.bullets || []), section.markdown || '', section.codeNote || ''])].join(' ');
  const words = prose.trim().split(/\s+/).filter(Boolean).length;
  const codeLines = sections.reduce((sum, section) => sum + (section.code?.trim().split(/\r?\n/).length || 0), 0);
  return Math.max(1, Math.ceil(words / 200 + codeLines / 20));
}

export function codePresentation(code, preview) {
  const lines = code.split(/\r?\n/);
  const collapsible = Boolean(preview) || lines.length > 12;
  return { full: code, preview: collapsible ? (preview || lines.slice(0, 8).join('\n')) : code, collapsible };
}
