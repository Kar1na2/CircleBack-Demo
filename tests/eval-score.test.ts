import { describe, expect, it } from "vitest";
import { expectedFileSchema } from "@/lib/eval/expected";
import { scoreExtraction } from "@/lib/eval/score";
import type { Signal } from "@/lib/signals/schema";
import { fixtureInput, readFixture, segmentIdx } from "./helpers";

const input = fixtureInput("mtg_review_copperleaf");
const expected = expectedFileSchema.parse(readFixture("expected", "mtg_review_copperleaf.json"));
const seg = (needle: string) => segmentIdx(input, needle);

const ev = (needle: string) => [{ segment: seg(needle), quote: needle }];

/** A hand-written, fully correct signal set for the review meeting. */
const perfect: Signal[] = [
  { id: "sig_000000000001", type: "concern", summary: "Marcus raised workspace migration risk.", evidence: ev("My concern is migrating existing workspaces"), raisedBy: "marcus-webb", topic: "risk", status: "open", resolutionEvidence: [] },
  { id: "sig_000000000002", type: "question", summary: "Marcus asked for the rollback plan.", evidence: ev("What's the rollback plan if activation drops?"), askedBy: "marcus-webb", directedTo: "priya-nair", status: "unanswered", answerEvidence: [] },
  { id: "sig_000000000003", type: "commitment", summary: "Priya will send a rollback plan doc.", evidence: ev("rollback plan doc to you by Tuesday"), owner: "priya-nair", beneficiary: "marcus-webb", action: "Send rollback plan doc", due: "2026-11-24", strength: "firm", condition: null },
  { id: "sig_000000000004", type: "decision", summary: "Q1 headcount waits on full-beta activation numbers.", evidence: ev("before we commit Q1 headcount to it"), decidedBy: ["dana-ruiz"], status: "conditional", condition: "Full-beta activation numbers" },
  { id: "sig_000000000005", type: "decision", summary: "Beta expands to 20% of new signups.", evidence: ev("expand the beta to twenty percent of new signups"), decidedBy: ["dana-ruiz"], status: "made", condition: null },
  { id: "sig_000000000006", type: "question", summary: "Priya asked for a designer.", evidence: ev("Could we get a designer for the next two sprints?"), askedBy: "priya-nair", directedTo: "marcus-webb", status: "deferred", answerEvidence: ev("check with the design lead") },
  { id: "sig_000000000007", type: "commitment", summary: "Marcus will check with the design lead.", evidence: ev("check with the design lead"), owner: "marcus-webb", beneficiary: "priya-nair", action: "Check designer availability with design lead", due: null, strength: "firm", condition: null },
  { id: "sig_000000000008", type: "commitment", summary: "Dana will loop in sales leadership.", evidence: ev("loop in sales leadership"), owner: "dana-ruiz", beneficiary: null, action: "Loop in sales leadership", due: null, strength: "firm", condition: null },
];

const score = (signals: Signal[]) =>
  scoreExtraction({ meetingId: "mtg_review_copperleaf", expected, signals, attendees: input.attendees, segments: input.segments });

describe("scoreExtraction", () => {
  it("passes a correct signal set", () => {
    const report = score(perfect);
    expect(report.items.map((r) => r.failures)).toEqual(expected.items.map(() => []));
    expect(report.extras).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("reports wrong fields and missing items", () => {
    const wrong = perfect.map((s) => (s.type === "commitment" && s.owner === "priya-nair" ? { ...s, due: "2026-11-23", strength: "tentative" as const } : s));
    const report = score(wrong.filter((s) => s.id !== "sig_000000000005"));
    expect(report.passed).toBe(false);
    const failures = report.items.flatMap((r) => r.failures);
    expect(failures).toContain("due: expected 2026-11-24, got 2026-11-23");
    expect(failures).toContain("strength: expected firm, got tentative");
    expect(failures.some((f) => f.startsWith("no decision quotes"))).toBe(true);
  });

  it("fails when any evidence cites the distractor, and lists unmatched signals as extras", () => {
    const distractor: Signal = { id: "sig_000000000009", type: "commitment", summary: "Marcus suggested rebuilding settings.", evidence: ev("rebuild the whole settings page"), owner: "marcus-webb", beneficiary: null, action: "Rebuild settings page", due: null, strength: "tentative", condition: null };
    const report = score([...perfect, distractor]);
    expect(report.distractorHits).toEqual([{ needle: "rebuild the whole settings page", signalIds: ["sig_000000000009"] }]);
    expect(report.extras.map((s) => s.id)).toEqual(["sig_000000000009"]);
    expect(report.passed).toBe(false);
  });

  it("needs the quote itself to contain quoteIncludes: the right segment with another part of it doesn't match", () => {
    const line = seg("My concern is migrating existing workspaces");
    const elsewhere = perfect.map((s) =>
      s.type === "concern" ? { ...s, evidence: [{ segment: line, quote: "that's a support nightmare" }] } : s,
    );
    const report = score(elsewhere);
    expect(report.items.flatMap((r) => r.failures)).toEqual(['no concern quotes "My concern is migrating existing workspaces"']);
    expect(report.passed).toBe(false);
  });

  it("checks decidedBy as a set", () => {
    const both = perfect.map((s) => (s.id === "sig_000000000005" && s.type === "decision" ? { ...s, decidedBy: ["dana-ruiz", "marcus-webb"] } : s));
    expect(score(both).items.flatMap((r) => r.failures)).toEqual(["decidedBy: expected [dana-ruiz], got [dana-ruiz,marcus-webb]"]);
  });
});
