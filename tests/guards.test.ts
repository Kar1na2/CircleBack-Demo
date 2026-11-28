import { describe, expect, it } from "vitest";
import { BANNED_EVALUATIVE_TERMS, findBannedTerms, findForbiddenActionWords } from "@/lib/server/guards";

describe("findBannedTerms", () => {
  it("has exactly the CLAUDE.md list", () => {
    expect([...BANNED_EVALUATIVE_TERMS]).toEqual([
      "strong", "weak", "confident", "nervous", "hesitant", "unsure", "impressive", "excellent",
      "poor", "fit", "score", "rating", "recommend", "hire", "red flag",
    ]);
  });

  it.each([
    ["Riley gave a strong answer", "strong"],
    ["Riley spoke confidently", "confident"],
    ["Riley showed confidence", "confident"],
    ["Seemed nervous about on-call", "nervous"],
    ["Riley hesitated before answering", "hesitant"],
    ["Riley was unsure", "unsure"],
    ["Impressed by the migration", "impressive"],
    ["A good fit for the team", "fit"],
    ["Scored well on debugging", "score"],
    ["Rated 4 of 5", "rating"],
    ["Sam recommended moving forward", "recommend"],
    ["Would hire", "hire"],
    ["One red-flag moment", "red flag"],
    ["Two RED FLAGS", "red flag"],
  ])("flags %j", (text, term) => {
    expect(findBannedTerms(text)).toContain(term);
  });

  it.each([
    "Riley described the benefit of idempotency keys",
    "Sam will share the scoreboard link",
    "Sam will check visa sponsorship with recruiting",
    "Riley asked about context-switching between projects",
    "Riley described working with the support lead",
    "Riley is not sure yet",
  ])("does not flag neutral text %j", (text) => {
    expect(findBannedTerms(text)).toEqual([]);
  });
});

describe("findForbiddenActionWords", () => {
  it.each([
    ["Maybe send pricing", "maybe"],
    ["Probably confirm seats", "probably"],
    ["Send doc if approved", "if"],
    ["Confirm, depending on CFO", "depends"],
    ["Tentatively schedule pilot", "tentative"],
    ["Might send questionnaire", "might"],
  ])("flags %j", (action, word) => {
    expect(findForbiddenActionWords(action)).toContain(word);
  });

  it.each(["Send security questionnaire", "Confirm NetSuite integration", "Verify dependency list", "Send final seat count"])(
    "accepts %j",
    (action) => {
      expect(findForbiddenActionWords(action)).toEqual([]);
    },
  );
});
