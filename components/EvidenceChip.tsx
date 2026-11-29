"use client";

import type { EvidenceRef } from "@/lib/perspectives/types";
import { cn, mmss } from "@/lib/ui/format";
import { useEvidenceFocus } from "./EvidenceFocus";

/** An `mm:ss` chip. Clicking it scrolls the transcript to the segment and highlights the exact quote. */
export function EvidenceChip({ evidence }: { evidence: EvidenceRef }) {
  const { focus, focusEvidence } = useEvidenceFocus();
  const active = focus?.segment === evidence.segment && focus.quote === evidence.quote;
  const time = mmss(evidence.timestamp);
  return (
    <button
      type="button"
      data-evidence-chip=""
      data-segment={evidence.segment}
      aria-pressed={active}
      aria-label={`Show the quote at ${time} in the transcript`}
      title={`“${evidence.quote}”`}
      onClick={() => focusEvidence(evidence)}
      className={cn(
        "inline-flex h-[22px] shrink-0 cursor-pointer items-center rounded-md border px-1.5 font-mono text-[12px] tabular-nums transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600",
        active
          ? "border-accent-700 bg-accent-700 text-white"
          : "border-slate-300 bg-white text-slate-600 hover:border-accent-600 hover:text-accent-800",
      )}
    >
      {time}
    </button>
  );
}

export function EvidenceChips({ evidence }: { evidence: readonly EvidenceRef[] }) {
  return (
    <span className="flex shrink-0 flex-wrap items-start justify-end gap-1">
      {evidence.map((e) => (
        <EvidenceChip key={`${e.segment}:${e.quote}`} evidence={e} />
      ))}
    </span>
  );
}
