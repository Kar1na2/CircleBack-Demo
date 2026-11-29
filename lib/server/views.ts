import "server-only";
import { z } from "zod";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { assignAttendeeIds } from "@/lib/meetings/speakers";
import { PerspectiveError, toMeetingData } from "@/lib/perspectives/meeting";
import type { MeetingData, MeetingSummary, WebhookDeliveryDto } from "@/lib/perspectives/types";
import { loadMeetingContext } from "@/lib/server/context";
import { prisma } from "@/lib/server/db";
import { DraftError } from "@/lib/server/drafts";
import {
  ExtractionLlmError,
  ExtractionUnavailableError,
  findCachedExtraction,
  getExtraction,
} from "@/lib/server/extraction/run";

/**
 * Loads what the perspective builders need from the DB, the context file and the one cached extraction.
 * The builders themselves (lib/perspectives) are pure.
 */

/** Payload order of the attendees (the DB has no order column). Unknown ids sort last, then by id. */
function payloadOrder(rawPayload: unknown): Map<string, number> {
  const parsed = circlebackMeetingSchema.safeParse(rawPayload);
  if (!parsed.success) return new Map();
  return new Map(assignAttendeeIds(parsed.data.attendees).map((a, i) => [a.id, i]));
}

function sortByPayload<T extends { id: string }>(rows: readonly T[], order: Map<string, number>): T[] {
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

/**
 * `null` when the meeting isn't stored. `allowLlm: false` reads the cache only (DB → committed fixture) and
 * never calls the model; otherwise the normal cache chain (`getExtraction`) applies.
 */
export async function loadMeetingData(
  meetingId: string,
  options: { allowLlm?: boolean } = {},
): Promise<MeetingData | null> {
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    include: { attendees: true, segments: { orderBy: { idx: "asc" } } },
  });
  if (!meeting) return null;

  const ctx = await loadMeetingContext(meetingId);
  if (!ctx.ok) throw new ExtractionUnavailableError(ctx.reason);

  const extraction =
    options.allowLlm === false ? await findCachedExtraction(meetingId) : await getExtraction(meetingId);
  if (!extraction) {
    throw new ExtractionUnavailableError(`no cached extraction for ${meetingId} (run pnpm extract)`);
  }

  return toMeetingData(
    {
      meeting,
      attendees: sortByPayload(meeting.attendees, payloadOrder(meeting.rawPayload)),
      segments: meeting.segments,
    },
    ctx.context,
    extraction.record.signals,
  );
}

export async function listMeetings(): Promise<MeetingSummary[]> {
  const meetings = await prisma.meeting.findMany({ orderBy: { createdAt: "asc" }, include: { attendees: true } });
  return meetings.map((m) => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    createdAt: m.createdAt.toISOString(),
    durationSec: m.durationSec,
    attendees: sortByPayload(m.attendees, payloadOrder(m.rawPayload)).map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      side: a.side,
    })),
  }));
}

export async function listDeliveries(meetingId: string): Promise<WebhookDeliveryDto[]> {
  const rows = await prisma.webhookDelivery.findMany({ where: { meetingId }, orderBy: { receivedAt: "asc" } });
  return rows.map((d) => ({
    id: d.id,
    receivedAt: d.receivedAt.toISOString(),
    signatureValid: d.signatureValid,
    duplicate: d.duplicate,
    responseStatus: d.responseStatus,
    note: d.note,
  }));
}

/** A request that can't be served: the HTTP status plus a JSON body that never carries secrets. */
export interface ApiFailure {
  ok: false;
  status: number;
  body: { error: string; code?: string };
}

/** Maps a failure while building a view to an HTTP status and body. Logs the cause; never echoes secrets. */
export function perspectiveFailure(route: string, err: unknown): ApiFailure {
  if (err instanceof PerspectiveError) {
    const status = err.code === "unknown_attendee" ? 404 : 422;
    return { ok: false, status, body: { error: err.message, code: err.code } };
  }
  if (err instanceof ExtractionUnavailableError) {
    console.error(`[${route}] extraction unavailable: ${err.message}`);
    return { ok: false, status: 503, body: { error: err.message } };
  }
  if (err instanceof ExtractionLlmError) {
    console.error(`[${route}] extraction LLM call failed: ${err.message}`);
    return { ok: false, status: 502, body: { error: "extraction LLM call failed" } };
  }
  if (err instanceof DraftError) {
    console.error(`[${route}] email draft failed: ${err.message}`);
    return { ok: false, status: 502, body: { error: `email draft failed: ${err.message}` } };
  }
  console.error(`[${route}] unhandled error`, err);
  return { ok: false, status: 500, body: { error: "internal error" } };
}

/** Route params, validated before any lookup (meeting ids are Circleback ids; attendee ids are slugs). */
export const meetingIdParamSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const attendeeIdParamSchema = z.string().regex(/^[a-z0-9-]{1,128}$/);
