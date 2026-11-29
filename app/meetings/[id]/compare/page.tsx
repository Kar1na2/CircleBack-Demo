import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SWRConfig } from "swr";
import { CompareScreen } from "@/components/CompareScreen";
import { ErrorPanel } from "@/components/ErrorPanel";
import { getCompareForPage } from "@/lib/server/api-data";
import { compareKey } from "@/lib/ui/api";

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
  return (
    <SWRConfig value={{ fallback: { [compareKey(id)]: result.data } }}>
      <CompareScreen meetingId={id} />
    </SWRConfig>
  );
}
