import { describe, expect, it } from "vitest";
import {
  INTERNAL_ONLY_FIELDS,
  externalItemSchema,
  externalViewSchema,
  isExternalView,
  type EvidenceRef,
  type ExternalCommitmentItem,
  type ExternalConcernItem,
  type ExternalDecisionItem,
  type ExternalItem,
  type ExternalQuestionItem,
  type ExternalView,
  type InternalCommitmentItem,
} from "@/lib/perspectives/types";
import type { CommitmentSignal, ConcernSignal, DecisionSignal, QuestionSignal } from "@/lib/signals/schema";
import { fixtureView } from "./helpers";

/**
 * The leak is impossible at the type level: each assignment below that would put internal-only data into an
 * external DTO is marked @ts-expect-error, so `pnpm typecheck` FAILS if any of them ever compiles.
 * This function is never called; it exists for the compiler.
 */
export function compileTimeLeakChecks(
  c: CommitmentSignal,
  d: DecisionSignal,
  q: QuestionSignal,
  k: ConcernSignal,
  internal: InternalCommitmentItem,
  evidence: EvidenceRef[],
): unknown[] {
  const commitment: ExternalCommitmentItem = {
    type: "commitment",
    id: c.id,
    owner: c.owner,
    beneficiary: c.beneficiary,
    action: c.action,
    due: c.due,
    evidence,
  };
  const decision: ExternalDecisionItem = { type: "decision", id: d.id, summary: d.summary, status: "Agreed", evidence };
  const question: ExternalQuestionItem = { type: "question", id: q.id, status: "Still open", evidence, answerEvidence: [] };
  const concern: ExternalConcernItem = { type: "concern", id: k.id, status: "Answered", evidence, resolutionEvidence: [] };

  // @ts-expect-error -- strength is internal-only
  const withStrength: ExternalCommitmentItem = { ...commitment, strength: c.strength };
  // @ts-expect-error -- condition is internal-only
  const withCondition: ExternalCommitmentItem = { ...commitment, condition: c.condition };
  // @ts-expect-error -- an external commitment has no summary
  const withSummary: ExternalCommitmentItem = { ...commitment, summary: c.summary };
  // @ts-expect-error -- spreading a whole signal into an external item does not compile
  const spreadSignal: ExternalCommitmentItem = { ...c, evidence };
  // @ts-expect-error -- an internal item is not an external item
  const internalAsExternal: ExternalItem = internal;
  // @ts-expect-error -- a stored signal is not an external item
  const signalAsExternal: ExternalItem = c;
  // @ts-expect-error -- a decision's condition is internal-only
  const decisionCondition: ExternalDecisionItem = { ...decision, condition: d.condition };
  // @ts-expect-error -- the raw decision status ("conditional") never reaches an external viewer
  const rawDecisionStatus: ExternalDecisionItem = { ...decision, status: d.status };
  // @ts-expect-error -- who decided is internal-only
  const decisionBy: ExternalDecisionItem = { ...decision, decidedBy: d.decidedBy };
  // @ts-expect-error -- an external question has no summary
  const questionSummary: ExternalQuestionItem = { ...question, summary: q.summary };
  // @ts-expect-error -- a concern's topic (e.g. competition) never reaches an external viewer
  const concernTopic: ExternalConcernItem = { ...concern, topic: k.topic };
  // @ts-expect-error -- rubric fields never reach an external viewer
  const rubric: ExternalQuestionItem = { ...question, rubricKey: "ownership" };
  // @ts-expect-error -- an external section has no emphasis and holds only external items
  const section: ExternalView["sections"][number] = { id: "x", title: "x", emphasis: null, items: [internal] };
  // @ts-expect-error -- external views have no banner
  const banner: Pick<ExternalView, "banner"> = { banner: "x" };

  return [
    commitment,
    decision,
    question,
    concern,
    withStrength,
    withCondition,
    withSummary,
    spreadSignal,
    internalAsExternal,
    signalAsExternal,
    decisionCondition,
    rawDecisionStatus,
    decisionBy,
    questionSummary,
    concernTopic,
    rubric,
    section,
    banner,
  ];
}

describe("external DTO schemas (runtime twin of the type-level barrier)", () => {
  it("declare no internal-only field (summary only on decisions)", () => {
    for (const option of externalItemSchema.options) {
      const keys = Object.keys(option.shape);
      const allowed = option.shape.type.value === "decision" ? ["summary"] : [];
      const leaked = keys.filter((k) => (INTERNAL_ONLY_FIELDS as readonly string[]).includes(k) && !allowed.includes(k));
      expect(leaked, option.shape.type.value).toEqual([]);
    }
  });

  it("reject an unknown key instead of passing it through", () => {
    const tom = fixtureView("mtg_sales_ledgerline", "tom-alvarez");
    if (!isExternalView(tom)) throw new Error("Tom should be external");
    const item = tom.sections.flatMap((s) => s.items).find((i) => i.type === "commitment");
    expect(item).toBeDefined();
    expect(() => externalItemSchema.parse({ ...item, strength: "tentative" })).toThrow();

    const tampered = structuredClone(tom) as unknown as { sections: { items: Record<string, unknown>[] }[] };
    tampered.sections[0].items[0].condition = "CFO approval";
    expect(() => externalViewSchema.parse(tampered)).toThrow();
    expect(() => externalViewSchema.parse({ ...tom, banner: "x" })).toThrow();
  });
});
