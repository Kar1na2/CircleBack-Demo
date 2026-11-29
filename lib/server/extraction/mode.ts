import "server-only";

export type ExtractionMode = "cached" | "live";

/** EXTRACTION_MODE from .env.local: `cached` (default) or `live`. Drafts follow the same mode. */
export function extractionMode(): ExtractionMode {
  return process.env.EXTRACTION_MODE?.trim() === "live" ? "live" : "cached";
}
