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
