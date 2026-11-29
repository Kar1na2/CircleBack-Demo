import { connection } from "next/server";
import { z } from "zod";
import { buildCompare } from "@/lib/perspectives/view";
import { listDeliveries, loadMeetingData, meetingIdParamSchema, perspectiveErrorResponse } from "@/lib/server/views";

const paramsSchema = z.object({ id: meetingIdParamSchema });

/**
 * DIRECTOR-ONLY. GET /api/meetings/:id/compare → { audience: "director-only", left, right,
 * withheldFromExternal: [{ type, topic? }], deliveries }
 * Feeds the recording view: two perspectives side by side, a count of what the external attendee doesn't see
 * (type + topic only, never content), and the webhook delivery log. No viewer's page fetches this endpoint.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/meetings/[id]/compare">): Promise<Response> {
  await connection();
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) return Response.json({ error: "invalid meeting id" }, { status: 400 });
  try {
    const meeting = await loadMeetingData(params.data.id);
    if (!meeting) return Response.json({ error: `no meeting ${params.data.id}` }, { status: 404 });
    const compare = buildCompare(meeting, await listDeliveries(params.data.id));
    return Response.json(compare, { headers: { "X-Audience": "director-only" } });
  } catch (err) {
    return perspectiveErrorResponse("compare", err);
  }
}
