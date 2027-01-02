import { readingMinutes, codePresentation } from '../lib/blog-reading.mjs';
import { revisionHtml, exerciseRevision } from '../lib/revision.mjs';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { lessonQuiz } from '../lib/learning.mjs';
import { AI_TRACK_ID, aiTrackPath, nextUnit, parseAiUnit, passMark, previousUnit, publishedUnits, unitTerms } from '../lib/ai-track.mjs';
import { diagramHtml, flowHtml } from '../lib/ai-diagram.mjs';
import { BADGE_ISSUER, BADGE_NOTE, BADGE_SUBHEADING, badgeEmblemSvg, badgeSpec, formatBadgeDate } from '../lib/ai-badge.mjs';

const root = new URL('../netlify-dist/', import.meta.url);
const chapters = [
  ...JSON.parse(readFileSync(new URL('../content/chapters.json', import.meta.url))),
  JSON.parse(readFileSync(new URL('../content/common-issues.json', import.meta.url))),
  JSON.parse(readFileSync(new URL('../content/coding-exercises.json', import.meta.url))),
];
const bites = JSON.parse(readFileSync(new URL('../content/revision-bites.json', import.meta.url)));
const lessons = JSON.parse(
  readFileSync(new URL('../content/lessons.json', import.meta.url)),
);
const reference = JSON.parse(
  readFileSync(new URL('../content/sql-file-reference.json', import.meta.url)),
);
const blogs = JSON.parse(readFileSync(new URL('../content/blogs.json', import.meta.url)));
if (new Set(blogs.map((blog) => blog.id)).size !== blogs.length ||
    blogs.some((blog) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(blog.id) || !blog.sections?.length)) {
  throw new Error('Each blog needs a unique URL slug and at least one section.');
}
const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
const origin = 'https://learn-as400.netlify.app';
const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
const inline = (value) => esc(value).replace(/`([^`]+)`/g, '<code>$1</code>');
const jsonLd = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const pageHead = (title, description, path, resource) => {
  const url = `${origin}${path}`;
  const breadcrumbs = [
    { '@type': 'ListItem', position: 1, name: 'learn-ibmi', item: `${origin}/` },
    ...(path === '/topics/' ? [] : [{ '@type': 'ListItem', position: 2, name: 'IBM i topic library', item: `${origin}/topics/` }]),
    { '@type': 'ListItem', position: path === '/topics/' ? 2 : 3, name: title, item: url },
  ];
  const schema = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: breadcrumbs }];
  if (resource) schema.push({ '@context': 'https://schema.org', ...resource, name: title, description, url });
  return `<title>${esc(title)} | learn-ibmi</title><meta name="description" content="${esc(description)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${url}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}"><meta property="og:type" content="${resource?.['@type'] === 'BlogPosting' ? 'article' : 'website'}"><script type="application/ld+json">${jsonLd(schema)}</script>`;
};
const safeLink = (label, url) =>
  /^(https?:\/\/|\/(?!\/))/.test(url)
    ? `<a href="${esc(url)}" rel="noopener noreferrer">${esc(label)}</a>`
    : esc(label);
const blogInline = (value) =>
  String(value).split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/g).map((part) => {
    const code = /^`([^`]+)`$/.exec(part);
    if (code) return `<code>${esc(code[1])}</code>`;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    return link ? safeLink(link[1], link[2]) : esc(part);
  }).join('');
const blogMarkdown = (source) => {
  let html = '';
  let list = [];
  let code = [];
  let inCode = false;
  const flushList = () => {
    if (list.length) html += `<ul>${list.map((item) => `<li>${blogInline(item)}</li>`).join('')}</ul>`;
    list = [];
  };
  for (const line of source.split(/\r?\n/)) {
    if (line.trim().startsWith('```')) {
      flushList();
      if (inCode) {
        html += `<pre>${esc(code.join('\n'))}</pre>`;
        code = [];
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    const item = /^\s*[-*]\s+(.+)$/.exec(line);
    if (item) {
      list.push(item[1]);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    html += heading
      ? `<h${Math.min(heading[1].length + 2, 5)}>${blogInline(heading[2])}</h${Math.min(heading[1].length + 2, 5)}>`
      : `<p>${blogInline(line)}</p>`;
  }
  flushList();
  if (code.length) html += `<pre>${esc(code.join('\n'))}</pre>`;
  return html;
};
const slug = (item) => item.id;
const style = `.quick-revision{border-left:4px solid #3779bb;overflow-wrap:anywhere}.revision-body{min-width:0}.quick-revision pre code{background:transparent;color:inherit;padding:0}body{margin:0;background:#f7f9fc;color:#172439;font:16px/1.65 Arial,Helvetica,sans-serif}main{max-width:940px;margin:0 auto;padding:42px 24px 70px}header{border-bottom:1px solid #dce3ed;padding-bottom:24px;margin-bottom:28px}nav{line-height:1.9}a{color:#245eaf}h1{font-size:clamp(2rem,5vw,3.4rem);line-height:1.1;margin:12px 0}h2{margin-top:34px;color:#193b68}h3{font-size:1.05rem;margin:26px 0 8px;color:#24466e}small,.meta{color:#687990}.pill{display:inline-block;background:#eaf0fc;color:#345f9e;border-radius:4px;padding:2px 8px;font-size:.78rem}details{background:white;border:1px solid #dce3ed;border-radius:7px;margin:12px 0;padding:14px 18px}summary{cursor:pointer;font-weight:700}.answer{padding:8px 0}.answer p,.learning-section p{margin:10px 0}.exercise-brief,.exercise-tests{background:#f3f7fc;border:1px solid #dce3ed;border-radius:6px;padding:12px 16px;margin:14px 0}.exercise-brief ul,.exercise-tests ol{padding-left:22px}.exercise-brief li,.exercise-tests li{margin:6px 0}.outcomes,.learning-section{background:white;border:1px solid #dce3ed;border-radius:7px;padding:16px 20px;margin:15px 0}.outcomes{background:#edf3fb}.learning-section ul,.outcomes ul{padding-left:22px}.learning-section li,.outcomes li{margin:7px 0}code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;background:#e8eff8;padding:1px 4px;border-radius:3px}pre{overflow:auto;background:#142238;color:#e6effb;padding:14px;border-radius:5px;white-space:pre;overflow-wrap:normal}.code-pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}.code-pair h4{margin:10px 0 4px;color:#34577e;font-size:.8rem;text-transform:uppercase;letter-spacing:.04em}.flow{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style:none;counter-reset:flow}.flow li{counter-increment:flow;background:#f1f5fa;border:1px solid #dce3ed;border-radius:5px;padding:9px 12px;font-size:.9rem}.flow li:before{content:counter(flow)'. ';font-weight:700;color:#2b6bc4}.exercise-references{border-top:1px solid #dce3ed;margin-top:18px;padding-top:12px}.exercise-references a{display:block;margin-top:5px}footer{border-top:1px solid #dce3ed;margin-top:44px;padding-top:20px;color:#687990;font-size:.9rem}@media(max-width:680px){.code-pair{grid-template-columns:1fr}.flow{display:block}.flow li{margin:7px 0}}`;
const readerStyle = `.code-pair>div{min-width:0}main{overflow-wrap:anywhere}.table-scroll{overflow-x:auto}section[id]{scroll-margin-top:20px}.topic-list{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))}.topic-card{display:block;background:#fff;border:1px solid #dce3ed;padding:16px;border-radius:7px;text-decoration:none}.topic-card p{margin:8px 0 0;color:#53667e}`;
const blogReadingStyle = readFileSync(new URL('../app/blog-reading.css', import.meta.url), 'utf8');
const blogStyle = `${style}${readerStyle}.blog-list{display:grid;gap:14px}.blog-list article{background:#fff;border:1px solid #dce3ed;border-radius:7px;padding:16px 20px}.blog-list h3{margin:4px 0}.blog-flow{margin:16px 0}.blog-flow li{margin:8px 0}.article-meta{color:#687990}.blog-links{margin-top:18px}.blog-links li{margin:6px 0}`;
const renderCode = (code) => {
  if (!code) return '';
  if (code.fixed && code.free) {
    return `<div class="code-pair"><div><h4>Fixed format</h4><pre>${esc(code.fixed)}</pre></div><div><h4>Fully free</h4><pre>${esc(code.free)}</pre></div></div>`;
  }
  return `<pre>${esc(code.free || code.fixed || '')}</pre>`;
};
const renderSection = (section, index) =>
  `<section class="learning-section" id="section-${index + 1}"><h3>${esc(section.heading)}</h3>${section.paragraphs.map((paragraph) => `<p>${inline(paragraph)}</p>`).join('')}${section.bullets ? `<ul>${section.bullets.map((bullet) => `<li>${inline(bullet)}</li>`).join('')}</ul>` : ''}${section.command ? `<h4>${esc(section.command.label)}</h4><pre>${esc(section.command.code)}</pre>` : ''}${section.code ? `<h4>${esc(section.code.label)}</h4>${renderCode(section.code)}` : ''}${section.flow ? `<ol class="flow">${section.flow.map((step) => `<li>${inline(step)}</li>`).join('')}</ol>` : ''}</section>`;
const relatedChapters = (lesson) =>
  lesson.chapterIds.map((id) => chapterById.get(id)).filter(Boolean);
const lessonForChapter = (chapterId) =>
  lessons.find((lesson) => lesson.chapterIds.includes(chapterId));
const referencesForLesson = (lesson) =>
  Array.from(
    new Map([...(lesson.sources || []), ...relatedChapters(lesson).flatMap((chapter) => chapter.sources)].map((source) => [source.url, source])).values(),
  );
const checkpointForLesson = (lesson) =>
  lessonQuiz(lesson, chapters);
const renderQuiz = (quiz) =>
  `<ol>${quiz.map((question, index) => `<li><strong>${index + 1}. ${inline(question.question)}</strong><ol type="A">${question.options.map((option) => `<li>${inline(option)}</li>`).join('')}</ol></li>`).join('')}</ol><details><summary>Show answer key and explanations</summary>${quiz.map((question, index) => `<p>${index + 1}. <strong>${'ABCD'[question.correct]} — ${inline(question.options[question.correct])}</strong> ${inline(question.explanation)}</p>`).join('')}</details>`;
const renderDiagnostics = (question) =>
  `${question.diagnosticSteps ? `<h4>Diagnose and resolve</h4><ol>${question.diagnosticSteps.map((step) => `<li><strong>${esc(step.title)}</strong><p>${inline(step.detail)}</p>${step.command ? `<pre>${esc(step.command)}</pre>` : ''}</li>`).join('')}</ol>` : ''}${question.verification ? `<section class="exercise-tests"><strong>Verify the result</strong><p>${inline(question.verification)}</p></section>` : ''}`;

const page = (chapter, index) => {
  const isIssuePlaybook = chapter.id === 'common-issues';
  const previous = chapters[index - 1];
  const next = chapters[index + 1];
  const lesson = lessonForChapter(chapter.id);
  const codingTopics = chapter.questions
    .map((question) => isIssuePlaybook ? question.category : question.topic)
    .filter(Boolean);
  const topicLine = codingTopics.length
    ? `<p class="meta">${isIssuePlaybook ? 'Issue areas' : 'Coding coverage'}: ${Array.from(new Set(codingTopics)).map((topic) => esc(topic)).join(' · ')}</p>`
    : '';
  const questions = chapter.questions
    .map(
      (question, questionIndex) =>
        `<details><summary>${questionIndex + 1}. ${inline(question.question)} <small>(${esc(question.level)}${question.topic ? ` · ${esc(question.topic)}` : ''})</small></summary><div class="answer">${question.requirements ? `<section class="exercise-brief"><strong>Task and setup</strong><ul>${question.requirements.map((item) => `<li>${inline(item)}</li>`).join('')}</ul></section>` : ''}${question.hints ? `<details><summary>Need a hint?</summary><ul>${question.hints.map((hint) => `<li>${inline(hint)}</li>`).join('')}</ul></details>` : ''}${chapter.id === 'coding-exercises' ? revisionHtml(exerciseRevision(question)) : ''}${question.testCases ? `<section class="exercise-tests"><strong>Test cases to work through</strong><ol>${question.testCases.map((item) => `<li>${inline(item)}</li>`).join('')}</ol></section>` : ''}${question.answer.map((answer) => `<p>${inline(answer)}</p>`).join('')}${renderDiagnostics(question)}${question.example ? `<h4>${esc(question.exampleLabel || 'Example')}</h4><pre>${esc(question.example)}</pre>` : ''}${question.fixedFormat ? `<h4>${esc(question.fixedLabel || 'Fixed-format RPG')}</h4><pre>${esc(question.fixedFormat)}</pre>` : ''}${question.freeFormat ? `<h4>${esc(question.freeLabel || 'Fully free RPG')}</h4><pre>${esc(question.freeFormat)}</pre>` : ''}${question.trap ? `<p><strong>${isIssuePlaybook ? 'Common pitfall' : 'Interview pitfall'}:</strong> ${inline(question.trap)}</p>` : ''}${question.sources ? `<div class="exercise-references"><strong>IBM documentation for this ${isIssuePlaybook ? 'issue' : 'exercise'}</strong>${question.sources.map((source) => `<a href="${esc(source.url)}" rel="noopener noreferrer">${esc(source.title)} ↗</a>`).join('')}</div>` : ''}</div></details>`,
    )
    .join('');
  const quiz = renderQuiz(chapter.quiz);
  const learningLink = lesson
    ? `<p><strong>Learn this topic first:</strong> <a href="/learn/${slug(lesson)}/">${esc(lesson.title)} →</a></p>`
    : '';
  const siblings = lesson
    ? relatedChapters(lesson).filter((related) => related.id !== chapter.id)
    : [];
  const relatedTopics = siblings.length
    ? `<h2>Related IBM i topics</h2><ul>${siblings.map((related) => `<li><a href="/${slug(related)}/">${esc(related.title)}</a></li>`).join('')}</ul>`
    : '';
  const relatedBlogLinks = ['rpg-foundations', 'rpg-procedures', 'apis-integration'].includes(chapter.id)
    ? `<h2>AI on IBM i field notes</h2><ul>${blogs.map((blog) => `<li><a href="${blogPath(blog)}">${esc(blog.title)}</a></li>`).join('')}</ul>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${pageHead(`${chapter.title} — IBM i study guide`, chapter.summary, `/${slug(chapter)}/`)}<style>${style}${readerStyle}</style></head><body><main><header><nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a> · <a href="/#${slug(chapter)}">Interactive study guide</a>${lesson ? ` · <a href="/learn/${slug(lesson)}/">Learning path</a>` : ''}</nav><p class="meta">${esc(chapter.group)} · ${esc(chapter.level)}</p><h1>${esc(chapter.title)}</h1><p>${inline(chapter.summary)}</p>${learningLink}</header><p class="meta">${chapter.questions.length} ${isIssuePlaybook ? 'issue guides' : 'explained questions'} · ${chapter.quiz.length} practice MCQs</p>${topicLine}<h2>${isIssuePlaybook ? 'Issue guides' : 'Questions and answers'}</h2>${questions}${relatedTopics}${relatedBlogLinks}${revisionHtml(bites[chapter.id])}<h2>Practice checkpoint</h2>${quiz}<h2>IBM documentation and further reading</h2><ul>${chapter.sources.map((source) => `<li><a href="${esc(source.url)}" rel="noopener noreferrer">${esc(source.title)}</a></li>`).join('')}</ul><nav>${previous ? `<a href="/${slug(previous)}/">← ${esc(previous.title)}</a>` : ''}${previous && next ? ' · ' : ''}${next ? `<a href="/${slug(next)}/">${esc(next.title)} →</a>` : ''}</nav><footer>Independent study guide · Not affiliated with IBM. Verify technical details against current official IBM documentation and your target IBM i release before implementation. Contact <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer></main></body></html>`;
};

const lessonPage = (lesson, index) => {
  const related = relatedChapters(lesson);
  const references = referencesForLesson(lesson);
  const quiz = checkpointForLesson(lesson);
  const previous = lessons[index - 1];
  const next = lessons[index + 1];
  const relatedBlogLinks = ['rpg-development', 'production-engineering'].includes(lesson.id)
    ? `<h2>AI on IBM i field notes</h2><ul>${blogs.map((blog) => `<li><a href="${blogPath(blog)}">${esc(blog.title)}</a></li>`).join('')}</ul>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${pageHead(lesson.seoTitle || lesson.title, lesson.summary || `Learn ${lesson.title} with examples, IBM documentation and practice questions.`, `/learn/${slug(lesson)}/`, { '@type': 'LearningResource', learningResourceType: 'Tutorial', educationalLevel: lesson.level, inLanguage: 'en', ...(lesson.updatedAt ? { dateModified: lesson.updatedAt } : {}) })}<style>${style}${readerStyle}</style></head><body><main><header><nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a> · <a href="/learn/${slug(lesson)}/">Learning path</a> · <a href="/#${related[0]?.id || ''}">Interactive questions</a></nav><p class="meta">LESSON ${index + 1} · ${esc(lesson.level)}</p><h1>${esc(lesson.title)}</h1><p>${esc(lesson.summary || 'Plain-English notes, code examples, IBM i commands, and a checkpoint before the deeper question bank.')}</p>${lesson.updatedAt ? `<p class="meta">Updated ${esc(lesson.updatedAt)} · Independent learning guide · IBM documentation below</p>` : ''}<p><a href="/#learn/${lesson.id}">Practise this lesson with saved progress →</a></p></header><section class="outcomes"><strong>After this lesson</strong><ul>${lesson.outcomes.map((outcome) => `<li>${inline(outcome)}</li>`).join('')}</ul></section><details class="outcomes"><summary>In this guide · ${lesson.sections.length} sections</summary><ol>${lesson.sections.map((section, index) => `<li><a href="#section-${index + 1}">${esc(section.heading)}</a></li>`).join('')}</ol></details><h2>Learning notes</h2>${lesson.sections.map(renderSection).join('')}<h2>Open the detailed question chapters</h2><ul>${related.map((chapter) => `<li><a href="/${slug(chapter)}/">${esc(chapter.title)}</a> · ${chapter.questions.length} questions</li>`).join('')}</ul>${relatedBlogLinks}${revisionHtml(bites[`learn/${lesson.id}`])}<h2>Practice checkpoint</h2><p>Answer all five, then review the explanations. The interactive site stores your completed learning checkpoints in this browser.</p>${renderQuiz(quiz)}<h2>IBM documentation for this path</h2><ul>${references.map((source) => `<li><a href="${esc(source.url)}" rel="noopener noreferrer">${esc(source.title)}</a></li>`).join('')}</ul><nav>${previous ? `<a href="/learn/${slug(previous)}/">← ${esc(previous.title)}</a>` : ''}${previous && next ? ' · ' : ''}${next ? `<a href="/learn/${slug(next)}/">${esc(next.title)} →</a>` : ''}</nav><footer>Independent study guide · Not affiliated with IBM. Verify technical details against current official IBM documentation and your target IBM i release before implementation. Contact <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer></main></body></html>`;
};

const workedNotes = (item) => `${(item.explanation || []).map((paragraph) => `<p>${inline(paragraph)}</p>`).join('')}`;
const workedOutcome = (item) => `${item.expected ? `<p><strong>Expected result:</strong> ${inline(item.expected)}</p>` : ''}${item.trap ? `<p><strong>Watch out:</strong> ${inline(item.trap)}</p>` : ''}`;
const referencePage = (section) => {
  const title = section === 'sql' ? 'Db2 for i SQL course' : section === 'rpgle' ? 'SQL in RPGLE programs' : section === 'files' ? 'IBM i RPG file operation codes' : section === 'compare' ? 'RPG and SQL operation comparison' : section === 'codes' ? 'IBM i SQLCODE and SQLSTATE reference' : 'IBM i SQL and file operation error handling';
  const heading = section === 'sql' ? 'Db2 for i: beginner to advanced' : section === 'rpgle' ? 'Using SQL inside RPGLE programs' : section === 'files' ? 'RPG file operation codebook' : section === 'compare' ? 'RPG I/O and SQL side by side' : section === 'codes' ? 'Common SQLCODEs and SQLSTATEs' : 'Common SQL and file-operation errors';
  let body = '';
  if (section === 'sql') body = reference.sqlModules.map((m, i) => `<details><summary>${i + 1}. ${esc(m.title)} <small>(${esc(m.level)})</small></summary><div class="answer"><p>${inline(m.summary)}</p>${workedNotes(m)}<ul>${m.points.map((p) => `<li>${inline(p)}</li>`).join('')}</ul><p class="meta">${esc(m.codeLabel || "Worked example")}</p><pre>${esc(m.code)}</pre>${workedOutcome(m)}${m.sources.map((s) => `<a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.title)} ↗</a>`).join('<br>')}</div></details>`).join('');
  if (section === 'rpgle') body = `<nav class="reference-toc"><strong>On this page</strong>${reference.rpgleGuide.map((m, i) => `<a href="#rpgle-${i + 1}">${String(i + 1).padStart(2, '0')} · ${esc(m.title)}</a>`).join('')}</nav>${reference.rpgleGuide.map((m, i) => `<details id="rpgle-${i + 1}"><summary>${i + 1}. ${esc(m.title)}</summary><div class="answer"><p>${inline(m.summary)}</p>${workedNotes(m)}<ul>${m.points.map((p) => `<li>${inline(p)}</li>`).join('')}</ul><p class="meta">${esc(m.codeLabel || "Worked example")}</p><pre>${esc(m.code)}</pre>${workedOutcome(m)}${(m.sources || []).map((source) => `<p><a href="${esc(source.url)}">${esc(source.title)}</a></p>`).join('')}</div></details>`).join('')}`;
  if (section === 'files') body = `<div class="table-scroll"><table class="opcode-table"><thead><tr><th>Opcode</th><th>Definition</th><th>RPG example</th><th>SQL idea</th></tr></thead><tbody>${reference.fileOps.map((o) => `<tr><th><code>${esc(o.opcode)}</code></th><td>${inline(o.meaning)}</td><td><pre>${esc(o.example)}</pre></td><td><pre>${esc(o.sql)}</pre></td></tr>`).join('')}</tbody></table></div>`;
  if (section === 'compare') body = reference.comparisons.map((c) => `<details><summary>${inline(c.when)}</summary><div class="answer"><h3>RPG operation</h3><pre>${esc(c.rpg)}</pre><h3>SQL pattern</h3><pre>${esc(c.sql)}</pre><p>${inline(c.note)}</p></div></details>`).join('');
  if (section === 'errors') body = reference.errors.map((e) => `<details><summary><code>${esc(e.name)}</code> — ${inline(e.meaning)}</summary><div class="answer"><p><strong>What to do next:</strong> ${inline(e.action)}</p>${e.example ? `<pre>${esc(e.example)}</pre>` : ""}</div></details>`).join('');
  if (section === 'codes') body = `<div class="outcomes"><p><strong>How to read the result:</strong> SQLCODE 0 is success; +100 / SQLSTATE 02000 is the expected no-data boundary; negative SQLCODEs are failures. SQLSTATE is a five-character condition code and may be the better application contract.</p><ul><li>Check the result immediately after each SQL statement.</li><li>For a failure, preserve SQLCODE, SQLSTATE, message text, and row-count diagnostics before recovery.</li><li>Use IBM's message listing and DSPMSGD for release-specific cause and recovery text.</li></ul></div>${reference.sqlCodes.map((item) => `<details><summary><code>${esc(item.code)}</code> · SQLSTATE ${esc(item.state)} — ${esc(item.meaning)} <small>(${esc(item.outcome)})</small></summary><div class="answer"><p><strong>Typical trigger:</strong> ${inline(item.when)}</p><p><strong>Response:</strong> ${inline(item.action)}</p>${item.example ? `<pre>${esc(item.example)}</pre>` : ''}</div></details>`).join('')}`;
  if (section === 'files' || section === 'errors') body += `<h2>Worked ${section === 'files' ? 'file-operation' : 'diagnostic'} scenarios</h2>${((section === 'files' ? reference.fileWorkflows : reference.errorGuides) || []).map((m, i) => `<details><summary>${i + 1}. ${esc(m.title)}</summary><div class="answer"><p>${inline(m.summary)}</p>${workedNotes(m)}<p class="meta">${esc(m.codeLabel)}</p><pre>${esc(m.code)}</pre>${workedOutcome(m)}<ul>${(m.sources || []).map((source) => `<li><a href="${esc(source.url)}">${esc(source.title)}</a></li>`).join('')}</ul></div></details>`).join('')}`;
  const quiz = reference.quizzes?.[section];
  const documentation = section === 'codes' || section === 'errors' ? reference.sqlCodeSources : reference.sources;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${pageHead(title, `${heading}: worked IBM i examples, RPG file operation comparisons, common errors and official documentation.`, `/guides/sql-file-ops/${section}/`)}<style>${style}${readerStyle}.opcode-table{width:100%;border-collapse:collapse;background:#fff}.opcode-table th,.opcode-table td{border:1px solid #dce3ed;padding:12px;text-align:left;vertical-align:top}.opcode-table pre{margin:0}</style></head><body><main><header><nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a> · <a href="${origin}/#sql-file-ops/${section}">Open in the interactive study app</a></nav><p class="meta">SQL + FILE OPERATIONS</p><h1>${esc(heading)}</h1><p>Plain-English IBM i learning notes with examples, comparisons, and official references.</p></header>${body}${revisionHtml(bites[`sql-file-ops/${section}`])}${quiz ? `<h2>Practice checkpoint</h2><p><a href="/#sql-file-ops/${section}">Answer these questions in the interactive study app</a> to save your score.</p>${renderQuiz(quiz)}` : ""}<h2>IBM documentation</h2><ul>${documentation.map((s) => `<li><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul><footer>Independent study guide · Verify syntax and release behavior against current IBM documentation and a development partition before implementation. Contact <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer></main></body></html>`;
};

const blogPath = (blog) => `/blogs/${blog.id}/`;
const blogCode = (section) => {
  const shown = codePresentation(section.code, section.codePreview);
  const label = section.codeLabel || 'Code example';
  return `<figure class="blog-code-sample"><figcaption>${esc(label)}${shown.collapsible ? '<span>Excerpt · expand for the complete example</span>' : ''}</figcaption><pre tabindex="0" aria-label="${esc(label)}${shown.collapsible ? ' excerpt' : ''}"><code>${esc(shown.preview)}</code></pre>${shown.collapsible ? `<details class="blog-full-code"><summary>Show complete example · ${shown.full.split('\n').length} lines</summary><pre tabindex="0" aria-label="${esc(label)} complete example"><code>${esc(shown.full)}</code></pre></details>` : ''}${section.codeNote ? `<p class="blog-code-note"><strong>What to check:</strong> ${esc(section.codeNote)}</p>` : ''}</figure>`;
};
const blogSection = (section, index) =>
  `<section class="blog-section"><span class="blog-section-number">${String(index + 1).padStart(2, '0')}</span><h2 id="${esc(section.id)}" tabindex="-1">${esc(section.heading)}</h2><p class="blog-section-summary">${esc(section.summary)}</p>${section.paragraphs.map((paragraph) => `<p>${blogInline(paragraph)}</p>`).join('')}${section.markdown ? blogMarkdown(section.markdown) : ''}${section.bullets?.length ? `<ul>${section.bullets.map((item) => `<li>${blogInline(item)}</li>`).join('')}</ul>` : ''}${section.flow?.length ? `<ol class="blog-reading-flow" aria-label="How it works">${section.flow.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>` : ''}${section.callout ? `<aside class="blog-callout"><strong>${esc(section.callout.label)}</strong><p>${esc(section.callout.text)}</p></aside>` : ''}${section.code ? blogCode(section) : ''}${section.hinglish ? `<details class="blog-hinglish"><summary>Read this in Hinglish</summary><p>${blogInline(section.hinglish)}</p></details>` : ''}${section.links?.length ? `<div class="blog-links" aria-label="Section references">${section.links.map((link) => safeLink(link.label + ' ↗', link.url)).join('')}</div>` : ''}</section>`;
const blogIndexPage = () => {
  const groups = [...new Set(blogs.map((blog) => blog.topic))];
  const items = groups.map((topic) => `<section><h2>${esc(topic)}</h2><div class="blog-list">${blogs.filter((blog) => blog.topic === topic).map((blog) => `<article><p class="meta">${esc(blog.publishedAt)} · About ${readingMinutes(blog)} min read</p><h3><a href="${blogPath(blog)}">${esc(blog.title)}</a></h3><p>${esc(blog.excerpt)}</p></article>`).join('')}</div></section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${pageHead('AI on IBM i and RPGLE blogs', 'IBM i development articles on MCP, RPGLE, system monitoring and AI integration, with examples and primary sources.', '/blogs/')}<style>${blogStyle}.quick-revision{margin:24px 0;padding:16px;border:1px solid #c7d7e8;border-left:4px solid #3779bb;border-radius:8px;overflow-wrap:anywhere}.quick-revision summary{cursor:pointer;font-weight:700}.quick-revision pre{overflow:auto;max-width:100%}</style></head><body><main><header><nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a> · <a href="/learn/rpg-development/">RPGLE learning path</a></nav><p class="meta">IBM i FIELD NOTES</p><h1>IBM i development blogs</h1><p>Practical articles organised by topic, with examples and links to the original projects and documentation.</p></header>${items}<footer>Independent learning articles · Verify technical details against current IBM documentation and your target IBM i release. Contact <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer></main></body></html>`;
};
const blogPage = (blog, relatedUnit) => {
  const url = `${origin}${blogPath(blog)}`;
  const schema = { '@type': 'BlogPosting', headline: blog.title, datePublished: blog.publishedAt, author: { '@type': 'Organization', name: blog.author }, mainEntityOfPage: url };
  const next = blogs.find((other) => other.id !== blog.id && other.topic === blog.topic);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${pageHead(blog.title, blog.excerpt, blogPath(blog), schema)}<meta property="article:published_time" content="${esc(blog.publishedAt)}"><style>${blogStyle}${blogReadingStyle}.blog-reader .lab-back{display:inline-block;padding:12px 0}.blog-reader .blog-disclaimer{border-top:1px solid #d8e3ef;padding-top:20px}.blog-reader .blog-next .primary{padding:12px 18px;background:#245eaf;color:white;border-radius:7px;text-decoration:none}.blog-reader .quick-revision{margin:24px 0}.blog-reader pre code{background:transparent;color:inherit;padding:0}</style></head><body><main><article class="blog-reader"><nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a> · <a href="/blogs/">All blogs</a></nav><header class="blog-article-head"><span class="meta">${esc(blog.topic)}</span><h1 id="blog-title" tabindex="-1">${esc(blog.title)}</h1><p>${esc(blog.excerpt)}</p><div class="blog-reading-meta"><span>${esc(blog.author)}</span><time datetime="${esc(blog.publishedAt)}">${esc(blog.publishedAt)}</time><span>About ${readingMinutes(blog)} min read</span></div></header><section class="blog-overview" aria-labelledby="blog-overview-title"><h2 id="blog-overview-title">In 30 seconds</h2><ul>${blog.takeaways.map((point) => `<li>${esc(point)}</li>`).join('')}</ul></section><details class="blog-contents"><summary>Jump to a section <span>${blog.sections.length} short sections</span></summary><nav aria-label="Article sections"><ol>${blog.sections.map((section) => `<li><a href="#${section.id}">${esc(section.heading)}</a></li>`).join('')}</ol></nav></details>${blog.sections.map(blogSection).join('')}${revisionHtml(bites[`blogs/${blog.id}`])}<section class="blog-next" aria-label="Continue exploring">${blog.repository ? `<a class="primary" href="${esc(blog.repository)}" rel="noopener noreferrer">Explore the project on GitHub ↗</a>` : ''}${next ? `<a class="blog-next-article" href="${blogPath(next)}"><span>Read next</span><strong>${esc(next.title)} →</strong></a>` : ''}${relatedUnit ? `<a class="blog-next-article" href="${aiTrackPath(relatedUnit.id)}"><span>Related unit</span><strong>Unit ${relatedUnit.order}: ${esc(relatedUnit.title)} →</strong></a>` : ''}</section><footer class="blog-disclaimer">Independent learning article · Verify commands, release behaviour, security settings, and product support against current IBM documentation and your own IBM i environment before taking action. The author and this site are not responsible for changes, outages or results from applying the examples. Contact <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer></article></main></body></html>`;
};

const referenceTitles = { sql: 'Db2 for i SQL tutorial', rpgle: 'Embedded SQL in RPGLE', files: 'RPG file opcodes: CHAIN, READ, SETLL and READE', compare: 'RPG file operations versus SQL', errors: 'SQL and file error handling', codes: 'SQLCODE and SQLSTATE reference' };
const aiTopicGroup = (track, units) =>
  units.length
    ? `<h2>${esc(track.subtitle)}</h2><p><a href="${aiTrackPath()}">${esc(track.title)}</a>: ${units.length} short units with RPG, CL and SQL examples, a quiz per unit and badges you can claim. Unit 1 is open to everyone; each later unit opens when you pass the quiz before it.</p><ul>${units.map((unit) => `<li><a href="${aiTrackPath(unit.id)}">Unit ${unit.order}: ${esc(unit.title)}</a> — ${esc(unit.metaDescription)}</li>`).join('')}</ul>`
    : '';
const topicIndexPage = (ai) => {
  const questionChapters = chapters.filter((chapter) => !['common-issues', 'coding-exercises'].includes(chapter.id));
  const groups = [...new Set(questionChapters.map((chapter) => chapter.group))];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${pageHead('AS400 and IBM i tutorials: RPGLE, Db2 SQL and CL', 'Browse IBM i and AS400 tutorials, RPGLE examples, Db2 SQL, CL commands, troubleshooting guides, coding exercises and AI articles by topic.', '/topics/', { '@type': 'CollectionPage' })}<style>${style}${readerStyle}</style></head><body><main><header><nav><a href="/">learn-ibmi</a> · <a href="/#questions">Interactive question bank</a></nav><p class="meta">IBM i LEARNING LIBRARY</p><h1>AS400 and IBM i tutorials</h1><p>Find a practical guide for the task in front of you: learn RPGLE, read and update files, query Db2 for i, manage batch jobs, or diagnose an error. Each path connects explanations and examples to official IBM documentation and related practice questions.</p><p>New to the platform? Start with <a href="/learn/platform-foundations/">IBM i foundations</a>. These tutorials cover concepts often searched as AS400, AS/400 or iSeries development, with release-specific details identified in the IBM references.</p></header><h2>Learn step by step</h2><div class="topic-list">${lessons.map((lesson) => `<a class="topic-card" href="/learn/${lesson.id}/"><strong>${esc(lesson.seoTitle || lesson.title)}</strong><p>${esc(lesson.summary || lesson.outcomes[0])}</p><small>${esc(lesson.level)} · ${lesson.sections.length} sections</small></a>`).join('')}</div>${aiTopicGroup(ai.manifest.track, ai.units.map((entry) => entry.meta))}<h2>SQL and RPG file operation reference</h2><ul>${Object.entries(referenceTitles).map(([id, title]) => `<li><a href="/guides/sql-file-ops/${id}/">${esc(title)}</a></li>`).join('')}</ul><h2>Interview questions and explanations</h2>${groups.map((group) => `<section><h3>${esc(group)}</h3><ul>${questionChapters.filter((chapter) => chapter.group === group).map((chapter) => `<li><a href="/${chapter.id}/">${esc(chapter.title)}</a> — ${esc(chapter.summary)}</li>`).join('')}</ul></section>`).join('')}<h2>Practise and troubleshoot</h2><ul><li><a href="/coding-exercises/">RPGLE and CLLE coding exercises</a>: tasks, examples and test cases.</li><li><a href="/common-issues/">Common IBM i issues</a>: symptoms, diagnostic steps and verification.</li></ul><h2><a href="/blogs/">AI on IBM i and development articles</a></h2><ul>${blogs.map((blog) => `<li><a href="${blogPath(blog)}">${esc(blog.title)}</a> — ${esc(blog.excerpt)}</li>`).join('')}</ul><footer>Independent learning guide · Verify examples on your IBM i development system using the linked IBM documentation.</footer></main></body></html>`;
};

// Linked from the app and the LinkedIn sign-in app; kept out of the sitemap and search results.
const privacyUpdated = '2026-12-26';
const privacyPage = () => {
  const sections = [
    ['Saved in your browser', [
      'Quiz scores, lab progress, review notes, test notes and code drafts are saved in your browser on this device. They are not sent to learn-ibmi. Clearing this site’s data in your browser removes them.',
      'The site also keeps copies of pages it has already shown you, so they still open when you are offline.',
    ]],
    ['Usage analytics', [
      'learn-ibmi uses Microsoft Clarity to see how pages are used, for example clicks, scrolling and the pages people visit. Clarity uses cookies and session recordings, and Microsoft processes this data under the <a href="https://privacy.microsoft.com/privacystatement" rel="noopener noreferrer">Microsoft Privacy Statement</a>.',
    ]],
    ['Hosting', [
      'Netlify hosts the site and, like any web host, processes technical request data such as your IP address to deliver pages and keep the service secure. See the <a href="https://www.netlify.com/privacy/" rel="noopener noreferrer">Netlify privacy policy</a>.',
    ]],
    ['Optional compile service', [
      'If you connect the code lab to an IBM i compile service, your source code goes from your browser to the address you enter. learn-ibmi does not receive it.',
    ]],
    ['Badges for the AI track', [
      'Badge claiming for the AI for IBM i Developer / Engineer track is being added. This section describes how it works.',
      'Reading units and taking quizzes needs no account. Your quiz answers go to learn-ibmi’s server to be marked, and the server keeps no copy of them.',
      'To remember the units you passed on this device, the site sets two signed cookies. They are needed for the track to work and are not used for advertising.',
      'Claiming a badge needs a LinkedIn sign-in, which runs through Supabase. Supabase stores your account: the name, email address and profile photo link that LinkedIn shares, and your LinkedIn account identifier. The sign-in lasts only for the browser tab.',
      'A badge records your name as LinkedIn gives it when you claim, the unit, your score and the date. Each badge has a public page that shows these details so others can check it. Your email address never appears on a badge.',
      'Deleting your account in the track removes the account and every badge, and their public pages stop working. You can also ask for deletion by email.',
    ]],
    ['What learn-ibmi does not do', [
      'It does not show ads, sell personal data or send marketing email.',
    ]],
  ];
  const body = sections.map(([heading, paragraphs]) => `<section><h2>${esc(heading)}</h2>${paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('')}</section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacy | learn-ibmi</title><meta name="description" content="What learn-ibmi stores, where it is kept, which services process it and how to delete it."><meta name="robots" content="noindex,follow"><link rel="canonical" href="${origin}/privacy/"><style>${style}</style></head><body><main><header><nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a></nav><h1>Privacy</h1><p>learn-ibmi is a free IBM i learning site. This page explains what it stores, where, and how to remove it.</p><p class="meta">Last updated <time datetime="${privacyUpdated}">26 December 2026</time></p></header>${body}<footer>Questions or deletion requests: <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer></main></body></html>`;
};

// AI for IBM i Developer / Engineer: a static hub plus one page per published
// unit. The first unit is always open, so its page carries the whole unit;
// later units open only in the interactive track, so their pages are teasers.
// Quiz questions, options and answers are never rendered here.
const aiManifestFile = new URL('../content/ai-track.json', import.meta.url);
const defaultAiContentDir = fileURLToPath(new URL('../content/ai-track/', import.meta.url));
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const aiDiagramStyle = readFileSync(new URL('../app/ai-track/ai-diagram.css', import.meta.url), 'utf8');
const aiHubPath = aiTrackPath();
const aiBlockedPath = /^\/(?:api|badge|\.netlify)(?:[/?#]|$)/;
const aiPageStyle = `.ai-page .ai-eyebrow{margin:0;font-size:.88rem;letter-spacing:.01em}.ai-page .primary{display:inline-block;padding:12px 18px;background:#245eaf;color:#fff;border-radius:7px;text-decoration:none;font-weight:600}.ai-page .primary:focus-visible,.ai-page a:focus-visible{outline:3px solid #3779bb;outline-offset:3px}.ai-pill{display:inline-block;margin-left:8px;background:#eaf0fc;color:#345f9e;border-radius:999px;padding:2px 10px;font-size:.78rem;font-weight:600}.ai-badge{display:flex;flex-wrap:wrap;align-items:center;gap:12px 18px;margin:20px 0 0;padding:14px 18px;background:#fff;border:1px solid #d8e3ef;border-radius:10px;max-width:600px}.ai-badge svg{flex:none;width:96px;height:auto}.ai-badge figcaption{display:grid;gap:4px;min-width:0;flex:1 1 220px}.ai-badge figcaption span{color:#52677d;font-size:.92rem}.ai-toc{background:#fff;border:1px solid #d8e3ef;border-radius:8px;padding:14px 18px;margin:0 0 12px}.ai-toc ol{margin:8px 0 0;padding-left:22px}.ai-toc li{margin:6px 0}.ai-intro p{max-width:70ch;font-size:17px;line-height:1.75}.ai-cta{margin:28px 0;padding:20px 22px;background:#eef4fb;border:1px solid #c7d7e8;border-radius:10px}.ai-cta h2{margin-top:0}.ai-outline ol,.ai-try ol{padding-left:22px}.ai-outline li{margin:12px 0}.ai-outline li p{margin:4px 0 0;color:#52677d}.ai-refs ul{padding-left:20px}.ai-refs li{margin:10px 0}.ai-refs li span{display:block;color:#52677d;font-size:.94rem}.ai-compare{margin:24px 0;min-width:0}.ai-compare figcaption{color:#193b68;font-weight:600;font-size:15px;margin-bottom:6px}.ai-compare pre{margin:0;font-size:13px;line-height:1.55}.ai-plain{max-width:72ch;margin:14px 0 18px;padding:14px 18px;border:1px solid #f0dca8;border-left:4px solid #ef9f27;border-radius:0 10px 10px 0;background:#fff8e8}.ai-plain-kicker,.ai-case-kicker{margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}.ai-plain-kicker{color:#854f0b}.ai-plain p:last-child{margin:0;color:#4a3a1c}.ai-case{max-width:72ch;margin:24px 0;padding:18px 20px;border:1px solid #c7d7e8;border-radius:12px;background:#f4f8fd;box-shadow:inset 4px 0 #193b68}.ai-case-kicker{color:#193b68}.ai-case>strong{display:block;margin-bottom:6px;color:#193b68}.ai-case p{margin:8px 0}.ai-case-intro{margin:24px 0 8px;padding:22px 24px;border:1px solid #c7d7e8;border-radius:12px;background:#fff;box-shadow:inset 4px 0 #193b68}.ai-case-intro h2{margin:4px 0 10px;font-size:1.35rem}.ai-case-intro p{max-width:70ch;margin:10px 0}.ai-case-facts{display:grid;gap:6px;margin:12px 0 0;padding:0;list-style:none}.ai-case-facts li{margin:0;padding:8px 12px;background:#eef4fb;border-radius:8px;font-size:15px}.ai-terms,.ai-glossary{margin:18px 0;padding:14px 18px;background:#f2faf6;border:1px solid #bfe3d3;border-radius:12px}.ai-terms-kicker{margin:0 0 6px;color:#0f6e56;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}.ai-glossary summary{cursor:pointer;color:#0f6e56;font-weight:700}.ai-terms dl,.ai-glossary dl{margin:0}.ai-terms dl div,.ai-glossary dl div{padding:8px 0;border-top:1px solid #d5ece2}.ai-terms dt,.ai-glossary dt{color:#101e32;font-weight:700}.ai-terms dd,.ai-glossary dd{margin:2px 0 0;font-size:15px;line-height:1.55}.ai-term-example{display:block;margin-top:3px;color:#3f5a52}.ai-unit-list{display:grid;gap:14px;margin:16px 0;padding:0;list-style:none}.ai-unit-card{display:grid;grid-template-columns:auto minmax(0,1fr);gap:16px;align-items:start;background:#fff;border:1px solid #d8e3ef;border-radius:10px;padding:16px}.ai-unit-card svg{width:72px;height:auto}.ai-unit-card h3{margin:2px 0 6px;font-size:1.15rem}.ai-unit-card p{margin:6px 0}.ai-next-part{margin:32px 0 0;padding:16px 20px;border:1px dashed #c5cdd8;border-radius:10px;color:#52677d}.ai-next-part p{margin:6px 0}.ai-pager{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px 20px;border-top:1px solid #d8e3ef;margin-top:28px;padding-top:20px}.ai-pager a{min-height:44px;display:inline-flex;align-items:center}.blog-reader pre code{background:transparent;color:inherit;padding:0}.blog-reader .quick-revision{margin:24px 0}@media(max-width:600px){.ai-unit-card{grid-template-columns:1fr}.ai-badge svg{width:80px}}`;
const aiStyle = `${blogStyle}${blogReadingStyle}${aiDiagramStyle}${aiPageStyle}`;

const shownPath = (file) => (file.startsWith(repoRoot) ? relative(repoRoot, file) : file);

/** The track manifest plus every published unit's checked content, in unit order. */
export function loadAiTrack({ manifest = JSON.parse(readFileSync(aiManifestFile, 'utf8')), contentDir = defaultAiContentDir } = {}) {
  const units = publishedUnits(manifest.units).map((meta) => {
    const file = join(contentDir, `${meta.id}.json`);
    if (!existsSync(file)) {
      throw new Error(`AI track: published unit "${meta.id}" (Unit ${meta.order}) has no content file at ${shownPath(file)}. Add the file, or set the unit's status to "planned" in content/ai-track.json.`);
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`AI track: ${shownPath(file)} is not valid JSON (${error.message}).`, { cause: error });
    }
    return { meta, unit: parseAiUnit(raw, meta) };
  });
  return { manifest, units };
}

// Only https links and site paths become anchors; the API, badge pages and
// Netlify internals never do, whatever the content says.
const aiAnchor = (labelHtml, url) => {
  const href = String(url);
  if (/^https:\/\/[^\s"'<>]+$/.test(href)) return `<a href="${esc(href)}" rel="noopener noreferrer">${labelHtml}</a>`;
  if (/^\/(?!\/)[^\s"'<>]*$/.test(href) && !aiBlockedPath.test(href)) return `<a href="${esc(href)}">${labelHtml}</a>`;
  return labelHtml;
};
// Inline markdown used by the unit files: `code`, **bold** and [text](url).
const aiInline = (value) =>
  String(value)
    .split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g)
    .map((part) => {
      const code = /^`([^`]+)`$/.exec(part);
      if (code) return `<code>${esc(code[1])}</code>`;
      const bold = /^\*\*([^*]+)\*\*$/.exec(part);
      if (bold) return `<strong>${aiInline(bold[1])}</strong>`;
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
      return link ? aiAnchor(esc(link[1]), link[2]) : esc(part);
    })
    .join('');
const aiParagraphs = (value) =>
  String(value)
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${aiInline(part)}</p>`)
    .join('');
const aiList = (items, tag = 'ul') => `<${tag}>${items.map((item) => `<li>${aiInline(item)}</li>`).join('')}</${tag}>`;
const aiUnitLabel = (meta) => `Unit ${meta.order}`;
const aiOgImage = (id) => `${origin}/og/${AI_TRACK_ID}/${id}.png`;
const aiEmblem = (manifest, id, width) => badgeEmblemSvg(badgeSpec(manifest, id), { state: 'earned', width });
const aiBadgeFigure = (manifest, id, noteHtml) => {
  const spec = badgeSpec(manifest, id);
  return `<figure class="ai-badge">${badgeEmblemSvg(spec, { state: 'earned', width: 96 })}<figcaption><strong>${esc(spec.name)}</strong><span>${esc(spec.subheading)}</span><span>${noteHtml}</span></figcaption></figure>`;
};

const aiProvider = { '@type': 'Organization', name: BADGE_ISSUER, url: `${origin}/` };
const aiCourse = (meta) => ({
  '@type': 'Course',
  name: meta.title,
  description: meta.metaDescription,
  url: `${origin}${aiTrackPath(meta.id)}`,
  provider: aiProvider,
  educationalLevel: meta.level,
  timeRequired: `PT${meta.minutes}M`,
  inLanguage: 'en',
  isAccessibleForFree: true,
});
const aiBreadcrumbs = (items) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, item], index) => ({ '@type': 'ListItem', position: index + 1, name, item })),
});
const aiHead = ({ title, description, path, image, imageAlt, schema }) => {
  const url = `${origin}${path}`;
  return `<title>${esc(title)} | learn-ibmi</title><meta name="description" content="${esc(description)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${url}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}"><meta property="og:type" content="website"><meta property="og:site_name" content="learn-ibmi"><meta property="og:image" content="${image}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(imageAlt)}"><meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">${jsonLd(schema)}</script>`;
};
const aiNav = `<nav><a href="/">learn-ibmi</a> · <a href="/topics/">All topics</a> · <a href="${aiHubPath}">AI for IBM i track</a> · <a href="/#${AI_TRACK_ID}">Interactive track</a></nav>`;
const aiFooter = `<footer class="blog-disclaimer">Independent learning guide · Not affiliated with IBM. Badges are learning milestones, not certifications. Verify commands, release behavior and security settings against current IBM documentation and your own IBM i environment before taking action. Contact <a href="mailto:gajedertyagi.tyagi@gmail.com">gajedertyagi.tyagi@gmail.com</a>.</footer>`;
const aiDocument = (head, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<style>${aiStyle}</style></head><body><main><article class="blog-reader ai-page">${aiNav}${body}${aiFooter}</article></main></body></html>`;

const aiHubPage = (manifest, units) => {
  const { track } = manifest;
  const { capstone, nextPart } = track;
  const hubUrl = `${origin}${aiHubPath}`;
  const schema = [
    aiBreadcrumbs([['learn-ibmi', `${origin}/`], [track.subtitle, hubUrl]]),
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name: track.title, description: track.metaDescription, url: hubUrl, inLanguage: 'en', isPartOf: { '@type': 'WebSite', name: 'learn-ibmi', url: `${origin}/` }, hasPart: units.map(aiCourse) },
  ];
  const cards = units
    .map((meta) => {
      const gate = previousUnit(manifest.units, meta.id);
      return `<li class="ai-unit-card">${aiEmblem(manifest, meta.id, 72)}<div><p class="meta">${aiUnitLabel(meta)} · ${esc(meta.level)} · ${meta.minutes} min · ${meta.questionCount} questions</p><h3><a href="${aiTrackPath(meta.id)}">${esc(meta.title)}</a></h3><p>${aiInline(meta.summary)}</p><p class="meta">Badge: <strong>${esc(meta.badge.name)}</strong> · ${gate ? `Opens after ${aiUnitLabel(gate)}` : 'Open to everyone'}</p></div></li>`;
    })
    .join('');
  const steps = [
    'Read a unit: one page with examples in RPG, CL, SQL and more, and simple diagrams.',
    'Take its quiz, one question at a time. Score at least 80% to pass, and retry as often as you like.',
    'Passing a unit opens the next one.',
    'If you want the badge, claim it with a one-time LinkedIn sign-in. Each badge has a public page that others can check.',
    `Hold all ${units.length} unit badges on one sign-in and the ${capstone.name} badge is issued automatically.`,
  ];
  const body = `<header class="blog-article-head"><p class="meta ai-eyebrow">${esc(track.subtitle)} · Part ${esc(track.part)}</p><h1>${esc(track.title)}</h1><p>${aiInline(track.hubIntro)}</p><p><a class="primary" href="/#${AI_TRACK_ID}">Open the interactive track →</a></p></header><section><h2>The ${units.length} units</h2><ol class="ai-unit-list">${cards}</ol></section><section><h2>Capstone badge: ${esc(capstone.name)}</h2>${aiBadgeFigure(manifest, capstone.id, esc(capstone.summary))}</section><section><h2>How it works</h2><ol>${steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol><p>${esc(BADGE_NOTE)}</p></section>${nextPart ? `<aside class="ai-next-part" aria-label="${esc(nextPart.title)}"><p><strong>${esc(nextPart.title)} · ${esc(nextPart.label)}</strong></p><p>${esc(nextPart.summary)}</p><p>Topics: ${nextPart.topics.map((topic) => esc(topic)).join(', ')}. Capstone badge: ${esc(nextPart.capstone)}.</p></aside>` : ''}`;
  return aiDocument(aiHead({ title: track.seoTitle, description: track.metaDescription, path: aiHubPath, image: aiOgImage(capstone.id), imageAlt: `${capstone.name} badge, ${BADGE_SUBHEADING}`, schema }), body);
};

const aiUnitHead = ({ manifest, meta }) => {
  const url = `${origin}${aiTrackPath(meta.id)}`;
  const hubUrl = `${origin}${aiHubPath}`;
  const course = { '@context': 'https://schema.org', ...aiCourse(meta), dateModified: meta.updatedAt, image: aiOgImage(meta.id), isPartOf: { '@type': 'CollectionPage', name: manifest.track.title, url: hubUrl } };
  return aiHead({ title: meta.seoTitle, description: meta.metaDescription, path: aiTrackPath(meta.id), image: aiOgImage(meta.id), imageAlt: `${meta.badge.name} badge, ${BADGE_SUBHEADING}`, schema: [aiBreadcrumbs([['learn-ibmi', `${origin}/`], [manifest.track.subtitle, hubUrl], [meta.shortTitle, url]]), course] });
};
const aiUnitHeader = ({ manifest, meta, total, gate }) =>
  `<header class="blog-article-head"><p class="meta ai-eyebrow">${esc(manifest.track.subtitle)} · ${aiUnitLabel(meta)} of ${total} · ${esc(meta.level)} · about ${meta.minutes} min${gate ? `<span class="ai-pill">Opens after ${aiUnitLabel(gate)}</span>` : ''}</p><h1 id="unit-title">${esc(meta.title)}</h1><p>${aiInline(meta.summary)}</p><div class="blog-reading-meta"><span>Last reviewed <time datetime="${esc(meta.updatedAt)}">${esc(formatBadgeDate(meta.updatedAt))}</time></span><span>${meta.questionCount}-question quiz · pass with ${passMark(meta.questionCount)} of ${meta.questionCount}</span></div>${aiBadgeFigure(manifest, meta.id, `Pass this unit's quiz to earn it. ${esc(BADGE_NOTE)}`)}</header>`;
const aiOutcomes = (unit) => `<section class="outcomes" id="outcomes"><h2>By the end of this unit</h2>${aiList(unit.outcomes)}</section>`;
const aiCompare = (compare) =>
  `<figure class="ai-compare"><figcaption>${esc(compare.label)}</figcaption><div class="code-pair">${[compare.left, compare.right].map((side) => `<div><h4>${esc(side.label)}</h4><pre tabindex="0" aria-label="${esc(side.label)}"><code>${esc(side.code)}</code></pre></div>`).join('')}</div>${compare.note ? `<p class="blog-code-note">${aiInline(compare.note)}</p>` : ''}</figure>`;
const aiCaseStudy = (study) =>
  `<aside class="ai-case"><p class="ai-case-kicker">Case study</p><strong>${esc(study.label)}</strong>${study.paragraphs.map((paragraph) => `<p>${aiInline(paragraph)}</p>`).join('')}${study.code ? blogCode({ code: study.code, codeLabel: study.codeLabel }) : ''}${study.flow ? flowHtml(study.flow, study.flowLabel) : ''}</aside>`;
const aiUnitCaseStudy = (study) =>
  `<section class="ai-case-intro" id="case-study"><p class="ai-case-kicker">Case study · follow it through every section</p><h2>${esc(study.title)}</h2>${study.paragraphs.map((paragraph) => `<p>${aiInline(paragraph)}</p>`).join('')}<ul class="ai-case-facts">${study.facts.map((fact) => `<li>${aiInline(fact)}</li>`).join('')}</ul></section>`;
const aiTermList = (terms) =>
  `<dl>${terms.map((item) => `<div><dt>${esc(item.term)}</dt><dd>${aiInline(item.definition)}<span class="ai-term-example"><b>On IBM i:</b> ${aiInline(item.example)}</span></dd></div>`).join('')}</dl>`;
const aiTerms = (terms) => `<aside class="ai-terms"><p class="ai-terms-kicker">Key terms</p>${aiTermList(terms)}</aside>`;
const aiGlossary = (terms) => (terms.length ? `<details class="ai-glossary"><summary>All key terms in this unit (${terms.length})</summary>${aiTermList(terms)}</details>` : '');
const aiSection = (section, index) =>
  `<section class="blog-section"><span class="blog-section-number">${String(index + 1).padStart(2, '0')}</span><h2 id="${esc(section.id)}">${esc(section.heading)}</h2><p class="blog-section-summary">${aiInline(section.summary)}</p>${section.terms ? aiTerms(section.terms) : ''}${section.plain ? `<aside class="ai-plain"><p class="ai-plain-kicker">In plain words</p><p>${aiInline(section.plain)}</p></aside>` : ''}${section.paragraphs.map((paragraph) => `<p>${aiInline(paragraph)}</p>`).join('')}${section.bullets?.length ? aiList(section.bullets) : ''}${section.callout ? `<aside class="blog-callout"><strong>${esc(section.callout.label)}</strong><p>${aiInline(section.callout.text)}</p></aside>` : ''}${section.code ? blogCode(section) : ''}${section.compare ? aiCompare(section.compare) : ''}${section.flow ? flowHtml(section.flow, section.flowLabel) : ''}${section.diagram ? diagramHtml(section.diagram) : ''}${section.ibmiLens ? `<aside class="blog-callout ai-lens"><strong>IBM i lens: ${esc(section.ibmiLens.title)}</strong><p>${aiInline(section.ibmiLens.text)}</p></aside>` : ''}${section.caseStudy ? aiCaseStudy(section.caseStudy) : ''}${section.links?.length ? `<div class="blog-links">${section.links.map((link) => aiAnchor(`${esc(link.label)}${link.url.startsWith('https:') ? ' ↗' : ''}`, link.url)).join('')}</div>` : ''}</section>`;
const aiToc = (unit) =>
  `<nav class="ai-toc" aria-label="Unit sections"><strong>In this unit</strong><ol>${unit.sections.map((section) => `<li><a href="#${esc(section.id)}">${esc(section.heading)}</a></li>`).join('')}<li><a href="#try-it">Try it yourself</a></li><li><a href="#unit-quiz">Unit quiz</a></li><li><a href="#references">References</a></li></ol></nav>`;
const aiReferenceList = (id, heading, items) =>
  `<section class="ai-refs" id="${id}"><h2>${heading}</h2><ul>${items.map((item) => `<li>${aiAnchor(esc(item.label), item.url)}${item.why ? `<span>${aiInline(item.why)}</span>` : ''}</li>`).join('')}</ul></section>`;
const aiPager = ({ before, after }) =>
  `<nav class="ai-pager" aria-label="Units">${before ? `<a href="${aiTrackPath(before.id)}" rel="prev">← ${aiUnitLabel(before)}: ${esc(before.shortTitle)}</a>` : ''}<a href="${aiHubPath}">All units</a>${after ? `<a href="${aiTrackPath(after.id)}" rel="next">${aiUnitLabel(after)}: ${esc(after.shortTitle)} →</a>` : ''}</nav>`;

const aiFullPage = (context) => {
  const { meta, unit, opens } = context;
  const quiz = `<section class="ai-cta" id="unit-quiz"><h2>Unit quiz</h2><p>${meta.questionCount} questions, one at a time. Pass with at least ${passMark(meta.questionCount)} of ${meta.questionCount} to earn the <strong>${esc(meta.badge.name)}</strong> badge${opens ? ` and open ${aiUnitLabel(opens)}` : ''}. Retry as often as you like; reading and quizzes need no sign-in.</p><p><a class="primary" href="/#${AI_TRACK_ID}/${meta.id}/unit-quiz">Take the quiz in the interactive track →</a></p></section>`;
  const tryIt = `<section class="ai-try" id="try-it"><h2>Try it yourself</h2><h3>${esc(unit.tryIt.title)}</h3>${aiList(unit.tryIt.steps, 'ol')}<p><strong>Check:</strong> ${aiInline(unit.tryIt.check)}</p></section>`;
  const body = `${aiUnitHeader(context)}${aiOutcomes(unit)}${aiToc(unit)}<div class="ai-intro">${aiParagraphs(unit.intro)}</div>${unit.caseStudy ? aiUnitCaseStudy(unit.caseStudy) : ''}${aiGlossary(unitTerms(unit))}${unit.sections.map(aiSection).join('')}<section class="blog-overview" id="takeaways"><h2>Key takeaways</h2>${aiList(unit.takeaways)}</section>${tryIt}${revisionHtml(unit.revision)}${quiz}${aiReferenceList('references', 'References', unit.references)}${unit.goDeeper?.length ? aiReferenceList('go-deeper', 'Go deeper', unit.goDeeper) : ''}${unit.hinglish ? `<details class="blog-hinglish"><summary>Hinglish recap</summary><p>${aiInline(unit.hinglish)}</p></details>` : ''}${aiPager(context)}`;
  return aiDocument(aiUnitHead(context), body);
};
const aiTeaserPage = (context) => {
  const { meta, unit, gate, published } = context;
  const gateName = `${aiUnitLabel(gate)}: ${esc(gate.shortTitle)}`;
  const gateLink = published.some((other) => other.id === gate.id) ? `<a href="${aiTrackPath(gate.id)}">${gateName}</a>` : gateName;
  const outline = `<section class="ai-outline"><h2>What this unit covers</h2><ol>${unit.sections.map((section) => `<li id="${esc(section.id)}"><strong>${esc(section.heading)}</strong><p>${aiInline(section.summary)}</p></li>`).join('')}</ol></section>`;
  const unlock = `<section class="ai-cta" id="unit-quiz"><h2>How to open this unit</h2><p>The full unit, its examples and its ${meta.questionCount}-question quiz open in the interactive track once you pass ${gateLink}. Reading and quizzes need no sign-in.</p><p><a class="primary" href="/#${AI_TRACK_ID}/${meta.id}">Unlock it by passing ${aiUnitLabel(gate)} in the interactive track →</a></p></section>`;
  const body = `${aiUnitHeader(context)}${aiOutcomes(unit)}${outline}${revisionHtml(unit.revision)}${unlock}${aiReferenceList('references', 'References', unit.references)}${aiPager(context)}`;
  return aiDocument(aiUnitHead(context), body);
};

/** Every AI track page as { path, html, lastmod }: the hub, then each published unit in order. */
export function aiTrackPages({ manifest, units }) {
  const published = units.map((entry) => entry.meta);
  const pages = [{ path: aiHubPath, html: aiHubPage(manifest, published), lastmod: published.map((meta) => meta.updatedAt).sort().at(-1) }];
  for (const { meta, unit } of units) {
    const opens = nextUnit(manifest.units, meta.id);
    const context = {
      manifest,
      meta,
      unit,
      published,
      total: published.length,
      gate: previousUnit(manifest.units, meta.id),
      opens: opens?.status === 'published' ? opens : undefined,
      before: previousUnit(published, meta.id),
      after: nextUnit(published, meta.id),
    };
    pages.push({ path: aiTrackPath(meta.id), html: context.gate ? aiTeaserPage(context) : aiFullPage(context), lastmod: meta.updatedAt });
  }
  return pages;
}

// The MCP field notes point readers at the MCP unit once it is published.
const aiRelatedUnit = (blog, ai) => (/\bmcp\b/i.test(`${blog.id} ${blog.title}`) ? ai.units.find((entry) => entry.meta.id === 'mcp')?.meta : undefined);

/**
 * Write every static page, the sitemap and robots.txt into `outDir`, which
 * must already hold the Vite build of the app shell (its index.html).
 */
export function generateSeoPages({ outDir = fileURLToPath(root), aiContentDir = defaultAiContentDir } = {}) {
  // Check the AI track first, so a missing or invalid unit file stops the build before anything is written.
  const ai = loadAiTrack({ contentDir: aiContentDir });
  const aiPages = aiTrackPages(ai);
  const writePage = (path, html) => {
    const dir = join(outDir, path);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), html);
  };
  writePage('topics', topicIndexPage(ai));
  for (const [index, chapter] of chapters.entries()) writePage(slug(chapter), page(chapter, index));
  for (const [index, lesson] of lessons.entries()) writePage(join('learn', slug(lesson)), lessonPage(lesson, index));
  for (const section of ['sql', 'rpgle', 'files', 'compare', 'errors', 'codes']) writePage(join('guides', 'sql-file-ops', section), referencePage(section));
  writePage('blogs', blogIndexPage());
  for (const blog of blogs) writePage(join('blogs', blog.id), blogPage(blog, aiRelatedUnit(blog, ai)));
  writePage('privacy', privacyPage());
  for (const aiPage of aiPages) writePage(aiPage.path, aiPage.html);
  const paths = ['', 'topics/', ...chapters.map((chapter) => `${chapter.id}/`), ...lessons.map((lesson) => `learn/${lesson.id}/`), ...['sql', 'rpgle', 'files', 'compare', 'errors', 'codes'].map((section) => `guides/sql-file-ops/${section}/`), 'blogs/', ...blogs.map((blog) => `blogs/${blog.id}/`), ...aiPages.map((aiPage) => aiPage.path.slice(1))];
  if (blogs.some((blog) => !paths.includes(blogPath(blog).slice(1)))) {
    throw new Error('A blog page is missing from the sitemap.');
  }
  // Keep the initial HTML honest before React loads; counts come from the same content.
  const homeFile = join(outDir, 'index.html');
  const homeHtml = readFileSync(homeFile, 'utf8');
  const counts = [
    [chapters.filter((chapter) => !['common-issues', 'coding-exercises'].includes(chapter.id)).reduce((n, chapter) => n + chapter.questions.length, 0), 'explained questions'],
    [chapterById.get('common-issues').questions.length, 'common issue guides'],
    [chapterById.get('coding-exercises').questions.length, 'RPGLE + CLLE exercises'],
    [chapters.reduce((n, chapter) => n + chapter.quiz.length, 0), 'practice MCQs'],
  ];
  const countMarkup = `<div class="landing-noscript-grid">${counts.map(([count, label]) => `<div><strong>${count}</strong><span>${label}</span></div>`).join('')}</div><h2>`;
  if (!homeHtml.includes('landing-noscript-grid')) throw new Error('Home HTML is missing its initial content summary.');
  writeFileSync(homeFile, homeHtml.replace(/<div class="landing-noscript-grid">.*?<\/div><h2>/s, countMarkup));

  const lastmods = new Map([
    ...lessons.filter((lesson) => lesson.updatedAt).map((lesson) => [`learn/${lesson.id}/`, lesson.updatedAt]),
    ...aiPages.filter((aiPage) => aiPage.lastmod).map((aiPage) => [aiPage.path.slice(1), aiPage.lastmod]),
  ]);
  writeFileSync(
    join(outDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${origin}/${path}</loc>${lastmods.has(path) ? `<lastmod>${lastmods.get(path)}</lastmod>` : ''}</url>`).join('')}</urlset>`,
  );
  writeFileSync(join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
  return { pages: paths.length, aiPages: aiPages.map((aiPage) => aiPage.path) };
}

const isMain = (() => {
  try {
    return realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (isMain) {
  // --out and --ai-content exist for dry runs into a scratch folder; the build uses the defaults.
  const { values } = parseArgs({ options: { out: { type: 'string' }, 'ai-content': { type: 'string' } } });
  const summary = generateSeoPages({
    ...(values.out ? { outDir: resolve(values.out) } : {}),
    ...(values['ai-content'] ? { aiContentDir: resolve(values['ai-content']) } : {}),
  });
  console.log(`Static pages written: ${summary.pages} sitemap pages, including the AI track hub and ${summary.aiPages.length - 1} unit pages.`);
}
