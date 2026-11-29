import type { WebhookDeliveryDto, WithheldItem } from "@/lib/perspectives/types";
import { groupWithheld, webhookSummary } from "@/lib/ui/director";

/**
 * Director-only strip on the compare page (toggled with `d`). It shows how much the external attendee's view
 * leaves out, as type + topic only and never the content, and how the webhook deliveries went.
 */
export function DirectorStrip({
  externalName,
  withheld,
  deliveries,
}: {
  /** First name of the external attendee, or null when everyone in the meeting is internal. */
  externalName: string | null;
  withheld: readonly WithheldItem[];
  deliveries: readonly WebhookDeliveryDto[];
}) {
  const groups = groupWithheld(withheld);
  return (
    <section
      aria-label="Director strip"
      data-director-strip=""
      className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1.5 border-b border-slate-700 bg-slate-800 px-4 py-2 text-[13px] text-slate-100"
    >
      <span className="rounded bg-slate-700 px-1.5 text-[11px] font-semibold uppercase leading-5 tracking-wide text-slate-300">
        Director only
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {externalName ? (
          <>
            <span>
              Withheld from {externalName}:{" "}
              <span className="font-semibold">
                {withheld.length} {withheld.length === 1 ? "item" : "items"}
              </span>
            </span>
            {groups.map((g) => (
              <span
                key={g.label}
                className="rounded-full bg-slate-700 px-2 text-[12px] leading-5 text-slate-200 ring-1 ring-inset ring-slate-600"
              >
                {g.label}
                {g.count > 1 ? ` ×${g.count}` : ""}
              </span>
            ))}
          </>
        ) : (
          <span>Withheld: none · every attendee is internal</span>
        )}
      </div>
      <div className="text-slate-300">
        <span className="text-slate-100">Webhook:</span> {webhookSummary(deliveries)}
      </div>
      <span className="ml-auto text-[11.5px] text-slate-400">
        press <kbd className="rounded border border-slate-600 px-1 font-mono">d</kbd> to hide
      </span>
    </section>
  );
}
