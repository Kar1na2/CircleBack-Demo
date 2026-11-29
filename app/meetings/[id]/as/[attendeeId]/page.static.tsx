import { PerspectiveData } from "@/components/pages/PerspectivePage";
import { fixtureSource } from "@/lib/data/fixture-source";

/** Static demo: every attendee's perspective is exported at build time; any other path is a real 404. */
export const dynamicParams = false;

export async function generateStaticParams() {
  return (await fixtureSource.staticParams()).views;
}

export default function PerspectivePage({ params }: { params: Promise<{ id: string; attendeeId: string }> }) {
  return <PerspectiveData params={params} source={fixtureSource} />;
}
