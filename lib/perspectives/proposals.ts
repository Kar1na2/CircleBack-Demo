import { z } from "zod";
import { questionStatusSchema, type CommitmentSignal, type DecisionSignal, type Signal } from "@/lib/signals/schema";
import { proposeCrmUpdate } from "./crm";
import { conditionalDecision, ownCommitment, type SectionContext } from "./membership";
import { findAttendee, firstName, isExternalAttendee, resolveViewer } from "./meeting";
import { pairQuestionsWithCommitments } from "./pairing";
import { crmUpdateItemSchema, evidenceRefSchema, isExternalView, type InternalViewer, type MeetingData } from "./types";
import { buildView } from "./view";
import { evidenceRefs } from "./visibility";

/**
 * Proposed actions (CLAUDE.md "Proposed actions"): deterministic proposals a human approves; every destination is
 * a mock. Pure. The server persists each proposal as an OutboxItem and fills in the email drafts.
 *
 * - salesperson: CRM (mock) update (next step, blockers, tasks) + an email draft to each customer
 * - presenter:   Tracker (mock) tickets, one per own commitment and one per approval condition
 *                ("Share with {decider first name}: {condition}")
 * - executive:   Tasks (mock), one per own commitment
 * - interviewer: Tasks (mock), one per own commitment + an email draft to each candidate
 * - external viewers: none
 *
 * Idempotency key = meetingId:viewerId:kind:sorted signal ids. Signal ids don't depend on wording, so re-running
 * the extraction or the sync never duplicates a proposal.
 */

export const PROPOSAL_KINDS = ["crm_update", "tracker_ticket", "task", "email_draft"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export const DESTINATIONS = {
  crm_update: "CRM (mock)",
  tracker_ticket: "Tracker (mock)",
  task: "Tasks (mock)",
  email_draft: "Email (mock)",
} as const satisfies Record<ProposalKind, string>;

const signalIdSchema = z.string().regex(/^sig_[0-9a-f]{12}$/);
const attendeeIdSchema = z.string().min(1);
const isoDate = z.iso.date();
const mainEvidence = z.array(evidenceRefSchema).min(1).max(3);

/** The question a commitment answers ("let me check and get back to you"), shown as context on its card. */
const contextSchema = z
  .object({ askedBy: attendeeIdSchema, quote: z.string().min(1), status: questionStatusSchema, evidence: mainEvidence })
  .strict();

export const crmContentSchema = crmUpdateItemSchema.omit({ type: true, destination: true });
export const ticketContentSchema = z
  .object({
    title: z.string().min(1),
    due: isoDate.nullable(),
    beneficiary: attendeeIdSchema.nullable(),
    /** For an approval-condition ticket: the conditional decision it unblocks. */
    unblocks: z.object({ summary: z.string().min(1), decidedBy: z.array(attendeeIdSchema).min(1) }).strict().nullable(),
    context: contextSchema.nullable(),
    evidence: mainEvidence,
  })
  .strict();
export const taskContentSchema = z
  .object({
    title: z.string().min(1),
    due: isoDate.nullable(),
    beneficiary: attendeeIdSchema.nullable(),
    context: contextSchema.nullable(),
    evidence: mainEvidence,
  })
  .strict();
const personSchema = z.object({ id: attendeeIdSchema, name: z.string().min(1) }).strict();
export const emailContentSchema = z
  .object({
    to: personSchema,
    from: personSchema,
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(5000),
    /** Where the draft came from: the cache key's prompt version and model. */
    promptVersion: z.string().min(1),
    model: z.string().min(1),
  })
  .strict();
export type CrmContent = z.infer<typeof crmContentSchema>;
export type TicketContent = z.infer<typeof ticketContentSchema>;
export type TaskContent = z.infer<typeof taskContentSchema>;
export type EmailContent = z.infer<typeof emailContentSchema>;

/** A proposal before persistence. Email specs carry no text yet: the server drafts it from the recipient's view. */
export type ProposalSpec =
  | { kind: "crm_update"; key: string; signalIds: string[]; content: CrmContent }
  | { kind: "tracker_ticket"; key: string; signalIds: string[]; content: TicketContent }
  | { kind: "task"; key: string; signalIds: string[]; content: TaskContent }
  | { kind: "email_draft"; key: string; signalIds: string[]; recipientId: string; senderId: string };

// ── What the client receives: GET /api/meetings/:id/proposals/:attendeeId ──────────────────────────

export const PROPOSAL_STATUSES = ["proposed", "approved", "unavailable"] as const;
const dtoBase = {
  /** The OutboxItem id; null only for an email whose draft isn't cached yet (nothing to approve). */
  id: z.string().min(1).nullable(),
  key: z.string().min(1),
  destination: z.string().min(1),
  status: z.enum(PROPOSAL_STATUSES),
  approvedAt: z.iso.datetime({ offset: true }).nullable(),
  signalIds: z.array(signalIdSchema),
};
export const proposalDtoSchema = z.discriminatedUnion("kind", [
  z.object({ ...dtoBase, kind: z.literal("crm_update"), content: crmContentSchema }).strict(),
  z.object({ ...dtoBase, kind: z.literal("tracker_ticket"), content: ticketContentSchema }).strict(),
  z.object({ ...dtoBase, kind: z.literal("task"), content: taskContentSchema }).strict(),
  z
    .object({
      ...dtoBase,
      kind: z.literal("email_draft"),
      /** Null when no draft is cached and none could be made (no API key): `note` says why. */
      content: emailContentSchema.nullable(),
      recipient: personSchema,
      note: z.string().nullable(),
    })
    .strict(),
]);
export type ProposalDto = z.infer<typeof proposalDtoSchema>;
export const proposalListSchema = z
  .object({ viewerId: attendeeIdSchema, proposals: z.array(proposalDtoSchema) })
  .strict();
export type ProposalList = z.infer<typeof proposalListSchema>;

/** The edits a person may make before approving (email drafts only). */
export const approveBodySchema = z
  .object({ subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) })
  .strict();
export type ApproveBody = z.infer<typeof approveBodySchema>;

/** The state of one proposal, wherever it is kept (an OutboxItem row, or nothing yet in the static demo). */
export interface ProposalState {
  id: string | null;
  status: "proposed" | "approved" | "unavailable";
  approvedAt: string | null;
  /** The proposal's content (for an approved email, the approved text); null for an email with no draft. */
  payload: unknown;
  note: string | null;
  recipient: { id: string; name: string } | null;
}

/** The client DTO for a proposal, its content parsed with the kind's strict schema. */
export function proposalDto(spec: ProposalSpec, state: ProposalState): ProposalDto {
  const base = {
    id: state.id,
    key: spec.key,
    destination: DESTINATIONS[spec.kind],
    status: state.status,
    approvedAt: state.approvedAt,
    signalIds: spec.signalIds,
  };
  switch (spec.kind) {
    case "crm_update":
      return { ...base, kind: "crm_update", content: crmContentSchema.parse(state.payload) };
    case "tracker_ticket":
      return { ...base, kind: "tracker_ticket", content: ticketContentSchema.parse(state.payload) };
    case "task":
      return { ...base, kind: "task", content: taskContentSchema.parse(state.payload) };
    case "email_draft":
      return {
        ...base,
        kind: "email_draft",
        content: state.payload === null ? null : emailContentSchema.parse(state.payload),
        recipient: state.recipient ?? { id: spec.recipientId, name: spec.recipientId },
        note: state.note,
      };
  }
}

/** Toast text after approval. */
export function sentMessage(kind: ProposalKind): string {
  return kind === "email_draft" ? "Sent (mock)" : `Sent to ${DESTINATIONS[kind]}`;
}

// ── Building the proposals ──────────────────────────────────────────────────────────────────────

export function idempotencyKey(meetingId: string, viewerId: string, kind: ProposalKind, signalIds: readonly string[]): string {
  return `${meetingId}:${viewerId}:${kind}:${[...new Set(signalIds)].sort().join(",")}`;
}

/** Every proposal for an internal viewer, in a stable order. External viewers get none (callers check first). */
export function proposeActions(meeting: MeetingData, viewer: InternalViewer): ProposalSpec[] {
  const ctx: SectionContext = { meeting, viewer };
  const key = (kind: ProposalKind, ids: readonly string[]) => idempotencyKey(meeting.id, viewer.id, kind, ids);
  const firstAt = (s: Signal) => evidenceRefs([s.evidence[0]], meeting)[0];
  const byTime = (a: Signal, b: Signal) =>
    firstAt(a).timestamp - firstAt(b).timestamp || firstAt(a).segment - firstAt(b).segment || a.id.localeCompare(b.id);

  const own = meeting.signals.filter((s): s is CommitmentSignal => ownCommitment(s, ctx)).sort(byTime);
  const pairs = pairQuestionsWithCommitments(meeting.signals);
  const questionFor = new Map([...pairs].map(([q, c]) => [c, q]));
  const contextFor = (c: CommitmentSignal): z.infer<typeof contextSchema> | null => {
    const q = meeting.signals.find((s) => s.id === questionFor.get(c.id));
    return q?.type === "question"
      ? { askedBy: q.askedBy, quote: q.evidence[0].quote, status: q.status, evidence: evidenceRefs(q.evidence, meeting) }
      : null;
  };
  /** "Dana", "Dana and Marcus": the first names of whoever made the conditional decision. */
  const deciders = (d: DecisionSignal) => {
    const names = d.decidedBy.map((id) => firstName(findAttendee(meeting, id)));
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  };
  const commitmentCard = (c: CommitmentSignal) => ({
    title: c.action,
    due: c.due,
    beneficiary: c.beneficiary,
    context: contextFor(c),
    evidence: evidenceRefs(c.evidence, meeting),
  });
  const emailsTo = (role: "customer" | "candidate"): ProposalSpec[] =>
    meeting.attendees
      .filter((a) => a.role === role && isExternalAttendee(meeting, a.id))
      .map((a) => {
        const view = buildView(meeting, resolveViewer(meeting, a.id).id);
        const ids = isExternalView(view) ? view.sections.flatMap((s) => s.items.map((i) => i.id)) : [];
        const signalIds = [...new Set(ids)].sort();
        return { kind: "email_draft", key: key("email_draft", signalIds), signalIds, recipientId: a.id, senderId: viewer.id };
      });

  switch (viewer.role) {
    case "salesperson": {
      const crm = proposeCrmUpdate(meeting, viewer);
      const out: ProposalSpec[] = [];
      if (crm) {
        const signalIds = [
          ...new Set([
            ...(crm.nextStep ? [crm.nextStep.signalId] : []),
            ...crm.blockers.map((b) => b.signalId),
            ...crm.tasks.flatMap((t) => t.signalIds),
          ]),
        ].sort();
        const content: CrmContent = { nextStep: crm.nextStep, blockers: crm.blockers, tasks: crm.tasks };
        out.push({ kind: "crm_update", key: key("crm_update", signalIds), signalIds, content });
      }
      return [...out, ...emailsTo("customer")];
    }
    case "presenter": {
      const conditions = meeting.signals
        .filter((s): s is DecisionSignal => conditionalDecision(s, ctx))
        .sort(byTime);
      const tickets = [
        ...own.map((c) => ({ at: firstAt(c), id: c.id, content: { ...commitmentCard(c), unblocks: null } })),
        ...conditions.map((d) => ({
          at: firstAt(d),
          id: d.id,
          content: {
            title: d.condition ? `Share with ${deciders(d)}: ${d.condition}` : d.summary,
            due: null,
            beneficiary: null,
            unblocks: { summary: d.summary, decidedBy: d.decidedBy },
            context: null,
            evidence: evidenceRefs(d.evidence, meeting),
          },
        })),
      ].sort((a, b) => a.at.timestamp - b.at.timestamp || a.at.segment - b.at.segment);
      return tickets.map((t): ProposalSpec => ({
        kind: "tracker_ticket",
        key: key("tracker_ticket", [t.id]),
        signalIds: [t.id],
        content: t.content,
      }));
    }
    case "executive":
      return own.map((c): ProposalSpec => ({ kind: "task", key: key("task", [c.id]), signalIds: [c.id], content: commitmentCard(c) }));
    case "interviewer":
      return [
        ...own.map((c): ProposalSpec => ({ kind: "task", key: key("task", [c.id]), signalIds: [c.id], content: commitmentCard(c) })),
        ...emailsTo("candidate"),
      ];
    default:
      return [];
  }
}
