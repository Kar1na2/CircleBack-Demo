import type { LabelsHidden, WebhookDeliveryDto, WithheldItem } from "@/lib/perspectives/types";
import type { ReactNode } from "react";
import { groupWithheld, webhookSummary } from "@/lib/ui/director";

/**
 * Director-only strip on the compare page (toggled with `d`). It shows how much the external attendee's view
 * leaves out, as type + topic only and never the content: whole items withheld, then the labels dropped from items
 * they do see (both computed from the projections). Then how the webhook deliveries went.
 */
export function DirectorStrip({
  externalName,
  withheld,
  labelsHidden,
  deliveries,
}: {
  /** First name of the external attendee, or null when everyone in the meeting is internal. */
  externalName: string | null;
  withheld: readonly WithheldItem[];
  labelsHidden: LabelsHidden;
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
              <StripChip key={g.label}>
                {g.label}
                {g.count > 1 ? ` ×${g.count}` : ""}
              </StripChip>
            ))}
            <span className="ml-2 text-slate-400">·</span>
            <span className="ml-1" data-labels-hidden={labelsHidden.items}>
              labels hidden on{" "}
              <span className="font-semibold">
                {labelsHidden.items} {labelsHidden.items === 1 ? "item" : "items"}
              </span>
            </span>
            {labelsHidden.fields.map((f) => (
              <StripChip key={f}>{f}</StripChip>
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

function StripChip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full bg-slate-700 px-2 text-[12px] leading-5 text-slate-200 ring-1 ring-inset ring-slate-600">
      {children}
    </span>
  );
}
