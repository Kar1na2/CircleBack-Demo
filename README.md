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

All companies, people and emails in `fixtures/` are fictional (`.example` domains).
