import { Suspense } from "react";
import { connection } from "next/server";
import { SWRConfig } from "swr";
import { ErrorPanel } from "@/components/ErrorPanel";
import { MeetingCards } from "@/components/MeetingCards";
import { getMeetingList } from "@/lib/server/api-data";
import { meetingsKey } from "@/lib/ui/api";

export default function Home() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-6 py-6">
        <h1 className="text-[17px] font-semibold text-slate-900">Meetings</h1>
        <p className="mt-1 max-w-3xl text-slate-600">
          Each meeting arrived as a signed webhook and was extracted once. Every attendee gets their own view of that
          one extraction, and every item links to the transcript line behind it.
        </p>
        <div className="mt-5">
          {/* No skeleton: the fallback is empty and the server-rendered data streams in with the page. */}
          <Suspense fallback={null}>
            <MeetingData />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

async function MeetingData() {
  await connection(); // DB read happens per request, never at build time
  const result = await getMeetingList();
  if (!result.ok) return <ErrorPanel status={result.status} message={result.body.error} />;
  return (
    <SWRConfig value={{ fallback: { [meetingsKey]: result.data } }}>
      <MeetingCards />
    </SWRConfig>
  );
}
