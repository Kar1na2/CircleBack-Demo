import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { z } from "zod";
import { buildCompare, buildView } from "@/lib/perspectives/view";
import type { ProposalList } from "@/lib/perspectives/proposals";
import type { CompareView, MeetingSummary, PerspectiveView } from "@/lib/perspectives/types";
import { syncProposals } from "@/lib/server/proposals";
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

interface LoadOptions {
  /** false: cache only (DB → committed fixture), never the LLM. The pages use this; the API routes don't. */
  allowLlm?: boolean;
}

/** GET /api/meetings/:id/views/:attendeeId — only what this viewer may see. */
export async function getView(
  rawId: string,
  rawAttendeeId: string,
  options: LoadOptions = {},
): Promise<ApiResult<PerspectiveView>> {
  const params = viewParamsSchema.safeParse({ id: rawId, attendeeId: rawAttendeeId });
  if (!params.success) return { ok: false, status: 400, body: { error: "invalid meeting or attendee id" } };
  try {
    const meeting = await loadMeetingData(params.data.id, options);
    if (!meeting) return { ok: false, status: 404, body: { error: `no meeting ${params.data.id}` } };
    return { ok: true, data: buildView(meeting, params.data.attendeeId) };
  } catch (err) {
    return perspectiveFailure("views", err);
  }
}

/** DIRECTOR-ONLY. GET /api/meetings/:id/compare */
export async function getCompare(rawId: string, options: LoadOptions = {}): Promise<ApiResult<CompareView>> {
  const id = meetingIdParamSchema.safeParse(rawId);
  if (!id.success) return { ok: false, status: 400, body: { error: "invalid meeting id" } };
  try {
    const meeting = await loadMeetingData(id.data, options);
    if (!meeting) return { ok: false, status: 404, body: { error: `no meeting ${id.data}` } };
    return { ok: true, data: buildCompare(meeting, await listDeliveries(id.data)) };
  } catch (err) {
    return perspectiveFailure("compare", err);
  }
}

/**
 * GET /api/meetings/:id/proposals/:attendeeId: the viewer's proposed actions, persisted as OutboxItems (idempotent)
 * and returned with their status. External viewers get an empty list.
 */
export async function getProposals(
  rawId: string,
  rawAttendeeId: string,
  options: LoadOptions = {},
): Promise<ApiResult<ProposalList>> {
  const params = viewParamsSchema.safeParse({ id: rawId, attendeeId: rawAttendeeId });
  if (!params.success) return { ok: false, status: 400, body: { error: "invalid meeting or attendee id" } };
  try {
    const meeting = await loadMeetingData(params.data.id, options);
    if (!meeting) return { ok: false, status: 404, body: { error: `no meeting ${params.data.id}` } };
    return { ok: true, data: await syncProposals(meeting, params.data.attendeeId, { allowLlm: options.allowLlm !== false }) };
  } catch (err) {
    return perspectiveFailure("proposals", err);
  }
}

// ── Page reads ──────────────────────────────────────────────────────────────────────────────────
// The /as and /compare pages read through these cached wrappers, so a <Link prefetch={true}> carries the whole page
// (an uncached read would be left out of the prefetch) and a click renders with no fallback. They never call the
// LLM: a prefetch must not start an extraction. The API routes stay uncached, so SWR always revalidates against
// the database. The webhook expires a meeting's tag whenever a delivery for it is logged.

/** Cache tag for everything a meeting's pages show. */
export const meetingTag = (meetingId: string) => `meeting:${meetingId}`;

export async function getViewForPage(rawId: string, rawAttendeeId: string): Promise<ApiResult<PerspectiveView>> {
  "use cache";
  cacheLife("minutes");
  if (meetingIdParamSchema.safeParse(rawId).success) cacheTag(meetingTag(rawId));
  return getView(rawId, rawAttendeeId, { allowLlm: false });
}

export async function getCompareForPage(rawId: string): Promise<ApiResult<CompareView>> {
  "use cache";
  cacheLife("minutes");
  if (meetingIdParamSchema.safeParse(rawId).success) cacheTag(meetingTag(rawId));
  return getCompare(rawId, { allowLlm: false });
}

export async function getProposalsForPage(rawId: string, rawAttendeeId: string): Promise<ApiResult<ProposalList>> {
  "use cache";
  cacheLife("minutes");
  if (meetingIdParamSchema.safeParse(rawId).success) cacheTag(meetingTag(rawId));
  return getProposals(rawId, rawAttendeeId, { allowLlm: false });
}

/** Serializes a result the way the route handlers always have. */
export function toResponse<T>(result: ApiResult<T>, headers?: HeadersInit): Response {
  return result.ok
    ? Response.json(result.data, { headers })
    : Response.json(result.body, { status: result.status, headers });
}
