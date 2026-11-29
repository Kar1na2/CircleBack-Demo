import {
  isExternalView,
  type EvidenceRef,
  type ExternalItem,
  type InternalItem,
  type InternalSection,
  type PerspectiveView,
} from "./types";

/**
 * Compact plain-text rendering of a view (`pnpm views:print` and the text snapshots): section titles, then
 * one line per item starting with its first quote's mm:ss. Internal lines show what the internal DTO
 * carries (summary, status, strength, condition); external lines show only what the external DTO carries.
 */

export function mmss(seconds: number): string {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const at = (e: EvidenceRef[]) => (e[0] ? mmss(e[0].timestamp) : "--:--");

const DUE = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
export function formatDue(iso: string | null): string {
  return iso ? ` · due ${DUE.format(new Date(`${iso}T00:00:00Z`))}` : "";
}

const MEETING_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
/** "Tue, Nov 17, 2026 10:00 PT" (assembled from parts so ICU spacing changes can't move a snapshot). */
export function formatMeetingDate(iso: string): string {
  const p = Object.fromEntries(MEETING_PARTS.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.weekday}, ${p.month} ${p.day}, ${p.year} ${p.hour}:${p.minute} PT`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
const human = (s: string) => s.replace(/_/g, " ");

export function renderViewText(view: PerspectiveView): string {
  const names = new Map(view.meeting.attendees.map((a) => [a.id, a.name ?? a.id]));
  const who = (id: string | null) =>
    id === null ? "—" : id === view.viewer.id ? "You" : (names.get(id) ?? id).split(" ")[0];

  const lines = [
    `■ ${view.meeting.name} · ${formatMeetingDate(view.meeting.createdAt)}`,
    `  Viewing as ${view.viewer.name ?? view.viewer.id} · ${cap(view.viewer.role)} · ${cap(view.viewer.side)}`,
  ];
  if (isExternalView(view)) {
    for (const section of view.sections) {
      lines.push(`  ${section.title}`);
      if (section.items.length === 0) lines.push("    Nothing here");
      for (const item of section.items) lines.push(externalLine(item, who));
    }
  } else {
    if (view.banner) lines.push(`  [${view.banner}]`);
    for (const section of view.sections) {
      lines.push(`  ${section.title}`);
      if (section.items.length === 0) lines.push("    Nothing here");
      for (const item of section.items) lines.push(...internalLines(item, section, who));
    }
  }
  return lines.join("\n");
}

function internalLines(item: InternalItem, section: InternalSection, who: (id: string | null) => string): string[] {
  switch (item.type) {
    case "commitment": {
      const cond = item.condition ? ` · condition: ${item.condition}` : "";
      const forWhom = item.beneficiary ? ` · for ${who(item.beneficiary)}` : "";
      const q = item.pairedQuestion;
      const paired = q
        ? ` · ← ${who(q.askedBy)} asked: "${q.evidence[0].quote}" ${at(q.evidence)} (${human(q.status)})`
        : "";
      return [
        `    ${at(item.evidence)}  commitment  ${who(item.owner)}: ${item.action}${formatDue(item.due)} · ${item.strength}${cond}${forWhom}${paired}`,
      ];
    }
    case "decision": {
      const by = ` · by ${item.decidedBy.map(who).join(", ")}`;
      if (section.emphasis === "condition" && item.condition) {
        return [`    ${at(item.evidence)}  condition   ${item.condition} ← ${item.summary} · ${item.status}${by}`];
      }
      const cond = item.condition ? ` · condition: ${item.condition}` : "";
      return [`    ${at(item.evidence)}  decision    ${item.summary} · ${item.status}${cond}${by}`];
    }
    case "question": {
      const reply = item.answerEvidence.length ? ` · reply ${at(item.answerEvidence)}` : "";
      return [
        `    ${at(item.evidence)}  question    ${who(item.askedBy)} → ${who(item.directedTo)}: ${item.summary} · ${human(item.status)}${reply}`,
      ];
    }
    case "concern": {
      const reply = item.resolutionEvidence.length ? ` · reply ${at(item.resolutionEvidence)}` : "";
      return [
        `    ${at(item.evidence)}  concern     [${item.topic}] ${item.summary} · ${human(item.status)}${reply}`,
      ];
    }
    case "coverage":
      return [`    ${at(item.evidence)}  coverage    ${item.rubricKey}: ${item.summary}`];
    case "rubric": {
      if (item.coverage.length === 0) return [`    --:--  rubric      ${item.label}: ${item.note ?? ""}`];
      const quotes = item.coverage.flatMap((c) => c.evidence).map((e) => `${mmss(e.timestamp)} "${e.quote}"`);
      return [`    ${at(item.coverage[0].evidence)}  rubric      ${item.label}: ${quotes.join(" · ")}`];
    }
    case "crm_update": {
      const out = [`    ${item.destination} update`];
      if (item.nextStep) out.push(`      ${at(item.nextStep.evidence)}  next step   ${item.nextStep.text}${formatDue(item.nextStep.due)}`);
      for (const b of item.blockers) out.push(`      ${at(b.evidence)}  blocker     ${b.text}`);
      for (const t of item.tasks) out.push(`      ${at(t.evidence)}  task        ${t.text}${formatDue(t.due)}`);
      return out;
    }
  }
}

function externalLine(item: ExternalItem, who: (id: string | null) => string): string {
  switch (item.type) {
    case "decision":
      return `    ${at(item.evidence)}  decision    ${item.summary} · ${item.status}`;
    case "commitment": {
      const forWhom = item.beneficiary ? ` · for ${who(item.beneficiary)}` : "";
      return `    ${at(item.evidence)}  commitment  ${who(item.owner)}: ${item.action}${formatDue(item.due)}${forWhom}`;
    }
    case "question": {
      const a = item.answerEvidence[0];
      const reply = a ? ` · reply ${mmss(a.timestamp)} "${a.quote}"` : "";
      return `    ${at(item.evidence)}  question    "${item.evidence[0].quote}" · ${item.status}${reply}`;
    }
    case "concern": {
      const r = item.resolutionEvidence[0];
      const reply = r ? ` · reply ${mmss(r.timestamp)} "${r.quote}"` : "";
      return `    ${at(item.evidence)}  concern     "${item.evidence[0].quote}" · ${item.status}${reply}`;
    }
  }
}
