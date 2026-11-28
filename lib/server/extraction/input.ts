import "server-only";
import { createHash } from "node:crypto";
import type { MeetingContext, MeetingKind, RubricItem, Role, Side } from "@/lib/meetings/context";
import type { MeetingRecords } from "@/lib/meetings/records";

/**
 * Everything the extraction depends on, in one canonical shape. Built the same way from the DB
 * (what the app serves) and from the fixture payloads (what tests check), so both hash identically.
 */
export interface ExtractionInput {
  meetingId: string;
  name: string;
  kind: MeetingKind;
  /** Meeting start, ISO UTC. Due dates are resolved against it. */
  createdAt: string;
  internalDomain: string;
  attendees: { id: string; name: string | null; email: string | null; side: Side; role: Role | null }[];
  segments: { idx: number; speaker: string; attendeeId: string | null; text: string; timestamp: number }[];
  rubric: RubricItem[];
}

export type RecordsLike = Pick<MeetingRecords, "attendees" | "segments"> & {
  meeting: Pick<MeetingRecords["meeting"], "id" | "name" | "kind" | "createdAt">;
};

export function buildExtractionInput(records: RecordsLike, context: MeetingContext): ExtractionInput {
  return {
    meetingId: records.meeting.id,
    name: records.meeting.name,
    kind: records.meeting.kind,
    createdAt: records.meeting.createdAt.toISOString(),
    internalDomain: context.internalDomain,
    attendees: [...records.attendees]
      .map((a) => ({ id: a.id, name: a.name, email: a.email, side: a.side, role: a.role }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    segments: [...records.segments]
      .map((s) => ({ idx: s.idx, speaker: s.speaker, attendeeId: s.attendeeId, text: s.text, timestamp: s.timestamp }))
      .sort((a, b) => a.idx - b.idx),
    rubric: records.meeting.kind === "interview" ? (context.rubric ?? []) : [],
  };
}

/** JSON with object keys sorted, so the hash doesn't depend on key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Cache key: sha256(transcript + context + PROMPT_VERSION + model). "Context" here is the meeting
 * context file plus the meeting facts the prompt shows (name, kind, start time, attendees), since
 * changing any of them changes the extraction.
 */
export function computeInputHash(input: ExtractionInput, promptVersion: string, model: string): string {
  const { segments, ...context } = input;
  const transcript = segments.map((s) => ({ idx: s.idx, speaker: s.speaker, text: s.text, timestamp: s.timestamp }));
  return createHash("sha256")
    .update(canonicalJson({ transcript, context, promptVersion, model }))
    .digest("hex");
}
