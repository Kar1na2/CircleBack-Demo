import { revalidateTag } from "next/cache";
import { z } from "zod";
import { meetingTag } from "@/lib/server/api-data";
import { OutboxError, approveOutboxItem } from "@/lib/server/proposals";

const idSchema = z.string().regex(/^[a-z0-9]{10,40}$/);

/**
 * POST /api/outbox/:id/approve → { id, meetingId, kind, status: "approved", approvedAt, message }
 * Destinations are mocks: approving only records the approval. An email draft's body may carry the edited
 * { subject, body }. Expires the meeting's cached pages so a reload shows the approved state.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/outbox/[id]/approve">): Promise<Response> {
  const parsed = idSchema.safeParse((await ctx.params).id);
  if (!parsed.success) return Response.json({ error: "invalid outbox id" }, { status: 400 });
  const text = await request.text();
  let body: unknown = null;
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ error: "body is not valid JSON" }, { status: 400 });
    }
  }
  try {
    const result = await approveOutboxItem(parsed.data, body);
    revalidateTag(meetingTag(result.meetingId), { expire: 0 });
    console.info(`[outbox] approved ${result.kind} ${result.id} (${result.message})`);
    return Response.json(result);
  } catch (err) {
    if (err instanceof OutboxError) return Response.json({ error: err.message }, { status: err.status });
    console.error("[outbox] approve failed", err);
    return Response.json({ error: "internal error" }, { status: 500 });
  }
}
