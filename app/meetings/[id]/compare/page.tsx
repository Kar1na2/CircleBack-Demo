import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SWRConfig } from "swr";
import { CompareScreen } from "@/components/CompareScreen";
import { ErrorPanel } from "@/components/ErrorPanel";
import { getCompareForPage, getProposalsForPage } from "@/lib/server/api-data";
import { compareKey, proposalsKey } from "@/lib/ui/api";

/**
 * The recording view (director-only data): two perspectives side by side, one transcript drawer. Rendered from a
 * cached read so `<Link prefetch>` carries it whole; SWR revalidates from the API.
 */
export default function ComparePage({ params }: PageProps<"/meetings/[id]/compare">) {
  return (
    <Suspense fallback={null}>
      <CompareData params={params} />
    </Suspense>
  );
}

async function CompareData({ params }: { params: PageProps<"/meetings/[id]/compare">["params"] }) {
  const { id } = await params;
  const result = await getCompareForPage(id);
  if (!result.ok) {
    if (result.status === 404 || result.status === 400) notFound();
    return <ErrorPanel status={result.status} message={result.body.error} />;
  }
  // Proposed actions for each internal pane, so the panel renders with the page (no pop-in on navigation).
  const fallback: Record<string, unknown> = { [compareKey(id)]: result.data };
  const internalIds = [result.data.left, result.data.right].filter((v) => v.viewer.side === "internal").map((v) => v.viewer.id);
  const lists = await Promise.all(internalIds.map((a) => getProposalsForPage(id, a)));
  internalIds.forEach((a, i) => {
    const list = lists[i];
    if (list.ok) fallback[proposalsKey(id, a)] = list.data;
  });
  return (
    <SWRConfig value={{ fallback }}>
      <CompareScreen meetingId={id} />
    </SWRConfig>
  );
}
