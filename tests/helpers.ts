import { readFileSync } from "node:fs";
import path from "node:path";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { buildExtractionInput, type ExtractionInput } from "@/lib/server/extraction/input";
import { extractionRecordSchema } from "@/lib/server/extraction/record";
import { toMeetingData } from "@/lib/perspectives/meeting";
import type { CompareView, MeetingData, PerspectiveView } from "@/lib/perspectives/types";
import { buildCompare, buildView } from "@/lib/perspectives/view";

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

// ── Perspectives (Prompt 3) ─────────────────────────────────────────────────────────────────────

/** Every attendee with a perspective, in meeting order then payload order: [meetingId, attendeeId]. */
export const VIEWERS = [
  ["mtg_sales_ledgerline", "maya-chen"],
  ["mtg_sales_ledgerline", "tom-alvarez"],
  ["mtg_review_copperleaf", "priya-nair"],
  ["mtg_review_copperleaf", "dana-ruiz"],
  ["mtg_review_copperleaf", "marcus-webb"],
  ["mtg_interview_tidewater", "sam-okafor"],
  ["mtg_interview_tidewater", "riley-tanaka"],
] as const;

/**
 * The projection input exactly as the server builds it, from the fixture payload, the context file and the
 * committed extraction in fixtures/extractions (no DB, no network).
 */
export function fixtureMeetingData(meetingId: string): MeetingData {
  const payload = circlebackMeetingSchema.parse(readFixture("payloads", `${meetingId}.json`));
  const context = meetingContextSchema.parse(readFixture("context", `${meetingId}.json`));
  const built = buildMeetingRecords(payload, context);
  if (!built.ok) throw new Error(built.reason);
  const record = extractionRecordSchema.parse(readFixture("extractions", `${meetingId}.json`));
  return toMeetingData(built.records, context, record.signals);
}

/** What GET /api/meetings/:id/views/:attendeeId returns for this viewer. */
export function fixtureView(meetingId: string, attendeeId: string): PerspectiveView {
  return buildView(fixtureMeetingData(meetingId), attendeeId);
}

/** What GET /api/meetings/:id/compare returns (with no webhook deliveries). */
export function fixtureCompare(meetingId: string): CompareView {
  return buildCompare(fixtureMeetingData(meetingId), []);
}
