import { connection } from "next/server";
import { z } from "zod";
import { buildView } from "@/lib/perspectives/view";
import {
  attendeeIdParamSchema,
  loadMeetingData,
  meetingIdParamSchema,
  perspectiveErrorResponse,
} from "@/lib/server/views";

const paramsSchema = z.object({ id: meetingIdParamSchema, attendeeId: attendeeIdParamSchema });

/**
 * GET /api/meetings/:id/views/:attendeeId → { meeting, viewer, banner?, sections, transcript }
 * Computed on the server. The response holds only what this viewer may see: an external viewer's items are
 * external DTOs, parsed with the strict external schema before they are sent.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/meetings/[id]/views/[attendeeId]">): Promise<Response> {
  await connection();
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) return Response.json({ error: "invalid meeting or attendee id" }, { status: 400 });
  try {
    const meeting = await loadMeetingData(params.data.id);
    if (!meeting) return Response.json({ error: `no meeting ${params.data.id}` }, { status: 404 });
    return Response.json(buildView(meeting, params.data.attendeeId));
  } catch (err) {
    return perspectiveErrorResponse("views", err);
  }
}
