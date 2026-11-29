import { connection } from "next/server";
import { getCompare, toResponse } from "@/lib/server/api-data";

/**
 * DIRECTOR-ONLY. GET /api/meetings/:id/compare → { audience: "director-only", left, right,
 * withheldFromExternal: [{ type, topic? }], labelsHiddenFromExternal: { items, fields }, deliveries }
 * Feeds the recording view: two perspectives side by side, a count of what the external attendee doesn't see
 * (type + topic only, never content), and the webhook delivery log. No viewer's page fetches this endpoint.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/meetings/[id]/compare">): Promise<Response> {
  await connection();
  const { id } = await ctx.params;
  return toResponse(await getCompare(id), { "X-Audience": "director-only" });
}
