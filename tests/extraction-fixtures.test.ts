import { describe, expect, it } from "vitest";
import { expectedFileSchema } from "@/lib/eval/expected";
import { scoreExtraction } from "@/lib/eval/score";
import { DEFAULT_MODEL } from "@/lib/server/extraction/anthropic";
import { computeInputHash } from "@/lib/server/extraction/input";
import { extractionRecordSchema, validateRawOutput } from "@/lib/server/extraction/record";
import { PROMPT_VERSION } from "@/lib/server/prompts/extraction";
import { fixtureInput, MEETING_IDS, readFixture } from "./helpers";

/**
 * The committed cache (fixtures/extractions) is what the demo serves without an API key. These checks keep
 * it honest: current for this prompt and model, reproducible from the stored raw model output by today's
 * validation pipeline, and passing the eval. No network.
 */
describe.each(MEETING_IDS)("committed extraction %s", (id) => {
  const input = fixtureInput(id);
  const record = extractionRecordSchema.parse(readFixture("extractions", `${id}.json`));

  it("is current: same input hash as the fixture payload with this prompt version and the default model", () => {
    expect(record.meetingId).toBe(id);
    expect(record.promptVersion).toBe(PROMPT_VERSION);
    expect(record.model).toBe(DEFAULT_MODEL);
    expect(record.inputHash).toBe(computeInputHash(input, PROMPT_VERSION, DEFAULT_MODEL));
  });

  it("stores exactly what the validation pipeline makes of its raw output", () => {
    expect(validateRawOutput(input, record.raw)).toEqual({ signals: record.signals, rejected: record.rejected });
  });

  it("passes the eval against fixtures/expected", () => {
    const expected = expectedFileSchema.parse(readFixture("expected", `${id}.json`));
    const report = scoreExtraction({
      meetingId: id,
      expected,
      signals: record.signals,
      attendees: input.attendees,
      segments: input.segments,
    });
    const failures = report.items.flatMap((r) => r.failures.map((f) => `${r.item.type} "${r.item.quoteIncludes}": ${f}`));
    expect(failures).toEqual([]);
    expect(report.distractorHits).toEqual([]);
    expect(report.forbiddenCoverage).toEqual([]);
  });
});

/** v11: the transcript never states anyone's pronouns, so stored text uses names, never gendered pronouns. */
describe.each(MEETING_IDS)("committed extraction %s: no gendered pronouns", (id) => {
  const record = extractionRecordSchema.parse(readFixture("extractions", `${id}.json`));
  it("summaries, actions and conditions name people instead of guessing pronouns", () => {
    const texts = record.signals.flatMap((s) => [
      s.summary,
      ...("action" in s ? [s.action] : []),
      ...("condition" in s && s.condition ? [s.condition] : []),
    ]);
    const offenders = texts.filter((t) => /\b(he|she|him|her|his|hers|himself|herself)\b/i.test(t));
    expect(offenders).toEqual([]);
  });
});
