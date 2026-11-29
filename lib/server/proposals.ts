import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { resolveViewer } from "@/lib/perspectives/meeting";
import {
  DESTINATIONS,
  approveBodySchema,
  crmContentSchema,
  emailContentSchema,
  proposeActions,
  sentMessage,
  taskContentSchema,
  ticketContentSchema,
  type EmailContent,
  type ProposalDto,
  type ProposalKind,
  type ProposalList,
  type ProposalSpec,
} from "@/lib/perspectives/proposals";
import { isExternalView, type MeetingData } from "@/lib/perspectives/types";
import { buildView } from "@/lib/perspectives/view";
import { prisma } from "@/lib/server/db";
import { getEmailDraft } from "@/lib/server/drafts";

/**
 * Persists proposals as OutboxItems and reads them back with their status. Idempotent: rows are keyed by
 * `idempotencyKey`, created with ON CONFLICT DO NOTHING, and only still-proposed rows get their content refreshed.
 * An approved row is never touched again (except by the demo reset).
 */

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

type Content = { spec: ProposalSpec; payload: unknown | null; note: string | null; recipient?: { id: string; name: string } };

const NO_DRAFT = "No cached draft for this view yet. Run pnpm drafts (needs ANTHROPIC_API_KEY) to write one.";

async function contentFor(meeting: MeetingData, spec: ProposalSpec, allowLlm: boolean): Promise<Content> {
  if (spec.kind !== "email_draft") return { spec, payload: spec.content, note: null };
  const view = buildView(meeting, spec.recipientId);
  if (!isExternalView(view)) throw new Error(`email recipient ${spec.recipientId} is not external`);
  const recipient = { id: view.viewer.id, name: view.viewer.name ?? view.viewer.id };
  const draft = await getEmailDraft(view, spec.senderId, { allowLlm });
  if (!draft) return { spec, payload: null, note: NO_DRAFT, recipient };
  const sender = meeting.attendees.find((a) => a.id === spec.senderId);
  const payload: EmailContent = {
    to: recipient,
    from: { id: spec.senderId, name: sender?.name ?? spec.senderId },
    subject: draft.record.subject,
    body: draft.record.body,
    promptVersion: draft.record.promptVersion,
    model: draft.record.model,
  };
  return { spec, payload, note: null, recipient };
}

/** The viewer's proposals with their current status. External viewers get none. */
export async function syncProposals(
  meeting: MeetingData,
  viewerId: string,
  options: { allowLlm: boolean },
): Promise<ProposalList> {
  const viewer = resolveViewer(meeting, viewerId);
  if (viewer.side === "external") return { viewerId, proposals: [] };

  const contents = await Promise.all(proposeActions(meeting, viewer).map((s) => contentFor(meeting, s, options.allowLlm)));
  const ready = contents.filter((c) => c.payload !== null);

  if (ready.length > 0) {
    await prisma.outboxItem.createMany({
      data: ready.map((c) => ({
        meetingId: meeting.id,
        viewerAttendeeId: viewer.id,
        kind: c.spec.kind,
        idempotencyKey: c.spec.key,
        payload: toJson(c.payload),
        status: "proposed",
      })),
      skipDuplicates: true,
    });
    await prisma.$transaction(
      ready.map((c) =>
        prisma.outboxItem.updateMany({
          where: { idempotencyKey: c.spec.key, status: "proposed" },
          data: { payload: toJson(c.payload) },
        }),
      ),
    );
  }
  const rows = new Map(
    (await prisma.outboxItem.findMany({ where: { idempotencyKey: { in: ready.map((c) => c.spec.key) } } })).map((r) => [
      r.idempotencyKey,
      r,
    ]),
  );

  const proposals = contents.map((c): ProposalDto => {
    const row = rows.get(c.spec.key);
    const base = {
      id: row?.id ?? null,
      key: c.spec.key,
      destination: DESTINATIONS[c.spec.kind],
      status: row ? (row.status === "approved" ? ("approved" as const) : ("proposed" as const)) : ("unavailable" as const),
      approvedAt: row?.approvedAt?.toISOString() ?? null,
      signalIds: c.spec.signalIds,
    };
    switch (c.spec.kind) {
      case "crm_update":
        return { ...base, kind: "crm_update", content: crmContentSchema.parse(row?.payload ?? c.payload) };
      case "tracker_ticket":
        return { ...base, kind: "tracker_ticket", content: ticketContentSchema.parse(row?.payload ?? c.payload) };
      case "task":
        return { ...base, kind: "task", content: taskContentSchema.parse(row?.payload ?? c.payload) };
      case "email_draft":
        return {
          ...base,
          kind: "email_draft",
          content: row ? emailContentSchema.parse(row.payload) : null,
          recipient: c.recipient ?? { id: c.spec.recipientId, name: c.spec.recipientId },
          note: c.note,
        };
    }
  });
  return { viewerId, proposals };
}

export class OutboxError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Approves one proposal: status → approved (destinations are mocks; nothing is sent). An email draft may carry the
 * person's edits, which become its payload. Approving twice is a no-op.
 */
export async function approveOutboxItem(
  id: string,
  rawBody: unknown,
): Promise<{ id: string; meetingId: string; kind: ProposalKind; status: "approved"; approvedAt: string; message: string }> {
  const row = await prisma.outboxItem.findUnique({ where: { id } });
  if (!row) throw new OutboxError(404, `no outbox item ${id}`);
  const kind = row.kind as ProposalKind;
  if (!(kind in DESTINATIONS)) throw new OutboxError(500, `unknown proposal kind ${row.kind}`);

  if (row.status !== "approved") {
    let payload: unknown = row.payload;
    if (kind === "email_draft" && rawBody !== null && rawBody !== undefined) {
      const edits = approveBodySchema.safeParse(rawBody);
      if (!edits.success) throw new OutboxError(400, "an email approval takes { subject, body }");
      payload = { ...emailContentSchema.parse(row.payload), ...edits.data };
    }
    await prisma.outboxItem.updateMany({
      where: { id, status: "proposed" },
      data: { status: "approved", approvedAt: new Date(), payload: toJson(payload) },
    });
  }
  const done = await prisma.outboxItem.findUniqueOrThrow({ where: { id } });
  return {
    id,
    meetingId: done.meetingId,
    kind,
    status: "approved",
    approvedAt: (done.approvedAt ?? new Date()).toISOString(),
    message: sentMessage(kind),
  };
}

/** Demo reset: every proposal back to "proposed" (edited email text is replaced by the cached draft on next read). */
export async function resetOutbox(): Promise<{ reset: number; meetingIds: string[] }> {
  const { count } = await prisma.outboxItem.updateMany({ data: { status: "proposed", approvedAt: null } });
  const meetings = await prisma.meeting.findMany({ select: { id: true } });
  return { reset: count, meetingIds: meetings.map((m) => m.id) };
}
