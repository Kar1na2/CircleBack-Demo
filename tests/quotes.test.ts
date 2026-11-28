import { describe, expect, it } from "vitest";
import { locateQuote, normalizeForMatch, quoteWordCount } from "@/lib/signals/quotes";

describe("normalizeForMatch", () => {
  it("folds case, whitespace runs and curly quotes", () => {
    expect(normalizeForMatch("  I’ll  SEND\n“the” doc ")).toBe(`i'll send "the" doc`);
  });
});

describe("locateQuote", () => {
  const segment = "Maybe. I'd have to run that by our CFO before I can say yes.";

  it("finds a verbatim span and returns the exact source text", () => {
    expect(locateQuote(segment, "I'd have to run that by our CFO")).toEqual({
      start: 7,
      end: 38,
      text: "I'd have to run that by our CFO",
    });
  });

  it("matches across case, curly apostrophes and extra whitespace, returning the original span", () => {
    const found = locateQuote(segment, "i’d  HAVE to run   that");
    expect(found?.text).toBe("I'd have to run that");
  });

  it("maps spans correctly when the segment itself has curly quotes and double spaces", () => {
    const text = "So  we’re agreed on a pilot.";
    const found = locateQuote(text, "we're agreed on");
    expect(found?.text).toBe("we’re agreed on");
    expect(text.slice(found!.start, found!.end)).toBe("we’re agreed on");
  });

  it("rejects paraphrases, ellipses and text joined from elsewhere", () => {
    expect(locateQuote(segment, "I would have to run that by our CFO")).toBeNull();
    expect(locateQuote(segment, "I'd have to … CFO")).toBeNull();
    expect(locateQuote(segment, "say yes. Does it integrate")).toBeNull();
    expect(locateQuote(segment, "   ")).toBeNull();
  });
});

it("counts quote words, ignoring punctuation-only tokens", () => {
  expect(quoteWordCount("Yes — that works")).toBe(3);
  expect(quoteWordCount("Maybe.")).toBe(1);
});
