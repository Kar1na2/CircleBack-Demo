import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BANNED_EVALUATIVE_TERMS, findBannedTerms } from "@/lib/server/guards";
import { signalSchema, type Signal } from "@/lib/signals/schema";
import { fixtureView, readFixture } from "./helpers";
import { SCENARIO_LINES } from "./scenario-lines";

/**
 * Black-box guard tests for the interview perspectives, from CLAUDE.md only: hard rules (no scoring, rating,
 * recommendation, emotion or confidence inference), the interviewer section list and banner, and scenario C
 * (product judgment is never discussed; the hedged distractor must not become anything).
 */

const MEETING = "mtg_interview_tidewater";
const BANNER = "Evidence only — no scores, ratings, recommendations, or emotion inference.";
const NOT_DISCUSSED = "Not discussed — probe in next round";
/** CLAUDE.md hard rule: no emotion, sentiment, mood, tone or engagement detection (confidence/hesitation are banned terms). */
const AFFECT_VOCABULARY = /\b(emotions?|emotional(ly)?|sentiments?|moods?|tones?|engag(ed|ement))\b/i;

const viewDto = z.looseObject({
  viewer: z.object({ id: z.string(), name: z.string(), role: z.string(), side: z.enum(["internal", "external"]) }),
  banner: z.string().optional(),
  sections: z.array(
    z.looseObject({ id: z.string(), title: z.string(), items: z.array(z.looseObject({ type: z.string(), id: z.string().optional() })) }),
  ),
  transcript: z.array(z.looseObject({ idx: z.number().int(), text: z.string(), timestamp: z.number() })),
});
type View = z.infer<typeof viewDto>;
const viewOf = (attendeeId: string): View => viewDto.parse(JSON.parse(JSON.stringify(fixtureView(MEETING, attendeeId))));

const SIGNALS: Signal[] = z
  .object({ signals: z.array(signalSchema) })
  .parse(readFixture("extractions", `${MEETING}.json`)).signals;
const RUBRIC = z
  .object({ rubric: z.array(z.object({ key: z.string(), label: z.string() })) })
  .parse(readFixture("context", `${MEETING}.json`)).rubric;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every key and string value at any depth, with its path. */
function textsIn(v: unknown, path = "$", out: { path: string; text: string }[] = []) {
  if (typeof v === "string") out.push({ path, text: v });
  else if (Array.isArray(v)) v.forEach((x, i) => textsIn(x, `${path}[${i}]`, out));
  else if (isRecord(v))
    for (const [k, x] of Object.entries(v)) {
      out.push({ path: `${path} (key)`, text: k });
      textsIn(x, `${path}.${k}`, out);
    }
  return out;
}

/** Every object at any depth. */
function objectsIn(v: unknown, out: Record<string, unknown>[] = []) {
  if (Array.isArray(v)) v.forEach((x) => objectsIn(x, out));
  else if (isRecord(v)) {
    out.push(v);
    Object.values(v).forEach((x) => objectsIn(x, out));
  }
  return out;
}

const quotesIn = (v: unknown): string[] =>
  objectsIn(v).flatMap((o) => (typeof o.quote === "string" ? [o.quote] : []));

const bannedOffenders = (v: unknown) =>
  textsIn(v)
    .map(({ path, text }) => ({ path, text, terms: findBannedTerms(text) }))
    .filter((o) => o.terms.length > 0);

const affectOffenders = (v: unknown) => textsIn(v).filter(({ text }) => AFFECT_VOCABULARY.test(text));

describe("interviewer view (Sam Okafor)", () => {
  const view = viewOf("sam-okafor");

  it("is the interviewer perspective and carries CLAUDE.md's banner verbatim", () => {
    expect(view.viewer).toMatchObject({ id: "sam-okafor", role: "interviewer", side: "internal" });
    expect(view.banner).toBe(BANNER);
  });

  it("the banner itself would trip the guard, so it must stay a separate field (the section check is not vacuous)", () => {
    expect(findBannedTerms(BANNER).length).toBeGreaterThan(0);
    expect(findBannedTerms(BANNED_EVALUATIVE_TERMS.join(" "))).toEqual([...BANNED_EVALUATIVE_TERMS]);
  });

  it("JSON.stringify(view.sections) contains none of the banned evaluative terms", () => {
    expect(findBannedTerms(JSON.stringify(view.sections))).toEqual([]);
  });

  it("no key or string value anywhere in the sections contains a banned evaluative term", () => {
    expect(bannedOffenders(view.sections)).toEqual([]);
  });

  it("the banner appears only as the separate banner field, never inside sections", () => {
    expect(JSON.stringify(view.sections)).not.toContain(BANNER);
  });

  it("outside the banner and the verbatim transcript, nothing carries a banned term either", () => {
    const rest = { ...view, banner: undefined, transcript: undefined };
    expect(bannedOffenders(rest)).toEqual([]);
  });

  it("sections use no emotion, sentiment, mood, tone or engagement vocabulary", () => {
    expect(affectOffenders(view.sections)).toEqual([]);
  });

  it("no concern raised by the interviewer is shown (CLAUDE.md validation step 4)", () => {
    const concernIds = view.sections.flatMap((s) => s.items).filter((i) => i.type === "concern").map((i) => i.id);
    const raisedByInternal = SIGNALS.filter((s) => s.type === "concern" && s.raisedBy === "sam-okafor").map((s) => s.id);
    expect(concernIds.filter((id) => id !== undefined && raisedByInternal.includes(id))).toEqual([]);
  });

  describe("Rubric coverage", () => {
    const sections = view.sections.filter((s) => s.title === "Rubric coverage");
    const items = sections[0]?.items ?? [];
    const mentions = (item: unknown, r: { key: string; label: string }) => {
      const s = JSON.stringify(item);
      return s.includes(JSON.stringify(r.key)) || s.includes(r.label);
    };

    it("exists once", () => {
      expect(sections).toHaveLength(1);
    });

    it("lists every rubric key from the context exactly once, in rubric order, and nothing else", () => {
      expect(RUBRIC.length).toBe(4);
      expect(items).toHaveLength(RUBRIC.length);
      RUBRIC.forEach((r, i) => {
        expect(items.filter((it) => mentions(it, r)), `items mentioning ${r.key}`).toHaveLength(1);
        expect(mentions(items[i], r), `item ${i} is ${r.key}`).toBe(true);
      });
    });

    it("a covered key shows the quotes of its coverage signals and is not marked as not discussed", () => {
      const coveredKeys = new Set(SIGNALS.flatMap((s) => (s.type === "coverage" ? [s.rubricKey] : [])));
      expect([...coveredKeys].sort()).toEqual(["collaboration", "debugging", "ownership"]);
      for (const r of RUBRIC.filter((r) => coveredKeys.has(r.key))) {
        const item = items.find((it) => mentions(it, r));
        const want = SIGNALS.flatMap((s) => (s.type === "coverage" && s.rubricKey === r.key ? s.evidence.map((e) => e.quote) : []));
        expect(quotesIn(item).sort(), r.key).toEqual(want.sort());
        expect(JSON.stringify(item), r.key).not.toContain("Not discussed");
      }
    });

    it('product_judgment ("Product judgment and tradeoffs") shows "Not discussed — probe in next round" with no quotes', () => {
      const r = RUBRIC.find((x) => x.key === "product_judgment");
      expect(r?.label).toBe("Product judgment and tradeoffs");
      if (!r) return;
      const item = items.find((it) => mentions(it, r));
      expect(item).toBeDefined();
      expect(textsIn(item).some(({ text }) => text.includes(NOT_DISCUSSED))).toBe(true);
      expect(quotesIn(item)).toEqual([]);
      expect(objectsIn(item).filter((o) => "segment" in o || "quote" in o)).toEqual([]);
      expect(SIGNALS.filter((s) => s.type === "coverage" && s.rubricKey === "product_judgment")).toEqual([]);
    });
  });
});

describe("candidate view (Riley Tanaka)", () => {
  const view = viewOf("riley-tanaka");

  it("sections contain none of the banned evaluative terms", () => {
    expect(findBannedTerms(JSON.stringify(view.sections))).toEqual([]);
    expect(bannedOffenders(view.sections)).toEqual([]);
  });

  it("sections use no emotion, sentiment, mood, tone or engagement vocabulary", () => {
    expect(affectOffenders(view.sections)).toEqual([]);
  });
});

describe("the hedged distractor (scenario C) produces nothing about confidence or delivery", () => {
  const distractor = SCENARIO_LINES.find((s) => s.meetingId === MEETING)?.distractor;

  it.each(["sam-okafor", "riley-tanaka"])("%s: no section cites the distractor segment or its words", (attendeeId) => {
    expect(distractor).toBeDefined();
    if (!distractor) return;
    const view = viewOf(attendeeId);
    const segs = view.transcript.filter((t) => t.text === distractor.text).map((t) => t.idx);
    expect(segs).toHaveLength(1);
    const citing = objectsIn(view.sections).filter((o) => o.segment === segs[0]);
    expect(citing).toEqual([]);
    const text = JSON.stringify(view.sections).toLowerCase();
    for (const fragment of ["error logs", "not totally sure", "um, i think", "start by reading"]) {
      expect(text, fragment).not.toContain(fragment);
    }
  });
});
