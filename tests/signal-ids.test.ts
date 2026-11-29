import { describe, expect, it } from "vitest";
import { extractionRecordSchema, validateRawOutput } from "@/lib/server/extraction/record";
import { signalId, signalIdKey, validateCandidates } from "@/lib/server/extraction/validate";
import { fixtureInput, MEETING_IDS, readFixture, segmentIdx } from "./helpers";

/**
 * Signal ids come from (type, sorted evidence segment indexes, primary person), never from wording, so a
 * re-extraction that only rewords keeps every id and every link to it.
 */
describe.each(MEETING_IDS)("ids for %s", (meetingId) => {
  const input = fixtureInput(meetingId);
  const record = extractionRecordSchema.parse(readFixture("extractions", `${meetingId}.json`));

  it("stay identical when only summary and action wording changes", () => {
    let n = 0;
    const reword = <T extends { summary: string }>(item: T): T => ({ ...item, summary: `Restated summary number ${++n} for this test.` });
    const raw = structuredClone(record.raw);
    const reworded = {
      ...raw,
      commitments: raw.commitments.map((c) => ({ ...reword(c), action: `Handle follow-up item ${n}` })),
      decisions: raw.decisions.map(reword),
      questions: raw.questions.map(reword),
      concerns: raw.concerns.map(reword),
      coverage: raw.coverage.map(reword),
    };

    const before = validateRawOutput(input, raw);
    const after = validateRawOutput(input, reworded);
    expect(after.rejected).toEqual(before.rejected);
    expect(after.signals.map((s) => s.summary)).not.toEqual(before.signals.map((s) => s.summary));
    expect(after.signals.map((s) => s.id)).toEqual(before.signals.map((s) => s.id));
    expect(before.signals.map((s) => s.id)).toEqual(record.signals.map((s) => s.id));
  });

  it("are unique within the meeting", () => {
    const ids = record.signals.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("what an id depends on", () => {
  const sales = fixtureInput("mtg_sales_ledgerline");
  const seg = (needle: string) => segmentIdx(sales, needle);
  const commitment = (over: Record<string, unknown> = {}) => ({
    type: "commitment",
    owner: "maya-chen",
    beneficiary: "tom-alvarez",
    action: "Send security questionnaire",
    summary: "Maya will send the security questionnaire to Tom by Thursday.",
    due: "2026-11-19",
    strength: "firm",
    condition: null,
    evidence: [{ segment: seg("security questionnaire by Thursday"), quote: "I'll send over our security questionnaire" }],
    ...over,
  });
  const idOf = (c: unknown) => {
    const { signals, rejected } = validateCandidates(sales, [c]);
    expect(rejected).toEqual([]);
    return signals[0].id;
  };

  it("not the quote span, the due date or the beneficiary", () => {
    const base = idOf(commitment());
    expect(idOf(commitment({ evidence: [{ segment: seg("security questionnaire by Thursday"), quote: "security questionnaire by Thursday" }] }))).toBe(base);
    expect(idOf(commitment({ due: null, beneficiary: null }))).toBe(base);
  });

  it("the evidence segments (as a sorted set), the type and the primary person", () => {
    const base = idOf(commitment());
    const other = { segment: seg("final seat count by Friday"), quote: "I'll get you our final seat count" };
    const withTwo = idOf(commitment({ evidence: [commitment().evidence[0], other] }));
    expect(withTwo).not.toBe(base);
    expect(idOf(commitment({ evidence: [other, commitment().evidence[0]] }))).toBe(withTwo);
    expect(idOf(commitment({ owner: "tom-alvarez" }))).not.toBe(base);
    const draft = { ...commitment(), evidence: [{ segment: 30, quote: "x" }] } as Parameters<typeof signalIdKey>[0];
    expect(signalIdKey(draft)).toBe("commitment|30|maya-chen");
    expect(signalId({ ...draft, type: "question", askedBy: "maya-chen" } as unknown as typeof draft)).not.toBe(signalId(draft));
  });

  it("two different commitments by one person in one line keep distinct ids", () => {
    const { signals, rejected } = validateCandidates(sales, [
      commitment(),
      commitment({ action: "Start the vendor security review", summary: "Maya will start the vendor security review for Tom." }),
    ]);
    expect(rejected).toEqual([]);
    expect(signals).toHaveLength(2);
    expect(signals[0].id).not.toBe(signals[1].id);
    expect(signals[0].id).toBe(signalId(signals[0]));
    expect(signals[1].id).toBe(signalId(signals[1], 2));
  });
});
