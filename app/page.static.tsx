import { HomePage, MeetingsData } from "@/components/pages/HomePage";
import { fixtureSource } from "@/lib/data/fixture-source";

/** Static demo: the meeting list, precomputed from the committed fixtures at build time. */
export default function Home() {
  return (
    <HomePage>
      <MeetingsData source={fixtureSource} />
    </HomePage>
  );
}
