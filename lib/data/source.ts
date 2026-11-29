import { z } from "zod";
import type { ProposalList } from "@/lib/perspectives/proposals";
import type { CompareView, MeetingSummary, PerspectiveView } from "@/lib/perspectives/types";

/**
 * The data-source seam. Every page reads through a `DataSource`:
 * - `prismaSource` (lib/data/prisma-source.ts): the full app. Postgres, the webhook, the LLM cache chain.
 * - `fixtureSource` (lib/data/fixture-source.ts): the static demo. Built in-process from the committed fixtures
 *   by the same code paths, with no database, no network and no secrets.
 * Both return exactly the DTOs the API routes return. Pure types; safe to import anywhere.
 */

/** A request that can't be served: the HTTP status plus a JSON body that never carries secrets. */
export interface ApiFailure {
  ok: false;
  status: number;
  body: { error: string; code?: string };
}
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

export interface DataSource {
  /** "app": the full app (requests, revalidation, approvals in the DB). "static": the precomputed demo. */
  readonly mode: "app" | "static";
  listMeetings(): Promise<ApiResult<{ meetings: MeetingSummary[] }>>;
  getView(meetingId: string, attendeeId: string): Promise<ApiResult<PerspectiveView>>;
  getCompare(meetingId: string): Promise<ApiResult<CompareView>>;
  /** Proposed actions, email drafts included. External viewers get an empty list. */
  getProposals(meetingId: string, attendeeId: string): Promise<ApiResult<ProposalList>>;
}

/** Route params, validated before any lookup (meeting ids are Circleback ids; attendee ids are slugs). */
export const meetingIdParamSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const attendeeIdParamSchema = z.string().regex(/^[a-z0-9-]{1,128}$/);
export const viewParamsSchema = z.object({ id: meetingIdParamSchema, attendeeId: attendeeIdParamSchema });
