import { Suspense } from "react";
import { PerspectiveData } from "@/components/pages/PerspectivePage";
import { prismaSource } from "@/lib/data/prisma-source";

/**
 * One attendee's perspective (full app), rendered from a cached read of the same function as the API, so a
 * `<Link prefetch>` carries the whole page and the click shows it with no fallback. SWR revalidates from the API.
 */
export default function PerspectivePage({ params }: { params: Promise<{ id: string; attendeeId: string }> }) {
  return (
    <Suspense fallback={null}>
      <PerspectiveData params={params} source={prismaSource} />
    </Suspense>
  );
}
