# Blog Reading Experience Implementation Plan

**Goal:** Apply the user-approved reading layout to both existing blogs and publish it.
**Architecture:** Keep the React blog renderer and generated HTML readers in sync using shared reading metadata and code-preview helpers. Preserve the existing navy/blue theme and all source content.
**Tech Stack:** React, TypeScript, existing CSS, Vite, generated static HTML.
**Spec:** User-approved design in this conversation: 30-second overview, reading time, compact contents, short sections, expandable long code, useful flows, readable text measure, Quick Revision and next article.

## Constraints and review focus

- Existing routes, content references, code and progress storage must remain intact.
- Section links must work on direct load and back navigation, without routing to Q&A.
- Full code must remain available; previews must be clearly labelled excerpts.
- Mobile at 375px and landscape must have no page overflow; code can scroll internally.
- Both SPA and standalone HTML readers need one article title, readable prose and the same overview/section structure.

## Tasks

- [x] Add editorial takeaways, section summaries, stable section IDs and code explanations to both articles. Split long paragraphs without deleting text. Add helpers and tests for reading time, code previews, valid unique section IDs and exact full-code retention.
- [x] Update the React renderer and static generator: single article header, overview, native collapsible contents, section anchors, short code previews with full examples, flow diagrams and related article. Scope typography to blog content and keep broad space for code.
- [ ] Verify tests, types, lint, generated readers, keyboard controls and mobile/desktop views. Review diff, push to iNewTech/learn-as400, verify CI and the exact published Netlify commit.

Execution: implement inline in this chat; publication already authorized by the user. No new dependencies or progress writes.

Verification before publication: 29 tests, lint, typecheck and 52 generated-page SEO checks passed. Browser checks covered both SPA articles, 375px portrait and 812px landscape, standalone HTML, keyboard disclosure controls, full code and direct/repeated section navigation. Independent review identified a repeated-anchor issue; heading IDs now match route fragments, verified in the browser. Original prose, code, references and progress storage are preserved.
