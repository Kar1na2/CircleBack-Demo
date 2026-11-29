import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { meetingContextSchema } from "@/lib/meetings/context";
import { isExternalView, type ExternalView } from "@/lib/perspectives/types";
import {
  DRAFT_PROMPT_VERSION,
  draftFactsFor,
  draftInputHash,
  draftProblems,
  draftRecordSchema,
  findAddressingProblems,
  findUnsupportedClaims,
} from "@/lib/server/drafts";
import { findRelativeTimeWords } from "@/lib/server/guards";
import { DEFAULT_MODEL } from "@/lib/server/extraction/anthropic";
import { renderDraftFacts } from "@/lib/server/prompts/draft";
import { fixtureView, readFixture } from "./helpers";
import { FORBIDDEN_WORDS } from "./leak-words";

/** The committed email drafts (fixtures/drafts), which cached mode serves without a key. No network. */

const RUBRIC_LABELS = (meetingContextSchema.parse(readFixture("context", "mtg_interview_tidewater.json")).rubric ?? []).map(
  (r) => r.label,
);
const leakWordsIn = (text: string) =>
  [...FORBIDDEN_WORDS, ...RUBRIC_LABELS].filter((w) => text.toLowerCase().includes(w.toLowerCase()));

function externalView(meetingId: string, attendeeId: string): ExternalView {
  const v = fixtureView(meetingId, attendeeId);
  if (!isExternalView(v)) throw new Error(`${attendeeId} should be external`);
  return v;
}

const files = readdirSync("fixtures/drafts").filter((f) => f.endsWith(".json")).sort();

it("there is a committed draft for each email proposal (Maya → Tom, Sam → Riley)", () => {
  expect(files).toEqual([
    "mtg_interview_tidewater--sam-okafor--riley-tanaka.json",
    "mtg_sales_ledgerline--maya-chen--tom-alvarez.json",
  ]);
});

describe.each(files)("committed draft %s", (file) => {
  const record = draftRecordSchema.parse(readFixture("drafts", file));
  const view = externalView(record.meetingId, record.recipientId);
  const draftFacts = draftFactsFor(view, record.senderId);
  const facts = renderDraftFacts(draftFacts);
  const text = `${record.subject}\n${record.body}`;

  it("is current: its hash is the recipient's external view + sender + draft prompt version + default model", () => {
    expect(record.promptVersion).toBe(DRAFT_PROMPT_VERSION);
    expect(record.model).toBe(DEFAULT_MODEL);
    expect(record.inputHash).toBe(draftInputHash(view, record.senderId, DEFAULT_MODEL));
  });

  it("contains none of the leak-list words (or rubric labels)", () => {
    expect(leakWordsIn(text)).toEqual([]);
  });

  it("passes the runtime checks: right direction, no label words, no evaluative or relative-time words, no date or number outside the view", () => {
    expect(draftProblems(record, draftFacts)).toEqual([]);
  });

  it("names the meeting by weekday or date, never 'today' or 'yesterday', and without a year", () => {
    expect(findRelativeTimeWords(text)).toEqual([]);
    expect(text).toMatch(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|November \d+)\b/);
    expect(text).not.toMatch(/\b20\d\d\b/);
  });

  it("writes the recipient's own commitments as things they mentioned, never 'You will …'", () => {
    expect(text).not.toMatch(/\byou will\b/i);
    expect(facts).toMatch(/ mentioned: /);
    expect(text).toMatch(/\byou mentioned\b/i);
  });

  it("the model's input itself holds none of the leak-list words", () => {
    expect(leakWordsIn(facts)).toEqual([]);
  });
});

describe("draft input", () => {
  it("renders only the recipient's sections, never the transcript (Tom's facts omit what only the transcript says)", () => {
    const facts = renderDraftFacts(draftFactsFor(externalView("mtg_sales_ledgerline", "tom-alvarez"), "maya-chen"));
    expect(facts).toContain("Maya Chen will: Send security questionnaire, by Thursday, November 19 (for Tom Alvarez)");
    expect(facts).toContain("Tom Alvarez mentioned: Send final seat count, by Friday, November 20 (for Maya Chen)");
    expect(facts).toContain("Meeting: Ledgerline pilot — Harbor & Pine, Tuesday, November 17\n");
    expect(facts).not.toContain("volume pricing"); // the distractor line
    expect(facts).not.toContain("Brightspend"); // said in the meeting, but withheld from Tom's view
    expect(facts).not.toContain("eighteen dollars a seat per month"); // walkthrough line, not an item
  });

  it("refuses a sender who isn't another attendee", () => {
    const view = externalView("mtg_sales_ledgerline", "tom-alvarez");
    expect(() => draftFactsFor(view, "tom-alvarez")).toThrow(/not another attendee/);
    expect(() => draftFactsFor(view, "dana-ruiz")).toThrow(/not another attendee/);
  });

  it("rejects a draft written in the wrong direction (the v2 sales draft greeted Maya and signed as Tom)", () => {
    const facts = { from: "Maya Chen", to: "Tom Alvarez" };
    expect(findAddressingProblems("Hi Tom,\n\nThe pilot is agreed.\n\nMaya", facts)).toEqual([]);
    expect(findAddressingProblems("Hi Maya,\n\nThe pilot is agreed.\n\nTom", facts)).toEqual([
      "the greeting doesn't name the recipient (Tom Alvarez)",
      "the greeting names the sender (Maya Chen)",
      "the sign-off isn't the sender (Maya Chen)",
    ]);
  });

  it("flags relative time words, so a draft can be read on any day", () => {
    expect(findRelativeTimeWords("Thanks for meeting today. As I said earlier, this morning works.")).toEqual([
      "today",
      "this morning",
      "earlier",
    ]);
    expect(findRelativeTimeWords("Thanks for meeting on Tuesday, November 17.")).toEqual([]);
  });

  it("flags weekdays, months, digits and currency the facts don't contain", () => {
    const facts = "Maya Chen will: Send security questionnaire, by Thursday, November 19";
    expect(findUnsupportedClaims("I'll send it by Thursday, November 19.", facts)).toEqual([]);
    expect(findUnsupportedClaims("I'll send it Friday for $15 a seat.", facts)).toEqual(["friday", "$", "15"]);
    expect(findUnsupportedClaims("You may want to review it in December.", facts)).toEqual(["december"]);
  });
});
