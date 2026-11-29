import type { ReactNode } from "react";
import { cn } from "@/lib/ui/format";

/**
 * Status and metadata pills. Colors follow CLAUDE.md "Look": Answered / Agreed green, Still open / Deferred
 * amber, Tentative and Pending amber outline, Conditional blue outline. Neutral pills carry people and dates.
 */
export type PillTone = "green" | "amber" | "amber-outline" | "blue-outline" | "neutral" | "outline";

const TONES: Record<PillTone, string> = {
  green: "bg-green-50 text-green-800 ring-green-600/25",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/30",
  "amber-outline": "bg-white text-amber-700 ring-amber-500/80",
  "blue-outline": "bg-white text-blue-700 ring-blue-500/70",
  neutral: "bg-slate-100 text-slate-700 ring-slate-400/20",
  outline: "bg-white text-slate-600 ring-slate-300",
};

export function Pill({ tone = "neutral", children, title }: { tone?: PillTone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full px-2 text-[12px] font-medium leading-5 ring-1 ring-inset",
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}
