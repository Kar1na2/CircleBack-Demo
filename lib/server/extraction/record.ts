import "server-only";
import { z } from "zod";
import { rejectedSignalSchema, signalSchema } from "@/lib/signals/schema";
import { llmCandidates, llmOutputSchema } from "./llm-output";
import type { ExtractionInput } from "./input";
import { validateCandidates, type ValidationResult } from "./validate";

/**
 * A stored extraction: one DB `Extraction` row, and the same shape in `fixtures/extractions/<id>.json`
 * (the committed cache that lets the demo run without an API key).
 */
export const extractionRecordSchema = z
  .object({
    meetingId: z.string().min(1),
    inputHash: z.string().regex(/^[0-9a-f]{64}$/),
    promptVersion: z.string().min(1),
    model: z.string().min(1),
    servedModel: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
    usage: z.object({ inputTokens: z.number().int(), outputTokens: z.number().int() }).strict().nullable(),
    raw: llmOutputSchema,
    signals: z.array(signalSchema),
    rejected: z.array(rejectedSignalSchema),
  })
  .strict();
export type ExtractionRecord = z.infer<typeof extractionRecordSchema>;

/** Runs the validation pipeline over a raw model output. Pure and deterministic. */
export function validateRawOutput(input: ExtractionInput, raw: z.infer<typeof llmOutputSchema>): ValidationResult {
  return validateCandidates(input, llmCandidates(raw));
}
