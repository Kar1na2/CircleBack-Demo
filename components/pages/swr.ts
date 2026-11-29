import type { DataSource } from "@/lib/data/source";

/**
 * SWR config for a page's server-rendered data. The full app revalidates from the API once on mount. The static
 * demo has no API: SWR only ever serves the precomputed data.
 */
export function swrConfigFor(source: DataSource, fallback: Record<string, unknown>) {
  return source.mode === "static"
    ? { fallback, revalidateOnMount: false, revalidateIfStale: false, revalidateOnFocus: false, revalidateOnReconnect: false }
    : { fallback };
}
