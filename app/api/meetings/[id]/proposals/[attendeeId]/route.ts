import { connection } from "next/server";
import { getProposals, toResponse } from "@/lib/server/api-data";

/**
 * GET /api/meetings/:id/proposals/:attendeeId → { viewerId, proposals: [{ id, key, kind, destination, status,
 * approvedAt, signalIds, content, … }] }. Internal viewers only; an external viewer gets an empty list.
 * Persists each proposal as an OutboxItem (idempotent). Email drafts come from the cache, or the LLM with a key.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/meetings/[id]/proposals/[attendeeId]">): Promise<Response> {
  await connection();
  const { id, attendeeId } = await ctx.params;
  return toResponse(await getProposals(id, attendeeId));
}
