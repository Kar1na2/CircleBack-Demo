import { z } from "zod";
import {
  PROPOSAL_KINDS,
  proposalListSchema,
  type ApproveBody,
  type ProposalList,
} from "@/lib/perspectives/proposals";
import {
  compareViewSchema,
  meetingListSchema,
  perspectiveViewSchema,
  type CompareView,
  type MeetingSummary,
  type PerspectiveView,
} from "@/lib/perspectives/types";

/**
 * SWR keys and fetchers for the Prompt 3 APIs. The server pages pass their initial data under these exact keys
 * (SWRConfig `fallback`), so the first paint needs no client request. Every response is parsed with the same
 * strict Zod schemas the server built it with. The client never projects or filters signals itself.
 */

export const meetingsKey = "/api/meetings";
export const viewKey = (meetingId: string, attendeeId: string) =>
  `/api/meetings/${encodeURIComponent(meetingId)}/views/${encodeURIComponent(attendeeId)}`;
export const compareKey = (meetingId: string) => `/api/meetings/${encodeURIComponent(meetingId)}/compare`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : `request failed (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return body;
}

export async function fetchMeetings(url: string): Promise<{ meetings: MeetingSummary[] }> {
  return meetingListSchema.parse(await getJson(url));
}

export async function fetchView(url: string): Promise<PerspectiveView> {
  return perspectiveViewSchema.parse(await getJson(url));
}

export async function fetchCompare(url: string): Promise<CompareView> {
  return compareViewSchema.parse(await getJson(url));
}

/** Shared SWR options: the server already rendered the data; revalidate on mount, not on every window focus. */
export const swrOptions = { revalidateOnFocus: false } as const;

// ── Proposed actions ────────────────────────────────────────────────────────────────────────────

export const proposalsKey = (meetingId: string, attendeeId: string) =>
  `/api/meetings/${encodeURIComponent(meetingId)}/proposals/${encodeURIComponent(attendeeId)}`;

export async function fetchProposals(url: string): Promise<ProposalList> {
  return proposalListSchema.parse(await getJson(url));
}

const approveResultSchema = z
  .object({
    id: z.string(),
    meetingId: z.string(),
    kind: z.enum(PROPOSAL_KINDS),
    status: z.literal("approved"),
    approvedAt: z.iso.datetime({ offset: true }),
    message: z.string(),
  })
  .strict();
export type ApproveResult = z.infer<typeof approveResultSchema>;

/** POST /api/outbox/:id/approve. Email drafts send the (possibly edited) subject and body. */
export async function approveProposal(id: string, edits?: ApproveBody): Promise<ApproveResult> {
  const res = await fetch(`/api/outbox/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: edits ? JSON.stringify(edits) : "",
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : `failed (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return approveResultSchema.parse(body);
}
