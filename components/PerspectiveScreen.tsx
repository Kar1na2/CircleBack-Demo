"use client";

import useSWR from "swr";
import { isExternalView } from "@/lib/perspectives/types";
import { fetchView, swrOptions, viewKey } from "@/lib/ui/api";
import { Banner } from "./Banner";
import { EvidenceFocusProvider } from "./EvidenceFocus";
import { peopleFor } from "./people";
import { ProposedActionsLink, ProposedActionsPanel } from "./ProposedActionsPanel";
import { ToastProvider } from "./Toast";
import { RefreshNotice } from "./RefreshNotice";
import { EmptySections, SectionList } from "./SectionList";
import { TranscriptPanel } from "./TranscriptPanel";
import { ViewerHeader } from "./ViewerHeader";

/** `/meetings/[id]/as/[attendeeId]`: one perspective, sections left (~60%), transcript right (~40%). */
export function PerspectiveScreen({ meetingId, attendeeId }: { meetingId: string; attendeeId: string }) {
  const { data: view, error } = useSWR(viewKey(meetingId, attendeeId), fetchView, swrOptions);
  if (!view) return null;
  const people = peopleFor(view);
  const banner = isExternalView(view) ? undefined : view.banner;
  return (
    <ToastProvider>
      <EvidenceFocusProvider>
        <div className="flex h-full flex-col">
          <RefreshNotice error={error} />
          <ViewerHeader
            view={view}
            variant="page"
            actions={isExternalView(view) ? undefined : <ProposedActionsLink meetingId={meetingId} viewerId={view.viewer.id} />}
          />
          <div className="flex min-h-0 flex-1">
            <div className="w-3/5 min-w-0 overflow-y-auto px-6 py-4" data-pane="sections">
              <div className="space-y-3">
                {banner && <Banner>{banner}</Banner>}
                <SectionList view={view} people={people} />
                {!isExternalView(view) && <ProposedActionsPanel meetingId={meetingId} viewerId={view.viewer.id} people={people} />}
                <EmptySections view={view} />
              </div>
            </div>
            <TranscriptPanel
              lines={view.transcript}
              speakerNames={people.fullNames}
              className="w-2/5 min-w-0 border-l border-slate-200 bg-white"
            />
          </div>
        </div>
      </EvidenceFocusProvider>
    </ToastProvider>
  );
}
