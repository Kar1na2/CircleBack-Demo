import type { ReactNode } from "react";

/** A standing notice above a view's sections (the interviewer's evidence-only rule). */
export function Banner({ children }: { children: ReactNode }) {
  return (
    <div
      role="note"
      data-banner=""
      className="flex items-center gap-2 rounded-lg border border-accent-200 bg-accent-50 px-3.5 py-2 text-[13px] font-medium text-accent-900"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 fill-accent-700">
        <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM7.25 5a.75.75 0 1 1 1.5 0 .75.75 0 0 1-1.5 0Zm0 2.25h1.5v4.25h-1.5V7.25Z" />
      </svg>
      {children}
    </div>
  );
}
