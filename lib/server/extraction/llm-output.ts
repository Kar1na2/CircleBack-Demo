import "server-only";
import { z } from "zod";
import {
  commitmentStrengthSchema,
  concernStatusSchema,
  concernTopicSchema,
  decisionStatusSchema,
  questionStatusSchema,
} from "@/lib/signals/schema";

/**
 * The JSON shape the model must return (sent as a structured-output schema). Deliberately loose:
 * only types and enums, no lengths or cross-field rules. The validation pipeline applies the strict
 * rules per item, so one bad item is rejected on its own instead of failing the whole extraction.
 */

const evidence = z.object({
  segment: z.number().int().describe("Transcript segment number"),
  quote: z.string().describe("Copied character for character from that segment"),
});

const attendee = z.string().describe("Attendee id from the attendee list");

export const llmOutputSchema = z.object({
  commitments: z.array(
    z.object({
      owner: attendee,
      beneficiary: attendee.nullable(),
      action: z.string(),
      summary: z.string(),
      due: z.string().nullable().describe("ISO date (YYYY-MM-DD) or null"),
      strength: commitmentStrengthSchema,
      condition: z.string().nullable(),
      evidence: z.array(evidence),
    }),
  ),
  decisions: z.array(
    z.object({
      decidedBy: z.array(attendee),
      status: decisionStatusSchema,
      condition: z.string().nullable(),
      summary: z.string(),
      evidence: z.array(evidence),
    }),
  ),
  questions: z.array(
    z.object({
      askedBy: attendee,
      directedTo: attendee.nullable(),
      status: questionStatusSchema,
      summary: z.string(),
      evidence: z.array(evidence),
      answerEvidence: z.array(evidence),
    }),
  ),
  concerns: z.array(
    z.object({
      raisedBy: attendee,
      topic: concernTopicSchema,
      status: concernStatusSchema,
      summary: z.string(),
      evidence: z.array(evidence),
      resolutionEvidence: z.array(evidence),
    }),
  ),
  coverage: z.array(
    z.object({
      rubricKey: z.string(),
      summary: z.string(),
      evidence: z.array(evidence),
    }),
  ),
});
export type LlmOutput = z.infer<typeof llmOutputSchema>;

/** Flattens the per-type lists into typed candidates, in a fixed order. */
export function llmCandidates(output: LlmOutput): { type: string; [key: string]: unknown }[] {
  return [
    ...output.commitments.map((c) => ({ type: "commitment", ...c })),
    ...output.decisions.map((d) => ({ type: "decision", ...d })),
    ...output.questions.map((q) => ({ type: "question", ...q })),
    ...output.concerns.map((c) => ({ type: "concern", ...c })),
    ...output.coverage.map((c) => ({ type: "coverage", ...c })),
  ];
}
