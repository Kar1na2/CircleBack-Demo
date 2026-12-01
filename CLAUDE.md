# Follow-through — after-meeting signals prototype

Source of truth for this repo. Read it, and docs/PROGRESS.md, before every task. If a prompt conflicts with this file, ask.

## What this is
A demo built for a job application to Circleback (AI meeting notes). It takes a processed meeting in
**Circleback's webhook payload format** and shows each attendee what *they* should see after the meeting:
commitments, decisions, open questions, and concerns. Every item links to the exact transcript line that
supports it.

Core ideas the demo must make obvious:
1. **Evidence, not vibes.** Every item cites a verbatim transcript quote. Quotes are verified by code;
   anything the LLM can't back with a real quote is dropped.
   2. **One extraction, many views.** Exactly one LLM extraction per meeting. Each attendee's view is a
      deterministic, server-side projection of it. Views never contradict each other.
      3. **Shared vs internal.** External attendees (customer, candidate) get a view that structurally cannot
         contain internal-only information (deal risk, competitor notes, rubric, commitment strength).

         Deliverable: three 60–90s screen recordings (one per meeting) + a clean public repo.
         Optimize for what the recording shows. Don't build anything it won't show.

         ## Hard rules / non-goals
         - **No emotion, sentiment, mood, tone, engagement, confidence or "hesitation" detection.** Text only. No
           audio or video analysis of any kind.
           - **No scoring, rating, ranking, "fit", or hire/no-hire recommendation of any person.** This matters most
             for the interview candidate.
             - No recording, live audio, Electron, or mobile. Meetings arrive as transcripts via webhook.
             - All companies, people and emails are fictional (`.example` domains). The only real brand mentioned is
               Circleback, as the payload format and the intended audience.
               - The UI must not imitate Circleback's logo, name, colors or layout. App name: **Follow-through**.
               - Don't add features that aren't in this file.
               - If an install or LLM call fails, **stop and tell me**. Don't work around it with mocks or fake data.

               ## Honesty footer (every page)
               "Unofficial prototype · not affiliated with Circleback · meetings are scripted · payloads follow
               Circleback's documented webhook schema · extraction runs on a live LLM (cached) · CRM and tracker are mocks"

               ## Stack (mirrors Circleback's published web stack)
               - Next.js (latest stable, App Router), React, TypeScript `strict`. Route handlers are the backend.
               - Prisma + PostgreSQL 16 (docker compose, host port **5433**). Use `prisma db push`; no migrations.
               - SWR for client fetching, Tailwind for styling, Zod at every boundary (no `any`).
               - Anthropic TypeScript SDK for extraction and email drafts. Model from `ANTHROPIC_MODEL`
                 (default `claude-sonnet-5-5`). Extraction uses **structured outputs** (`output_config.format`).
                 Don't send `temperature` or a forced `tool_choice` (`any`/`tool`): both return 400 on this model
                 (probed 2026-11-28). Repeatability comes from the cache, not sampling settings.
                 - Vitest. pnpm. Node 22 LTS. Single app at the repo root (no monorepo).
                 - Server-only code lives in `lib/server/**` and imports `"server-only"`.

                 ## Env (`.env.local`, gitignored; ship `.env.example`)
                 `DATABASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `CIRCLEBACK_SIGNING_SECRET` (any random string
                 locally), `APP_BASE_URL` (default `http://localhost:3000`), `EXTRACTION_MODE` = `cached` | `live`
                 (default `cached`). Never log or print keys.

                 **Secrets rule (important):** `ANTHROPIC_API_KEY` lives ONLY in `.env.local`. Never `export` it in the shell,
                 `~/.bashrc`, a Makefile or package.json scripts. Claude Code prefers an exported `ANTHROPIC_API_KEY` over the
                 user's subscription, so exporting it would silently bill all Claude Code work to the API. Next.js loads
                 `.env.local` itself; every `scripts/*.ts` must load it in-process via `loadEnvConfig` from `@next/env`.

                 Dev environment: Windows + WSL2. The repo lives in the Linux filesystem (`~/...`), not `/mnt/c`.

                 ## Two build targets
- **Full app** (default): everything in this file. Routes are `page.tsx` / `layout.tsx` / `route.ts`.
- **Static demo** (`pnpm build:static`, STATIC_DEMO=1, deployed to GitHub Pages by `.github/workflows/pages.yml`):
  `output: "export"` into `out/`, basePath from `PAGES_BASE_PATH`, trailingSlash, no Cache Components. Only
  `*.static.tsx` files are routes (pageExtensions), so there are no route handlers and no Prisma-backed pages in it.
  Pages read through the `DataSource` seam (`lib/data/source.ts`): `prismaSource` for the full app,
  `fixtureSource` for the demo. `fixtureSource` builds everything at build time from `fixtures/` by the same code
  paths: the signed fixture body is delivered twice through the webhook core (in memory), the stored raw model output
  goes through the validation pipeline, then the same projections and proposals. It must never import Prisma, the
  LLM SDK or read a secret (a test walks its import graph). No SWR revalidation. Approvals and edited email text live
  in `localStorage` (versioned key, in-memory fallback) with a "Reset demo" button. The footer adds "Static build ·
  data precomputed from committed fixtures · approvals are stored in your browser". `demo-links.json` holds the repo
  and video URLs (TODO = not linked). `pnpm check:static-leaks` must pass on `out/` before deploying.

## Data in: Circleback webhook (match exactly)
                 A Circleback automation's "Send webhook request" step POSTs one JSON meeting object per matching meeting.
                 It has no event types. Fields:
                 - `id` string · `name` string · `createdAt` ISO string · `duration` number (seconds)
                 - `url` string|null · `recordingUrl` string|null · `tags` string[] · `icalUid` string|null
                 - `attendees`: `{ name: string|null, email: string|null }[]`
                 - `notes`: Markdown string
                 - `actionItems`: `{ id: number, title: string, description: string, assignee: {name,email}|null, status: "PENDING"|"DONE" }[]`
                 - `transcript`: `{ speaker: string, text: string, timestamp: number /* seconds */ }[]`
                 - `insights`: `Record<string, { insight: string|object, speaker: string|null, timestamp: number|null }[]>`

                 Signature: header `X-Signature` = **hex HMAC-SHA256 of the raw request body** with the signing secret.
                 Verify on the raw bytes *before* JSON parsing. Use a constant-time compare. On a non-2xx response
                 Circleback retries up to 9 more times, so **dedupe by `id`**. A duplicate returns 200 and is logged as a
                 duplicate. Endpoint: `POST /api/webhooks/circleback`. Log every delivery. Handle nulls defensively.
                 Speaker strings may not exactly match attendee names: normalize them, and allow an unknown speaker.

                 ## Meeting context (not in Circleback's payload)
                 `fixtures/context/<meetingId>.json` = `{ internalDomain, roles: { [email]: Role }, rubric?: {key,label}[] }`
                 - `kind` comes from tags: `Sales`→`sales`, `Review`→`review`, `Interview`→`interview`.
                 - `side`: `internal` if the email domain equals `internalDomain`, else `external`.
                 - `Role`: `salesperson | customer | presenter | executive | interviewer | candidate`.
                 - README must say: in production, kind comes from tags, side from the workspace domain, and role from the CRM/ATS.

                 ## Signals (one extraction per meeting)
                 Transcript segments are indexed `0..n-1` in payload order. Every signal has:
                 - `id`: stable hash of (type, sorted unique main-evidence segment indexes, primary person = owner / askedBy /
                   raisedBy / decidedBy[0] / rubricKey). Never the wording: rewording a summary or action keeps the id. If two
                   kept signals share that key (one person, two commitments in one line), the later one hashes with `#2`, `#3`.
                 - `type`: `commitment | decision | question | concern | coverage`
                 - `summary`: neutral, ≤ 20 words, third person, **no adjectives describing people**, names instead of pronouns
                   (the transcript doesn't say anyone's pronouns). A question's summary includes any
                   stakes the asker states in the same segment ("…and said it's a dealbreaker").
                 - `evidence`: 1–3 × `{ segment: number, quote: string }`. The quote must be verbatim from that segment.

                 Fields by type:
                 - **commitment**: `owner` (attendee), `beneficiary` (attendee|null), `action` (≤ 8 words, verb-first,
                   no conditions or likelihood words, never naming the owner or beneficiary since they're separate fields,
                   e.g. "Send security questionnaire"; "Share next steps", not "Update Riley on next steps"), `due` (ISO date|null, resolved
                     against the meeting date), `strength` `firm|conditional|tentative`, `condition` string|null.
                     Strength: **firm** = an unconditional "I'll X (by Y)", including "let me check/confirm … and get back
                     to you", which is a firm commitment to follow up (the question it answers is **deferred**).
                     **conditional** = an explicit condition is stated. **tentative** = only hedging about doing the action
                     itself ("maybe", "probably", "I'd have to run it by X before I can say yes").
                     - **decision**: `decidedBy` attendee[], `status` `made|conditional`, `condition` string|null
                     - **question**: `askedBy`, `directedTo` (attendee|null), `status` `answered|deferred|unanswered`,
                       `answerEvidence` evidence[]
                       - **concern**: `raisedBy`, `topic` `price|timeline|integration|security|competition|risk|scope|other`,
                         `status` `resolved|partially_addressed|open`, `resolutionEvidence` evidence[]
                         - **coverage** (interview only): `rubricKey`, plus evidence. Records **that** a topic was discussed,
                           never **how well**.

                           Validation pipeline (server, after the LLM, before storing). A failing signal goes to `rejected` with a reason:
                           1. Zod parse.
                           2. Each evidence quote is a substring of its segment after normalizing case, whitespace and curly quotes.
                           3. Every attendee reference resolves to one of the meeting's attendees.
                           4. Interview meetings: reject concerns raised by internal attendees, and any signal whose text contains a
                              banned evaluative term (list in `lib/server/guards.ts`: strong, weak, confident, nervous, hesitant,
                                 unsure, impressive, excellent, poor, fit, score, rating, recommend, hire, red flag).
                                 5. Commitment `action` must not contain maybe/probably/might/depends/if/tentative.
                                 6. Dedupe near-identical signals.

                                 Cache: an `Extraction` row keyed by `inputHash = sha256(transcript + context + PROMPT_VERSION + model)`.
                                 Mode `cached`: DB → `fixtures/extractions/<id>.json` → live LLM only if a key exists. `--force` bypasses
                                 the cache. Tests never touch the network.

                                 ## Perspectives (deterministic projections, never an LLM call per viewer)
                                 `GET /api/meetings/:id/views/:attendeeId` returns only what that viewer may see. The client never
                                 receives data it then hides. External item DTOs are separate TypeScript types that have no
                                 internal-only fields at all (each internal-only key is typed `?: never`, so a leak doesn't compile), and
                                 external views are parsed with strict schemas before they're sent.

                                 | type | internal viewer | external viewer |
                                 |---|---|---|
                                 | decision | all fields | summary, status as "Agreed" (made) / "Pending" (conditional), evidence. Never the condition |
                                 | commitment | all fields, plus its paired question as context (see Pairing) | owner, beneficiary, `action`, due, evidence (no summary, strength, condition or question context) |
                                 | question | all fields | only if askedBy/directedTo is the viewer: their quote, "Answered"/"Still open", answerEvidence |
                                 | concern | all fields | only if raisedBy is the viewer **and** topic ≠ competition: their quote, "Answered"/"Still open", resolutionEvidence (the reply quote) |
                                 | coverage | interviewer only | never |

                                 External status: question answered → "Answered", deferred/unanswered → "Still open"; concern resolved →
                                 "Answered", partially_addressed/open → "Still open".

                                 **Pairing.** "Let me check and get back to you" produces both a deferred question and a commitment by the
                                 person it was asked of (NetSuite/Maya, visa/Sam, designer/Marcus). They stay two stored signals; only the
                                 projection pairs them. A question pairs with a commitment when the commitment's owner = the question's
                                 directedTo and their main evidence segments are within ±2 (one-to-one, closest first, regardless of the
                                 question's status, so Priya's rollback-doc commitment pairs with Marcus's unanswered rollback question). In
                                 internal views a paired commitment carries its question as context ("Tom asked: …") wherever the commitment
                                 appears; when both are in the same section the question isn't listed separately.

                                 **One appearance per view.** A signal is listed at most once per view, in the first section (config order)
                                 that claims it. A question attached as context to its paired commitment is not an appearance. Proposed
                                 actions are not sections (they come from their own endpoint), so they neither claim nor skip signals.

                                 Sections per role (config in `lib/perspectives/sections.ts`, not ad-hoc branches). Items are sorted by first
                                 evidence timestamp; Rubric coverage stays in rubric order (a checklist). Empty sections get no card: they
                                 are named on one muted line at the bottom of the pane ("Nothing here: Your decisions"). "Your follow-ups" means the same for every role: own commitments + questions to you that
                                 are deferred/unanswered. "External" means the attendee's side (email domain).
                                 - **salesperson**: Deal blockers (unresolved concerns, external commitments that aren't firm with their
                                   condition, external questions not answered) · Your follow-ups · What {customer} committed to
                                   (external-owned commitments) · Decisions. (The CRM update is a proposed action, see below.)
                                 - **customer**: What we agreed (decisions) · What {vendor} owes you (internal-owned commitments) ·
                                   What you said you'd do · Your questions (asked by or of you) · Points you raised
                                 - **presenter**: What it takes to get approval (all conditional decisions → their conditions) · Concerns to
                                   address (others' unresolved concerns) · Your follow-ups · Waiting on others (others' commitments where
                                   you're the beneficiary) · Decided (made decisions)
                                 - **executive**: What you asked for (your questions, and your conditional decisions shown by their condition) ·
                                   Your decisions (decidedBy includes you, with status) · Owed to you or the team (others' commitments to
                                   you, to another internal attendee, or to nobody in particular) · Your follow-ups · Open concerns (all unresolved)
                                 - **interviewer**: banner "Evidence only — no scores, ratings, recommendations, or emotion inference." (a
                                   separate `banner` field, not a section) · Rubric coverage (every rubric key: quotes, or "Not discussed —
                                   probe in next round") · Candidate's questions · Points the candidate raised · Your follow-ups · Candidate will send
                                 - **candidate**: Next steps (internal-owned commitments) · Your questions (asked by or of you) · What you said
                                   you'd send · Points you raised

                                 {vendor} = the internal domain's first label, capitalized ("Ledgerline"); {customer} = the external attendees'
                                 first names ("Tom"). A viewer whose role doesn't match their side (an internal "customer") gets 422, never a
                                 guessed view.

                                 API shapes:
                                 - `GET /api/meetings` → `{ meetings: [{ id, name, kind, createdAt, durationSec, attendees: [{ id, name, role, side }] }] }`
                                 - `GET /api/meetings/:id/views/:attendeeId` → `{ meeting, viewer, banner?, sections, transcript }`. An external
                                   view's `meeting` has no `kind` and its attendees are `{ id, name }` only. Evidence refs are `{ segment, quote, timestamp }`.
                                 - `GET /api/meetings/:id/compare` (director-only; `audience: "director-only"`) → `{ left, right,
                                   withheldFromExternal: [{ type, topic? }], labelsHiddenFromExternal: { items, fields }, deliveries }`.
                                   Pairs: salesperson|customer, presenter|executive, interviewer|candidate. Left = the first attendee with the
                                   left role; right = the one with the right role that the most signals connect to the left attendee
                                   (asker/askee, owner/beneficiary, raiser, deciders), ties by payload order. Review: Priya | Marcus, whose
                                   views mirror each other (rollback doc, designer); Dana stays reachable via /as. Withheld = signals the
                                   external viewer's projection drops entirely; `topic` only for concerns. Labels hidden = items the external
                                   viewer does see whose internal projection carries a label the external one drops (labels: `strength`,
                                   `condition`, `topic`), computed by projecting each signal both ways.
                                 - `GET /api/meetings/:id/proposals/:attendeeId` → `{ viewerId, proposals: [{ id, key, kind, destination,
                                   status: proposed|approved|unavailable, approvedAt, signalIds, content }] }`. Internal viewers only (external:
                                   empty list). Persists each proposal as an `OutboxItem` (idempotent).
                                 - `POST /api/outbox/:id/approve` (email drafts may send the edited `{ subject, body }`) → `{ id, meetingId,
                                   kind, status: "approved", approvedAt, message }`. `POST /api/demo/reset` (localhost only) → every
                                   OutboxItem back to `proposed`.

                                               ## Proposed actions (deterministic proposals, human approves; destinations are mocks)
                                               - salesperson: CRM (mock) update. Next step = earliest-due own commitment (undated last); blockers = the
                                                 Deal-blocker clauses; one task per own commitment and per deferred question to you, a pair being one
                                                 task. Plus a follow-up email draft to the customer.
                                                 - presenter: Tracker (mock) tickets for own commitments and approval conditions. An approval-condition
                                                   ticket is titled "Share with {decider first name}: {condition}".
                                                 - executive: tasks for own commitments.
                                                 - interviewer: one task per own commitment, plus a follow-up email draft to the candidate.
                                                 - external viewers: none.
                                                 Built in `lib/perspectives/proposals.ts` (pure). Every proposal is persisted as an `OutboxItem` with status
                                                 `proposed` and `idempotencyKey` = meetingId:viewer:kind:sorted signal ids, so re-running never duplicates.
                                                 **Email drafts take ONLY the recipient's external projection as LLM input** (typed `ExternalView`, enforced
                                                 by `@ts-expect-error` tests), so they cannot leak internal data. Only the view's sections are rendered for
                                                 the model, never the transcript. Drafts name the meeting by weekday or date, never relative time ("today",
                                                 "yesterday", "earlier", …) and without a year, write one plain sentence per topic, and put the
                                                 recipient's own commitments as "you mentioned you'd …", never "You will …". A draft is rejected if its greeting
                                                 doesn't name the recipient or its sign-off isn't the sender, or if it contains an internal label word, an
                                                 evaluative term, a relative time word, or a weekday, month, number or price that isn't in the recipient's view. Cached like extractions:
                                                 hash(view + sender + draft PROMPT_VERSION + model), DB → `fixtures/drafts/` → LLM.
                                                 UI: a "Proposed actions" panel at the bottom of internal views, reached from a "Proposed actions (N)" link in
                                                 the viewer header (and in each internal compare pane). CRM/Tracker/task cards show field diffs;
                                                 the email card is editable and captioned "Built only from what {recipient} can see", linking to the
                                                 recipient's /as view. Approving sets status `approved` and shows a toast ("Sent to CRM (mock)", "Sent
                                                 (mock)"); the approved state survives reloads. `pnpm demo:reset` puts everything back to `proposed`.

                                                 ## Screens
                                                 - `/`: three meeting cards (name, kind, date, attendees). Each has one button per perspective plus "Compare".
                                                   These links are fully prefetched (`prefetch={true}` over cached page reads), so navigation is instant. No skeletons.
                                                 - `/meetings/[id]/as/[attendeeId]`: one perspective. Header: "Viewing as Tom Alvarez · Customer · External".
                                                   Sections on the left, transcript on the right. Every item has `mm:ss` timestamp chips; clicking one scrolls
                                                     the transcript and highlights the exact quote. Internal views end with the "Proposed actions" panel.
                                                     - `/meetings/[id]/compare`: the recording view. Two perspectives side by side, shared transcript drawer
                                                       below (collapsed by default; a chip in either pane opens it, scrolls and highlights; at most 220px tall).
                                                       A toggleable director strip (key `d`, off by default) shows "Withheld from {external}: N items" listing only
                                                         type + topic, then "labels hidden on N items [strength, condition, topic]", plus webhook deliveries
                                                         (signature valid, duplicates ignored). Data comes from a separate
                                                           `GET /api/meetings/:id/compare` endpoint that is labeled director-only.
                                                           - Look: calm, light theme, slate neutrals, one accent color, system font stack, dense but readable at
                                                             1440×900. Status pills: Answered (green), Still open/Deferred (amber), Tentative (amber outline),
                                                               Conditional (blue outline), Agreed (green), Pending (amber outline). Strength pills appear in internal views only.

                                                               ## Scenarios
                                                               Meetings happened the week of Nov 16, 2026 (America/Los_Angeles). Write each transcript as natural
                                                               dialogue: 30–45 segments, 6–9 minutes of realistic timestamps, speaker = exact attendee name, with filler
                                                               (small talk, walkthrough). **Quoted key lines must each appear verbatim as their own segment, in order.**
                                                               Include the distractor, which must NOT become a signal. Render dates as dates; don't compute "overdue".

                                                               ### A. Sales: tag `Sales`, id `mtg_sales_ledgerline`
                                                               "Ledgerline pilot — Harbor & Pine", Tue 2026-11-17 10:00. Ledgerline sells spend-management software.
                                                               Maya Chen `maya.chen@ledgerline.example` (salesperson; internalDomain `ledgerline.example`);
                                                               Tom Alvarez `tom.alvarez@harborpine.example` (customer; Director of Finance Ops, Harbor & Pine Logistics).
                                                               1. Tom: "Eighteen dollars a seat is more than we budgeted for this year."
                                                               2. Maya: "If you commit to an annual plan, I can bring that down to fifteen."
                                                               3. Tom: "Maybe. I'd have to run that by our CFO before I can say yes."
                                                               4. Tom: "Does it integrate with NetSuite? That's a dealbreaker for us."
                                                               5. Maya: "I believe it does, but let me confirm with our solutions team and get back to you."
                                                               6. Tom: "Do you support SSO with Okta?"
                                                               7. Maya: "Yes, SAML SSO with Okta is included on every plan."
                                                               8. Tom: "We're also talking to Brightspend, so timing matters on our side."
                                                               9. Maya: "I'll send over our security questionnaire by Thursday."
                                                               10. Tom: "I'll get you our final seat count by Friday."
                                                               11. Maya: "So we're agreed on a pilot with your finance team, twelve seats, starting in January."
                                                               Distractor: Maya: "Down the road, if you ever expand to the warehouse teams, we could talk volume pricing."
                                                               Expected: concern price partially_addressed (Tom) · commitment Tom tentative, condition CFO approval ·
                                                               question NetSuite deferred (Tom→Maya) · question SSO answered · concern competition open (Tom) ·
                                                               commitment Maya firm due 2026-11-19 · commitment Tom firm due 2026-11-20 · decision made: 12-seat pilot in January.

                                                               ### B. Review: tag `Review`, id `mtg_review_copperleaf`
                                                               "Onboarding v2 review", Wed 2026-11-18 15:00. internalDomain `copperleaf.example`.
                                                               Priya Nair `priya.nair@` (presenter, PM) · Dana Ruiz `dana.ruiz@` (executive, CEO) ·
                                                               Marcus Webb `marcus.webb@` (executive, VP Engineering). All `@copperleaf.example`.
                                                               1. Priya: "In the beta, new teams finished setup in eleven minutes instead of thirty-four."
                                                               2. Marcus: "My concern is migrating existing workspaces. If this breaks their settings, that's a support nightmare."
                                                               3. Marcus: "What's the rollback plan if activation drops?"
                                                               4. Priya: "I don't have that written up yet."
                                                               5. Priya: "I'll have a rollback plan doc to you by Tuesday."
                                                               6. Dana: "I like it, but I want to see the activation numbers from the full beta before we commit Q1 headcount to it."
                                                               7. Dana: "For now, let's expand the beta to twenty percent of new signups."
                                                               8. Priya: "Could we get a designer for the next two sprints?"
                                                               9. Marcus: "Let me check with the design lead and get back to you."
                                                               10. Dana: "I'll loop in sales leadership so they know it's coming."
                                                               Distractor: Marcus: "Someday we really should rebuild the whole settings page."
                                                               Expected: concern risk open (Marcus) · question rollback unanswered (Marcus→Priya) · commitment Priya firm
                                                               due 2026-11-24, beneficiary Marcus · decision conditional by Dana: Q1 headcount, condition = full-beta
                                                               activation numbers · decision made by Dana: expand to 20% · question designer deferred (Priya→Marcus) ·
                                                               commitment Marcus firm, beneficiary Priya · commitment Dana firm (loop in sales leadership).

                                                               ### C. Interview: tag `Interview`, id `mtg_interview_tidewater`
                                                               "Product Engineer interview — Riley Tanaka", Thu 2026-11-19 13:00. internalDomain `tidewater.example`.
                                                               Sam Okafor `sam.okafor@tidewater.example` (interviewer, Engineering Manager);
                                                               Riley Tanaka `riley.tanaka@mail.example` (candidate).
                                                               Rubric: `ownership` "Owned work end to end" · `debugging` "Debugging production issues" ·
                                                               `product_judgment` "Product judgment and tradeoffs" · `collaboration` "Working with design and support".
                                                               **Product judgment is never discussed**, so coverage must show it as not discussed.
                                                               1. Riley: "I owned the billing migration from the first spec to the rollout."
                                                               2. Riley: "We traced the duplicate charges to a retry that wasn't idempotent."
                                                               3. Riley: "I sat with our support lead every Friday to go through tickets."
                                                               4. Riley: "What does on-call look like for this team?"
                                                               5. Sam: "One week in six, and there's always a secondary on the rotation."
                                                               6. Riley: "Do you sponsor visas for this role?"
                                                               7. Sam: "I'm honestly not sure. I'll check with recruiting and get back to you."
                                                               8. Riley: "I'm a little worried about how much context-switching there is between projects."
                                                               9. Sam: "Fair question. Most people stay on one project for a full quarter."
                                                               10. Sam: "You'll hear from us about next steps by Wednesday."
                                                               11. Riley: "I'll send you the link to the open-source repo I mentioned."
                                                               Distractor: Riley: "Um, I think, I'm not totally sure, but I'd probably start by reading the error logs?"
                                                               It must not produce any signal about the candidate's confidence or delivery.
                                                               Expected: coverage ownership, debugging, collaboration · no product_judgment coverage · question on-call
                                                               answered · question visa deferred (Riley→Sam) · commitment Sam firm "check visa sponsorship with recruiting",
                                                               beneficiary Riley · commitment Sam firm due 2026-11-25 · commitment Riley firm (repo link), no due date ·
                                                               concern by Riley (topic other) resolved.

                                                               ## Conventions
                                                               - Prompts live in `lib/server/prompts/*.ts` and export `PROMPT_VERSION`.
                                                               - Scripts: `pnpm db:up`, `db:push`, `db:reset`, `dev`, `seed` (signs and POSTs every fixture twice; the
                                                                 second POST must be deduped), `extract [--force] [--meeting id]`, `extract:export`, `eval` (the only gate: committed cache),
                                                                 `eval:heldout` (report, exits 0), `eval:variance --runs N` (N fresh live extractions per meeting,
                                                                 pass rate per item, caches nothing; never tune the prompt on it), `views:print`, `test`,
                                                                 `screenshots` (needs the app running; every page at 1440×900 into `screenshots/`), `drafts [--force]`
                                                                 (write/export the email drafts), `demo:reset` (every proposal back to proposed), `build:static`,
                                                                 `serve:static`, `check:static-leaks`, `record:demos` (captioned demo videos into `videos/`, gitignored; shot lists
                                                                 in `scripts/demo-script.ts`); `eval --fixtures` scores the committed fixtures without a DB.
                                                                 - Run every acceptance check yourself before you say a prompt is done. Don't ask me to run what you can run.
                                                                 - Commit at the end of each prompt with a descriptive message.
                                                                 - At the end of each prompt, append a section to `docs/PROGRESS.md` (what now exists, key file paths, commands,
                                                                   deviations). Sessions get cleared between prompts, so this file is your memory.
                                                                   - Then report: what you built, the exact commands to run, test/eval results, and **every deviation from this file**.[201~]]
