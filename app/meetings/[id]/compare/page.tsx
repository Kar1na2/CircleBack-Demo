import { Suspense } from "react";
import { CompareData } from "@/components/pages/ComparePage";
import { prismaSource } from "@/lib/data/prisma-source";

/**
 * The recording view (full app, director-only data): two perspectives side by side, one transcript drawer.
 * Rendered from a cached read so `<Link prefetch>` carries it whole; SWR revalidates from the API.
 */
export default function ComparePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={null}>
      <CompareData params={params} source={prismaSource} />
    </Suspense>
  );
}
