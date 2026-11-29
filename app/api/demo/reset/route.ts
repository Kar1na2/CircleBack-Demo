import { revalidateTag } from "next/cache";
import { meetingTag } from "@/lib/server/api-data";
import { resetOutbox } from "@/lib/server/proposals";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * POST /api/demo/reset → { reset: n }. Puts every OutboxItem back to "proposed" so a recording can be retaken
 * (`pnpm demo:reset` calls it). Local only: refused unless the request was made to localhost. It expires every
 * meeting's cached pages, which is why this is a route and not just a database update.
 */
export async function POST(request: Request): Promise<Response> {
  if (!LOCAL_HOSTS.has(new URL(request.url).hostname)) {
    return Response.json({ error: "demo reset is only available on localhost" }, { status: 403 });
  }
  const { reset, meetingIds } = await resetOutbox();
  for (const id of meetingIds) revalidateTag(meetingTag(id), { expire: 0 });
  console.info(`[demo] reset ${reset} outbox items to proposed`);
  return Response.json({ reset });
}
