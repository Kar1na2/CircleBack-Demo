import { readFileSync } from "node:fs";
import path from "node:path";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { buildExtractionInput, type ExtractionInput } from "@/lib/server/extraction/input";

export const MEETING_IDS = ["mtg_interview_tidewater", "mtg_review_copperleaf", "mtg_sales_ledgerline"] as const;

export const readFixture = (...p: string[]): unknown =>
  JSON.parse(readFileSync(path.join("fixtures", ...p), "utf8"));

/** The extraction input exactly as the app builds it after the webhook stores the fixture payload. */
export function fixtureInput(meetingId: string): ExtractionInput {
  const payload = circlebackMeetingSchema.parse(readFixture("payloads", `${meetingId}.json`));
  const context = meetingContextSchema.parse(readFixture("context", `${meetingId}.json`));
  const built = buildMeetingRecords(payload, context);
  if (!built.ok) throw new Error(built.reason);
  return buildExtractionInput(built.records, context);
}

/** Index of the segment whose text contains `needle` (throws unless exactly one). */
export function segmentIdx(input: ExtractionInput, needle: string): number {
  const hits = input.segments.filter((s) => s.text.includes(needle));
  if (hits.length !== 1) throw new Error(`expected one segment containing "${needle}", got ${hits.length}`);
  return hits[0].idx;
}
