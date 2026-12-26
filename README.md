# learn-as400

[![Netlify Status](https://api.netlify.com/api/v1/badges/d5330fcd-36d3-4db4-b5d9-65e9a6c7411a/deploy-status)](https://app.netlify.com/projects/learn-as400/deploys)

IBM i / AS400 developer learning and interview preparation: **200 explained questions**, **56 common issue guides**, **44 RPGLE and CL coding labs**, **32 chapters**, **9 learning paths**, and interactive MCQ checkpoints.

- Topic navigation and an easy/intermediate/advanced question index with full-text search.
- Collapsible answers with reasoning, examples, failure cases, and interview pitfalls.
- Nine plain-English learning paths with commands, flow diagrams, and fixed-format/fully free code comparisons. Eight core paths now include 32 additional worked scenarios covering RPGLE, files, SQL, ILE, CL/jobs, messaging, platform basics, and production diagnostics.
- A [crawlable topic library](https://learn-as400.netlify.app/topics/) with direct tutorial URLs, unique page metadata, breadcrumbs, and an automatically checked sitemap.
- Graded MCQ checkpoints with per-answer explanations, retries, and a 100% pass gate for each chapter and learning path.
- A browser-local RPGLE/CL workspace with fixed/free format tabs, exercise-specific starter tasks and hints, saved drafts, advisory source checks, guided self-reviews, graded code decisions, test notes, and downloads.
- Optional [IBM i compiler connection](docs/ibmi-compile-connection.md) for learners whose administrator installs the separate companion service on an IBM i development system.
- Browser-local progress. Passing unlocks the guided Continue button; the topic index remains freely browsable.
- Direct IBM documentation and IBM Redbooks links at the end of every chapter and common-issue entry.
- Symptom-first issue search and topic filters, with diagnostic steps, a verification check, and IBM references for development, support, testing, and administration problems.
- Responsive, keyboard-accessible interface with a mobile chapter drawer.
- Complete [Markdown study guide](docs/README.md) for reading on GitHub or offline.

[Website](https://learn-as400.netlify.app) · [GitHub repository](https://github.com/iNewTech/learn-as400)

## Run locally

Node.js 22.13 or newer and npm are required.

```sh
npm ci
npm run dev
```

Open the local URL printed by the server. For the static Netlify version:

```sh
npm run build:netlify
npm run preview:netlify
```

## Validate

```sh
npm test
npm run typecheck
npm run lint
npm run check:functions
npm run build:netlify
```

`check:functions` bundles each Netlify Function with esbuild and loads it with no environment. It needs the generated `netlify/lib/ai-answers.enc.mjs` (see [AI track](#ai-track)).

The Netlify build also checks all generated HTML pages for unique metadata, self-canonicals, structured-data syntax, internal links, and reader-page anchors. See [SEO and indexing](docs/seo-and-indexing.md) for Search Console setup.

Tests cover the complete content inventory, unique identifiers, ordered difficulty, MCQ integrity, correct/wrong/unanswered grading, checkpoint scoring, and malformed saved progress. Lint covers authored application and build files; the bundled component catalog is retained as generated.

## Content and maintenance

`content/chapters.json`, `content/common-issues.json`, `content/coding-exercises.json`, `content/lab-reviews.json`, and `content/lessons.json` are the canonical content sources. Each chapter contains its title, topic group, difficulty, summary, explained questions, checkpoint MCQs, and official references. The common-issues chapter is symptom-first and keeps Code400 topic discovery separate from IBM-backed answers. The coding chapter contains RPGLE and CL scenarios; RPG tasks pair fixed-format and fully free source, while CL tasks show command-oriented examples with requirements, hints, test cases, and IBM references. The review file adds three scenario checks and one graded decision to every coding exercise. Question IDs are stable even when display order changes. Answer indexes are zero-based.

Blog articles live in `content/blogs.json`. The Netlify build publishes each article at `/blogs/<id>/` and adds it to the sitemap.

After editing content:

```sh
npm run docs
npm test
npm run build:netlify
```

The generated `docs/` pages use GitHub-supported `<details>` blocks. Keep the inventory assertions, README totals, and HTML description synchronized if the bank size changes. See [RESEARCH.md](RESEARCH.md) for source methodology and [DEPLOYMENT.md](DEPLOYMENT.md) for publishing.

## AI track

[From IBM i Developer to IBM i AI Engineer](https://learn-as400.netlify.app/ai-for-ibm-i/), Part 1, has six units that open in order:

1. The new AI paradigm
2. Generative AI
3. Prompting
4. Skills and knowledge
5. Tools
6. MCP

Reading is open to everyone and needs no account. Each unit ends with a 5-10 question quiz; scoring at least 80% opens the next unit. Retries are unlimited.

- **Grading:** quizzes are checked by a Netlify Function (`netlify/functions/ai-api.mjs`). The browser receives the questions and shuffled options, never the answers. A failed attempt shows only the score and the sections to re-read. A pass shows every explanation.
- **Progress:** passes are saved in this browser and in a signed, HttpOnly cookie, so clearing site storage does not relock units.
- **Badges:** each pass earns a unit badge, and all six earn the "AI for IBM i Developer" capstone. Claiming is optional: sign in with LinkedIn (Supabase Auth) to get a public verify page at `/badge/<id>` that shows the name from your LinkedIn account. You can delete the account and its badges from the track page.
- **Content and answers:** the manifest is `content/ai-track.json` and the units are in `content/ai-track/<unit>.json`. Answers are never committed in plain text. They live in the git-ignored `private/ai-track-answers/` and ship only sealed (AES-256-GCM) in `netlify/lib/ai-answers.enc.mjs`, written by `npm run answers:encrypt`. [DEPLOYMENT.md](DEPLOYMENT.md#ai-track-backend) covers the key, the environment variables, the Supabase migration and the LinkedIn setup.

## Learning path

1. Foundations: IBM i, objects, libraries, name resolution.
2. Data: native operations, DDS/PF/LF, Db2 SQL, embedded SQL/cursors.
3. Development: RPG IV/RPGLE, opcodes, procedures, CL/CLLE, subfiles and printing.
4. Work management: jobs, queues, subsystems, pools, batch, scheduling, logs.
5. ILE: modules, programs, service programs, binding, signatures, activation groups.
6. Messaging and transactions: data queues, data areas, message queues, journaling, locks.
7. Production: debugging, system operations, authorities, APIs, performance.
8. Interview drills: design scenarios, troubleshooting, and tricky assumptions.
9. Common issues: object resolution, CL messages, locks, SQL/RPG runtime errors, jobs, ILE, IFS, queues, and performance.
10. Coding lab: file I/O, SQL, subfiles, ILE, queues, batch jobs, integration, and performance.

## Scope and limitations

Research baseline date: **5 September 2026**; common-issue audit updated: **3 October 2026**; core learning paths expanded: **11 October 2026**. The guide covers stable concepts and modern practice; it is not an IBM certification syllabus or a claim about any employer’s exact questions. Linked IBM manuals identify their release; features and defaults can depend on compiler level, Technology Refresh, and PTFs. Check the target system before using examples.

Examples are explanatory fragments, not production-ready programs. They have not been compiled or executed on an IBM i host in this repository. The browser checks obvious source-shape errors and grades a reasoning question; checklist evidence and test outcomes are self-reported. A guided review is tied to the saved draft and is cleared when that draft changes. The browser-only checks do not compile RPGLE/CL; the optional companion service can compile a complete draft on a learner's own IBM i development system. Run the requirements and test cases there with the stated files and authorities. No IBM i credentials or connection are required to use the website. Progress and drafts stay in this browser and are not an authenticated examination record or synchronized across devices. If browser storage is unavailable, progress lasts for the current session.

Chapter and learning-path checkpoints are graded in the browser and send no quiz answers to a backend. The AI track is the exception: its unit quizzes are graded by a Netlify Function, and claiming a badge stores the badge and your LinkedIn name in Supabase. IBM, IBM i, AS/400, Db2, and RPG names are used for identification. This is an independent guide, not affiliated with IBM.
