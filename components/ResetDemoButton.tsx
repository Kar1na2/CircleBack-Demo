"use client";

import { useState } from "react";
import { resetStaticApprovals } from "@/lib/ui/static-approvals";

/** Static demo only: forget this browser's approvals and edited email text. */
export function ResetDemoButton() {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      data-reset-demo=""
      onClick={() => {
        resetStaticApprovals();
        setDone(true);
        window.setTimeout(() => setDone(false), 1800);
      }}
      className="cursor-pointer rounded-md border border-slate-300 px-2 py-0.5 text-[12.5px] text-slate-600 hover:border-accent-600 hover:text-accent-800"
    >
      {done ? "Demo reset ✓" : "Reset demo"}
    </button>
  );
}
