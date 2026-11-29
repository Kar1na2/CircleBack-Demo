# Follow-through

An after-meeting signals prototype. It takes a processed meeting in Circleback's webhook payload format
and shows each attendee what *they* should see afterwards: commitments, decisions, open questions and
concerns, each linked to the transcript line that supports it.

> Unofficial prototype · not affiliated with Circleback · meetings are scripted · payloads follow
> Circleback's documented webhook schema · extraction runs on a live LLM (cached) · CRM and tracker are mocks

## Run it

Requires Node 22 (`nvm use`), pnpm, and Docker.

```bash
cp .env.example .env.local      # set CIRCLEBACK_SIGNING_SECRET to any random string
pnpm install
pnpm db:up                      # Postgres 16 on localhost:5433
pnpm db:push                    # apply prisma/schema.prisma (no migrations)
pnpm dev                        # http://localhost:3000
pnpm seed                       # sign + POST every fixture twice (the second is deduped)
pnpm test
```

## Where meeting context comes from

Circleback's payload doesn't say what kind of meeting it was or who is on which side. This demo reads
`fixtures/context/<meetingId>.json`. **In production, kind comes from tags, side from the workspace
domain, and role from the CRM/ATS.**

## Webhook

`POST /api/webhooks/circleback` verifies `X-Signature` (hex HMAC-SHA256 of the raw body) before parsing,
validates the payload with Zod, dedupes by meeting `id` (Circleback retries non-2xx responses), and stores
the meeting, attendees and transcript segments in one transaction. Every delivery is logged.

## Perspectives

Each attendee's view is a deterministic, server-side projection of the meeting's one extraction
(`lib/perspectives/`). External attendees get separate DTO types that have no internal-only fields at all
(strength, condition, concern topic, rubric, …), so a leak is a compile error. Views are also parsed with
strict schemas before they are sent.

- `GET /api/meetings`: meetings with their attendees (id, name, role, side)
- `GET /api/meetings/:id/views/:attendeeId`: `{ meeting, viewer, banner?, sections, transcript }` for that viewer only
- `GET /api/meetings/:id/compare`: director-only. Two perspectives side by side, what the external attendee
  doesn't see (type + topic only), and the webhook deliveries.
- `pnpm views:print`: every perspective as compact text

## Screens

- `/`: the three meetings, with one "View as …" button per attendee plus Compare.
- `/meetings/:id/as/:attendeeId`: one perspective. Sections on the left, the transcript on the right. Every item has
  `mm:ss` chips; clicking one scrolls the transcript and highlights the exact quoted words.
- `/meetings/:id/compare`: two perspectives side by side over one shared transcript drawer. Press `d` for the
  director strip (what the external attendee doesn't see: whole items as type + topic only, and the labels
  dropped from items they do see), plus the webhook deliveries. The review meeting pairs Priya with Marcus.

Pages render their data on the server from cached reads, so the View-as and Compare links prefetch whole pages and
navigation is instant; SWR revalidates from the APIs above. The browser never computes a view.
`pnpm screenshots` (with the app running: `pnpm build && pnpm start`) captures every page at 1440×900 into
`screenshots/` after clicking an evidence chip on each.

All companies, people and emails in `fixtures/` are fictional (`.example` domains).
