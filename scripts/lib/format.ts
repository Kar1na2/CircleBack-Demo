import type { Signal } from "@/lib/signals/schema";

/** One readable line per signal for script output. */
export function formatSignalLine(s: Signal): string {
  const segs = s.evidence.map((e) => e.segment).join(",");
  switch (s.type) {
    case "commitment":
      return `commitment  ${s.owner} → ${s.beneficiary ?? "-"} · ${s.strength}${s.condition ? ` (${s.condition})` : ""} · due ${s.due ?? "-"} · "${s.action}" [${segs}]`;
    case "decision":
      return `decision    ${s.decidedBy.join("+")} · ${s.status}${s.condition ? ` (${s.condition})` : ""} · ${s.summary} [${segs}]`;
    case "question":
      return `question    ${s.askedBy} → ${s.directedTo ?? "room"} · ${s.status} · ${s.summary} [${segs}]`;
    case "concern":
      return `concern     ${s.raisedBy} · ${s.topic} · ${s.status} · ${s.summary} [${segs}]`;
    case "coverage":
      return `coverage    ${s.rubricKey} · ${s.summary} [${segs}]`;
  }
}
