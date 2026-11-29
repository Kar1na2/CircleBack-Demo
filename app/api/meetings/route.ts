import { connection } from "next/server";
import { listMeetings, perspectiveErrorResponse } from "@/lib/server/views";

/** GET /api/meetings → { meetings: [{ id, name, kind, createdAt, durationSec, attendees: [{ id, name, role, side }] }] } */
export async function GET(): Promise<Response> {
  await connection(); // per request, never prerendered
  try {
    return Response.json({ meetings: await listMeetings() });
  } catch (err) {
    return perspectiveErrorResponse("meetings", err);
  }
}
