import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { meetingContextSchema, type MeetingContext } from "@/lib/meetings/context";

const CONTEXT_DIR = path.join(process.cwd(), "fixtures", "context");
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export type ContextResult = { ok: true; context: MeetingContext } | { ok: false; reason: string };

/**
 * Loads `fixtures/context/<meetingId>.json`. Stands in for the CRM/ATS + workspace settings
 * that would supply roles and the internal domain in production.
 */
export async function loadMeetingContext(meetingId: string): Promise<ContextResult> {
  if (!SAFE_ID.test(meetingId)) return { ok: false, reason: "meeting id is not a safe file name" };

  let text: string;
  try {
    text = await readFile(path.join(CONTEXT_DIR, `${meetingId}.json`), "utf8");
  } catch {
    return { ok: false, reason: `no meeting context at fixtures/context/${meetingId}.json` };
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: `fixtures/context/${meetingId}.json is not valid JSON` };
  }

  const parsed = meetingContextSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, reason: `invalid meeting context: ${parsed.error.issues[0]?.message ?? "unknown"}` };
  }
  return { ok: true, context: parsed.data };
}
