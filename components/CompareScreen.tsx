"use client";

import { useCallback, useEffect, useState } from "react";
import useSWR from "swr";
import { isExternalView, type PerspectiveView } from "@/lib/perspectives/types";
import { compareKey, fetchCompare, swrOptions } from "@/lib/ui/api";
import { cn, firstNameOf, formatMeetingDate } from "@/lib/ui/format";
import { Banner } from "./Banner";
import { DirectorStrip } from "./DirectorStrip";
import { EvidenceFocusProvider } from "./EvidenceFocus";
import { peopleFor } from "./people";
import { ProposedActionsLink, ProposedActionsPanel } from "./ProposedActionsPanel";
import { ToastProvider } from "./Toast";
import { RefreshNotice } from "./RefreshNotice";
import { EmptySections, SectionList } from "./SectionList";
import { TranscriptPanel } from "./TranscriptPanel";
import { ViewerHeader } from "./ViewerHeader";

/**
 * `/meetings/[id]/compare`, the recording view: two perspectives side by side over one shared transcript
 * drawer (collapsed by default; a chip opens it; at most 220px tall). The director strip (key `d`, off by default)
 * reads the director-only compare payload.
 */
export function CompareScreen({ meetingId }: { meetingId: string }) {
  const { data, error } = useSWR(compareKey(meetingId), fetchCompare, swrOptions);
  const [director, setDirector] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "d" || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      setDirector((on) => !on);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!data) return null;
  const { left, right } = data;
  const external = [left, right].find(isExternalView);
  const lines = left.transcript;
  const speakerNames = peopleFor(left).fullNames;

  return (
    <ToastProvider>
      <EvidenceFocusProvider onFocus={openDrawer}>
        <div className="flex h-full flex-col">
          <RefreshNotice error={error} />
          <header className="flex shrink-0 items-baseline gap-3 border-b border-slate-200 bg-white px-6 py-2.5">
            <h1 className="text-[15px] font-semibold text-slate-900">{left.meeting.name}</h1>
            <p className="text-[12.5px] text-slate-500">{formatMeetingDate(left.meeting.createdAt)}</p>
            <p className="ml-auto text-[12.5px] text-slate-500">Same meeting, same extraction, two views</p>
          </header>

          {director && (
            <DirectorStrip
              externalName={external ? firstNameOf(external.viewer.name, external.viewer.id) : null}
              withheld={data.withheldFromExternal}
              labelsHidden={data.labelsHiddenFromExternal}
              deliveries={data.deliveries}
            />
          )}

          <div className="flex min-h-0 flex-1 divide-x divide-slate-200">
            <Pane view={left} side="left" meetingId={meetingId} />
            <Pane view={right} side="right" meetingId={meetingId} />
          </div>

          <div
            className="flex max-h-[220px] shrink-0 flex-col border-t border-slate-300 bg-white"
            data-transcript-drawer={drawerOpen ? "open" : "closed"}
          >
            <button
              type="button"
              onClick={() => setDrawerOpen((o) => !o)}
              aria-expanded={drawerOpen}
              className="flex h-9 w-full shrink-0 cursor-pointer items-center gap-2 px-6 text-left text-[13px] hover:bg-slate-50"
            >
              <span className="font-semibold text-slate-800">Transcript</span>
              <span className="text-slate-500">
                {lines.length} lines · one transcript, shared by both views
              </span>
              <span className="ml-auto text-slate-500">{drawerOpen ? "Hide ▾" : "Show ▴"}</span>
            </button>
            <div className={cn("flex min-h-0 flex-1 flex-col border-t border-slate-100 px-4", !drawerOpen && "hidden")}>
              <TranscriptPanel lines={lines} speakerNames={speakerNames} showHeader={false} className="min-h-0 flex-1" />
            </div>
          </div>
        </div>
      </EvidenceFocusProvider>
    </ToastProvider>
  );
}

function Pane({ view, side, meetingId }: { view: PerspectiveView; side: "left" | "right"; meetingId: string }) {
  const people = peopleFor(view);
  const banner = isExternalView(view) ? undefined : view.banner;
  return (
    <div className="flex min-w-0 flex-1 flex-col" data-pane={side}>
      <ViewerHeader
        view={view}
        variant="pane"
        actions={isExternalView(view) ? undefined : <ProposedActionsLink meetingId={meetingId} viewerId={view.viewer.id} />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div className="space-y-3">
          {banner && <Banner>{banner}</Banner>}
          <SectionList view={view} people={people} />
          {!isExternalView(view) && <ProposedActionsPanel meetingId={meetingId} viewerId={view.viewer.id} people={people} />}
          <EmptySections view={view} />
        </div>
      </div>
    </div>
  );
}
