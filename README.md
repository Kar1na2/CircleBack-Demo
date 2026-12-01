# Follow-through

**Live demo:** https://kar1na2.github.io/CircleBack-Demo/. It is the static
build, so it has no server, database or API key; see [Two build targets](#two-build-targets).

**After a meeting, each attendee sees what *they* should see: their commitments, the decisions, their open
questions and concerns. Every item links to the exact transcript words behind it.**

It takes a processed meeting in Circleback's webhook payload format, runs one LLM
extraction, verifies every quote in code, and projects that single extraction into one view per attendee. A
customer or a candidate gets a view that *structurally* can't contain internal notes (deal risk, competitor
mentions, interview rubric, how firm a commitment sounded).

Built as a job-application demo for Circleback. Not affiliated with Circleback.

> Unofficial prototype · not affiliated with Circleback · meetings are scripted · payloads follow
> Circleback's documented webhook schema · extraction runs on a live LLM (cached) · CRM and tracker are mocks

## Why

Meeting notes are written once and sent to everyone, so they are either too internal to share or too bland to
use. A salesperson's notes say "Tom is tentative, needs CFO approval, also talking to Brightspend". None of that
can go to Tom. The same meeting should produce a different, consistent page for each person, and nobody should
have to trust a summary they can't check.

## How it works

```mermaid
flowchart LR
  CB["Circleback automation<br/>(Send webhook request)"] -->|"POST JSON + X-Signature"| WH["POST /api/webhooks/circleback"]
  WH --> VD{"HMAC on raw bytes<br/>Zod parse<br/>dedupe by meeting id"}
  VD -->|"stored"| DB[("Postgres<br/>meeting, attendees,<br/>transcript segments")]
  DB --> EX["ONE LLM extraction per meeting<br/>(structured outputs, cached)"]
  EX --> QV["Validation: every quote verbatim<br/>in its segment, attendees resolve,<br/>interview guards, dedupe"]
  QV --> SG[("Signals with stable ids")]
  SG --> PI["Internal projections"]
  SG --> PE["External projections<br/>(separate strict types)"]
  PI --> VI["Internal views<br/>+ proposed actions"]
  PE --> VE["Customer / candidate views"]
  PE -->|"recipient's view only"| DR["Email draft (LLM)"]
  DR --> VI
```

1. **Ingest.** The webhook verifies `X-Signature` (hex HMAC-SHA256 of the raw body) before parsing, validates
   with Zod, dedupes by meeting `id` (Circleback retries non-2xx), and logs every delivery.
2. **Extract once.** One LLM call per meeting returns commitments, decisions, questions, concerns and (for
   interviews) rubric coverage, each with 1–3 verbatim quotes. Cached by
   `sha256(transcript + context + PROMPT_VERSION + model)` in the DB and in `fixtures/extractions/`.
3. **Verify.** Code checks every quote is a substring of its segment, every person is an attendee, and interview
   signals carry no evaluative words. Anything that fails is dropped with a reason.
4. **Project.** Each view (`GET /api/meetings/:id/views/:attendeeId`) is a deterministic, server-side projection of
   that one extraction. The browser never filters anything; it only receives what that viewer may see.
5. **Act.** Internal viewers get proposed actions (CRM update, tracker tickets, tasks, a follow-up email) that a
   human approves. Every destination is a mock.

## Two build targets

One codebase, two ways to run it. Both use the same webhook core, validation pipeline, projections and proposal
code. Only where the data comes from differs (`lib/data/source.ts`).

| | Full app (local, recordings) | Static demo (GitHub Pages) |
|---|---|---|
| Build | `pnpm build && pnpm start` | `pnpm build:static` → `out/` |
| Data | Postgres, filled by the signed webhook | `fixtures/`, read at build time by `FixtureSource` |
| Extraction / drafts | Cache chain (DB → fixture → live LLM with a key) | The committed raw model output, re-validated at build |
| Webhook | `POST /api/webhooks/circleback` | Each fixture body signed with a throwaway key and delivered twice, in memory |
| Approvals | `OutboxItem` rows in Postgres | `localStorage` in your browser, plus a Reset demo button |
| Needs | Docker, Node, optionally an API key | Nothing at runtime: static files, no secrets |

```mermaid
flowchart LR
  CB["Circleback automation<br/>or pnpm seed"] -->|"signed POST"| WC
  FX["fixtures/<br/>payloads · extractions · drafts"] -->|"each body signed, delivered twice<br/>(in memory, at build time)"| WC
  subgraph shared["Same code in both targets"]
    WC["Webhook core<br/>HMAC · Zod · dedupe"] --> VP["Validation pipeline<br/>verbatim quotes"] --> PJ["Projections<br/>+ proposed actions"]
  end
  WC -->|"full app"| PG[("Postgres")]
  LLM["Claude (cached)"] -.->|"full app"| VP
  PJ --> APP["Full app: next start<br/>API · SWR · approvals in Postgres"]
  PJ --> OUT["Static demo: out/ → GitHub Pages<br/>approvals in the browser"]
```

The static build is checked on its **output**: `pnpm check:static-leaks` reads every file of Tom's and Riley's exported
pages and fails if any leak word, internal-only field name, withheld signal id or other viewer's section appears
outside the transcript. It is the static-site version of "the browser never receives what it may hide". A test also
walks the static build's import graph to prove it never reaches Prisma, the LLM SDK or a secret.

## Design decisions

- **Evidence, not vibes.** Every item cites verbatim quotes, and code verifies them (`lib/signals/quotes.ts`).
  Clicking an `mm:ss` chip scrolls the transcript and highlights the exact quoted words.
- **One extraction, many views.** Views are projections of the same signals, so they can't contradict each other.
  Maya's "Send security questionnaire · due Thu, Nov 19" is the same item in Tom's view, minus the internal
  labels. Tests check that every field two viewers both see is identical.
- **A type-level leak barrier.** External items are separate TypeScript types in which every internal-only key
  (`strength`, `condition`, `topic`, `rubricKey`, …) is typed `?: never`, so copying a signal into an external
  item doesn't compile. `tests/perspective-types.test.ts` holds `@ts-expect-error` leak attempts that
  `pnpm typecheck` fails on if any of them ever compiles. External views are also parsed with strict Zod schemas
  before they are sent.
- **Drafts are built only from the recipient's view.** `lib/server/drafts.ts` takes an `ExternalView` as its only
  content input. An internal view or raw signals don't compile (`tests/drafts-types.test.ts`), and the model is
  shown the view's sections, not the transcript. A draft is rejected if it's addressed the wrong way round, or
  contains an internal label word, an evaluative term, a relative time word ("today", "yesterday", …), or a date,
  number or price that isn't in that view. The email card says "Built only from what
  Tom can see" and links to Tom's view.
- **Stable ids.** A signal's id hashes its type, its evidence segments and its primary person, never its wording.
  Re-running the extraction rewords summaries without changing ids. Proposals use those ids as idempotency keys,
  so re-syncing never duplicates an OutboxItem.
- **No emotion, no scoring, by design.** Text only: no sentiment, tone, confidence or hesitation detection, and no
  rating, ranking or hire/no-hire for anyone. The interviewer's view says "Evidence only" and records *that* a rubric
  topic came up, never how well. An undiscussed topic reads "Not discussed — probe in next round".
- **Director-only compare.** `/meetings/:id/compare` shows two views side by side. Press `d` for a strip that says
  what the external attendee doesn't get ("Withheld from Tom: 1 item [concern · competition] · labels hidden on 5
  items [strength, condition, topic]") and how the webhook deliveries went.

## Evaluation

What was measured, and how it came out. Model `claude-sonnet-5-5`, extraction prompt `extraction-v11`.

**The gate.** `pnpm eval` scores the committed extraction cache (`fixtures/extractions/`) against
`fixtures/expected/`: **25/25 expected items, 3/3 meetings.** It is the only gate. An item passes only if a signal of
the right type cites a quote containing the expected words, with the expected status and people. Distractor lines
must never be cited, and the interview's product-judgment topic must never be covered. The prompt was tuned against
these same three meetings over 11 versions.

**The committed cache came after 2 disclosed re-runs.** Under v11, the interview's first run scored 24/25 (Riley's
context-switching concern got topic `scope` instead of `other`). The review's first run still had a gendered
pronoun in one summary, which the no-pronoun test rejects. Each of those meetings was re-run once, and the second
runs are the ones committed. The first runs were not kept in the repo.

**Variance** (`pnpm eval:variance --runs 3`): 3 fresh live extractions per meeting, scored the same way, with nothing
cached and no prompt change made afterwards.

| Meeting | Item-runs passed | Runs passing every check |
|---|---|---|
| Sales (Ledgerline) | 24/24 | 3/3 |
| Review (Copperleaf) | 24/24 | 3/3 |
| Interview (Tidewater) | 27/27 | 3/3 |
| Held-out (Quillworks) | 13/18 | 0/3 |
| **Total** | **88/93** | **9/12** |

Three runs is a small sample: the `scope` mislabel from the first committed-cache attempt didn't recur here. The
demo meetings are the tuning set, so their numbers show stability, not generalization.

**Held-out: 4/6** (`pnpm eval:heldout`, a report that exits 0). One extra meeting, written by a separate agent from a
checklist of signal types, that could see neither the prompt nor the expected files. The prompt was never changed
because of it. It is one meeting, so it is a sanity check, not a measurement. Two failure modes:
1. **A missed tentative commitment.** "I'll probably add six seats for the Toronto team" (with a stated condition) is
   not extracted at all: 0/3 in the variance runs and missing from the committed run.
2. **Deferred vs unanswered.** "Will multi-entity support be included in our plan next year?" gets the reply "I don't
   know yet … let's come back to that one in January". Expected `deferred`; the model says `unanswered` (2 of 3
   variance runs, and the committed run). The spec doesn't say what a postponement with nobody promising to find out
   is, so this is partly an open spec question.

Earlier prompt versions on the held-out meeting, one run each: v7 6/6, v8 5/6, v9 4/6, v10 5/6. These are single runs, so
they are noisy, but the drift from 6/6 at v7 to 4/6 at v11 is consistent with tuning toward the demo meetings, plus
the deferred-vs-unanswered gap in the spec.

**Other checks.**
- The external-view leak, guard and pairing tests (`tests/perspectives-leak|guards|pairing.test.ts`) were written
  by a subagent from the spec alone, without access to the projection code. They passed on their first run.
- A spec fix found by testing: the first strength rule called "let me check and get back to you" *tentative*. It is a
  firm commitment to follow up, and the question it answers is *deferred*. The spec, prompt and expected files were
  corrected (prompt v8).
- `pnpm test`: 389 tests, no network, no database.

## Run it

Requires Node 22 (`nvm use`), pnpm and Docker. Everything below works **without an Anthropic API key**: the
committed extractions and drafts are served from `fixtures/`.

```bash
cp .env.example .env.local      # set CIRCLEBACK_SIGNING_SECRET to any random string
pnpm install
pnpm db:up                      # Postgres 16 on localhost:5433
pnpm db:push                    # apply prisma/schema.prisma (no migrations)
pnpm build && pnpm start        # http://localhost:3000   (or: pnpm dev)
pnpm seed                       # sign + POST every fixture twice; the second is deduped
```

Open http://localhost:3000, pick a meeting, then "View as …" or "Compare" (press `d` there).

| Command | What it does |
|---|---|
| `pnpm extract [--force] [--meeting id]` | load (or, with a key and `--force`, re-run) the extraction |
| `pnpm extract:export` / `pnpm drafts [--force]` | write extractions / email drafts to `fixtures/` |
| `pnpm eval` | **the gate**: score the committed extractions (exit 1 on any failure) |
| `pnpm eval:heldout` | report on the held-out meeting from cache (exit 0) |
| `pnpm eval:variance --runs N` | N fresh live extractions per meeting (4 meetings), pass rate per item; caches nothing |
| `pnpm views:print` | every perspective as text |
| `pnpm screenshots` | with the app running: every page at 1440×900, plus instant-navigation and approve-flow checks |
| `pnpm demo:reset` | every proposed action back to "proposed" (for retaking a recording) |
| `pnpm build:static` | static demo into `out/` (set `PAGES_BASE_PATH=/CircleBack-Demo` for a project page) |
| `pnpm serve:static` | serve `out/` like GitHub Pages (under `PAGES_BASE_PATH`, real 404s) on :4173 |
| `pnpm check:static-leaks` | leak check on the static build's output |
| `pnpm screenshots --static --base-url http://localhost:4173/CircleBack-Demo` | the screenshot checks against the static demo |
| `pnpm record:demos` | the three captioned demo videos plus `full-tour.mp4` into `videos/` (static build served locally; needs ffmpeg) |
| `pnpm eval --fixtures` | the gate without a database (CI); automatic when `DATABASE_URL` is unset |
| `pnpm test`, `pnpm typecheck`, `pnpm lint` | |

With `ANTHROPIC_API_KEY` in `.env.local` (never exported in the shell), `pnpm extract --force` and
`pnpm drafts --force` call the model (`ANTHROPIC_MODEL`, default `claude-sonnet-5-5`).

### Deploying the static demo

`.github/workflows/pages.yml` runs on every push to `master`: install, `pnpm test`, `pnpm eval --fixtures`,
`pnpm build:static`, `pnpm check:static-leaks`, then it deploys `out/` to GitHub Pages. It uses no secrets. In the repo
settings, set Pages → Source to **GitHub Actions**. Fill in `demo-links.json` (repo and video URLs) to link them from
the demo's home page. `pnpm build:static` uses `.next/` as scratch space, so run `pnpm build` again before
`pnpm start`.

### Pointing a real Circleback automation at it

1. Expose the app: for example `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`.
2. In Circleback, create an automation with a **Send webhook request** step, and set its URL to
   `https://<your-tunnel>/api/webhooks/circleback`.
3. Put the webhook's signing secret in `CIRCLEBACK_SIGNING_SECRET` in `.env.local` and restart the app.
4. Tag the meeting `Sales`, `Review` or `Interview`, and add `fixtures/context/<meetingId>.json` with the internal
   domain and each attendee's role. Without both, the webhook answers 422 and logs why. (This demo reads meeting
   context from files. **In production, kind comes from tags, side from the workspace domain, and role from the
   CRM/ATS.**)
5. Extraction needs `ANTHROPIC_API_KEY` for a new meeting: run `pnpm extract --meeting <id>`.

## Limitations

- **Scripted meetings.** Three fictional meetings (`.example` domains), written to exercise the spec, plus one
  held-out meeting. Real transcripts will be messier.
- **No auth.** The viewer is chosen by URL (in both targets, including the director-only compare page), and the
  approve endpoint is open. The demo reset only answers on
  localhost. Anyone who can reach the app can read every view.
- **Full app only: missing pages return HTTP 200** while showing the 404 page, because the page shell streams before
  the lookup fails. The APIs return real 404s. The static demo serves a real `404.html` with status 404.
- **The static demo is a snapshot.** Its data is precomputed from the committed fixtures. Approvals stay in your
  browser, and nothing is received or sent.
- **Mock destinations.** "Sent to CRM (mock)" only records the approval. Nothing is sent anywhere.
- Cached pages can lag a re-extraction by about a minute (SWR revalidation then refreshes them). Webhook
  deliveries and approvals invalidate the cache immediately.
- One LLM extraction per meeting is cached and reused. Sampling isn't controllable on this model (no
  `temperature`), so a fresh run can differ. That is why the cache, not the sampler, is what makes views repeatable.

All companies, people and emails are fictional. The only real brand mentioned is Circleback.
