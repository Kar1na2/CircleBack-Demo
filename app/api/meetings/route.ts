import { connection } from "next/server";
import { getMeetingList, toResponse } from "@/lib/server/api-data";

/** GET /api/meetings → { meetings: [{ id, name, kind, createdAt, durationSec, attendees: [{ id, name, role, side }] }] } */
export async function GET(): Promise<Response> {
  await connection(); // per request, never prerendered
  return toResponse(await getMeetingList());
}
