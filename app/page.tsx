import { Suspense } from "react";
import { connection } from "next/server";
import { HomePage, MeetingsData } from "@/components/pages/HomePage";
import { prismaSource } from "@/lib/data/prisma-source";

/** Full app: the meeting list is read from Postgres per request. (The static build uses page.static.tsx.) */
export default function Home() {
  return (
    <HomePage>
      <Suspense fallback={null}>
        <AppMeetings />
      </Suspense>
    </HomePage>
  );
}

async function AppMeetings() {
  await connection(); // DB read happens per request, never at build time
  return <MeetingsData source={prismaSource} />;
}
