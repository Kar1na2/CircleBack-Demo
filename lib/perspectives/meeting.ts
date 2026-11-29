import type { MeetingContext, MeetingKind, Role, Side } from "@/lib/meetings/context";
import type { Signal } from "@/lib/signals/schema";
import type { ExternalViewer, InternalViewer, MeetingAttendee, MeetingData, MeetingSegment } from "./types";

/** A viewer request that can't be served. `code` maps to the HTTP status in the route handlers. */
export class PerspectiveError extends Error {
  constructor(
    readonly code: "unknown_attendee" | "no_role" | "role_side_mismatch" | "bad_evidence",
    message: string,
  ) {
    super(message);
  }
}

export interface MeetingRecordsLike {
  meeting: { id: string; name: string; kind: MeetingKind; createdAt: Date; durationSec: number };
  /** In payload order. */
  attendees: readonly { id: string; name: string | null; email: string | null; side: Side; role: Role | null }[];
  segments: readonly MeetingSegment[];
}

/** Builds the projection input from stored rows (or fixture-built records), the context file and the signals. */
export function toMeetingData(records: MeetingRecordsLike, context: MeetingContext, signals: Signal[]): MeetingData {
  return {
    id: records.meeting.id,
    name: records.meeting.name,
    kind: records.meeting.kind,
    createdAt: records.meeting.createdAt.toISOString(),
    durationSec: records.meeting.durationSec,
    internalDomain: context.internalDomain,
    attendees: records.attendees.map((a) => ({ id: a.id, name: a.name, email: a.email, side: a.side, role: a.role })),
    segments: [...records.segments]
      .map((s) => ({ idx: s.idx, speaker: s.speaker, attendeeId: s.attendeeId, text: s.text, timestamp: s.timestamp }))
      .sort((a, b) => a.idx - b.idx),
    rubric: records.meeting.kind === "interview" ? (context.rubric ?? []) : [],
    signals,
  };
}

export const INTERNAL_ROLES = ["salesperson", "presenter", "executive", "interviewer"] as const;
export const EXTERNAL_ROLES = ["customer", "candidate"] as const;
export type InternalRole = (typeof INTERNAL_ROLES)[number];
export type ExternalRole = (typeof EXTERNAL_ROLES)[number];

export function isInternalRole(role: Role): role is InternalRole {
  return (INTERNAL_ROLES as readonly Role[]).includes(role);
}
export function isExternalRole(role: Role): role is ExternalRole {
  return (EXTERNAL_ROLES as readonly Role[]).includes(role);
}

/**
 * The attendee as a viewer. Fails closed: an attendee with no role has no perspective, and a role whose
 * sections assume the other side (a "customer" with an internal email) is refused rather than guessed.
 */
export function resolveViewer(
  meeting: MeetingData,
  attendeeId: string,
): InternalViewer | ExternalViewer {
  const a = meeting.attendees.find((x) => x.id === attendeeId);
  if (!a) throw new PerspectiveError("unknown_attendee", `no attendee ${attendeeId} in ${meeting.id}`);
  const role = a.role;
  if (!role) throw new PerspectiveError("no_role", `${attendeeId} has no role in the meeting context`);
  if (a.side === "internal") {
    if (!isInternalRole(role)) {
      throw new PerspectiveError("role_side_mismatch", `${attendeeId} is internal but has the external role ${role}`);
    }
    return { ...a, side: "internal", role };
  }
  if (!isExternalRole(role)) {
    throw new PerspectiveError("role_side_mismatch", `${attendeeId} is external but has the internal role ${role}`);
  }
  return { ...a, side: "external", role };
}

export function findAttendee(meeting: MeetingData, id: string | null): MeetingAttendee | undefined {
  return id ? meeting.attendees.find((a) => a.id === id) : undefined;
}

export function isExternalAttendee(meeting: MeetingData, id: string | null): boolean {
  return findAttendee(meeting, id)?.side === "external";
}

export function isInternalAttendee(meeting: MeetingData, id: string | null): boolean {
  return findAttendee(meeting, id)?.side === "internal";
}

export function hasRole(meeting: MeetingData, id: string | null, role: Role): boolean {
  return findAttendee(meeting, id)?.role === role;
}

export function displayName(a: Pick<MeetingAttendee, "id" | "name" | "email"> | undefined, fallback = "Unknown"): string {
  return a?.name ?? a?.email ?? a?.id ?? fallback;
}

export function firstName(a: Pick<MeetingAttendee, "id" | "name" | "email"> | undefined, fallback = "Unknown"): string {
  return displayName(a, fallback).split(/[\s@]/)[0];
}

/** "Ledgerline" from "ledgerline.example". In production this is the workspace's display name. */
export function vendorName(meeting: Pick<MeetingData, "internalDomain">): string {
  const label = meeting.internalDomain.split(".")[0] ?? meeting.internalDomain;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "Tom", "Tom and Ana", or "the customer" when no external attendee has a name. */
export function externalNames(meeting: MeetingData): string {
  const names = meeting.attendees.filter((a) => a.side === "external").map((a) => firstName(a));
  if (names.length === 0) return "the customer";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
