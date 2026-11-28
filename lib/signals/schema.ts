import { z } from "zod";

/**
 * Signals: the single, validated extraction for one meeting. Every perspective is a projection of these.
 * Attendee references are meeting-scoped attendee ids ("tom-alvarez"); `segment` is the transcript index.
 * Pure module (no IO), safe to import anywhere.
 */

export const SIGNAL_TYPES = ["commitment", "decision", "question", "concern", "coverage"] as const;
export const signalTypeSchema = z.enum(SIGNAL_TYPES);
export type SignalType = z.infer<typeof signalTypeSchema>;

export const commitmentStrengthSchema = z.enum(["firm", "conditional", "tentative"]);
export const decisionStatusSchema = z.enum(["made", "conditional"]);
export const questionStatusSchema = z.enum(["answered", "deferred", "unanswered"]);
export const concernStatusSchema = z.enum(["resolved", "partially_addressed", "open"]);
export const concernTopicSchema = z.enum([
  "price",
  "timeline",
  "integration",
  "security",
  "competition",
  "risk",
  "scope",
  "other",
]);
export type CommitmentStrength = z.infer<typeof commitmentStrengthSchema>;
export type DecisionStatus = z.infer<typeof decisionStatusSchema>;
export type QuestionStatus = z.infer<typeof questionStatusSchema>;
export type ConcernStatus = z.infer<typeof concernStatusSchema>;
export type ConcernTopic = z.infer<typeof concernTopicSchema>;

export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

const maxWords = (n: number) => (s: string) => wordCount(s) <= n;

export const evidenceSchema = z
  .object({
    segment: z.number().int().nonnegative(),
    /** Verbatim text from that segment. After validation it is the exact substring of the segment. */
    quote: z.string().trim().min(1),
  })
  .strict();
export type Evidence = z.infer<typeof evidenceSchema>;

const attendeeRef = z.string().trim().min(1);
const optionalText = z
  .string()
  .trim()
  .nullable()
  .transform((v) => (v ? v : null));

const common = {
  summary: z.string().trim().min(1).refine(maxWords(20), "summary must be at most 20 words"),
  evidence: z.array(evidenceSchema).min(1).max(3),
};

export const commitmentDraftSchema = z
  .object({
    type: z.literal("commitment"),
    ...common,
    owner: attendeeRef,
    beneficiary: attendeeRef.nullable(),
    action: z.string().trim().min(1).refine(maxWords(8), "action must be at most 8 words"),
    due: z.iso.date().nullable(),
    strength: commitmentStrengthSchema,
    condition: optionalText,
  })
  .strict()
  .refine((c) => c.strength !== "conditional" || c.condition !== null, {
    message: "a conditional commitment needs a condition",
  });

export const decisionDraftSchema = z
  .object({
    type: z.literal("decision"),
    ...common,
    decidedBy: z.array(attendeeRef).min(1),
    status: decisionStatusSchema,
    condition: optionalText,
  })
  .strict()
  .refine((d) => d.status !== "conditional" || d.condition !== null, {
    message: "a conditional decision needs a condition",
  });

export const questionDraftSchema = z
  .object({
    type: z.literal("question"),
    ...common,
    askedBy: attendeeRef,
    directedTo: attendeeRef.nullable(),
    status: questionStatusSchema,
    answerEvidence: z.array(evidenceSchema).max(3),
  })
  .strict()
  .refine((q) => q.status !== "answered" || q.answerEvidence.length > 0, {
    message: "an answered question needs answerEvidence",
  });

export const concernDraftSchema = z
  .object({
    type: z.literal("concern"),
    ...common,
    raisedBy: attendeeRef,
    topic: concernTopicSchema,
    status: concernStatusSchema,
    resolutionEvidence: z.array(evidenceSchema).max(3),
  })
  .strict()
  .refine((c) => c.status === "open" || c.resolutionEvidence.length > 0, {
    message: "a resolved or partially addressed concern needs resolutionEvidence",
  });

export const coverageDraftSchema = z
  .object({
    type: z.literal("coverage"),
    ...common,
    rubricKey: z.string().trim().min(1),
  })
  .strict();

/** A candidate signal before it has an id (validation step 1 parses LLM items with this). */
export const signalDraftSchema = z.discriminatedUnion("type", [
  commitmentDraftSchema,
  decisionDraftSchema,
  questionDraftSchema,
  concernDraftSchema,
  coverageDraftSchema,
]);
export type SignalDraft = z.infer<typeof signalDraftSchema>;

const withId = { id: z.string().regex(/^sig_[0-9a-f]{12}$/) };

/** A stored, validated signal. */
export const signalSchema = z.discriminatedUnion("type", [
  commitmentDraftSchema.safeExtend(withId),
  decisionDraftSchema.safeExtend(withId),
  questionDraftSchema.safeExtend(withId),
  concernDraftSchema.safeExtend(withId),
  coverageDraftSchema.safeExtend(withId),
]);
export type Signal = z.infer<typeof signalSchema>;
export type CommitmentSignal = Extract<Signal, { type: "commitment" }>;
export type DecisionSignal = Extract<Signal, { type: "decision" }>;
export type QuestionSignal = Extract<Signal, { type: "question" }>;
export type ConcernSignal = Extract<Signal, { type: "concern" }>;
export type CoverageSignal = Extract<Signal, { type: "coverage" }>;

export const REJECTION_STAGES = ["schema", "quote", "reference", "interview", "action", "duplicate"] as const;
export const rejectionStageSchema = z.enum(REJECTION_STAGES);
export type RejectionStage = z.infer<typeof rejectionStageSchema>;

/** A candidate the validation pipeline dropped, with the reason. Kept for transparency, never shown to viewers. */
export const rejectedSignalSchema = z
  .object({
    type: signalTypeSchema,
    stage: rejectionStageSchema,
    reason: z.string(),
    candidate: z.json(),
  })
  .strict();
export type RejectedSignal = z.infer<typeof rejectedSignalSchema>;

/** Every evidence list on a signal (main evidence first). */
export function allEvidence(signal: SignalDraft): Evidence[] {
  switch (signal.type) {
    case "question":
      return [...signal.evidence, ...signal.answerEvidence];
    case "concern":
      return [...signal.evidence, ...signal.resolutionEvidence];
    default:
      return signal.evidence;
  }
}
