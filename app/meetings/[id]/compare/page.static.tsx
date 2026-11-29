import { CompareData } from "@/components/pages/ComparePage";
import { fixtureSource } from "@/lib/data/fixture-source";

/** Static demo: one compare page per meeting, exported at build time; any other path is a real 404. */
export const dynamicParams = false;

export async function generateStaticParams() {
  return (await fixtureSource.staticParams()).meetings;
}

export default function ComparePage({ params }: { params: Promise<{ id: string }> }) {
  return <CompareData params={params} source={fixtureSource} />;
}
