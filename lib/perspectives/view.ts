import type { MeetingKind, Role } from "@/lib/meetings/context";
import type { Signal } from "@/lib/signals/schema";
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
  LABEL_FIELDS,
  type LabelField,
  type LabelsHidden,
  type MeetingAttendee,
  type MeetingData,
  type PerspectiveView,
  type TranscriptLine,
  type WebhookDeliveryDto,
  type WithheldItem,
} from "./types";
import { evidenceRefs, projectExternal, projectInternal } from "./visibility";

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

/** The attendees a signal connects: asker and askee, owner and beneficiary, raiser, deciders. */
export function signalPeople(s: Signal): string[] {
  switch (s.type) {
    case "commitment":
      return [s.owner, s.beneficiary].filter((x): x is string => x !== null);
    case "question":
      return [s.askedBy, s.directedTo].filter((x): x is string => x !== null);
    case "decision":
      return [...s.decidedBy];
    case "concern":
      return [s.raisedBy];
    case "coverage":
      return [];
  }
}

/** How many signals connect two attendees (both appear in the signal's people). */
export function linkCount(meeting: MeetingData, a: string, b: string): number {
  return meeting.signals.filter((s) => {
    const people = signalPeople(s);
    return people.includes(a) && people.includes(b);
  }).length;
}

/**
 * Left: the first attendee (payload order) with the left role. Right: of the attendees with the right role, the
 * one the most signals connect to the left attendee, ties by payload order. Their views mirror each other, which
 * is what a side-by-side shows best (review: Priya | Marcus, through the rollback doc and the designer).
 */
export function comparePair(meeting: MeetingData): [MeetingAttendee, MeetingAttendee] {
  const [leftRole, rightRole] = COMPARE_PAIRS[meeting.kind];
  const withRole = (role: Role) => {
    const found = meeting.attendees.filter((x) => x.role === role);
    if (found.length === 0) throw new PerspectiveError("no_role", `${meeting.id} has no ${role} to compare`);
    return found;
  };
  const left = withRole(leftRole)[0];
  const candidates = withRole(rightRole);
  const right = candidates.reduce((best, c) =>
    linkCount(meeting, left.id, c.id) > linkCount(meeting, left.id, best.id) ? c : best,
  );
  return [left, right];
}

/** Signals the external viewer doesn't see at all, as type (+ topic for concerns) only. In transcript order. */
export function withheldFromExternal(meeting: MeetingData, viewer: ExternalViewer): WithheldItem[] {
  return meeting.signals
    .filter((s) => projectExternal(s, viewer, meeting) === null)
    .map((s) => ({ s, at: evidenceRefs([s.evidence[0]], meeting)[0] }))
    .sort((a, b) => a.at.timestamp - b.at.timestamp || a.s.id.localeCompare(b.s.id))
    .map(({ s }): WithheldItem => (s.type === "concern" ? { type: s.type, topic: s.topic } : { type: s.type }));
}

/**
 * Field-level hiding: signals the external viewer DOES see, whose internal projection carries a label the external
 * projection drops. Computed by projecting each signal both ways and comparing; `LABEL_FIELDS` only says which
 * internal-only fields are labels (annotations on the item) rather than people, paraphrase or context.
 */
export function labelsHiddenFromExternal(
  meeting: MeetingData,
  external: ExternalViewer,
  internal: InternalViewer,
): LabelsHidden {
  const hidden = new Set<LabelField>();
  let items = 0;
  for (const s of meeting.signals) {
    const ext = projectExternal(s, external, meeting);
    const int = ext ? projectInternal(s, internal, meeting) : null;
    if (!ext || !int) continue;
    const internalFields = new Map(Object.entries(int));
    const dropped = LABEL_FIELDS.filter((f) => internalFields.get(f) != null && !(f in ext));
    if (dropped.length > 0) items++;
    for (const f of dropped) hidden.add(f);
  }
  return { items, fields: LABEL_FIELDS.filter((f) => hidden.has(f)) };
}

/** Director-only: both perspectives, what the external side doesn't get, and the webhook deliveries. */
export function buildCompare(meeting: MeetingData, deliveries: WebhookDeliveryDto[]): CompareView {
  const [l, r] = comparePair(meeting);
  const left = buildView(meeting, l.id);
  const right = buildView(meeting, r.id);
  const viewers = [l, r].map((a) => resolveViewer(meeting, a.id));
  const external = viewers.find((v): v is ExternalViewer => v.side === "external");
  const internal = viewers.find((v): v is InternalViewer => v.side === "internal");
  return {
    audience: "director-only",
    left,
    right,
    withheldFromExternal: external ? withheldFromExternal(meeting, external) : [],
    labelsHiddenFromExternal:
      external && internal ? labelsHiddenFromExternal(meeting, external, internal) : { items: 0, fields: [] },
    deliveries,
  };
}
