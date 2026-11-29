import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { SWRConfig } from "swr";
import { ErrorPanel } from "@/components/ErrorPanel";
import { PerspectiveScreen } from "@/components/PerspectiveScreen";
import { getView } from "@/lib/server/api-data";
import { viewKey } from "@/lib/ui/api";

/** One attendee's perspective. The server renders it from the same function as the API; SWR revalidates. */
export default function PerspectivePage({ params }: PageProps<"/meetings/[id]/as/[attendeeId]">) {
  return (
    <Suspense fallback={null}>
      <PerspectiveData params={params} />
    </Suspense>
  );
}

async function PerspectiveData({ params }: { params: PageProps<"/meetings/[id]/as/[attendeeId]">["params"] }) {
  await connection();
  const { id, attendeeId } = await params;
  const result = await getView(id, attendeeId);
  if (!result.ok) {
    if (result.status === 404 || result.status === 400) notFound();
    return <ErrorPanel status={result.status} message={result.body.error} />;
  }
  return (
    <SWRConfig value={{ fallback: { [viewKey(id, attendeeId)]: result.data } }}>
      <PerspectiveScreen meetingId={id} attendeeId={attendeeId} />
    </SWRConfig>
  );
}
