import { z } from "zod";
import {
  meetingKindSchema,
  roleSchema,
  sideSchema,
  type MeetingKind,
  type Role,
  type RubricItem,
  type Side,
} from "@/lib/meetings/context";
import {
  commitmentStrengthSchema,
  concernStatusSchema,
  concernTopicSchema,
  decisionStatusSchema,
  questionStatusSchema,
  signalTypeSchema,
  type Signal,
} from "@/lib/signals/schema";

/**
 * Perspective DTOs: what one viewer receives from `GET /api/meetings/:id/views/:attendeeId`.
 *
 * Internal and external items are SEPARATE types. An external item has no internal-only field at all, and
 * its TypeScript type declares every internal-only key as `?: never`. So copying or spreading a signal (which
 * carries `strength`, `condition`, `topic`, …) into an external item is a compile error, not a runtime filter.
 * The strict Zod schemas below enforce the same at runtime (an unknown key throws), and views are parsed with
 * them before they leave the builder. Pure module, safe to import on the client.
 */

// ── Input: one stored meeting plus its one extraction ─────────────────────────────────────────────

export interface MeetingAttendee {
  id: string;
  name: string | null;
  email: string | null;
  side: Side;
  role: Role | null;
}
export type InternalViewer = MeetingAttendee & { side: "internal"; role: Role };
export type ExternalViewer = MeetingAttendee & { side: "external"; role: Role };

export interface MeetingSegment {
  idx: number;
  speaker: string;
  attendeeId: string | null;
  text: string;
  timestamp: number;
}

/** Everything a perspective is computed from. Attendees are in payload order. */
export interface MeetingData {
  id: string;
  name: string;
  kind: MeetingKind;
  /** Meeting start, ISO UTC. */
  createdAt: string;
  durationSec: number;
  internalDomain: string;
  attendees: MeetingAttendee[];
  segments: MeetingSegment[];
  /** Interview meetings only (empty otherwise). */
  rubric: RubricItem[];
  signals: Signal[];
}

// ── Shared pieces ────────────────────────────────────────────────────────────────────────────────

const signalIdSchema = z.string().regex(/^sig_[0-9a-f]{12}$/);
const attendeeIdSchema = z.string().min(1);
const isoDate = z.iso.date();

/** A verbatim quote plus where it sits in the transcript (for the mm:ss chip and the highlight). */
export const evidenceRefSchema = z
  .object({
    segment: z.number().int().nonnegative(),
    quote: z.string().min(1),
    timestamp: z.number().nonnegative(),
  })
  .strict();
export type EvidenceRef = z.infer<typeof evidenceRefSchema>;
const evidenceList = z.array(evidenceRefSchema);
const mainEvidence = evidenceList.min(1).max(3);

// ── Internal items: every field of the signal ────────────────────────────────────────────────────

const internalBase = { id: signalIdSchema, summary: z.string().min(1), evidence: mainEvidence };

export const internalQuestionItemSchema = z
  .object({
    type: z.literal("question"),
    ...internalBase,
    askedBy: attendeeIdSchema,
    directedTo: attendeeIdSchema.nullable(),
    status: questionStatusSchema,
    answerEvidence: evidenceList,
  })
  .strict();

export const internalCommitmentItemSchema = z
  .object({
    type: z.literal("commitment"),
    ...internalBase,
    owner: attendeeIdSchema,
    beneficiary: attendeeIdSchema.nullable(),
    action: z.string().min(1),
    due: isoDate.nullable(),
    strength: commitmentStrengthSchema,
    condition: z.string().nullable(),
    /**
     * The question this commitment answers ("let me check and get back to you"), attached as context wherever
     * the commitment appears. It doesn't count as an appearance of the question. Null when unpaired.
     */
    pairedQuestion: internalQuestionItemSchema.nullable(),
  })
  .strict();

export const internalDecisionItemSchema = z
  .object({
    type: z.literal("decision"),
    ...internalBase,
    decidedBy: z.array(attendeeIdSchema).min(1),
    status: decisionStatusSchema,
    condition: z.string().nullable(),
  })
  .strict();

export const internalConcernItemSchema = z
  .object({
    type: z.literal("concern"),
    ...internalBase,
    raisedBy: attendeeIdSchema,
    topic: concernTopicSchema,
    status: concernStatusSchema,
    resolutionEvidence: evidenceList,
  })
  .strict();

export const internalCoverageItemSchema = z
  .object({
    type: z.literal("coverage"),
    ...internalBase,
    rubricKey: z.string().min(1),
  })
  .strict();

export const NOT_DISCUSSED_NOTE = "Not discussed — probe in next round";

/** One rubric key in the interviewer's "Rubric coverage": the quotes if it came up, otherwise the note. */
export const rubricRowItemSchema = z
  .object({
    type: z.literal("rubric"),
    rubricKey: z.string().min(1),
    label: z.string().min(1),
    coverage: z.array(internalCoverageItemSchema),
    /** `NOT_DISCUSSED_NOTE` when `coverage` is empty, else null. */
    note: z.string().nullable(),
  })
  .strict();

const crmEntryBase = { text: z.string().min(1), evidence: mainEvidence };

/** The salesperson's proposed CRM (mock) update. Deterministic; a human approves it later. */
export const crmUpdateItemSchema = z
  .object({
    type: z.literal("crm_update"),
    destination: z.literal("CRM (mock)"),
    /** The earliest-due own commitment. */
    nextStep: z
      .object({ ...crmEntryBase, due: isoDate.nullable(), signalId: signalIdSchema })
      .strict()
      .nullable(),
    blockers: z.array(z.object({ ...crmEntryBase, signalId: signalIdSchema }).strict()),
    /** One per own commitment and per deferred question (a paired question + commitment is one task). */
    tasks: z.array(
      z
        .object({ ...crmEntryBase, due: isoDate.nullable(), signalIds: z.array(signalIdSchema).min(1) })
        .strict(),
    ),
  })
  .strict();

export const internalItemSchema = z.discriminatedUnion("type", [
  internalCommitmentItemSchema,
  internalDecisionItemSchema,
  internalQuestionItemSchema,
  internalConcernItemSchema,
  internalCoverageItemSchema,
  rubricRowItemSchema,
  crmUpdateItemSchema,
]);
export type InternalItem = z.infer<typeof internalItemSchema>;
export type InternalCommitmentItem = z.infer<typeof internalCommitmentItemSchema>;
export type InternalDecisionItem = z.infer<typeof internalDecisionItemSchema>;
export type InternalQuestionItem = z.infer<typeof internalQuestionItemSchema>;
export type InternalConcernItem = z.infer<typeof internalConcernItemSchema>;
export type InternalCoverageItem = z.infer<typeof internalCoverageItemSchema>;
export type RubricRowItem = z.infer<typeof rubricRowItemSchema>;
export type CrmUpdateItem = z.infer<typeof crmUpdateItemSchema>;
/** An internal item that is a projection of exactly one signal. */
export type InternalSignalItem =
  | InternalCommitmentItem
  | InternalDecisionItem
  | InternalQuestionItem
  | InternalConcernItem
  | InternalCoverageItem;

// ── External items: only the fields in CLAUDE.md's "Perspectives" table ──────────────────────────

/** How an external viewer sees a question's or concern's status. */
export const EXTERNAL_STATUSES = ["Answered", "Still open"] as const;
export const externalStatusSchema = z.enum(EXTERNAL_STATUSES);
export type ExternalStatus = z.infer<typeof externalStatusSchema>;

/** How an external viewer sees a decision's status: made → Agreed, conditional → Pending (never the condition). */
export const EXTERNAL_DECISION_STATUSES = ["Agreed", "Pending"] as const;
export const externalDecisionStatusSchema = z.enum(EXTERNAL_DECISION_STATUSES);
export type ExternalDecisionStatus = z.infer<typeof externalDecisionStatusSchema>;

/** decision → summary, Agreed/Pending, evidence */
export const externalDecisionItemSchema = z
  .object({
    type: z.literal("decision"),
    id: signalIdSchema,
    summary: z.string().min(1),
    status: externalDecisionStatusSchema,
    evidence: mainEvidence,
  })
  .strict();

/** commitment → owner, beneficiary, action, due, evidence (no summary, strength, condition) */
export const externalCommitmentItemSchema = z
  .object({
    type: z.literal("commitment"),
    id: signalIdSchema,
    owner: attendeeIdSchema,
    beneficiary: attendeeIdSchema.nullable(),
    action: z.string().min(1),
    due: isoDate.nullable(),
    evidence: mainEvidence,
  })
  .strict();

/** question (asked by or directed to the viewer) → their quote, Answered/Still open, answerEvidence */
export const externalQuestionItemSchema = z
  .object({
    type: z.literal("question"),
    id: signalIdSchema,
    status: externalStatusSchema,
    evidence: mainEvidence,
    answerEvidence: evidenceList,
  })
  .strict();

/** concern (raised by the viewer, not about competition) → their quote, Answered/Still open, the reply quote */
export const externalConcernItemSchema = z
  .object({
    type: z.literal("concern"),
    id: signalIdSchema,
    status: externalStatusSchema,
    evidence: mainEvidence,
    resolutionEvidence: evidenceList,
  })
  .strict();

export const externalItemSchema = z.discriminatedUnion("type", [
  externalDecisionItemSchema,
  externalCommitmentItemSchema,
  externalQuestionItemSchema,
  externalConcernItemSchema,
]);

/** Field names that exist only on internal items. No external item type may carry any of them. */
export const INTERNAL_ONLY_FIELDS = [
  "summary", // allowed on external decisions only
  "strength",
  "condition",
  "topic",
  "rubricKey",
  "rubric",
  "label",
  "coverage",
  "note",
  "decidedBy",
  "askedBy",
  "directedTo",
  "raisedBy",
  "pairedQuestion",
] as const;
export type InternalOnlyField = (typeof INTERNAL_ONLY_FIELDS)[number];

/** `{ k?: never }` for each key: a value that has any of these keys is not assignable. */
export type Forbid<K extends PropertyKey> = { readonly [P in K]?: never };

export type ExternalDecisionItem = z.infer<typeof externalDecisionItemSchema> &
  Forbid<Exclude<InternalOnlyField, "summary">>;
export type ExternalCommitmentItem = z.infer<typeof externalCommitmentItemSchema> & Forbid<InternalOnlyField>;
export type ExternalQuestionItem = z.infer<typeof externalQuestionItemSchema> & Forbid<InternalOnlyField>;
export type ExternalConcernItem = z.infer<typeof externalConcernItemSchema> & Forbid<InternalOnlyField>;
export type ExternalItem = ExternalDecisionItem | ExternalCommitmentItem | ExternalQuestionItem | ExternalConcernItem;

// ── Sections and views ───────────────────────────────────────────────────────────────────────────

/** "condition": decisions in this section are shown by their condition ("what it takes"). */
export const sectionEmphasisSchema = z.enum(["condition"]);
export type SectionEmphasis = z.infer<typeof sectionEmphasisSchema>;

export const internalSectionSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    emphasis: sectionEmphasisSchema.nullable(),
    items: z.array(internalItemSchema),
  })
  .strict();
export type InternalSection = z.infer<typeof internalSectionSchema>;

export const externalSectionSchema = z
  .object({ id: z.string().min(1), title: z.string().min(1), items: z.array(externalItemSchema) })
  .strict();
export type ExternalSection = Omit<z.infer<typeof externalSectionSchema>, "items"> & {
  items: ExternalItem[];
} & Forbid<"emphasis">;

export const transcriptLineSchema = z
  .object({
    idx: z.number().int().nonnegative(),
    speaker: z.string(),
    /** Null when the speaker label didn't resolve to an attendee. */
    speakerId: attendeeIdSchema.nullable(),
    text: z.string(),
    timestamp: z.number().nonnegative(),
  })
  .strict();
export type TranscriptLine = z.infer<typeof transcriptLineSchema>;

const viewerBase = { id: attendeeIdSchema, name: z.string().nullable(), role: roleSchema };
const meetingBase = {
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  durationSec: z.number().nonnegative(),
};

export const internalViewSchema = z
  .object({
    meeting: z
      .object({
        ...meetingBase,
        kind: meetingKindSchema,
        attendees: z.array(
          z
            .object({ id: attendeeIdSchema, name: z.string().nullable(), role: roleSchema.nullable(), side: sideSchema })
            .strict(),
        ),
      })
      .strict(),
    viewer: z.object({ ...viewerBase, side: z.literal("internal") }).strict(),
    banner: z.string().min(1).optional(),
    sections: z.array(internalSectionSchema),
    transcript: z.array(transcriptLineSchema),
  })
  .strict();
export type InternalView = z.infer<typeof internalViewSchema>;

export const externalViewSchema = z
  .object({
    meeting: z
      .object({
        ...meetingBase,
        attendees: z.array(z.object({ id: attendeeIdSchema, name: z.string().nullable() }).strict()),
      })
      .strict(),
    viewer: z.object({ ...viewerBase, side: z.literal("external") }).strict(),
    sections: z.array(externalSectionSchema),
    transcript: z.array(transcriptLineSchema),
  })
  .strict();
/** What an external attendee receives. Email drafts take exactly this as LLM input. */
export type ExternalView = Omit<z.infer<typeof externalViewSchema>, "sections"> & {
  sections: ExternalSection[];
} & Forbid<"banner">;

export const perspectiveViewSchema = z.union([internalViewSchema, externalViewSchema]);
export type PerspectiveView = InternalView | ExternalView;

/** The side lives on `viewer`, so TypeScript can't narrow the union by itself. */
export function isExternalView(view: PerspectiveView): view is ExternalView {
  return view.viewer.side === "external";
}

// ── Director-only compare payload ────────────────────────────────────────────────────────────────

/** A signal the external attendee doesn't see at all: type, plus the topic for concerns. Nothing else. */
export const withheldItemSchema = z
  .object({ type: signalTypeSchema, topic: concernTopicSchema.optional() })
  .strict();
export type WithheldItem = z.infer<typeof withheldItemSchema>;

export const webhookDeliveryDtoSchema = z
  .object({
    id: z.string().min(1),
    receivedAt: z.iso.datetime({ offset: true }),
    signatureValid: z.boolean(),
    duplicate: z.boolean(),
    responseStatus: z.number().int(),
    note: z.string().nullable(),
  })
  .strict();
export type WebhookDeliveryDto = z.infer<typeof webhookDeliveryDtoSchema>;

/**
 * Internal-only fields that are labels: annotations an internal viewer sees on an item (strength, its condition,
 * a concern's topic). The other internal-only fields are people, the paraphrase, or context.
 */
export const LABEL_FIELDS = ["strength", "condition", "topic"] as const satisfies readonly InternalOnlyField[];
export type LabelField = (typeof LABEL_FIELDS)[number];

/** On how many of the items the external attendee does see a label was dropped, and which labels. */
export const labelsHiddenSchema = z
  .object({ items: z.number().int().nonnegative(), fields: z.array(z.enum(LABEL_FIELDS)) })
  .strict();
export type LabelsHidden = z.infer<typeof labelsHiddenSchema>;

export const compareViewSchema = z
  .object({
    audience: z.literal("director-only"),
    left: perspectiveViewSchema,
    right: perspectiveViewSchema,
    withheldFromExternal: z.array(withheldItemSchema),
    labelsHiddenFromExternal: labelsHiddenSchema,
    deliveries: z.array(webhookDeliveryDtoSchema),
  })
  .strict();
export type CompareView = Omit<z.infer<typeof compareViewSchema>, "left" | "right"> & {
  left: PerspectiveView;
  right: PerspectiveView;
};

// ── Meeting list (home page) ─────────────────────────────────────────────────────────────────────

export const meetingSummarySchema = z
  .object({
    ...meetingBase,
    kind: meetingKindSchema,
    attendees: z.array(
      z
        .object({ id: attendeeIdSchema, name: z.string().nullable(), role: roleSchema.nullable(), side: sideSchema })
        .strict(),
    ),
  })
  .strict();
export type MeetingSummary = z.infer<typeof meetingSummarySchema>;
export const meetingListSchema = z.object({ meetings: z.array(meetingSummarySchema) }).strict();
