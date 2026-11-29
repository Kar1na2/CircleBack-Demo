import Link from "next/link";
import { STATIC_DEMO } from "@/lib/demo-mode";
import { ResetDemoButton } from "./ResetDemoButton";

/** Persistent top bar (root layout). The wordmark is plain text: no logo, nothing borrowed from Circleback. */
export function AppBar() {
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-6">
      <Link href="/" className="flex items-center gap-2 text-[14px] font-semibold tracking-tight text-slate-900">
        <span aria-hidden className="size-2.5 rounded-[3px] bg-accent-700" />
        Follow-through
      </Link>
      <span className="text-[12.5px] text-slate-400">after-meeting signals, one view per attendee</span>
      <div className="ml-auto flex items-center gap-4">
        {STATIC_DEMO && <ResetDemoButton />}
        <Link href="/" className="text-[12.5px] text-slate-500 hover:text-accent-800">
          All meetings
        </Link>
      </div>
    </div>
  );
}
