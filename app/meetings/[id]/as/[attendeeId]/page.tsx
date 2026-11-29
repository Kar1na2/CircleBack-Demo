import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SWRConfig } from "swr";
import { ErrorPanel } from "@/components/ErrorPanel";
import { PerspectiveScreen } from "@/components/PerspectiveScreen";
import { getProposalsForPage, getViewForPage } from "@/lib/server/api-data";
import { proposalsKey, viewKey } from "@/lib/ui/api";

/**
 * One attendee's perspective, rendered from a cached read of the same function as the API, so a
 * `<Link prefetch>` carries the whole page and the click shows it with no fallback. SWR revalidates from the API.
 */
export default function PerspectivePage({ params }: PageProps<"/meetings/[id]/as/[attendeeId]">) {
  return (
    <Suspense fallback={null}>
      <PerspectiveData params={params} />
    </Suspense>
  );
}

async function PerspectiveData({ params }: { params: PageProps<"/meetings/[id]/as/[attendeeId]">["params"] }) {
  const { id, attendeeId } = await params;
  const [result, proposals] = await Promise.all([getViewForPage(id, attendeeId), getProposalsForPage(id, attendeeId)]);
  if (!result.ok) {
    if (result.status === 404 || result.status === 400) notFound();
    return <ErrorPanel status={result.status} message={result.body.error} />;
  }
  const fallback: Record<string, unknown> = { [viewKey(id, attendeeId)]: result.data };
  if (proposals.ok) fallback[proposalsKey(id, attendeeId)] = proposals.data;
  return (
    <SWRConfig value={{ fallback }}>
      <PerspectiveScreen meetingId={id} attendeeId={attendeeId} />
    </SWRConfig>
  );
}
