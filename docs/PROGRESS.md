# Progress

Session memory across prompts. CLAUDE.md is the source of truth; this records what exists and every deviation.

## Prompt 1: scaffold, database, fixtures, webhook ingestion (2026-11-26)

### What now exists
- **Next.js 16.4.6** (App Router, Turbopack, TS strict, Tailwind 4), single app at the repo root, pnpm 12.
  `cacheComponents` is on (scaffold default): any per-request DB read must sit inside `<Suspense>` and call
  `await connection()` first (see `app/page.tsx`).
- **Postgres 16** via `docker-compose.yml` (host port 5433, user/pass `follow`, db `follow_through`).
- **Prisma 7.10.1** with `@prisma/adapter-pg`. Config in `prisma.config.ts`, which loads `.env.local`
  in-process through `@next/env`. The generated client goes to `lib/generated/prisma/` (gitignored;
  `postinstall` and `db:push` regenerate it). Import it from `@/lib/generated/prisma/client`.
- **Webhook** `POST /api/webhooks/circleback`. Steps: raw bytes → HMAC verify (401) → JSON/Zod
  (400) → dedupe by id (200 `duplicate`) → context and kind (422 if missing) → one transaction (Meeting,
  Attendees, Segments, WebhookDelivery) → 200 `stored`. A P2002 race is treated as a duplicate. Every
  outcome writes a `WebhookDelivery` row and one console line (no secrets).
- **Fixtures** for all three scenarios: `fixtures/payloads/`, `fixtures/context/`, `fixtures/expected/`.
- `/` is a placeholder server component listing meetings from the DB. The honesty footer is in `app/layout.tsx`.
- **Tests** (Vitest, no network, no DB): 49 tests in `tests/`.

### Key files
| Path | What |
|---|---|
| `lib/circleback/schema.ts` | Zod schema for the Circleback payload (missing nullable fields → `null`) |
| `lib/circleback/signature.ts` | `signBody`, `verifySignature` (hex HMAC-SHA256, `timingSafeEqual`, never throws) |
| `lib/meetings/context.ts` | Zod for meeting context, Kind/Side/Role enums, `kindFromTags`, `sideForEmail`, `roleForEmail` |
| `lib/meetings/speakers.ts` | `normalizePersonName`, `assignAttendeeIds` (slugs), `resolveSpeaker` (name → email → unique first name → null) |
| `lib/meetings/records.ts` | Pure `buildMeetingRecords(payload, context)` → rows to store |
| `lib/server/db.ts` | Prisma client singleton (`server-only`) |
| `lib/server/context.ts` | Loads `fixtures/context/<id>.json` (`server-only`) |
| `lib/server/webhook.ts` | `handleCirclebackDelivery(rawBody, header)` (`server-only`) |
| `app/api/webhooks/circleback/route.ts` | Thin route handler |
| `lib/eval/expected.ts` | Zod schema for `fixtures/expected/*.json` (for tests now, `pnpm eval` later) |
| `scripts/seed.ts` | Signs each payload's exact bytes and POSTs it twice |
| `tests/scenario-lines.ts` | CLAUDE.md key lines and distractors, extracted verbatim from CLAUDE.md |

### Data model notes
- `Attendee` has a composite PK `(meetingId, id)`. `id` is a readable slug (`tom-alvarez`, `priya-nair`),
  so routes will read `/meetings/mtg_sales_ledgerline/as/tom-alvarez`. `Segment.attendeeId` and
  `OutboxItem.viewerAttendeeId` are composite FKs `(meetingId, …)` with NO ACTION.
- Attendee ids by meeting: sales `maya-chen`, `tom-alvarez` · review `priya-nair`, `dana-ruiz`,
  `marcus-webb` · interview `sam-okafor`, `riley-tanaka`.
- `kind`, `side`, `role` are Prisma enums with the same values as the Zod enums in `lib/meetings/context.ts`.
- `WebhookDelivery.meetingId` is not a FK, because rejected deliveries can name meetings that were never stored.
- The rubric lives only in `fixtures/context/mtg_interview_tidewater.json`. It is not copied into the DB.

### Commands
```bash
nvm use                 # Node 22 (.nvmrc); the machine's default is Node 24
pnpm install            # runs prisma generate
pnpm db:up              # docker compose up -d --wait
pnpm db:push            # prisma db push && prisma generate
pnpm dev
pnpm seed               # 3 × (stored, duplicate)
pnpm test               # vitest run
pnpm typecheck          # next typegen && tsc --noEmit
pnpm lint
pnpm db:reset           # prisma db push --force-reset; Prisma blocks this for AI agents without the user's consent
```

### Acceptance results (run in this session)
- `docker compose up -d` → `pnpm db:push` → `pnpm dev` → `pnpm seed`: 3 meetings, 6 webhook deliveries
  (3 `duplicate=true`), 7 attendees with correct side and role, 122 segments, all speakers resolved.
- `/` lists the 3 meetings. `pnpm test`: 49/49. `pnpm typecheck`, `pnpm lint` and `pnpm build` are clean.
- Manual negative checks (rows deleted afterwards): missing, wrong or tampered signature → 401;
  non-JSON → 400; schema mismatch → 400 with issues; no context file → 422. All were logged.

### Deviations from CLAUDE.md / the prompt
1. Node 22.23.5 installed via nvm (the default was 24). Added `.nvmrc` and `engines`.
2. Prisma is pinned at 7.10.1: npm's `latest` tag for the `prisma` CLI points at `8.0.0-rc.36`. Prisma 7
   needs a driver adapter (`@prisma/adapter-pg`) and `prisma.config.ts`.
3. pnpm 12 fails installs on unapproved build scripts. `pnpm-workspace.yaml` allows esbuild and the Prisma
   packages. It's pnpm's settings file; this is not a monorepo.
4. Schema additions: `WebhookDelivery.responseStatus` and `note`. `Attendee` uses a composite PK with a slug
   `id`, and `role` is nullable. `durationSec` is a Float.
5. Webhook returns 422 for a meeting with no Sales/Review/Interview tag or no context file, and 500 for a
   missing secret or a storage failure (Circleback retries those).
6. `verifySignature` trims and lowercases the header, and rejects an empty secret.
7. Expected fixtures are a superset of the prompt's shape. Added `directedTo`, `beneficiary`, `decidedBy`,
   `conditionIncludes` and `actionIncludes` where the CLAUDE.md "Expected" line states them. Attendees are
   referenced by email.
8. Removed the scaffold's Google font (system font stack). Kept Next's managed `AGENTS.md`.
9. Not installed yet: `swr`, `@anthropic-ai/sdk` (nothing uses them yet).

### Notes for the next prompts
- `server-only` throws outside the `react-server` condition. Scripts that import `lib/server/**` need
  `tsx --conditions=react-server …`. Vitest needs `resolve.conditions` or an alias if a test imports
  `lib/server/**`. Pure logic should stay in `lib/meetings/**`-style modules.
- Segment indices are `0..n-1` in payload order and stored as `Segment.idx`.
- The fixture transcripts came from a one-off generator (not committed); the JSON files are the source of truth.
  If you edit a transcript, keep key lines verbatim and run `pnpm test`.

## Prompt 2: extraction, validation, cache, eval (2026-11-27 → 2026-11-28)

Built over two sessions. The first stopped after tuning the prompt to v5 without filling the cache. The second
tuned to v7, added one dedupe rule, filled the cache, committed the fixtures and wrote this section.

### What now exists
- **One extraction per meeting.** `getExtraction(meetingId)` in `lib/server/extraction/run.ts` builds a canonical
  `ExtractionInput` from the DB plus the context file and hashes it. Then: DB row → committed fixture
  `fixtures/extractions/<id>.json` → live LLM (only with a key). `--force` always calls the LLM.
  `EXTRACTION_MODE=live` checks the DB, then calls the LLM (it skips the fixture).
- **LLM call** (`lib/server/extraction/anthropic.ts`): `@anthropic-ai/sdk` 1.14.0, streaming, structured
  outputs (`output_config.format` via `zodOutputFormat`), `effort: "high"`, `max_tokens` 32000. There is no
  fallback model. A refusal, `max_tokens`, a missing parsed output or an API error throws `ExtractionLlmError`,
  and the scripts stop with "Nothing was faked or mocked."
- **Validation pipeline** (`lib/server/extraction/validate.ts`) runs the 6 CLAUDE.md steps in order. Each
  candidate that fails goes to `rejected` with `{type, stage, reason, candidate}`. Quotes are stored as the
  exact source span, so the UI can highlight them with a plain `indexOf`.
- **Signal ids**: `sig_` + 12 hex chars of sha256(type | first evidence segment | normalized summary).
- **Eval** (`lib/eval/score.ts`, `pnpm eval`): compares cached signals with `fixtures/expected/*.json`. It checks
  each item's fields, that the distractor is never cited (in any evidence list), and that `product_judgment`
  is not covered. Extra signals are listed but don't fail. It never calls the LLM.
- **Current cache**: prompt `extraction-v7`, model `claude-sonnet-5-5`, committed in `fixtures/extractions/`.
  **Eval 25/25 items, 3/3 meetings.** Sales has 9 signals. Review has 8 (1 rejected: Dana's conditional decision
  restated as a concern). Interview has 9 (coverage: ownership, debugging, collaboration; no product_judgment).
  The one extra is Maya's "Confirm NetSuite integration with solutions team" commitment, which the transcript
  supports ("let me confirm with our solutions team and get back to you").

### Key files
| Path | What |
|---|---|
| `lib/signals/schema.ts` | Zod for signal drafts, stored signals and rejected signals (pure, importable from the client) |
| `lib/signals/quotes.ts` | `normalizeForMatch`, `locateQuote` (case, whitespace, curly-quote folding → exact source span) |
| `lib/server/guards.ts` | Banned evaluative terms (with inflections), forbidden action words |
| `lib/server/prompts/extraction.ts` | `PROMPT_VERSION`, system prompt, user prompt (attendee ids, a 15-day deadline calendar, `[idx] mm:ss speaker: text`) |
| `lib/server/extraction/input.ts` | `buildExtractionInput`, `canonicalJson`, `computeInputHash` |
| `lib/server/extraction/llm-output.ts` | The deliberately loose output schema sent to the model (per-type lists, enums only) |
| `lib/server/extraction/record.ts` | `extractionRecordSchema` (DB row = fixture file shape), `validateRawOutput` |
| `lib/server/extraction/run.ts` | Cache chain, `findCachedExtraction` (never calls the LLM), `exportExtractionFixture` |
| `scripts/extract.ts`, `extract-export.ts`, `eval.ts` | The three new commands; `scripts/lib/env.ts` loads `.env.local` in-process |
| `tests/extraction-fixtures.test.ts` | Committed cache is current (hash), reproducible (re-validating raw gives the stored signals), and passes the eval |
| `tests/stubs/server-only.ts` | Vitest alias so tests can import `lib/server/**` |

### Schema change
`Extraction` gained `servedModel String?` (the model the API reported), `raw Json` (the model output before
validation) and `usage Json?` (`{inputTokens, outputTokens}`). Applied with `pnpm db:push`.

### Commands
```bash
pnpm extract [--force] [--meeting <id>]   # cached by default; prints every signal and every rejection
pnpm extract:export                       # DB → fixtures/extractions/<id>.json
pnpm eval                                 # cache only; exits 1 on any failure
pnpm test                                 # 130 tests, no network, no DB
```

### Results (run in this session)
- `pnpm test` 130/130 · `pnpm typecheck` and `pnpm lint` clean · `pnpm eval` 25/25 items, 3/3 meetings.
- Cache chain: with the v7 DB rows deleted, `pnpm extract` loads all 3 from the fixtures (no LLM call); the next run serves them from the DB.
- Repeat runs, 3 live extractions per meeting with a dev-only scratch script that saves nothing (not committed):
  v5 17/18, v6 9/9, v7 9/9. The cached v7 run was the first and only real run of v7. It was not re-rolled.
- Cost: one full extraction is about 19.5K input / 5.5K output tokens, about $0.09 at Sonnet 5.5 prices.

### Deviations from CLAUDE.md
1. **No `temperature: 0`.** API version `2026-10-21` (what SDK 1.14 sends) returns 400 for `temperature`,
   `top_p` and `top_k` on every model. Determinism comes from the cache instead: each input is extracted once,
   then always served from the DB or the committed fixture.
2. No server-side refusal fallback. A fallback would serve a model other than `ANTHROPIC_MODEL`, and CLAUDE.md
   says to stop on a failed LLM call.
3. The cache key's "context" includes the meeting facts the prompt shows (name, kind, start time, attendees)
   along with the context file.
4. Changing the validator does not change the cache key, because the CLAUDE.md key has no validator version.
   `tests/extraction-fixtures.test.ts` fails if the committed fixtures drift from the validator. In this
   session the v7 rows were re-validated from their stored raw output after the new dedupe rule (scratch
   script, no LLM call) and then exported.
5. Stricter than CLAUDE.md: a quote must be at least 3 words unless it is the whole segment.
6. Attendee references are attendee ids (`tom-alvarez`). The validator also accepts a name or email and
   converts it to the id.
7. Banned terms also match inflections (confidence, hired, recommended, red flags, …). In interviews,
   evidence quotes are checked too, except the candidate's own words, which are kept as said.
8. Dedupe (step 6) has one rule across types: a concern that cites the same first line as a decision or
   question by the same person is a duplicate of it.
9. The model returns a loose schema (per-type lists, enums only). The length and cross-field rules are applied
   per item by the validator, so one bad item is rejected without failing the whole extraction.
10. The prompt was tuned against the same expected items the eval checks, and there is no held-out set. The
    eval measures fit to the CLAUDE.md spec, not how well the prompt generalizes.
11. The local DB still holds the v1–v6 extraction rows from tuning. They are harmless: lookups are by input hash.

### Notes for the next prompts
- Read signals through `getExtraction(id)` (or `findCachedExtraction(id)` to never call the LLM) and use
  `record.signals`. Never show `raw` or `rejected` to a viewer. `rejected` can feed the director strip if
  needed, as type + reason only.
- The evidence `quote` is an exact substring of `Segment.text` (the same text as the payload transcript).
- After changing the prompt, the validator or a transcript: `pnpm extract` → `pnpm eval` → `pnpm extract:export` → `pnpm test`.

## Prompt 2: gap check against the actual prompt text (2026-11-28)

The real Prompt 2 text arrived after the work above (both sessions had started from "continue"). This pass
checked the work against it and fixed only what was missing and mattered. Nothing was redone.

### Gaps against Prompt 2
| Item | Status | Where / note |
|---|---|---|
| 1. Zod union + TS types | done | `lib/signals/schema.ts` |
| 1. JSON Schema for the LLM | done, differently | `lib/server/extraction/llm-output.ts`, sent as a structured-output format through the SDK's `zodOutputFormat`, not as a tool `input_schema` (see 3) |
| 1. schema ↔ JSON Schema sync test | **was missing, added** | `tests/llm-schema-sync.test.ts`: same types, fields, nullability, enums and evidence shape, plus a round-trip parse. Breaking `beneficiary`'s nullability and `topic`'s enum on purpose made it fail |
| 2. Prompt file | partial | Named `lib/server/prompts/extraction.ts`, not `extract.ts`. Exports `PROMPT_VERSION` |
| 2. Definitions, verbatim quotes, date + weekday, hypotheticals, action rule, neutral summaries, interview rules | done | Weekdays come from a 15-day date → weekday calendar in the user message |
| 2. "I believe… let me confirm" / "let me check" → question deferred | done in substance | Worded as "said they'd find out and get back"; the literal phrases aren't in the prompt |
| 2. Strength rules | partial | The tentative examples are "maybe", "I'd have to run it by…" and "I can't promise". "probably" and "let me check" aren't listed. The cached Maya commitment ("let me confirm with our solutions team and get back to you") is `firm`; by Prompt 2's rule it would be `tentative`. Not changed |
| 2. User message format | partial | `[12] 04:31 tom-alvarez: …` (no parentheses; attendee id instead of the name) |
| 3. One forced `record_signals` tool, temperature 0 | **not possible** | Probed live on `claude-sonnet-5-5`: `temperature` → 400 "temperature: Extra inputs are not permitted"; forced `tool_choice` → 400 "tool_choice: type "tool" and "any" are not supported for this model." Structured outputs were used instead |
| 3. Validation pipeline + stable ids, store `{signals, rejected}` | done | `lib/server/extraction/validate.ts`, `run.ts` (the file isn't `lib/server/extract.ts`); also stores `raw`, `servedModel`, `usage` |
| 4. Modes, `--force`, clear error | done | `lib/server/extraction/run.ts` |
| 5. `extract`, `extract:export` | done | `scripts/` |
| 5. `eval` match rule | partial | Matches on the cited *segment* containing `quoteIncludes`, not the *quote*. Re-scoring the cache with the stricter quote rule also gives 25/25 |
| 5. `eval` table | partial | A ✓/✗ line per item with failure reasons, distractor and mustNotCover lines, extras listed, rejected count with reasons, exit 1 on any failure. It is a list, not a table, and "missing" and "wrong field" are both ✗ with a reason |
| 6. Quote, interview-guard and action-guard tests | done | `tests/quotes.test.ts`, `tests/validate.test.ts` (fabricated quote, real quote on the wrong segment, banned terms, internal concerns, "Maybe send…") |
| 6. Tests written by a subagent | **missing, not redone** | The previous session wrote every test itself (0 subagent calls) |
| Acceptance | done | 7 prompt versions (6 revisions) to reach 25/25. `fixtures/expected` has been unchanged since Prompt 1 (`git log` shows only 7a8cd46). Fixtures exported and committed |

### This pass
- `pnpm db:reset` (with your consent), `pnpm seed` (3 stored, 3 duplicates, all signatures valid) and
  `pnpm extract`: the DB now holds only the three v7 rows, loaded from the fixtures with no LLM call.
- `pnpm eval` 25/25 items, 3/3 meetings · `pnpm test` 137/137 · typecheck and lint clean.
- **Held-out check** (`fixtures/heldout/`, see its README): a subagent that couldn't read the prompt or the
  expected files wrote the payload and expected file. One live run: **6/6 pass, 0 extras, 0 rejected**,
  6668 in / 1582 out tokens. It is not seeded, not in the UI, and not in `pnpm eval`. The runner was a
  one-off scratch script (not committed): it built the input from the payload and context files the same
  way the tests do, made one `callExtractionModel` call, then ran `validateRawOutput` and `scoreExtraction`.

## Prompt 2 follow-up: strength-rule spec correction (v8), strict eval match, `eval:heldout` (2026-11-28)

### Decisions applied (yours)
1. **Strength rule, a spec correction.** "let me check/confirm … and get back to you" is a FIRM commitment to
   follow up, and the question it answers is deferred. "tentative" is only for hedging about doing the action
   itself ("maybe", "probably", "I'd have to run it by X before I can say yes"). Applied in:
   - the prompt, now `extraction-v8`. A firm commitment also gets `condition: null`, and "deferred" notes that
     the promise is also a firm commitment.
   - `fixtures/expected/mtg_review_copperleaf.json`: Marcus's design-lead commitment, tentative → firm.
   - CLAUDE.md: the Signals section has the rule, and the Scenario B "Expected" line now says Marcus firm.
   - the hand-written "perfect" review set in `tests/eval-score.test.ts`.
2. **Strict eval match is permanent** (`lib/eval/score.ts`): a main-evidence QUOTE must contain
   `quoteIncludes`; citing the right segment is no longer enough. Distractors are still checked by segment.
   New test: the right segment but a different part of it → no match.
3. **`pnpm eval:heldout`** (`scripts/eval-heldout.ts`): builds the input from `fixtures/heldout/{payloads,context}`
   (no DB) and re-scores `fixtures/heldout/extraction.json` from cache without a key. A stale cache → exit 1
   with a message. `--live` makes one call, only when no extraction exists for the current prompt version
   (`--force` overrides). Exit 1 on failure. The eval printing is shared with `pnpm eval` through
   `printEvalReport` in `scripts/lib/format.ts`.
4. File names, transcript format and the eval table were left alone.
5. CLAUDE.md "Stack" now says: structured outputs, and no `temperature` or forced `tool_choice` (both 400 on
   this model, probed 2026-11-28). Those two are no longer deviations.

### v8 vs v7 (live `pnpm extract --force`; you reviewed this diff and accepted v8 as is)
- Marcus's design-lead commitment: tentative → firm, condition "design team capacity" → null, evidence 30,31 → 30.
- Dana's "Loop in sales leadership": beneficiary null → priya-nair. Debatable, and not checked by the expected
  file. It now shows in Priya's "Waiting on others".
- Interview coverage cites one more of Riley's own lines each: ownership 6 → 6,7 and debugging 11 → 11,12.
- Review: v7's rejected duplicate concern wasn't produced (0 rejected).
- Wording only: 3 commitment actions and about 20 of 26 summaries. No other field changed.
- **Eval on v8: 25/25 items, 3/3 meetings.** Extra: Maya's "Confirm NetSuite integration with solutions team"
  (firm, now matching the corrected rule). Rejected: none.

### Held-out regression run (v8, one live call, reported as is)
**5/6, FAIL.** "Will multi-entity support be included in our plan next year?" came back `unanswered`, expected
`deferred`. The reply: "I don't know yet. Product is still working out how to package it, so let's come back
to that one in January." v7 had scored it `deferred` (6/6). The likely cause is v8's wording: "deferred …
(that promise is also a firm commitment)", next to the existing "unanswered means no answer was given and
none was promised", makes a postponement with no promise read as unanswered. This is one sample per version,
so the cause is not proven. It exposes a spec gap: CLAUDE.md doesn't say whether a postponed question with
nobody promising to find out is deferred or unanswered. Not tuned on and left for your decision.

### Results
`pnpm test` 138/138 · typecheck and lint clean · `pnpm eval` 25/25 · `pnpm eval:heldout` 5/6 (exit 1, from cache).
Live calls in this step: 3 (v8 extraction) + 1 (held-out) ≈ $0.12.

## Prompt 3: perspectives (2026-11-28)

### What now exists
- **Pure projection layer** in `lib/perspectives/` (no IO, no `server-only`, importable by the client for its types
  and schemas). The server loader is `lib/server/views.ts`. Every view is computed on the server from the meeting's
  one cached extraction. There is no LLM call per viewer.
- **Type-level leak barrier.** External item types are `z.infer<strict schema> & Forbid<internal-only keys>`. Every
  internal-only key (`summary` except on decisions, `strength`, `condition`, `topic`, `rubricKey`, `decidedBy`,
  `askedBy`, `pairedQuestion`, …) is `?: never`, so spreading or copying a signal into an external item does not
  compile. `tests/perspective-types.test.ts` holds 13 `@ts-expect-error` leak attempts, and `pnpm typecheck` fails if
  any of them ever compiles. Mutation-checked: adding `strength` to `projectExternal` is a compile error, and
  neutralizing `Forbid` gives 12 unused-`@ts-expect-error` errors. At runtime, external views are also parsed with
  the strict schemas before they are returned, so an unknown key throws.
- **Pairing** (`pairing.ts`). Rule: commitment owner = question `directedTo`, main-evidence segment gap ≤ 2,
  one-to-one, closest first. It finds 4 pairs in the fixtures: NetSuite/Maya, visa/Sam, designer/Marcus, and
  rollback/Priya. Pairs merge only inside one section, into the commitment with `pairedQuestion`. Stored signals
  are untouched.
- **API**: `GET /api/meetings`, `GET /api/meetings/:id/views/:attendeeId`, `GET /api/meetings/:id/compare`
  (director-only: an `audience: "director-only"` field plus an `X-Audience` header). Params are Zod-validated.
  Status codes: 400 bad id, 404 unknown meeting or attendee, 422 role problem, 503 no cached extraction and no key,
  502 LLM failure. Each handler calls `connection()` first, so the routes are dynamic in `next build`.

### Key files
| Path | What |
|---|---|
| `lib/perspectives/types.ts` | `MeetingData` (projection input), strict Zod DTOs, `Forbid`, `INTERNAL_ONLY_FIELDS`, `isExternalView` |
| `lib/perspectives/visibility.ts` | `project` (overloaded by viewer side), `projectInternal`, `projectExternal`, status mapping |
| `lib/perspectives/membership.ts` | One named predicate per CLAUDE.md section clause (`yourFollowUps`, `dealBlocker`, …) |
| `lib/perspectives/sections.ts` | `INTERNAL_SECTIONS` / `EXTERNAL_SECTIONS` (role → ordered configs), `BANNERS`, builders, `mergePairs`, sort |
| `lib/perspectives/pairing.ts` | `pairQuestionsWithCommitments` |
| `lib/perspectives/crm.ts` | `proposeCrmUpdate` (salesperson's "Proposed CRM updates": next step, blockers, tasks) |
| `lib/perspectives/view.ts` | `buildView`, `buildCompare`, `COMPARE_PAIRS`, `withheldFromExternal` |
| `lib/perspectives/meeting.ts` | `toMeetingData`, `resolveViewer` (fails closed), `PerspectiveError`, name helpers |
| `lib/perspectives/text.ts` | `renderViewText` (views:print and the text snapshots) |
| `lib/server/views.ts` | `loadMeetingData` (DB + context + cache; attendees in payload order), `listMeetings`, `listDeliveries`, error → HTTP |
| `app/api/meetings/**/route.ts` | The three thin route handlers |
| `scripts/views-print.ts` | `pnpm views:print` (cache only, never calls the LLM) |
| `tests/helpers.ts` | `fixtureMeetingData`, `fixtureView`, `fixtureCompare`, `VIEWERS` (all 7 attendees) |
| `tests/perspectives-snapshots.test.ts` | JSON snapshots + text file snapshots (`tests/__snapshots__/views/*.txt`), determinism, cross-view consistency |
| `tests/perspectives-{leak,guards,pairing}.test.ts` | Written by a subagent from CLAUDE.md + the prompt only (it couldn't read `lib/perspectives/**`) |

### Commands
```bash
pnpm views:print     # all 7 perspectives as text (needs the DB: pnpm db:up, seeded)
pnpm test            # 280 tests, no network, no DB
pnpm typecheck       # also enforces the @ts-expect-error leak checks
```

### Results (run in this session)
- `pnpm test` 280/280 (138 before + 29 snapshot/type tests + 113 subagent tests). `pnpm typecheck`, `pnpm lint` and
  `pnpm build` are clean. `pnpm eval` 25/25.
- Subagent tests: 113 written, 0 failed on the first run, so no implementation fix was needed. I removed three
  unused-variable lint warnings in its files without changing any assertion.
- `pnpm views:print` output is identical to the fixture-built text snapshots. The 7 API views (dev server) deep-equal
  the fixture-built views. Compare: sales withholds `[concern/competition]` from Tom, review `[]`, interview
  `[coverage ×3]` from Riley. Deliveries show 2 per meeting (one signature-valid original, one duplicate).

### Deviations and interpretations
1. **7 views, not 6.** Both executives (Dana, Marcus) are printed and snapshotted. Marcus's view is where the
   designer pairing shows.
2. **"Your follow-ups" uses the salesperson definition for every role**: own commitments plus questions to you that
   are deferred or unanswered. CLAUDE.md defines it only for the salesperson, and the Sam/Marcus pairing checks need it.
3. **The pairing rule ignores question status**, as written. So Priya's rollback commitment (seg 19) also absorbs
   Marcus's *unanswered* rollback question (seg 17) in her "Your follow-ups".
4. **"Proposed CRM updates" is built now**, deterministically: next step = earliest-due own commitment (undated
   last), blockers = the Deal-blocker clauses, tasks = own commitments + deferred questions to you, with pairs as one
   task. Approval, `OutboxItem`, the toast and the email draft are not built.
5. Rubric coverage stays in rubric order (a checklist) rather than timestamp order.
6. External "Your questions" = questions the viewer asked **or was asked**, matching the visibility rule (none of the
   second kind in the fixtures). External concerns carry no `resolutionEvidence` (the table says quote + status).
   `partially_addressed` → "Still open".
7. Section readings: presenter "Decided" = made decisions; "What it takes to get approval" = all conditional
   decisions; executive "What you asked for" = your questions + your conditional decisions (shown by their
   condition); "Owed to you or the team" = others' commitments to you, another internal attendee, or nobody;
   "external" means side (email domain).
8. `{vendor}` = the first label of `internalDomain`, capitalized ("Ledgerline"). `{customer}` = external attendees'
   first names ("Tom").
9. The external view's `meeting` has no `kind` and its attendees are `{id, name}` only. Evidence refs carry `timestamp`.
10. `GET /api/meetings` returns `{ meetings: [...] }` (an object, not a bare array). Compare adds `audience`.
    `withheldFromExternal` counts signals the external projection drops entirely. Field-level omissions are not counted.
11. A role/side mismatch (an internal "customer", an external "interviewer") is refused with 422, not guessed.
12. **Spec tension, not triggered by the fixtures**: external decisions keep `status` per the table, so a
    *conditional* decision would put "conditional" into an external view and trip the leak word list.

### Notes for the next prompts
- UI: fetch with SWR and parse with `perspectiveViewSchema` / `compareViewSchema`. Narrow with `isExternalView`.
  `pairedQuestion` renders as "{Asker} asked: {quote}". A rubric row with empty `coverage` shows its `note`.
- `ExternalView` is the type the email-draft LLM input must take.

## Prompt 3 fixes (2026-11-29)

### Projection fixes (commit "Perspectives: one appearance per view, …")
- **One appearance per view** (`buildInternalSections` / `buildExternalSections`): a `claimed` set walks the sections in
  config order, and a signal is listed only in the first section that claims it. A question absorbed into its
  paired commitment as context is not claimed. Proposed CRM updates is exempt.
- **Salesperson order** is now Deal blockers · Your follow-ups · What {customer} committed to · Decisions · Proposed
  CRM updates. As a result, Tom's CFO step and the NetSuite question show only in Deal blockers, and "What Tom
  committed to" holds only the seat count.
- **Pair context wherever the commitment appears** (internal views, `attachPairs`). Example: Priya's "Waiting on
  others" shows Marcus's item with her designer question. External commitments still carry no question context:
  the field table doesn't list it, and the viewer already sees that question in "Your questions".
- **External concerns** now carry `resolutionEvidence` (the reply quote). It was removed from `INTERNAL_ONLY_FIELDS`.
- **External decisions** show `status` "Agreed" (made) or "Pending" (conditional), and never the condition. "conditional"
  stays in the leak word list.
- **CLAUDE.md**: the Perspectives section was rewritten to match (field table, pairing, one appearance per view, every
  section reading from the Prompt 3 deviations that you kept, names, API shapes).
- **Consequence to know**: Dana's "What you asked for" is now empty. Her conditional Q1-headcount decision is claimed first
  by "Your decisions", which shows the condition too.
- **Tests**: `tests/perspectives-appearance.test.ts` (18): no duplicate ids per view, first claim wins, CRM exempt, Priya's
  Marcus item carries the designer question, Dana's owed items carry both questions, Tom's price concern shows Maya's reply,
  Riley's shows Sam's, Tom's decision says Agreed. Three assertions in the subagent's `perspectives-leak.test.ts` were
  updated to the revised field table (concern whitelist + `resolutionEvidence`, decision status mapping, internal-only
  key list). Nothing else in its tests changed, and all its pairing and guard tests passed unchanged.

### Prompt v9 (question stakes): accepted by you after reviewing the signal diff (2026-11-29)
- `lib/server/prompts/extraction.ts` → `extraction-v9`. A question's summary now includes stakes the asker states in the
  same segment (generic example in the prompt, not the fixture line). CLAUDE.md's Signals `summary` bullet says the same.
- `pnpm extract --force`: 3 live calls, 0 rejected (6866/2391, 6582/1003, 6758/2169 tokens in/out).
  `pnpm eval` 25/25, 3/3. Exported to `fixtures/extractions/`, snapshots updated, `pnpm test` 298/298.
- The diff against v8 is 6 question-summary changes plus 32 other changes. It was held for your review, and you accepted v8 → v9 as is. The ones that
  matter: Tom's CFO commitment beneficiary maya-chen → null (and action "Run annual pricing by CFO"); Dana's loop-in
  beneficiary priya-nair → null (it leaves Priya's "Waiting on others"); Q1 condition "Full-beta activation numbers" →
  "Activation numbers from the full beta"; the expand-beta decision summary lost its subject ("Expand the beta to …");
  several quotes lost a trailing period or a leading word ("Yes," on the SSO answer, "So" on the pilot decision);
  Riley's concern gained a second resolution quote (seg 34); summaries in the review and interview now use full names.
  Tom's and Riley's views change too (actions, decision summary, the SSO reply quote).
- The NetSuite summary says "said it's a dealbreaker", but its evidence quote is still only "Does it integrate with
  NetSuite?". The stakes are in the cited segment, not in the quoted span.
- `fixtures/heldout/extraction.json` is stale under v9. `pnpm eval:heldout` needs one live call (`--live`) to refresh.

### Wording-independent ids, executive order, pills, held-out refresh (2026-11-29)
- **Signal ids** (`lib/server/extraction/validate.ts`): `sig_` + 12 hex of sha256(type | sorted unique main-evidence
  segments | primary person). The primary person is owner / askedBy / raisedBy / decidedBy[0] / rubricKey. The
  summary and action are no longer part of it. Two kept signals with the same key (one person, two commitments in one
  line) are numbered `#2`, `#3` in candidate order, so ids stay unique. Dedupe lost its "same id ⇒ duplicate" shortcut,
  which no longer holds. It is content-only now, and nothing in the fixtures changed because of it.
- **Re-validated from the stored raw output, no LLM call.** A scratch script ran `validateRawOutput` on each v9 DB row,
  checked that only the ids changed (26/26 signals, 0 rejected before and after), and updated the rows. Then
  `pnpm extract:export`. Cross-check: the v8 raw output (from git) re-validated under the new scheme gives the same
  26 ids as v9, even though v9 reworded 20+ summaries and actions.
- **Tests** in `tests/signal-ids.test.ts`: rewording every summary and action of each fixture keeps every id; ids
  ignore quote span, due date and beneficiary; they depend on the segment set (in any order), the type and the primary
  person; two commitments in one line stay distinct.
- **Executive order**: What you asked for · Your decisions · Owed to you or the team · Your follow-ups · Open concerns.
  Dana's conditional Q1 decision is now under What you asked for (by its condition). Her Your decisions holds the made
  decision only. Marcus's Your decisions is still "Nothing here".
- **CLAUDE.md**: the Signals `id` rule, the executive order, and the Look pills (Agreed green, Pending amber outline).
- **Held-out, one live v9 run (as is): 4/6, FAIL** (6897 in / 1693 out tokens, 0 rejected). `fixtures/heldout/extraction.json` is updated.
  - The reissue-cards question: right segment, type and status (answered), but the quote is trimmed to "do our
    cardholders keep their current cards". The strict quote match needs "…or does everyone get reissued?", so it
    counts as an extra. v9 trims quote spans on the main fixtures too.
  - The multi-entity question: `unanswered`, expected `deferred`. Same as v8. Still the open spec question: CLAUDE.md
    doesn't say what a postponement with no promise to find out is. Not tuned on.
- Results: `pnpm test` 309/309 · typecheck, lint clean · `pnpm eval` 25/25 · `pnpm eval:heldout` 4/6 (exit 1) · `pnpm views:print` OK.
- Live calls this session: 3 (v9 extraction) + 1 (held-out).

## Prompt 4: UI (2026-11-29)

### What now exists
- **Three screens**, each a server component that renders its data with the same function as its API route and
  hands it to SWR as `fallback` under the API URL. SWR revalidates once on mount (`revalidateOnFocus: false`) and
  every response is parsed with the Prompt 3 strict Zod schemas (`lib/ui/api.ts`). The browser never builds,
  filters or hides a view: it renders the DTO it was given.
  - `/`: one card per meeting (kind pill, name, PT date, duration, attendees with role · side), a "View as {first
    name} · {Role}" button per attendee with a role, and Compare.
  - `/meetings/[id]/as/[attendeeId]`: header "Viewing as … · Role · Internal|External", the optional banner, sections
    on the left (60%), the transcript on the right (40%, its own scroll).
  - `/meetings/[id]/compare`: "What Maya sees" / "What Tom sees" panes, a collapsible shared transcript drawer
    (collapsed by default, opened by any chip), and the director strip on `d` (off by default).
- **Evidence linking** (`components/EvidenceFocus.tsx`, `TranscriptPanel.tsx`): a chip click scrolls the transcript's
  own container (never the page) to center `#seg-<idx>`, flashes the exact quoted span for 2s
  (`lib/ui/highlight.ts`: `indexOf`, then `locateQuote` as the fallback), then leaves an underline and a left bar on
  the most recently clicked quote. Chips that cite the same quote are active together, across both compare panes.
- **App frame**: full-height layout (`app/layout.tsx`): a persistent top bar, each page scrolling inside `main`, and
  the honesty footer always on screen. 14px base, slate neutrals, one accent (teal, `--color-accent-*` in
  `app/globals.css`), system font stack. Pills follow CLAUDE.md "Look". Strength pills render only for internal
  items, because the external DTO has no strength field.
- **No skeletons**: every Suspense fallback is `null`, so a direct load streams the content in the same response.

### Key files
| Path | What |
|---|---|
| `lib/server/api-data.ts` | `getMeetingList`, `getView`, `getCompare` → `ApiResult`; `toResponse`. Used by the routes AND the pages |
| `lib/server/views.ts` | `perspectiveErrorResponse` is now `perspectiveFailure` → `{status, body}` (same statuses and messages) |
| `lib/ui/api.ts` | SWR keys (`meetingsKey`, `viewKey`, `compareKey`), Zod-parsing fetchers, `ApiError` |
| `lib/ui/format.ts`, `director.ts`, `highlight.ts` | Pure: dates from Intl parts (no hydration drift), webhook summary, withheld grouping, quote span |
| `components/` | `SectionList`, `SignalItem`, `Pill`, `EvidenceChip`, `TranscriptPanel`, `ViewerHeader`, `Banner`, `DirectorStrip`, `HonestyFooter`, plus `EvidenceFocus`, `AppBar`, `ErrorPanel`, `RefreshNotice`, `people.ts`, and the three screens (`MeetingCards`, `PerspectiveScreen`, `CompareScreen`) |
| `app/meetings/[id]/as/[attendeeId]/page.tsx`, `app/meetings/[id]/compare/page.tsx` | Server pages (Suspense → `connection()` → data → `SWRConfig`) |
| `scripts/screenshots.ts` | `pnpm screenshots` (Playwright, Chromium only) |
| `tests/ui.test.ts` | Every chip in all 7 fixture views highlights an exact span of its own segment; director text; formatting; keys |

### Commands
```bash
pnpm build && pnpm start      # or pnpm dev
pnpm screenshots              # needs the app running at APP_BASE_URL; writes screenshots/*.png (gitignored)
```
`pnpm screenshots` writes `home.png`, `as--<meeting>--<attendee>.png` × 7, and `compare--<meeting>.png` and
`compare--<meeting>--director.png` × 3. Before each capture it clicks the first chip (on compare pages, in the
right-hand pane) and fails unless the clicked segment is inside the transcript viewport and its `<mark>` text equals
the chip's quote. For every page it also checks that SWR revalidated from that page's API route (200) and that no
refresh error appeared. Any page error or console error fails the run.

### Results (run in this session)
- `pnpm typecheck`, `pnpm lint`, `pnpm build` clean (the three pages are Partial Prerender). `pnpm test` 324/324
  (309 + 15 new). `pnpm eval` 25/25.
- `pnpm screenshots` (production build): 14 screenshots, all checks pass. I reviewed every image. Fixes made after
  review: a one-line pane header and a 216px left-aligned drawer, so the compare panes aren't cramped; a hanging
  indent on wrapped reply lines; "View as" buttons placed right under the attendees, with Compare pinned to the
  bottom; a bare line count in the transcript header (the last timestamp read like a duration).
- All 11 live API responses (list + 7 views + 3 compares) parse with the client fetchers.
- Tom's page HTML plus RSC payload contains none of `strength`, `tentative`, `"topic"`, `competition`, `condition`,
  `pairedQuestion`, `rubricKey`, `Deal blockers`. None of these words appear in the transcript text either.
- Settled marker checked at 2.9s: `data-quote-highlight="marked"` (underline plus left bar).

### Deviations and interpretations
1. **7 perspective screenshots, not 6** (both executives, as in Prompt 3), plus `home.png` and a second compare
   shot per meeting with the director strip on: 14 files. `screenshots/` is gitignored.
2. **Unknown meeting or attendee pages show the 404 UI with HTTP 200.** Under `cacheComponents` the static shell has
   already streamed when `notFound()` runs. The APIs still return real 404/400/422 statuses.
3. **Pages don't fetch their own API over HTTP.** They call the same `lib/server/api-data.ts` function the route
   calls, so the first paint and the SWR revalidation are the same JSON. The route handlers were refactored to use
   it, with unchanged bodies, statuses and the `X-Audience` header.
4. **Status labels.** Internal decisions: made → "Agreed" (green, the same word Tom sees), conditional →
   "Conditional" (blue outline) plus "Condition: …". Internal questions: Answered / Deferred / Unanswered. Internal
   concerns: Resolved / Partly addressed / Open (amber when unresolved). Strength: Firm (neutral outline), Conditional
   (blue outline), Tentative (amber outline).
5. **Internal commitments show `action` as the primary text, not `summary`.** The summary is in the DTO but isn't
   rendered. A condition renders as "Condition: …". In "condition"-emphasis sections, a decision leads with its
   condition, with the summary below.
6. Only the most recently clicked quote keeps the persistent marker.
7. Director strip: identical withheld entries are grouped ("coverage ×3"). For the review meeting (everyone
   internal) it reads "Withheld: none · every attendee is internal". While it is visible it shows a "press d to
   hide" hint. It renders nothing while hidden.
8. Extra small components not in the list: `AppBar` (text wordmark + "All meetings"), `ErrorPanel` (e.g. 503 when
   no cached extraction exists), and `RefreshNotice` (an amber line if an SWR revalidation fails; the server data
   stays on screen). The compare header also carries the line "Same meeting, same extraction, two views".
9. Proposed CRM updates renders the proposal only ("Built from the items above · not sent"). Approve, `OutboxItem`,
   the toast and the email drafts are not built.
10. On a client navigation (Link from `/`) the main area is blank during the server round trip, because the fallback
    is `null`. It shows no skeleton or loading text.
11. `playwright` (the library, not `@playwright/test`) is a dev dependency, and only the Chromium headless shell
    was downloaded. New runtime dependency: `swr` 2.5.1.
12. `pnpm screenshots` is a new script. CLAUDE.md's script list was not edited.

## UI fixes before Prompt 5 (2026-11-29)

### What changed
1. **Compare pairs** (`lib/perspectives/view.ts`, `comparePair`): left = the first attendee with the left role. Right =
   the attendee with the right role that the most signals connect to the left attendee (asker/askee,
   owner/beneficiary, raiser, deciders; `signalPeople`, `linkCount`), ties by payload order. Review is now
   **Priya | Marcus**, with 4 links (rollback question and doc, designer question and commitment) against Dana's 0.
   Sales and interview are unchanged (one candidate each). CLAUDE.md "API shapes" states the rule. Dana stays
   reachable via /as.
2. **Transcript drawer**: still collapsed by default, and a chip still opens it, scrolls and highlights. When open it is
   at most 220px tall in total (36px bar + transcript). The screenshot script asserts collapsed-on-load, strip
   off by default, and open height ≤ 220.
3. **Field-level hiding in the director strip.** `labelsHiddenFromExternal(meeting, external, internal)` projects each
   signal both ways. It counts the items the external viewer does see whose internal projection carries a label the
   external one drops. `LABEL_FIELDS = strength, condition, topic` (`lib/perspectives/types.ts`). The compare DTO gains
   `labelsHiddenFromExternal: { items, fields }`. Fixture values: Tom 5 items [strength, condition, topic], Riley 4
   [strength, topic], review 0 (no external). Strip text: "Withheld from Tom: 1 item [concern · competition] ·
   labels hidden on 5 items [strength, condition, topic] · Webhook: …".
4. **Instant navigation.** The View-as and Compare links use `prefetch={true}`. With Partial Prefetching, a prefetch
   includes only cached content, so the /as and /compare pages now read through `getViewForPage` /
   `getCompareForPage` (`lib/server/api-data.ts`: `"use cache"`, `cacheLife("minutes")`, tag `meeting:<id>`) instead of
   `connection()`. The webhook route expires the tag (`revalidateTag(tag, { expire: 0 })`) whenever a delivery
   names a meeting. The API routes stay uncached, so SWR's revalidation always reads the DB. Page reads are
   cache-only (`allowLlm: false`), so a prefetch can never start an LLM extraction. `/` itself stays uncached
   (`connection()`): it is the entry page, and caching it would bake build-time DB data into the static shell.
5. **CLAUDE.md**: compare pairs, compare API shape, the drawer, the director-strip labels, prefetching on `/`, and
   `screenshots` in the script list.

### Verification
- `pnpm screenshots` now first checks every View-as and Compare link on `/` (10): after the prefetches settle, the
  click renders the destination with no server-render request. The only request is SWR's `/api/*` revalidation.
  Control: a click on the uncached home issues `/?_rsc=…`, so the check does detect server renders. Measured
  click → content: about 65–80ms, including Playwright overhead.
- `pnpm test` 332/332 (new: `tests/compare.test.ts`; compare snapshots updated: review right = marcus-webb, labels
  hidden added). Leak-test change: the compare payload's exact key list now includes `labelsHiddenFromExternal`.
  `pnpm eval` 25/25. typecheck, lint and build are clean. I reviewed all 14 screenshots.

### Deviations and interpretations
1. Which internal-only fields count as "labels" is a fixed list (strength, condition, topic). The counts are computed.
   The other internal-only fields that a visible item loses (summary on commitments, questions and concerns;
   askedBy, directedTo, raisedBy, decidedBy) aren't reported as labels.
2. Cached page data can be up to about a minute stale after a re-extract (`cacheLife("minutes")`; the CLI can't
   expire Next's cache). SWR's on-mount revalidation replaces it with fresh API data. Webhook deliveries expire it
   immediately.
3. If no cached extraction exists, a page shows the 503 panel ("run pnpm extract") instead of calling the LLM. The
   API routes keep the full chain (DB → fixture → LLM with a key).

### Prompt v10 (action never names owner or beneficiary): reviewed, superseded by v11 (your choice), never committed as its own cache
- `lib/server/prompts/extraction.ts` → `extraction-v10`. The action rule gains: never name the owner or beneficiary,
  since they are separate fields. The prompt's examples use a name that appears in no fixture ("Alex"): "Send the
  revised timeline", not "Send Alex the revised timeline"; "Share next steps", not "Update Alex on next steps".
  CLAUDE.md's `action` bullet states the rule, with your Riley example.
- `pnpm extract --force`: 3 live calls, 0 rejected (6933/2316, 6649/1028, 6825/2239 tokens in/out). `pnpm eval`
  25/25, 3/3. Exported. View snapshots updated (14). `pnpm test` 332/332. `pnpm screenshots` 14/14 plus 10/10 instant
  links, reviewed.
- Action changes (5 of 10 commitments): "Update Riley on next steps" → "Share next steps"; "Check with recruiting on visa
  sponsorship" → "Check visa sponsorship with recruiting"; "Send link to open-source repo" → "Send open-source repo
  link"; "Check with design lead about designer" → "… on designer"; "Run annual pricing by CFO" → "Run annual plan
  pricing by CFO".
- Changes beyond action text (shown to you before committing): Tom's CFO commitment beneficiary null → maya-chen;
  Riley's concern lost its second resolution quote (seg 34); 7 quote spans widened to whole sentences; about 20
  summaries reworded (interview summaries now use first names only; Tom's competition concern says "his team"; the
  designer question summary adds "noting she is doing the mockups herself", taken from the next segment).
- **Held-out, one live v10 run (as is): 5/6, FAIL** (6964 in / 1481 out tokens, 0 rejected). The cards question
  passes again (full quote span). The multi-entity question is still `unanswered` against an expected `deferred`
  (the open spec question from v8). Its summary says "her plan".

### Prompt v11 (v10 + names, never pronouns): chosen by you, committed (2026-11-29)
- `extraction-v11` = v10's action rule plus, under Writing: never refer to a person with a pronoun, because the
  transcript doesn't say anyone's pronouns. CLAUDE.md's `summary` bullet says the same. New test
  (`tests/extraction-fixtures.test.ts`): no committed summary, action or condition contains a gendered pronoun.
- Live calls: 3 (`--force`) + 2 re-rolls + 1 held-out. **Disclosed re-rolls:** the first interview run scored 24/25
  (Riley's context-switching concern got `topic: scope`, expected `other`; v11 doesn't touch topics). The first review
  run still had "noting she is doing mockups herself" in the designer-question summary. Each was re-rolled once.
  The kept runs score 25/25 and have no gendered pronouns. Both first runs are saved outside the repo; they were
  not committed.
- v9 → v11, beyond summaries: 4 action rewordings ("Update Riley on next steps" → "Share next steps", …); 8 quote
  spans widened to whole sentences (the NetSuite quote now includes "That's a dealbreaker for us."); Riley's concern
  keeps one resolution quote instead of two; interview coverage cites one line per topic again, so 2 coverage ids
  changed (ids follow the evidence segments by design). Tom's CFO commitment keeps `beneficiary: null` (v10 had
  set it to Maya).
- Known and not rendered anywhere: the designer-question summary still includes stakes from the next line
  ("citing mockup work slowing other tasks"), against the same-segment rule. The question only ever renders as
  quoted context on Marcus's commitment.
- **Held-out, one live v11 run (as is): 4/6, FAIL** (7029 in / 701 out tokens). Missing: the tentative "add six seats
  for Toronto" commitment (not extracted at all), and the multi-entity question is still `unanswered` against an
  expected `deferred`. v10 scored 5/6 on that set, so v11 may generalize worse there. One sample per version.

## Prompt 5: proposed actions, email drafts, README, recording plan (2026-11-29)

### Done (committed)
- Schema: `OutboxItem.idempotencyKey @unique`, `approvedAt`, `updatedAt`; new `EmailDraft` table. Applied with
  `prisma db push --accept-data-loss` (you consented; the table was empty).
- `lib/perspectives/proposals.ts` (pure): salesperson CRM update (reuses `crm.ts`) + an email to the customer;
  presenter Tracker tickets (own commitments + approval conditions); executive tasks; interviewer tasks + an email to
  the candidate. Key = `meetingId:viewer:kind:sorted signal ids`. The CRM proposal left the view's `sections`.
- `lib/server/drafts.ts`: `ExternalView` is the only content input (`tests/drafts-types.test.ts`, 6
  `@ts-expect-error`s; mutation-checked). Only the sections are rendered for the model, never the transcript.
  Runtime checks: no internal label words, no evaluative terms, no weekday, month, number or `$` outside the view.
  Cache: DB → `fixtures/drafts/` → LLM. `pnpm drafts [--force]` writes and exports. 2 live calls (Tom, Riley).
- `lib/server/proposals.ts`: `syncProposals` (createMany skipDuplicates + refresh still-proposed payloads),
  `approveOutboxItem`, `resetOutbox`. Routes: `GET /api/meetings/:id/proposals/:attendeeId`,
  `POST /api/outbox/:id/approve` (expires the meeting's page cache), `POST /api/demo/reset` (localhost only).
  `pnpm demo:reset`.
- UI: `components/ProposedActionsPanel.tsx` at the bottom of internal views (and internal compare panes): field-diff
  cards, an editable email card with the caption linking to the recipient's /as view, Approve → toast, and an
  approved state that comes from the DB. Server-rendered through the cached page reads.
- Tests: 357/357 (`proposals.test.ts`, `drafts.test.ts`, `drafts-types.test.ts`). Eval 25/25.

### Finished in the second session
- UI review: the email textarea clipped its sign-off, so it now sizes to its content (`field-sizing: content`).
- `pnpm screenshots` also captures each internal view's panel (`as--…--actions.png`, 5) and checks the approve flow
  on Maya's view: edit the subject, Approve → toast "Sent (mock)", Approve CRM → "Sent to CRM (mock)", reload (both
  approved, edit kept), demo reset (both proposed, original subject back). It ends with everything proposed.
  21 screenshots, all reviewed. It also fails if an external viewer ever shows a proposals panel.
- CLAUDE.md: the salesperson section list no longer has "Proposed CRM updates"; "Proposed actions" describes the
  idempotency key, draft input and checks, and the panel; the API shapes add the proposals, approve and reset
  endpoints; the scripts add `drafts` and `demo:reset`.
- README rewritten (what and why, Mermaid diagram, design decisions, evaluation, run + Circleback tunnel,
  limitations). New RECORDING.md: shot lists for Maya | Tom, Priya | Marcus, Sam | Riley. Its quotes and labels were
  checked against the v11 fixtures. The held-out README table gains the v9–v11 rows.

### Final checks (all run in this session)
- `pnpm typecheck`, `pnpm lint`, `pnpm build` clean · `pnpm test` 357/357 · `pnpm eval` 25/25, 3/3.
- `pnpm eval:heldout` (from cache, no key): **4/6, exit 1**. This is the honest v11 result, not fixed.
- **Fresh clone without a key:** the `ANTHROPIC_API_KEY` line in `.env.local` was commented out (never printed;
  not exported in the shell), then `pnpm db:reset` (your consent) → server restart → `pnpm seed` (3 stored,
  3 duplicates) → `pnpm screenshots`: every view, compare, panel and both drafts load. Instant navigation 10/10,
  the approve flow passes, and there are no errors in the server log. Extractions came from `fixtures/extractions`,
  drafts from `fixtures/drafts` (0 EmailDraft rows). The key line was then restored.

### Deviations and interpretations
1. The proposals live in their own endpoint and panel, not in the view's `sections`: they need OutboxItem ids and
   statuses, which the pure view DTO can't carry. The salesperson's "Proposed CRM updates" section is gone from
   the view; its content is the CRM card.
2. Draft cache key = hash(recipient's view + **sender id** + draft PROMPT_VERSION + model). The sender is needed
   for the sign-off; its name comes from the view.
3. Drafts render only the view's sections for the model, not its transcript (stricter than "the view"). Runtime
   checks reject a draft with an internal label word, an evaluative term (the interview list, applied to every
   draft), or a weekday, month, number or `$` that isn't in the view. "May" isn't checked: as a verb it is too
   common.
4. One proposal per ticket or task (approved individually); the salesperson's CRM update is one proposal with
   three fields. Ticket and task keys use the commitment or decision id only. The paired question shows as context.
5. Toasts: "Sent to CRM (mock)", "Sent to Tracker (mock)", "Sent to Tasks (mock)", "Sent (mock)" for email.
6. The reset is a localhost-only route plus `pnpm demo:reset`, not a UI control: the route also has to expire Next's
   page cache. If the app isn't running, the script resets the database directly.
7. An email whose draft isn't cached (and no key) shows "No cached draft … run pnpm drafts" with nothing to approve,
   and no OutboxItem is created for it until a draft exists.
8. `extractionMode()` moved to `lib/server/extraction/mode.ts` (re-exported from `run.ts`), and `drafts.ts` loads
   Prisma lazily, so the pure draft helpers import in tests without a database.
9. The leak-word list moved unchanged from `perspectives-leak.test.ts` to `tests/leak-words.ts`, shared with the
   draft tests.
10. `prisma db push --accept-data-loss` (empty OutboxItem table) and `pnpm db:reset` ran with your recorded consent.

## Final fixes (2026-11-29)

### What changed
1. **Drafts.** `draft-v2` added: no relative time words (the meeting is named by weekday or date) and one plain sentence
   per topic. The guard `findRelativeTimeWords` (`lib/server/guards.ts`) rejects today, tonight, yesterday,
   tomorrow, this morning/afternoon/evening, earlier and later today. **The v2 sales draft came back addressed the wrong
   way round** ("Hi Maya, … Tom") and passed every check. The Riley v2 draft was fine. So there is now `draft-v3`:
   the prompt says "write as {sender} to {recipient}" and that the headings' "you" is the recipient, plus a direction
   guard (`findAddressingProblems`: the greeting names the recipient and not the sender, and the sign-off is the
   sender). Both drafts were regenerated under v3. Live draft calls: 4 (2 × v2, 2 × v3), against your budget of 2.
2. "Proposed actions (N)" link (`ProposedActionsLink`) in the page header of internal views and in each internal
   compare pane. N = all of the viewer's proposals. It scrolls the pane to the panel (`id="proposed-actions-<viewer>"`).
3. The toast sits bottom-right, clear of the cards.
4. An approval-condition ticket is titled "Share with {decider first names}: {condition}" ("Share with Dana:
   Activation numbers from the full beta").
5. `pnpm eval:variance --runs N [--out file]` (`scripts/eval-variance.ts`): fresh live extractions per meeting,
   inputs built from the fixture files, nothing written (the DB extraction rows and the fixture md5s were checked
   unchanged afterwards). Run once with N=3 (12 calls, 82,893 in / 18,630 out tokens). Raw: sales 24/24, review
   24/24, interview 27/27 (each 3/3 full passes); held-out 13/18, 0/3 full passes. Toronto tentative commitment
   missed 3/3; multi-entity `unanswered` 2/3. Total 88/93. The prompt was not changed.
6. `pnpm eval:heldout` is a report: it exits 0 whatever the score, and 1 only when it can't run. `pnpm eval` is the
   only gate.
7. README "Evaluation" rewritten plainly (gate, the 2 disclosed re-runs, the variance table, held-out 4/6 with both
   failure modes). CLAUDE.md: scripts, draft rules, ticket template, header link.
8. Pre-publication scan (see below).

### Pre-publication scan
- `gitleaks` v8.30.1 (Docker, repo mounted read-only, `--network none`) over the full history: **13 commits, no leaks**.
- `.env.local` was never committed and is gitignored. `.env.example` is the only env file ever added.
- `git grep` of tracked files and `git log -p` for absolute home paths, `/mnt/c`, `/tmp/claude…`, the username and
  the hostname: **none** (one hostname hit was 3 characters inside a hex `inputHash`). Nothing needed fixing.
- Not a path leak, reported only: every commit's author/committer email is a personal university address.
  CLAUDE.md says the dev environment is Windows + WSL2 (no paths).

### Results
`pnpm typecheck`, `pnpm lint`, `pnpm build` clean · `pnpm test` 361/361 · `pnpm eval` 25/25 · `pnpm eval:heldout`
4/6 (exit 0) · `pnpm screenshots`: 24 screenshots, all reviewed. Checks: instant navigation 10/10, the approve flow,
and the header link on every internal view and compare pane (N matches the panel's cards, and the panel scrolls into
view). Live calls this round: 4 drafts + 12 variance.

## Last polish before recording (2026-11-29)

1. **Empty sections** get no card. `splitSections` (`lib/ui/sections.ts`) keeps only filled sections as cards, and
   `EmptySections` names the rest on one muted line at the very bottom of the pane, below the proposals panel
   ("Nothing here: Your decisions"). Only Marcus has one, so his compare pane now opens on "What you asked for".
   `pnpm screenshots` fails if any view or compare pane renders an empty section card. CLAUDE.md updated.
2. **`draft-v4`** (2 live calls: 1558/190 and 1442/159 tokens; both passed every guard on the first try). The facts list
   the recipient's own commitments as "{recipient} mentioned: …", and the prompt asks for "you mentioned you'd …",
   never "You will …". The meeting date in the facts has no year. Tests: no "you will", "you mentioned" present, no
   4-digit year, plus the earlier direction, relative-time and unsupported-claims checks.
3. **README Evaluation**: one sentence under the held-out history (single runs, so noisy; the 6/6 → 4/6 drift is
   consistent with tuning toward the demo meetings, plus the deferred-vs-unanswered spec gap).

Results: typecheck, lint, build clean · `pnpm test` 365/365 · `pnpm eval` 25/25 · `pnpm screenshots` 24 screenshots, all
checks pass, changed screens reviewed (Marcus's compare pane and /as view, the v4 email card).

## Prompt 6: static demo build for GitHub Pages (2026-11-29)

### What now exists
- **Data-source seam** (`lib/data/source.ts`): `DataSource` with `listMeetings`, `getView`, `getCompare` and
  `getProposals` (drafts included), plus the shared `ApiResult` type and param schemas.
  - `prismaSource` (`lib/data/prisma-source.ts`) wraps today's functions unchanged.
  - `fixtureSource` (`lib/data/fixture-source.ts`) builds everything at build time from `fixtures/`, by the same
    code paths:
    1. Each payload is signed with a random per-build key and delivered twice through the webhook core into an
       in-memory store, so the director strip's deliveries are computed.
    2. Each committed extraction's input hash is checked, and its raw model output is re-validated; it must reproduce
       the stored signals.
    3. The same projections and `proposeActions` produce the views and proposals.
    4. Drafts come from `fixtures/drafts`, checked against the hash of the recipient's view.
  - Any drift fails the build.
- **Webhook refactor:** `lib/server/webhook-core.ts` (`processDelivery` + a `DeliveryStore` port) holds the exact old
  steps. `lib/server/webhook.ts` is now the Postgres store plus the env secret. Verified against Postgres with a
  temporary meeting (stored: 2 attendees, 41 segments, log 200 → 200 duplicate), then removed: no rows or files left.
  401 for wrong or missing signatures.
- **Pure splits** so the static graph stays clean:
  - `lib/server/extraction/model.ts` (model name, no key);
  - `lib/server/draft-input.ts` (facts, hash, checks; `drafts.ts` re-exports it);
  - `proposalDto` in `lib/perspectives/proposals.ts` (shared by both sources);
  - `lib/perspectives/leak-words.ts`.
- **Two page sets** chosen by `pageExtensions`:
  - Full app: `page.tsx` / `layout.tsx` / `route.ts`, with Cache Components and Partial Prefetching.
  - Static: `page.static.tsx` with `generateStaticParams` and `dynamicParams = false`, and `layout.static.tsx`
    re-exporting the layout. No Cache Components.
  - Both render shared bodies in `components/pages/` that take a `DataSource`.
  - `pnpm build:static` (STATIC_DEMO=1) = `output: "export"`, `distDir: "out"`, basePath and assetPrefix from
    `PAGES_BASE_PATH`, trailingSlash, `images.unoptimized`. 14 pages (home, 404, 7 views, 3 compares). No route
    handlers, and a real `404.html`.
- **Static client:**
  - SWR never revalidates (`swrConfigFor`).
  - Approvals and edited email text are kept in `localStorage` (`follow-through:static-demo:approvals:v1`, try/catch,
    in-memory fallback, `useSyncExternalStore`, empty during hydration).
  - Same cards and toast. A "Reset demo" button sits in the top bar.
  - The footer adds "Static build · data precomputed from committed fixtures · approvals are stored in your browser".
  - The home page shows one links line from `demo-links.json` (TODO placeholders render unlinked).
- **`scripts/check-static-leaks.ts`** (`pnpm check:static-leaks`): for Tom's and Riley's exported pages (index.html,
  index.txt and the `__next.*.txt` segment payloads), checks:
  - no leak word or rubric label outside the transcript (every encoding of each transcript line is removed first);
  - no internal-only, proposal or director-only keys;
  - no withheld signal ids;
  - no section title that only other viewers have.

  It proves it isn't vacuous: own sections and ids must be found, and "Brightspend" exists only in the transcript.
  Mutation test: injecting a leak word, a `"strength":` key, a withheld id and "Deal blockers" into a copy of `out/`
  gave 6 findings.
- `scripts/serve-static.ts` (`pnpm serve:static`): serves `out/` like GitHub Pages (base path, `dir/` →
  `index.html`, `.txt` as text/plain, real 404).
- `pnpm screenshots --base-url URL --static`: pages from the fixtures, no `/api` request allowed, the static footer
  present, the approve flow through `localStorage` and the Reset demo button. Output in `screenshots/static/`.
- `pnpm eval --fixtures` scores the committed fixtures without any database, and is automatic when `DATABASE_URL`
  is unset. It is CI's gate.
- `.github/workflows/pages.yml`: on push to master (was main; fixed below): install (frozen lockfile), test, eval --fixtures, build:static
  (`PAGES_BASE_PATH=/<repo>`), check:static-leaks, upload-pages-artifact, deploy-pages. No secrets. `public/.nojekyll`
  ends up in `out/`.
- Tests: `tests/static-source.test.ts` (24):
  - FixtureSource equals the fixture-built views and compares, with computed deliveries [stored, duplicate];
  - proposals equal `proposeActions`, with drafts from fixtures;
  - 404s for unknown meetings and viewers;
  - the webhook core's paths (stored, duplicate, 500 with no secret, 401 ×3, 400 ×2, 422, 500 on a storage failure);
  - the import-graph walk from every `*.static.tsx` and `fixture-source.ts` reaches no Prisma, SDK, API or cache
    module and no `process.env` secret read.

### Results
- **Full app:** typecheck, lint and build clean · `pnpm test` 389/389 · `pnpm eval` 25/25 (DB) and `--fixtures`
  25/25 · `pnpm screenshots`: 24, instant navigation 10/10, approve flow OK. The full app's HTML has no static
  footer, Reset button or links line.
- **Static:** `pnpm build:static` OK · `pnpm check:static-leaks` ✓ 2 pages · `pnpm screenshots --static`: 24, every
  page renders with no `/api` call, chips highlight, instant navigation 10/10 (0 requests after a click), the approve
  flow survives a reload, and the reset restores the draft.

### Deviations and interpretations
1. **Two page files per route** (`page.tsx` + `page.static.tsx`) rather than one. With Cache Components,
   `dynamicParams` is unavailable and `generateStaticParams` can't return an empty list, so the full app can't carry
   the static exports. The static build turns Cache Components off. Shared page bodies keep the duplication to a few
   lines per route.
2. **`.next/` is reused as scratch** by `pnpm build:static` (with `output: "export"`, `distDir` is the export dir
   itself), so run `pnpm build` again before `pnpm start`.
3. **Static links use Next's default prefetch, not `prefetch={true}`.** A full prefetch asks the host for
   `page/?_rsc=…`, which only a Next server can answer (a static host returns the HTML and navigation hangs). The
   default prefetch fetches the exported segment files, and static navigation is still instant.
4. Found by the leak check: external pages used to receive an empty `{ proposals: [] }` list (in both targets). Now
   proposals are requested only for internal viewers.
5. Route and page files use explicit param types instead of the generated `RouteContext` / `PageProps`, which differ
   between the two builds' route sets.
6. No separate `getDrafts`: drafts come with `getProposals`, as in the full app.
7. In the static demo, an approved card renders "proposed" for one frame after a reload, until `localStorage` is
   read (a server-rendered page can't know this browser's approvals).
8. `pnpm eval` without `DATABASE_URL` switches to `--fixtures` and says so. The workflow passes `--fixtures`
   explicitly.
9. The README's live demo URL and `demo-links.json` are placeholders (TODO) until you deploy and publish the videos.

## Deploy prep (2026-11-30)

- **Bug fixed:** `pages.yml` triggered on pushes to `main`, but this repo's branch (and the GitHub repo's default
  branch) is `master`, so a push would never have deployed. It now triggers on `master`.
- The GitHub repo is `Kar1na2/CircleBack-Demo` (public). Pages is already set to Source = GitHub Actions, so the site
  will be https://kar1na2.github.io/CircleBack-Demo/ (base path `/CircleBack-Demo`, from the repo name). The README's
  live-demo line and its `PAGES_BASE_PATH` / `--base-url` examples use it, and `demo-links.json` has the repo URL.
  The three video links stay TODO.
- The remote was 7 commits behind (`d9481fb`, before the UI fixes). Nothing has been pushed from here.
- Verified the workflow's steps locally under `/CircleBack-Demo`: `pnpm test` 389/389 · `pnpm eval --fixtures` 25/25 ·
  `build:static` 14/14 pages · `check:static-leaks` ✓ · served with `serve:static` → 200 home, real 404 ·
  `pnpm screenshots --static`: 24, instant navigation 10/10, the approve flow and reset pass. The home page shows
  "Source on GitHub" linked and the recordings unlinked.

## Prompt 7: automated, captioned demo videos (2026-12-01)

### What now exists
- **`pnpm record:demos [--capture cdp|playwright] [--only sales,review] [--rebuild] [--out dir]`**
  (`scripts/record-demos.ts`). Runs end to end with no manual steps:
  - Site: `BASE_URL` if set, otherwise the static export served locally with `scripts/serve-static.ts` under its Pages
    base path (`PAGES_BASE_PATH`, default `/<repo name>` from `demo-links.json` = `/CircleBack-Demo`). `out/` is
    rebuilt (`pnpm build:static`) when it is missing, was exported for another base path, is older than any source
    file (mtime), or `--rebuild` is passed.
  - One fresh Chromium context per scenario (1440×900, DPR 1): clean localStorage, so nothing starts approved. Against
    the full app, the outbox is reset through `POST /api/demo/reset` before and after each take.
  - Output in `videos/` (gitignored): `sales.mp4`, `review.mp4`, `interview.mp4`, `full-tour.mp4` (H.264 High, CRF 20,
    veryfast, yuv420p, 30 fps CFR, `moov` before `mdat`). Also `videos/frames/` (one frame every 5 s plus one per
    caption, `<clip>-caption-NN.png`) and `videos/<clip>.timeline.json` (caption start/end, top/bottom).
  - It fails on any page or console error, a caption that covers what it points at or runs past 2 lines, a target
    that something covers at click time, or a clip more than 15 s off its target. If ffmpeg is missing, it stops with
    the `apt-get` command.
- **Shot lists as data** (`scripts/demo-script.ts`): `title` / `shot` / `end` steps. A shot has its caption (verbatim from
  the prompt), `before` actions (navigation, no caption), `during` actions (`click`, `point`, `press`, `wait`) and an
  optional `avoid` list. Targets are CSS over the app's existing `data-*` attributes plus a text filter. Hold =
  max(2.5 s, words / 2.8 + 1 s) as a minimum; a shot lasts until both the hold and its actions (+ a linger) are done.
  Per-scenario pace (the interview's shots are held longer).
- **Recording-only overlays** (`scripts/lib/rec-overlay.ts`, a plain JS string injected with `addInitScript`): one
  shadow root appended to `<html>` on first use (after hydration, outside `<body>`, `pointer-events: none`). Cursor dot
  (600 ms CSS glide) plus ripple; the cursor moves 26/30 px off after each click so it never sits on the result. Pulsing
  orange outline that follows its element every frame, clipped to its scroll panes and the viewport. Caption bar
  (22px white on #0b0e13, 2-line clamp) at the bottom just above the honesty footer, or at the top when the pointed or
  clicked element is in the lower third or under the bar. A per-frame watcher re-places it the moment anything
  protected (a toast, the highlighted quote) appears under it. 2.5 s title / end cards. The app's code is unchanged; no
  `data-testid` was needed.
- **Capture helpers** (`scripts/lib/video.ts`): `CdpCapture` (`Page.startScreencast`, JPEG quality 100; each frame is
  written with its compositor timestamp and shown for exactly its on-screen time through an ffconcat list → `fps=30`),
  the Playwright webm trim + encode, the full-tour join (concat filter with 1.5 s still cards), and frame extraction.
- `pnpm record:demos` is in CLAUDE.md's script list, the README command table and RECORDING.md (new "Automated"
  section; the narrated manual plan stays below it).

### Capture comparison (step 5)
Sales recorded both ways, then the same static moment (Tom's view, "What Ledgerline owes you") was compared against a
lossless Playwright screenshot of that page:

| capture | PSNR | SSIM |
|---|---|---|
| CDP screencast, JPEG q100 → x264 CRF 20 | **43.6 dB** | **0.9959** |
| Playwright recordVideo (VP8 webm) → x264 CRF 20 | 41.2 dB | 0.9924 |

At 4× zoom, the Playwright clip shows ringing around glyphs and pills; CDP is close to the reference (slightly soft
from 4:2:0 chroma). Both are readable at 1:1. **CDP is the default**; `--capture playwright` stays available. Both
start on the title card (Playwright's webm is trimmed by the time from page creation to the card, +0.15 s; the CDP
capture starts with the card already on screen, so it has no blank frames).

### Results (final run, final code)
| clip | length | target |
|---|---|---|
| `videos/sales.mp4` | 91.8 s | 90 s |
| `videos/review.mp4` | 71.4 s | 70 s |
| `videos/interview.mp4` | 73.2 s | 75 s |
| `videos/full-tour.mp4` | 239.4 s | (3 clips + 2 × 1.5 s) |

- Every 5 s frame and every caption frame of all three clips reviewed. Fixed after review: the title card wrapping
  one word (now 40px, `text-wrap: balance`); the 95%-opaque bar showing text through it (now opaque); a section point
  that scrolled "Deal blockers" out of view (now the section headers); the outline cut off at the screen edge on the
  full-width strip and pane headers (clamped; points at the strip's "Withheld" group and the pane titles); the cursor
  covering "Approved" (moves off after clicks); the app's focus ring on the last clicked chip when `d` was pressed (the
  recorder blurs first, as a click on empty space would); the transcript drawer squeezing the proposals panes (the
  recorder clicks "Hide" before those shots). No navigation shows a blank page (checked at 0.2 s steps).
- `BASE_URL=http://localhost:3000` (full app, Postgres, `pnpm build && pnpm start`): review clip 71.5 s, no errors,
  outbox back to `proposed` afterwards.
- `pnpm typecheck`, `pnpm lint` clean · `pnpm test` 389/389 (no app code changed).

### Deviations and interpretations
1. **Caption bar position:** "at the bottom" is just above the honesty footer, not over it, so the footer stays
   readable in every frame. The bar moves to the top when the target is in the lower third or would be covered.
2. **Captions are verbatim**, including straight apostrophes and the pronouns as written ("her", "she", "his"). The
   app's own text stays pronoun-free; CLAUDE.md's rule is about extraction summaries.
3. **Extra points under the given captions** (no new captions): Maya's intro points at the three things it names
   (Deal blockers, Your follow-ups, the Proposed actions link); Tom's intro at What we agreed and What Ledgerline owes
   you; "Side by side" at both pane titles; "Both views share one transcript" also at Tom's 04:10 chip, lit by the same
   quote; Priya's 03:40 shot also at the paired question; "Withheld from Riley" also at Sam's Rubric coverage. "A chip
   in Maya's pane" is the 04:10 CFO chip. The recorder clicks the drawer's "Hide" before the Proposed actions shots.
4. **Full-tour divider cards** (text unspecified): "Internal review" / "Interview" with "Follow-through · N of 3".
5. **`build:static` reuses `.next/` as scratch**: when `record:demos` rebuilds `out/`, run `pnpm build` before
   `pnpm start`.
6. **Against the full app** the director strip shows the database's real delivery count (e.g. 4 deliveries · 3
   duplicates after repeated seeds), not the static build's 2 · 1.
7. **Extra outputs** not asked for: per-caption frames, timeline JSON, `--only`, `--out`, `--rebuild`, `--capture`.
8. ffmpeg's `fps=1/5` samples land about 2.5 s into each 5 s window, so a few sampled frames catch a 0.25 s caption
   fade. That's a transition, not a defect.
9. Fonts are the system fonts in WSL (DejaVu Sans), as in the screenshots.
