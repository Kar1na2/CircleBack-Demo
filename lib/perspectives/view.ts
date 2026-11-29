import type { MeetingKind, Role } from "@/lib/meetings/context";
import { PerspectiveError, resolveViewer } from "./meeting";
import { BANNERS, buildExternalSections, buildInternalSections } from "./sections";
import {
  externalViewSchema,
  internalViewSchema,
  type CompareView,
  type ExternalView,
  type ExternalViewer,
  type InternalView,
  type InternalViewer,
  type MeetingAttendee,
  type MeetingData,
  type PerspectiveView,
  type TranscriptLine,
  type WebhookDeliveryDto,
  type WithheldItem,
} from "./types";
import { evidenceRefs, projectExternal } from "./visibility";

/**
 * One viewer's perspective, computed on the server from the meeting's single extraction. Deterministic:
 * the same meeting and viewer always give the same view, and views never contradict each other because
 * they are projections of the same signals.
 */
export function buildView(meeting: MeetingData, attendeeId: string): PerspectiveView {
  const viewer = resolveViewer(meeting, attendeeId);
  return viewer.side === "internal" ? buildInternalView(meeting, viewer) : buildExternalView(meeting, viewer);
}

function transcript(meeting: MeetingData): TranscriptLine[] {
  return meeting.segments.map((s) => ({
    idx: s.idx,
    speaker: s.speaker,
    speakerId: s.attendeeId,
    text: s.text,
    timestamp: s.timestamp,
  }));
}

export function buildInternalView(meeting: MeetingData, viewer: InternalViewer): InternalView {
  const banner = BANNERS[viewer.role];
  return internalViewSchema.parse({
    meeting: {
      id: meeting.id,
      name: meeting.name,
      createdAt: meeting.createdAt,
      durationSec: meeting.durationSec,
      kind: meeting.kind,
      attendees: meeting.attendees.map((a) => ({ id: a.id, name: a.name, role: a.role, side: a.side })),
    },
    viewer: { id: viewer.id, name: viewer.name, role: viewer.role, side: "internal" },
    ...(banner ? { banner } : {}),
    sections: buildInternalSections(meeting, viewer),
    transcript: transcript(meeting),
  });
}

/** Parsed with the strict external schema before it is returned: an unexpected key throws, it is never sent. */
export function buildExternalView(meeting: MeetingData, viewer: ExternalViewer): ExternalView {
  const view: ExternalView = {
    meeting: {
      id: meeting.id,
      name: meeting.name,
      createdAt: meeting.createdAt,
      durationSec: meeting.durationSec,
      attendees: meeting.attendees.map((a) => ({ id: a.id, name: a.name })),
    },
    viewer: { id: viewer.id, name: viewer.name, role: viewer.role, side: "external" },
    sections: buildExternalSections(meeting, viewer),
    transcript: transcript(meeting),
  };
  return externalViewSchema.parse(view);
}

/** The recording's side-by-side pair: left is the internal role, right the other side of the table. */
export const COMPARE_PAIRS: Readonly<Record<MeetingKind, readonly [Role, Role]>> = {
  sales: ["salesperson", "customer"],
  review: ["presenter", "executive"],
  interview: ["interviewer", "candidate"],
};

/** The first attendee (payload order) with each role of the meeting kind's pair. */
export function comparePair(meeting: MeetingData): [MeetingAttendee, MeetingAttendee] {
  const [leftRole, rightRole] = COMPARE_PAIRS[meeting.kind];
  const pick = (role: Role) => {
    const a = meeting.attendees.find((x) => x.role === role);
    if (!a) throw new PerspectiveError("no_role", `${meeting.id} has no ${role} to compare`);
    return a;
  };
  return [pick(leftRole), pick(rightRole)];
}

/** Signals the external viewer doesn't see at all, as type (+ topic for concerns) only. In transcript order. */
export function withheldFromExternal(meeting: MeetingData, viewer: ExternalViewer): WithheldItem[] {
  return meeting.signals
    .filter((s) => projectExternal(s, viewer, meeting) === null)
    .map((s) => ({ s, at: evidenceRefs([s.evidence[0]], meeting)[0] }))
    .sort((a, b) => a.at.timestamp - b.at.timestamp || a.s.id.localeCompare(b.s.id))
    .map(({ s }): WithheldItem => (s.type === "concern" ? { type: s.type, topic: s.topic } : { type: s.type }));
}

/** Director-only: both perspectives, what the external side doesn't get, and the webhook deliveries. */
export function buildCompare(meeting: MeetingData, deliveries: WebhookDeliveryDto[]): CompareView {
  const [l, r] = comparePair(meeting);
  const left = buildView(meeting, l.id);
  const right = buildView(meeting, r.id);
  const external = [l, r].map((a) => resolveViewer(meeting, a.id)).find((v) => v.side === "external");
  return {
    audience: "director-only",
    left,
    right,
    withheldFromExternal: external?.side === "external" ? withheldFromExternal(meeting, external) : [],
    deliveries,
  };
}
