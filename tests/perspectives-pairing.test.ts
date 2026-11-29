import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildCompare, buildView } from "@/lib/perspectives/view";
import { signalSchema, type CommitmentSignal, type QuestionSignal, type Signal } from "@/lib/signals/schema";
import { fixtureMeetingData, fixtureView, MEETING_IDS, readFixture, VIEWERS } from "./helpers";

/**
 * Black-box tests for question/commitment pairing ("let me check and get back to you"), plus section-level
 * invariants (no duplicates, sort order, evidence integrity). Written from the prompt and CLAUDE.md only:
 * pair when the commitment's owner = the question's directedTo and their evidence segments are within ±2;
 * within one section the pair renders as ONE item (the commitment, with the question attached); across
 * sections each half shows where it belongs; stored signals are never changed.
 */

const evidenceDto = z.object({ segment: z.number().int().nonnegative(), quote: z.string().min(1), timestamp: z.number() });
const itemDto = z.looseObject({ type: z.string(), id: z.string().optional(), evidence: z.array(evidenceDto).optional() });
const viewDto = z.looseObject({
  viewer: z.object({ id: z.string(), name: z.string(), role: z.string(), side: z.enum(["internal", "external"]) }),
  sections: z.array(z.looseObject({ id: z.string(), title: z.string(), items: z.array(itemDto) })),
  transcript: z.array(z.looseObject({ idx: z.number().int(), text: z.string(), timestamp: z.number() })),
});
type View = z.infer<typeof viewDto>;
type Item = z.infer<typeof itemDto>;
const viewOf = (meetingId: string, attendeeId: string): View =>
  viewDto.parse(JSON.parse(JSON.stringify(fixtureView(meetingId, attendeeId))));

const signalsOf = (meetingId: string): Signal[] =>
  z.object({ signals: z.array(signalSchema) }).parse(readFixture("extractions", `${meetingId}.json`)).signals;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const SIGNAL_ID = /^sig_[0-9a-f]{12}$/;
function signalIdsIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === "string" && SIGNAL_ID.test(v)) out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => signalIdsIn(x, out));
  else if (isRecord(v)) Object.values(v).forEach((x) => signalIdsIn(x, out));
  return out;
}
function objectsIn(v: unknown, path = "$", out: { path: string; obj: Record<string, unknown> }[] = []) {
  if (Array.isArray(v)) v.forEach((x, i) => objectsIn(x, `${path}[${i}]`, out));
  else if (isRecord(v)) {
    out.push({ path, obj: v });
    for (const [k, x] of Object.entries(v)) objectsIn(x, `${path}.${k}`, out);
  }
  return out;
}

const sectionTitled = (view: View, want: string | RegExp) => {
  const hits = view.sections.filter((s) => (typeof want === "string" ? s.title === want : want.test(s.title)));
  expect(hits, `${view.viewer.id}: one section titled ${String(want)}`).toHaveLength(1);
  return hits[0];
};

/** The pairing rule, applied to the stored signals. */
function pairsOf(signals: Signal[]): { question: QuestionSignal; commitment: CommitmentSignal }[] {
  const questions = signals.filter((s): s is QuestionSignal => s.type === "question");
  const commitments = signals.filter((s): s is CommitmentSignal => s.type === "commitment");
  return questions.flatMap((question) =>
    commitments
      .filter(
        (c) =>
          question.directedTo !== null &&
          c.owner === question.directedTo &&
          c.evidence.some((ce) => question.evidence.some((qe) => Math.abs(ce.segment - qe.segment) <= 2)),
      )
      .map((commitment) => ({ question, commitment })),
  );
}

/** The "let me check and get back to you" pairs CLAUDE.md's scenarios produce (+ Priya's rollback doc, same rule). */
const PAIRS = [
  { meetingId: "mtg_sales_ledgerline", owner: "maya-chen", asker: "tom-alvarez", needle: /NetSuite/i, questionQuote: "Does it integrate with NetSuite?" },
  { meetingId: "mtg_interview_tidewater", owner: "sam-okafor", asker: "riley-tanaka", needle: /visa/i, questionQuote: "Do you sponsor visas for this role?" },
  { meetingId: "mtg_review_copperleaf", owner: "marcus-webb", asker: "priya-nair", needle: /design/i, questionQuote: "Could we get a designer for the next two sprints?" },
  { meetingId: "mtg_review_copperleaf", owner: "priya-nair", asker: "marcus-webb", needle: /rollback/i, questionQuote: "What's the rollback plan if activation drops?" },
] as const;
type PairCase = (typeof PAIRS)[number];

/** The stored question for a case (by its quote) and the one commitment the rule pairs with it. */
function storedPair(p: PairCase) {
  const pairs = pairsOf(signalsOf(p.meetingId)).filter(({ question }) =>
    question.evidence.some((e) => e.quote.includes(p.questionQuote)),
  );
  expect(pairs, `${p.questionQuote}: exactly one pair`).toHaveLength(1);
  return pairs[0];
}

describe("pairing rule on the stored signals", () => {
  it("finds exactly the scenario pairs and no others", () => {
    const found = MEETING_IDS.flatMap((m) =>
      pairsOf(signalsOf(m)).map(({ question, commitment }) => `${m}: ${question.askedBy}→${question.directedTo} / ${commitment.owner}`),
    );
    const want = PAIRS.map((p) => `${p.meetingId}: ${p.asker}→${p.owner} / ${p.owner}`);
    expect(found.sort()).toEqual(want.slice().sort());
  });

  it.each(PAIRS)("$meetingId: the extraction still stores $owner's question and commitment as separate signals", (p) => {
    const { question, commitment } = storedPair(p);
    expect(question.type).toBe("question");
    expect(question.askedBy).toBe(p.asker);
    expect(question.directedTo).toBe(p.owner);
    expect(commitment.type).toBe("commitment");
    expect(commitment.owner).toBe(p.owner);
    expect(commitment.id).not.toBe(question.id);
    // The question keeps its own evidence; the commitment is not folded into it (or vice versa).
    expect(commitment.evidence.map((e) => e.quote)).not.toContain(p.questionQuote);
  });

  it("the three get-back-to-you questions are stored as deferred", () => {
    for (const p of PAIRS.filter((x) => x.owner !== "priya-nair")) expect(storedPair(p).question.status).toBe("deferred");
  });
});

describe('"Your follow-ups" renders each pair as ONE item: the commitment with the question attached', () => {
  it.each(PAIRS)("$owner's follow-ups list $needle once", (p) => {
    const { question, commitment } = storedPair(p);
    const section = sectionTitled(viewOf(p.meetingId, p.owner), "Your follow-ups");
    const hits = section.items.filter((i) => p.needle.test(JSON.stringify(i)));
    expect(hits, `items mentioning ${String(p.needle)}`).toHaveLength(1);
    const [item] = hits;
    expect(item.type).toBe("commitment");
    expect(item.id).toBe(commitment.id);
    expect(JSON.stringify(item), "carries the question as context").toContain(p.questionQuote);
    // Its own (top-level) evidence is the commitment's, not the question's.
    expect(item.evidence?.map(({ segment, quote }) => ({ segment, quote }))).toEqual(commitment.evidence);
    // The question is not also listed as a separate item in this section.
    expect(section.items.filter((i) => i.id === question.id)).toEqual([]);
  });
});

describe("across sections, each half of a pair still shows where it belongs", () => {
  const QUESTION_ELSEWHERE = [
    { pair: PAIRS[0], viewer: "tom-alvarez", section: "Your questions" },
    { pair: PAIRS[0], viewer: "maya-chen", section: "Deal blockers" },
    { pair: PAIRS[1], viewer: "riley-tanaka", section: "Your questions" },
    { pair: PAIRS[1], viewer: "sam-okafor", section: "Candidate's questions" },
    { pair: PAIRS[3], viewer: "marcus-webb", section: "What you asked for" },
  ] as const;

  it.each(QUESTION_ELSEWHERE)("$viewer's \"$section\" lists the question on its own", ({ pair, viewer, section }) => {
    const { question } = storedPair(pair);
    const items = sectionTitled(viewOf(pair.meetingId, viewer), section).items.filter((i) => i.id === question.id);
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe("question");
    expect(items[0].evidence?.[0]?.quote).toContain(pair.questionQuote);
  });

  const COMMITMENT_ELSEWHERE: { pair: PairCase; viewer: string; section: string | RegExp }[] = [
    { pair: PAIRS[0], viewer: "tom-alvarez", section: /^What .+ owes you$/ },
    { pair: PAIRS[1], viewer: "riley-tanaka", section: "Next steps" },
    { pair: PAIRS[2], viewer: "priya-nair", section: "Waiting on others" },
  ];

  it.each(COMMITMENT_ELSEWHERE)("$viewer's $section lists the commitment", ({ pair, viewer, section }) => {
    const { commitment } = storedPair(pair);
    const items = sectionTitled(viewOf(pair.meetingId, viewer), section).items.filter((i) => i.id === commitment.id);
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe("commitment");
  });
});

describe.each(VIEWERS)("section invariants %s / %s", (meetingId, attendeeId) => {
  const view = viewOf(meetingId, attendeeId);
  const pairs = pairsOf(signalsOf(meetingId));

  it("no section lists the same signal in two items", () => {
    const dupes: string[] = [];
    for (const s of view.sections) {
      const seen = new Map<string, number>();
      s.items.forEach((item, i) => {
        for (const id of signalIdsIn(item)) {
          const first = seen.get(id);
          if (first !== undefined) dupes.push(`${s.title}: ${id} in items ${first} and ${i}`);
          else seen.set(id, i);
        }
      });
    }
    expect(dupes).toEqual([]);
  });

  it("no section shows both halves of a pair as separate items", () => {
    const split = view.sections.flatMap((s) => {
      const top = new Set(s.items.map((i) => i.id));
      return pairs.filter((p) => top.has(p.question.id) && top.has(p.commitment.id)).map((p) => `${s.title}: ${p.question.id}`);
    });
    expect(split).toEqual([]);
  });

  it("items are sorted by first evidence timestamp (items without top-level evidence are skipped)", () => {
    const unsorted: string[] = [];
    for (const s of view.sections) {
      const stamps = s.items.flatMap((i: Item) => (i.evidence && i.evidence.length > 0 ? [i.evidence[0].timestamp] : []));
      stamps.forEach((t, i) => {
        if (i > 0 && t < stamps[i - 1]) unsorted.push(`${s.title}: ${stamps[i - 1]} before ${t}`);
      });
    }
    expect(unsorted).toEqual([]);
  });

  it("every evidence entry quotes its transcript segment verbatim and carries that segment's timestamp", () => {
    const bad: string[] = [];
    for (const { path, obj } of objectsIn(view.sections)) {
      if (!("quote" in obj) || !("segment" in obj)) continue;
      const seg = view.transcript.find((t) => t.idx === obj.segment);
      if (!seg) bad.push(`${path}: no segment ${String(obj.segment)}`);
      else if (typeof obj.quote !== "string" || !seg.text.includes(obj.quote)) bad.push(`${path}: quote not in segment ${seg.idx}`);
      else if (obj.timestamp !== seg.timestamp) bad.push(`${path}: timestamp ${String(obj.timestamp)} ≠ ${seg.timestamp}`);
    }
    expect(bad).toEqual([]);
  });
});

describe.each(MEETING_IDS)("projection leaves the stored data alone: %s", (meetingId) => {
  it("building every view and the compare payload does not mutate the loaded meeting data", () => {
    const data = fixtureMeetingData(meetingId);
    const before = structuredClone(data);
    const viewers = VIEWERS.filter(([m]) => m === meetingId).map(([, a]) => a);
    for (const a of viewers) buildView(data, a);
    buildCompare(data, []);
    expect(data).toEqual(before);
    // Rebuilt from the same (already used) data, each view is still exactly the fresh one.
    for (const a of viewers) expect(buildView(data, a)).toEqual(fixtureView(meetingId, a));
  });

  it("the committed extraction file is unchanged by building views", () => {
    const before = readFixture("extractions", `${meetingId}.json`);
    for (const [m, a] of VIEWERS) if (m === meetingId) fixtureView(m, a);
    expect(readFixture("extractions", `${meetingId}.json`)).toEqual(before);
  });
});
