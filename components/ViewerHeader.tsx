import type { ReactNode } from "react";
import type { PerspectiveView } from "@/lib/perspectives/types";
import { firstNameOf, formatMeetingDate, roleLabel, sideLabel } from "@/lib/ui/format";

/** "Viewing as Tom Alvarez · Customer · External", with the meeting above it (page) or "What Tom sees" (pane). */
export function ViewerHeader({
  view,
  variant,
  actions,
}: {
  view: PerspectiveView;
  variant: "page" | "pane";
  /** Right-hand slot (the "Proposed actions (N)" link on internal views). */
  actions?: ReactNode;
}) {
  const name = view.viewer.name ?? view.viewer.id;
  const viewingAs = (
    <>
      Viewing as <span className="font-semibold text-slate-900">{name}</span> · {roleLabel(view.viewer.role)} ·{" "}
      {sideLabel(view.viewer.side)}
    </>
  );
  if (variant === "pane") {
    return (
      <header
        className="flex shrink-0 items-baseline gap-3 border-b border-slate-200 bg-white px-4 py-2"
        data-viewer={view.viewer.id}
      >
        <h2 className="text-[15px] font-semibold leading-tight text-slate-900">
          What {firstNameOf(view.viewer.name, view.viewer.id)} sees
        </h2>
        <p className="truncate text-[12.5px] text-slate-600">{viewingAs}</p>
        {actions && <div className="ml-auto self-center">{actions}</div>}
      </header>
    );
  }
  return (
    <header
      className="flex shrink-0 items-center gap-4 border-b border-slate-200 bg-white px-6 py-3"
      data-viewer={view.viewer.id}
    >
      <div className="min-w-0">
        <p className="text-[12.5px] text-slate-500">
          {view.meeting.name} · {formatMeetingDate(view.meeting.createdAt)}
        </p>
        <h1 className="mt-0.5 text-[17px] leading-tight text-slate-700">{viewingAs}</h1>
      </div>
      {actions && <div className="ml-auto">{actions}</div>}
    </header>
  );
}
