"use client";

import { useEffect, useRef, useState } from "react";
import type { TranscriptLine } from "@/lib/perspectives/types";
import { cn, firstNameOf, mmss } from "@/lib/ui/format";
import { quoteSpan } from "@/lib/ui/highlight";
import { useEvidenceFocus, type EvidenceFocusState } from "./EvidenceFocus";

/** How long the bright highlight stays before it settles into the subtle persistent marker. */
const FLASH_MS = 2000;

/**
 * The meeting transcript, one row per segment (`id="seg-<idx>"`). When a chip is clicked, the panel scrolls
 * its own container (never the page) to center that segment and highlights the exact quoted substring: a
 * bright flash for ~2s, then a subtle underline that stays until another chip is clicked.
 */
export function TranscriptPanel({
  lines,
  speakerNames,
  showHeader = true,
  className,
}: {
  lines: readonly TranscriptLine[];
  /** attendee id → display name. A speaker that didn't resolve to an attendee shows its raw label. */
  speakerNames: ReadonlyMap<string, string | null>;
  showHeader?: boolean;
  className?: string;
}) {
  const { focus } = useEvidenceFocus();
  const scrollRef = useRef<HTMLOListElement>(null);
  const [settledNonce, setSettledNonce] = useState<number | null>(null);

  useEffect(() => {
    if (!focus) return;
    const container = scrollRef.current;
    const row = container?.querySelector<HTMLElement>(`#seg-${focus.segment}`);
    if (container && row) {
      const top = row.offsetTop - (container.clientHeight - row.offsetHeight) / 2;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      container.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
    }
    const timer = window.setTimeout(() => setSettledNonce(focus.nonce), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [focus]);

  const phase = (f: EvidenceFocusState) => (settledNonce === f.nonce ? "marked" : "flash");

  return (
    <section aria-label="Transcript" className={cn("flex min-h-0 flex-col", className)}>
      {showHeader && (
        <header className="flex h-10 shrink-0 items-center justify-between border-b border-slate-200 px-4">
          <h2 className="text-[13px] font-semibold text-slate-800">Transcript</h2>
          <span className="text-[12px] text-slate-500">{lines.length} lines</span>
        </header>
      )}
      <ol ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto px-2 py-2" data-transcript="">
        {lines.map((line) => {
          const focused = focus?.segment === line.idx ? focus : null;
          const name = (line.speakerId ? speakerNames.get(line.speakerId) : null) ?? line.speaker;
          return (
            <li
              key={line.idx}
              id={`seg-${line.idx}`}
              data-segment={line.idx}
              className={cn(
                "grid grid-cols-[42px_1fr] gap-x-2 rounded-md border-l-2 px-2 py-[5px] transition-colors duration-700",
                focused
                  ? phase(focused) === "flash"
                    ? "border-accent-600 bg-accent-50"
                    : "border-accent-500 bg-transparent"
                  : "border-transparent",
              )}
            >
              <span className="pt-px font-mono text-[11.5px] tabular-nums text-slate-400">{mmss(line.timestamp)}</span>
              <p className="min-w-0 text-[13.5px] leading-[1.45] text-slate-700">
                <span className="mr-1.5 font-semibold text-slate-900">{firstNameOf(name, line.speaker)}</span>
                {focused ? <HighlightedText text={line.text} focus={focused} phase={phase(focused)} /> : line.text}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function HighlightedText({
  text,
  focus,
  phase,
}: {
  text: string;
  focus: EvidenceFocusState;
  phase: "flash" | "marked";
}) {
  const span = quoteSpan(text, focus.quote);
  if (!span) return <>{text}</>;
  return (
    <>
      {text.slice(0, span.start)}
      <mark
        data-quote-highlight={phase}
        className={cn(
          "rounded-[3px] text-slate-900 transition-[background-color,box-shadow,text-decoration-color] duration-700",
          phase === "flash"
            ? "bg-accent-200 shadow-[0_0_0_2px_var(--color-accent-200)]"
            : "bg-transparent underline decoration-accent-500 decoration-2 underline-offset-[3px]",
        )}
      >
        {text.slice(span.start, span.end)}
      </mark>
      {text.slice(span.end)}
    </>
  );
}
