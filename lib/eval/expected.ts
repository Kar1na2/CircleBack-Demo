import { z } from "zod";

/**
 * Shape of `fixtures/expected/<meetingId>.json`: the "Expected" lines from CLAUDE.md, used by tests now
 * and by `pnpm eval` later. Attendees are referenced by email (stable across id schemes).
 * A field that is absent is not checked; `due: null` / `beneficiary: null` assert "no value".
 */

const email = z.email();

export const expectedItemSchema = z
  .object({
    type: z.enum(["commitment", "decision", "question", "concern", "coverage"]),
    /** A substring of the evidence quote that should back this item. */
    quoteIncludes: z.string().min(1),
    owner: email.optional(),
    beneficiary: email.nullable().optional(),
    askedBy: email.optional(),
    directedTo: email.nullable().optional(),
    raisedBy: email.optional(),
    decidedBy: z.array(email).optional(),
    status: z
      .enum(["made", "conditional", "answered", "deferred", "unanswered", "resolved", "partially_addressed", "open"])
      .optional(),
    strength: z.enum(["firm", "conditional", "tentative"]).optional(),
    due: z.iso.date().nullable().optional(),
    rubricKey: z.string().optional(),
    topic: z.enum(["price", "timeline", "integration", "security", "competition", "risk", "scope", "other"]).optional(),
    conditionIncludes: z.string().optional(),
    actionIncludes: z.string().optional(),
  })
  .strict();

export const expectedFileSchema = z
  .object({
    items: z.array(expectedItemSchema).min(1),
    /** Substrings of transcript lines (distractors) that no signal may cite. */
    mustNotExtract: z.array(z.string().min(1)),
    /** Rubric keys that must have no coverage signal. */
    mustNotCover: z.array(z.string()).optional(),
  })
  .strict();

export type ExpectedItem = z.infer<typeof expectedItemSchema>;
export type ExpectedFile = z.infer<typeof expectedFileSchema>;
