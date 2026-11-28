import { describe, expect, it } from "vitest";
import { canonicalJson, computeInputHash } from "@/lib/server/extraction/input";
import {
  EXTRACTION_SYSTEM_PROMPT,
  PROMPT_VERSION,
  buildExtractionUserPrompt,
  deadlineCalendar,
  localDateTime,
} from "@/lib/server/prompts/extraction";
import { BANNED_EVALUATIVE_TERMS } from "@/lib/server/guards";
import { MEETING_IDS, fixtureInput } from "./helpers";

describe("deadline calendar", () => {
  const firstAfter = (localDate: string, weekday: string) =>
    deadlineCalendar(localDate).slice(1).find((d) => d.weekday === weekday)?.date;

  it("resolves the CLAUDE.md deadlines from each meeting's local date", () => {
    expect(localDateTime(fixtureInput("mtg_sales_ledgerline").createdAt)).toEqual({ date: "2026-11-17", time: "10:00" });
    expect(firstAfter("2026-11-17", "Thursday")).toBe("2026-11-19");
    expect(firstAfter("2026-11-17", "Friday")).toBe("2026-11-20");
    expect(firstAfter("2026-11-18", "Tuesday")).toBe("2026-11-24");
    expect(firstAfter("2026-11-19", "Wednesday")).toBe("2026-11-25");
  });

  it("covers the meeting day plus 14 days, crossing month ends", () => {
    const cal = deadlineCalendar("2026-11-19");
    expect(cal).toHaveLength(15);
    expect(cal[0]).toEqual({ date: "2026-11-19", weekday: "Thursday" });
    expect(cal[14]).toEqual({ date: "2026-12-03", weekday: "Thursday" });
  });
});

describe("user prompt", () => {
  it.each(MEETING_IDS)("%s lists every segment once, by attendee id", (id) => {
    const input = fixtureInput(id);
    const prompt = buildExtractionUserPrompt(input);
    for (const s of input.segments) {
      expect(prompt).toContain(`[${s.idx}] `);
      expect(prompt).toContain(`${s.attendeeId}: ${s.text}`);
    }
    for (const a of input.attendees) expect(prompt).toContain(`- ${a.id}: `);
  });

  it("includes the rubric only for the interview", () => {
    expect(buildExtractionUserPrompt(fixtureInput("mtg_interview_tidewater"))).toContain("- product_judgment: Product judgment and tradeoffs");
    expect(buildExtractionUserPrompt(fixtureInput("mtg_sales_ledgerline"))).not.toContain("Rubric");
  });

  it("names every banned term in the system prompt", () => {
    for (const term of BANNED_EVALUATIVE_TERMS) expect(EXTRACTION_SYSTEM_PROMPT).toContain(term);
  });
});

describe("computeInputHash", () => {
  const input = fixtureInput("mtg_review_copperleaf");
  const base = computeInputHash(input, PROMPT_VERSION, "claude-sonnet-5-5");

  it("is a sha256 hex digest and deterministic", () => {
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(computeInputHash(fixtureInput("mtg_review_copperleaf"), PROMPT_VERSION, "claude-sonnet-5-5")).toBe(base);
  });

  it("changes with the transcript, the context, the prompt version and the model", () => {
    const edited = { ...input, segments: input.segments.map((s, i) => (i === 3 ? { ...s, text: `${s.text}!` } : s)) };
    expect(computeInputHash(edited, PROMPT_VERSION, "claude-sonnet-5-5")).not.toBe(base);
    expect(computeInputHash({ ...input, internalDomain: "other.example" }, PROMPT_VERSION, "claude-sonnet-5-5")).not.toBe(base);
    expect(computeInputHash(input, `${PROMPT_VERSION}-x`, "claude-sonnet-5-5")).not.toBe(base);
    expect(computeInputHash(input, PROMPT_VERSION, "claude-opus-5-5")).not.toBe(base);
  });

  it("doesn't depend on object key order", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  });
});
