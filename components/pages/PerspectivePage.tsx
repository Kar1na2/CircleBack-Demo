import { notFound } from "next/navigation";
import { SWRConfig } from "swr";
import { ErrorPanel } from "@/components/ErrorPanel";
import { PerspectiveScreen } from "@/components/PerspectiveScreen";
import type { DataSource } from "@/lib/data/source";
import { isExternalView } from "@/lib/perspectives/types";
import { proposalsKey, viewKey } from "@/lib/ui/api";
import { swrConfigFor } from "./swr";

/** One attendee's perspective plus their proposed actions, from the given source. */
export async function PerspectiveData({
  params,
  source,
}: {
  params: Promise<{ id: string; attendeeId: string }>;
  source: DataSource;
}) {
  const { id, attendeeId } = await params;
  const result = await source.getView(id, attendeeId);
  if (!result.ok) {
    if (result.status === 404 || result.status === 400) notFound();
    return <ErrorPanel status={result.status} message={result.body.error} />;
  }
  const fallback: Record<string, unknown> = { [viewKey(id, attendeeId)]: result.data };
  // Only internal viewers have proposed actions: an external page never even receives the (empty) list.
  if (!isExternalView(result.data)) {
    const proposals = await source.getProposals(id, attendeeId);
    if (proposals.ok) fallback[proposalsKey(id, attendeeId)] = proposals.data;
  }
  return (
    <SWRConfig value={swrConfigFor(source, fallback)}>
      <PerspectiveScreen meetingId={id} attendeeId={attendeeId} />
    </SWRConfig>
  );
}
