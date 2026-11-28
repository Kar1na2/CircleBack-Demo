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
