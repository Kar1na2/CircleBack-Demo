import { connection } from "next/server";
import { getView, toResponse } from "@/lib/server/api-data";

/**
 * GET /api/meetings/:id/views/:attendeeId → { meeting, viewer, banner?, sections, transcript }
 * Computed on the server. The response holds only what this viewer may see: an external viewer's items are
 * external DTOs, parsed with the strict external schema before they are sent.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; attendeeId: string }> }): Promise<Response> {
  await connection();
  const { id, attendeeId } = await ctx.params;
  return toResponse(await getView(id, attendeeId));
}
