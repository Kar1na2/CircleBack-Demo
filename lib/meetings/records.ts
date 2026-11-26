import type { CirclebackMeeting } from "@/lib/circleback/schema";
import {
  kindFromTags,
  roleForEmail,
  sideForEmail,
  type MeetingContext,
  type MeetingKind,
  type Role,
  type Side,
} from "./context";
import { assignAttendeeIds, resolveSpeaker } from "./speakers";

/** Rows to store for one webhook payload. Pure: no DB, no IO. */
export interface MeetingRecords {
  meeting: {
    id: string;
    name: string;
    createdAt: Date;
    durationSec: number;
    tags: string[];
    kind: MeetingKind;
  };
  attendees: { id: string; name: string | null; email: string | null; side: Side; role: Role | null }[];
  segments: { idx: number; speaker: string; attendeeId: string | null; text: string; timestamp: number }[];
  /** Distinct speaker labels that didn't resolve to an attendee (kept with attendeeId = null). */
  unknownSpeakers: string[];
}

export type BuildResult = { ok: true; records: MeetingRecords } | { ok: false; reason: string };

export function buildMeetingRecords(payload: CirclebackMeeting, context: MeetingContext): BuildResult {
  const kind = kindFromTags(payload.tags);
  if (!kind) {
    return { ok: false, reason: `no Sales/Review/Interview tag (tags: ${JSON.stringify(payload.tags)})` };
  }

  const refs = assignAttendeeIds(payload.attendees);
  const attendees = refs.map((a) => ({
    ...a,
    side: sideForEmail(a.email, context.internalDomain),
    role: roleForEmail(a.email, context.roles),
  }));

  const unknown = new Set<string>();
  const segments = payload.transcript.map((s, idx) => {
    const attendeeId = resolveSpeaker(s.speaker, refs);
    if (!attendeeId) unknown.add(s.speaker);
    return { idx, speaker: s.speaker, attendeeId, text: s.text, timestamp: s.timestamp };
  });

  return {
    ok: true,
    records: {
      meeting: {
        id: payload.id,
        name: payload.name,
        createdAt: new Date(payload.createdAt),
        durationSec: payload.duration,
        tags: payload.tags,
        kind,
      },
      attendees,
      segments,
      unknownSpeakers: [...unknown],
    },
  };
}
