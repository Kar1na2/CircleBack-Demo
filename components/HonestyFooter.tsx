import { STATIC_DEMO } from "@/lib/demo-mode";

/** CLAUDE.md "Honesty footer", on every page (rendered by the root layout). */
export const HONESTY_TEXT =
  "Unofficial prototype · not affiliated with Circleback · meetings are scripted · payloads follow Circleback's documented webhook schema · extraction runs on a live LLM (cached) · CRM and tracker are mocks";

export const STATIC_HONESTY_TEXT =
  "Static build · data precomputed from committed fixtures · approvals are stored in your browser";

export function HonestyFooter() {
  return (
    <footer
      data-honesty-footer=""
      className="shrink-0 border-t border-slate-200 bg-white px-6 py-2 text-center text-[11.5px] text-slate-500"
    >
      {HONESTY_TEXT}
      {STATIC_DEMO && <div data-static-footer="">{STATIC_HONESTY_TEXT}</div>}
    </footer>
  );
}
