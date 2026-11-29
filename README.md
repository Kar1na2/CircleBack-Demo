# Follow-through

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
  shown the view's sections, not the transcript. A draft is rejected if it contains an internal label word, an
  evaluative term, or a date, number or price that isn't in that view. The email card says "Built only from what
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

- **`pnpm eval`: 25/25 expected items, 3/3 meetings** (`fixtures/expected/`), with the strict match: the main quote
  must contain the expected words, not just the right line. Distractors ("down the road, if you ever expand…")
  are never cited, and the interview's product-judgment topic is never covered. The prompt (`extraction-v11`) was
  tuned against these same items over 11 versions, so this measures fit to the spec, not generalization. In the
  last version, the interview and review meetings were each re-run once (see `docs/PROGRESS.md`).
- **Held-out check, honestly: a sanity check, not a measurement.** One extra meeting, written by a separate agent
  from a checklist of signal types, that could not see the prompt or the expected files
  (`fixtures/heldout/`). Single runs per prompt version: v7 6/6, v8 5/6, v9 4/6, v10 5/6, **v11 4/6**. It misses an
  open spec question (is a postponed question with no promise to find out "deferred" or "unanswered"?) and, in the
  last run, one tentative commitment. The prompt was never tuned on it. `pnpm eval:heldout` re-scores it from cache.
- **Leak tests written blind.** The external-view leak, guard and pairing tests (`tests/perspectives-leak|guards|pairing.test.ts`)
  were written by a subagent from the spec alone, without access to the projection code. They passed on the first run.
- **A spec fix found by testing.** The first strength rule called "let me check and get back to you" *tentative*.
  It is a firm commitment to follow up, and the question it answers is *deferred*. The spec, prompt and expected
  files were corrected (prompt v8), not the other way round.
- `pnpm test` runs 357 tests with no network and no database.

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
| `pnpm eval` / `pnpm eval:heldout` | score the cached extractions |
| `pnpm views:print` | every perspective as text |
| `pnpm screenshots` | with the app running: every page at 1440×900, plus instant-navigation and approve-flow checks |
| `pnpm demo:reset` | every proposed action back to "proposed" (for retaking a recording) |
| `pnpm test`, `pnpm typecheck`, `pnpm lint` | |

With `ANTHROPIC_API_KEY` in `.env.local` (never exported in the shell), `pnpm extract --force` and
`pnpm drafts --force` call the model (`ANTHROPIC_MODEL`, default `claude-sonnet-5-5`).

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
- **No auth.** The viewer is chosen by URL, and the approve endpoint is open. The demo reset only answers on
  localhost. Anyone who can reach the app can read every view.
- **Missing pages return HTTP 200** while showing the 404 page: the page shell streams before the lookup fails.
  The APIs return real 404s.
- **Mock destinations.** "Sent to CRM (mock)" only records the approval. Nothing is sent anywhere.
- Cached pages can lag a re-extraction by about a minute (SWR revalidation then refreshes them). Webhook
  deliveries and approvals invalidate the cache immediately.
- One LLM extraction per meeting is cached and reused. Sampling isn't controllable on this model (no
  `temperature`), so a fresh run can differ. That is why the cache, not the sampler, is what makes views repeatable.

All companies, people and emails are fictional. The only real brand mentioned is Circleback.
