import "server-only";
import { z } from "zod";
import { buildCompare, buildView } from "@/lib/perspectives/view";
import type { CompareView, MeetingSummary, PerspectiveView } from "@/lib/perspectives/types";
import {
  attendeeIdParamSchema,
  listDeliveries,
  listMeetings,
  loadMeetingData,
  meetingIdParamSchema,
  perspectiveFailure,
  type ApiFailure,
} from "@/lib/server/views";

/**
 * The data behind each GET endpoint, as a result value. The route handlers serialize it, and the pages
 * render it as SWR's initial data, so the first paint and every later revalidation get the same JSON.
 */

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

const viewParamsSchema = z.object({ id: meetingIdParamSchema, attendeeId: attendeeIdParamSchema });

/** GET /api/meetings */
export async function getMeetingList(): Promise<ApiResult<{ meetings: MeetingSummary[] }>> {
  try {
    return { ok: true, data: { meetings: await listMeetings() } };
  } catch (err) {
    return perspectiveFailure("meetings", err);
  }
}

/** GET /api/meetings/:id/views/:attendeeId — only what this viewer may see. */
export async function getView(rawId: string, rawAttendeeId: string): Promise<ApiResult<PerspectiveView>> {
  const params = viewParamsSchema.safeParse({ id: rawId, attendeeId: rawAttendeeId });
  if (!params.success) return { ok: false, status: 400, body: { error: "invalid meeting or attendee id" } };
  try {
    const meeting = await loadMeetingData(params.data.id);
    if (!meeting) return { ok: false, status: 404, body: { error: `no meeting ${params.data.id}` } };
    return { ok: true, data: buildView(meeting, params.data.attendeeId) };
  } catch (err) {
    return perspectiveFailure("views", err);
  }
}

/** DIRECTOR-ONLY. GET /api/meetings/:id/compare */
export async function getCompare(rawId: string): Promise<ApiResult<CompareView>> {
  const id = meetingIdParamSchema.safeParse(rawId);
  if (!id.success) return { ok: false, status: 400, body: { error: "invalid meeting id" } };
  try {
    const meeting = await loadMeetingData(id.data);
    if (!meeting) return { ok: false, status: 404, body: { error: `no meeting ${id.data}` } };
    return { ok: true, data: buildCompare(meeting, await listDeliveries(id.data)) };
  } catch (err) {
    return perspectiveFailure("compare", err);
  }
}

/** Serializes a result the way the route handlers always have. */
export function toResponse<T>(result: ApiResult<T>, headers?: HeadersInit): Response {
  return result.ok
    ? Response.json(result.data, { headers })
    : Response.json(result.body, { status: result.status, headers });
}
