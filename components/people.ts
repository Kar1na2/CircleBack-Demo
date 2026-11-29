import type { PerspectiveView } from "@/lib/perspectives/types";
import { firstNameOf } from "@/lib/ui/format";

/** Names as one viewer reads them: "You" for themselves, first names for everyone else. */
export interface People {
  viewerId: string;
  /** "You", a first name, or "—" for nobody. */
  who: (attendeeId: string | null) => string;
  /** Who said the transcript segment, in the same terms. */
  speakerOf: (segment: number) => string;
  /** attendee id → full name, for the transcript. */
  fullNames: ReadonlyMap<string, string | null>;
}

export function peopleFor(view: PerspectiveView): People {
  const fullNames = new Map(view.meeting.attendees.map((a) => [a.id, a.name]));
  const who = (id: string | null) =>
    id === null ? "—" : id === view.viewer.id ? "You" : firstNameOf(fullNames.get(id) ?? null, id);
  const lines = new Map(view.transcript.map((l) => [l.idx, l]));
  const speakerOf = (segment: number) => {
    const line = lines.get(segment);
    if (!line) return "Unknown";
    return line.speakerId ? who(line.speakerId) : firstNameOf(line.speaker, "Unknown");
  };
  return { viewerId: view.viewer.id, who, speakerOf, fullNames };
}
