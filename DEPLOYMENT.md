# Publishing learn-as400

The Netlify site is a static Vite build plus three Netlify Functions for the AI track: quiz grading, badge claims and the public badge verify page (see [AI track backend](#ai-track-backend)). The Sites/Vinext development scaffold is also retained; Netlify does not require a Worker or IBM i backend. Optional Code Lab compilation uses a separate learner-installed IBM i companion service and does not change the Netlify build. Its administrator setup and network requirements are in [Compile a Code Lab draft on your IBM i](docs/ibmi-compile-connection.md).

## GitHub

The repository is `iNewTech/learn-as400`: https://github.com/iNewTech/learn-as400. For a fresh authorized account with no existing remote:

```sh
gh auth login
git init -b main
git add .
git commit -m "Build learn-as400 interview study guide"
gh repo create iNewTech/learn-as400 --public --source=. --remote=origin --push
```

If the repository already exists, use the configured remote and push normally rather than creating another repository.

## Netlify

`netlify.toml` sets `npm run build:netlify`, the publish directory `netlify-dist` and the functions directory `netlify/functions` (bundled with esbuild).

```sh
npm ci
npm run build:netlify
npm run check:functions
npx netlify-cli login
npx netlify-cli link
npx netlify-cli deploy --prod --dir=netlify-dist
```

`deploy` uploads `netlify-dist` and also bundles and uploads the functions named in `netlify.toml`. `check:functions` bundles each function the same way and loads it with no environment, so a broken import fails here instead of in production.

For a new project, replace the link step with:

```sh
npx netlify-cli sites:create --name learn-as400
```

No credentials are committed. The CLI keeps its local project link in the ignored `.netlify/` folder. To enable automatic deploys, connect the GitHub repository to this existing Netlify project in Netlify’s repository settings, select `main`, and retain the build/publish settings above. Manual deployment alone does not establish GitHub-triggered builds.

## Chapter and learning links

The interactive website uses stable hash links such as `/#files-operations`. Netlify also publishes direct static pages for every chapter and each learning path, so search engines and readers can open a crawlable URL without relying on a client-side hash. Browser progress belongs to the current origin; switching from localhost to Netlify or between hostnames starts a separate progress store. Clearing browser site data removes progress.

## AI track backend

The AI track (`/ai-for-ibm-i/`) works in three levels, depending on which settings are present:

1. **No settings:** every unit can be read; quizzes say "Quiz checking isn't available right now".
2. **`AI_ANSWERS_KEY` and `ASSESSMENT_SIGNING_SECRET`:** quizzes are graded and units unlock in order.
3. **Plus the Supabase settings:** learners can sign in with LinkedIn to claim badges, which get a public page at `/badge/<id>`.

| Function | Route | Job |
| --- | --- | --- |
| `netlify/functions/ai-api.mjs` | `/api/ai/*` | Quiz start and grading, the signed pass cookie, badge claims, "my badges", account deletion |
| `netlify/functions/badge-page.mjs` | `/badge/<id>` | Server-rendered verify page (no script, `noindex`) |
| `netlify/functions/keep-alive.mjs` | daily schedule | One tiny Supabase read so a free project is not paused |

Check a deploy with `curl -s https://learn-as400.netlify.app/api/ai/config`. It should return `"grading":true` and, once Supabase is set up, `"claiming":true`. It only ever returns public values.

### Environment variables

Set these in Netlify under **Project configuration > Environment variables**, scoped to **Functions**. Mark the secret ones **Contains secret values**.

| Variable | Secret | Value |
| --- | --- | --- |
| `AI_ANSWERS_KEY` | **Yes** | The base64 of 32 random bytes that sealed `netlify/lib/ai-answers.enc.mjs` (the same value as in your `.env.local`). |
| `ASSESSMENT_SIGNING_SECRET` | **Yes** | At least 32 bytes, for example the output of `openssl rand -base64 32`. Signs quiz attempts, pass receipts and the pass cookie. |
| `ASSESSMENT_SIGNING_SECRET_PREVIOUS` | **Yes** | Optional. The old signing secret during a rotation (see below). |
| `SUPABASE_SECRET_KEY` | **Yes** | The project's `sb_secret_…` key (or a legacy `service_role` key). Server only. |
| `SUPABASE_URL` | No | `https://<project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | No | The project's `sb_publishable_…` key (or the legacy `anon` key). Given to browsers for LinkedIn sign-in. |
| `LINKEDIN_ORGANIZATION_ID` | No | Optional. The numeric id of your LinkedIn Page, used by "Add to LinkedIn". |
| `BADGE_ISSUER_NAME` | No | Optional. The issuer shown on badges; defaults to `learn-ibmi`. |

- Put the values in the **Production** context. Deploy previews and branch deploys should either get none of them, which turns grading and claiming off there, or get their own `ASSESSMENT_SIGNING_SECRET`, the same `AI_ANSWERS_KEY` and **no** `SUPABASE_SECRET_KEY`. That way a preview can never write badges into the production database. Signed proofs carry the site origin and deploy context, so a preview's proofs are refused in production anyway.
- There are no `VITE_` variables. The site is built locally, and the browser reads the Supabase URL and publishable key at runtime from `GET /api/ai/config`, only when claiming is fully configured. A secret key pasted into `SUPABASE_PUBLISHABLE_KEY` is ignored, so it is never sent to a browser.
- **Redeploy after every change:** functions only see variable changes from the next deploy (`npx netlify-cli deploy --prod --dir=netlify-dist`).
- **Rotating the signing secret:** move the current value to `ASSESSMENT_SIGNING_SECRET_PREVIOUS`, set a new `ASSESSMENT_SIGNING_SECRET`, then redeploy. Existing attempts, receipts and pass cookies keep working. Keep the previous secret for at least 7 days (the receipt lifetime), and longer if you can. Once it is removed, a learner whose pass cookie was signed with it must pass the earlier unit again, unless they are signed in with that badge claimed. If the secret leaked, rotate without setting the previous value.

### Answer key workflow

The repository is public, so quiz answers are never committed in plain text.

- Plain-text answers live in `private/ai-track-answers/<unit>.json`, which is git-ignored. Each entry is `{ "<question id>": { "correct": 0-3, "explanation": "…" } }`. `correct` indexes the options as written in `content/ai-track/<unit>.json`. Options are shuffled for every attempt, so explanations must not say "option B" or "the first answer".
- `AI_ANSWERS_KEY` lives in the git-ignored `.env.local` as `AI_ANSWERS_KEY=<value>`. Create it once with `openssl rand -base64 32` and keep a copy in a password manager. Without it, nobody can open the sealed answers.
- `npm run answers:encrypt` does three things:
  1. Checks that every question variant has exactly one answer, `correct` is 0-3, every explanation is non-empty, and no stray or duplicate ids exist.
  2. Warns about explanations that name an option position.
  3. Writes `netlify/lib/ai-answers.enc.mjs`: the public quiz structure, the AES-256-GCM sealed answers and option fingerprints.

  **Commit that file.** It is what the function deploys, and CI's `check:functions` needs it. Running the command again with unchanged inputs leaves the file untouched.
- `npm run answers:structure` needs no key. It refreshes the public quiz structure after edits that leave the questions alone, such as titles, section ids or slot order. It refuses when the set of question ids or any option list changed. In that case, update the answer files and run `answers:encrypt`.
- `npm run answers:decrypt` writes the answer files back from the sealed module, for example on a new machine. It leaves any file that differs alone unless you add `-- --force`.
- After AI track content changes, run `answers:encrypt` (or `answers:structure`), `npm test` and `npm run check:functions`, then commit and deploy.
- To change `AI_ANSWERS_KEY`:
  1. Put the new value in `.env.local` and run `answers:encrypt`.
  2. Set the same value in Netlify.
  3. Deploy, so the module and the variable change together.

### Supabase database

Use a new Supabase project, or the existing academy project. Then:

1. Run `supabase/migrations/20261226000000_ai_track.sql` in the SQL editor, or apply it with the Supabase CLI. It is idempotent and only adds:
   - It creates `public.badges` if needed, or adds the AI track columns to the academy table. Existing academy badges keep verifying at `/badge/<id>`.
   - It makes `recipient_email` optional and adds the unique indexes.
   - It locks the table to the server: RLS on with no policies, and no privileges for `anon` or `authenticated`.
   - It switches the academy's `badge_verifications` view, if present, to `security_invoker = true`.
2. Run the verification queries at the end of the migration file.
3. Prove the browser key cannot read badges. Both commands must print `401` or `403`, never `200`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' "$SUPABASE_URL/rest/v1/badges?select=public_id&limit=1" -H "apikey: $SUPABASE_PUBLISHABLE_KEY"
   curl -s -o /dev/null -w '%{http_code}\n' "$SUPABASE_URL/rest/v1/badge_verifications?select=public_id&limit=1" -H "apikey: $SUPABASE_PUBLISHABLE_KEY"
   ```

   On a fresh project the second command prints `404`, because that view only exists on the academy project. If either prints `200`, re-run the migration and check the grants.

### Supabase Auth with LinkedIn

1. In the [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps), create an app linked to your LinkedIn Page.
2. Under **Products**, add **Sign In with LinkedIn using OpenID Connect**.
3. Under **Auth**, add the redirect URL `https://<project-ref>.supabase.co/auth/v1/callback`, then copy the client ID and client secret.
4. In Supabase, open **Authentication > Sign In / Providers**. Enable **LinkedIn (OIDC)** and paste the client ID and secret. Its provider id is `linkedin_oidc`; the API refuses to issue a badge to any other sign-in method.
5. On the same page, turn off the **Email**, **Phone** and **Anonymous** sign-ins. Only LinkedIn is used.
6. Open **Authentication > URL Configuration**:
   - Set **Site URL** to `https://learn-as400.netlify.app`.
   - Add exactly `https://learn-as400.netlify.app/?ai-auth=1` to **Redirect URLs**, plus the local origin you test with, such as `http://localhost:8888/?ai-auth=1` for `npx netlify-cli dev`.

The badge name comes from the LinkedIn identity (`identity_data.name`), not from editable profile metadata. Email addresses are never stored on AI track badges.

To delete their account, a learner needs a LinkedIn sign-in from the last 15 minutes. Deletion removes their badges and then their Supabase user.

### Keep-alive

Supabase pauses free projects after a period of inactivity, which would break verify links and claims. `keep-alive.mjs` runs `@daily` and reads one badge id. It logs only `ok` or `failed: <status>`.

Scheduled functions run only on the published production deploy. To check it, open the `keep-alive` function's log in the Netlify UI, or start a single run from that page with **Run now**. Without the Supabase settings it does nothing.

## Release checklist

1. Run the tests, typecheck and lint.
2. Regenerate Markdown if content changed.
3. If AI track content or answers changed, run `npm run answers:encrypt` and commit `netlify/lib/ai-answers.enc.mjs`.
4. Run `npm run check:functions` and build the static site.
5. Commit and push the validated source, then deploy that build.
6. Verify the returned production URL, its JavaScript/CSS assets and `/api/ai/config`.

Keep the previous successful Netlify deployment available for rollback.

## Sites mirror

For the retained Sites hosting configuration, run `npm run build:sites`. This prepares the same static assets in `out/`, the directory declared in `.openai/hosting.json`. Netlify continues to use `netlify-dist/`.
