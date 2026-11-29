import { notFound } from "next/navigation";
import { SWRConfig } from "swr";
import { CompareScreen } from "@/components/CompareScreen";
import { ErrorPanel } from "@/components/ErrorPanel";
import type { DataSource } from "@/lib/data/source";
import { compareKey, proposalsKey } from "@/lib/ui/api";
import { swrConfigFor } from "./swr";

/** The recording view (director-only data), plus the proposed actions of each internal pane. */
export async function CompareData({ params, source }: { params: Promise<{ id: string }>; source: DataSource }) {
  const { id } = await params;
  const result = await source.getCompare(id);
  if (!result.ok) {
    if (result.status === 404 || result.status === 400) notFound();
    return <ErrorPanel status={result.status} message={result.body.error} />;
  }
  // Proposed actions for each internal pane, so the panel renders with the page (no pop-in on navigation).
  const fallback: Record<string, unknown> = { [compareKey(id)]: result.data };
  const internalIds = [result.data.left, result.data.right].filter((v) => v.viewer.side === "internal").map((v) => v.viewer.id);
  const lists = await Promise.all(internalIds.map((a) => source.getProposals(id, a)));
  internalIds.forEach((a, i) => {
    const list = lists[i];
    if (list.ok) fallback[proposalsKey(id, a)] = list.data;
  });
  return (
    <SWRConfig value={swrConfigFor(source, fallback)}>
      <CompareScreen meetingId={id} />
    </SWRConfig>
  );
}
