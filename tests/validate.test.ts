import { describe, expect, it } from "vitest";
import { validateCandidates, signalId, isNearDuplicate } from "@/lib/server/extraction/validate";
import { fixtureInput, segmentIdx } from "./helpers";

const sales = fixtureInput("mtg_sales_ledgerline");
const interview = fixtureInput("mtg_interview_tidewater");

const seg = (needle: string) => segmentIdx(sales, needle);
const iseg = (needle: string) => segmentIdx(interview, needle);

const mayaCommitment = () => ({
  type: "commitment",
  owner: "maya-chen",
  beneficiary: "tom-alvarez",
  action: "Send security questionnaire",
  summary: "Maya will send the security questionnaire to Tom by Thursday.",
  due: "2026-11-19",
  strength: "firm",
  condition: null,
  evidence: [{ segment: seg("security questionnaire by Thursday"), quote: "I’ll send over our security questionnaire" }],
});

describe("validateCandidates: accepted signals", () => {
  it("accepts a valid commitment, stores the exact source span and a stable id", () => {
    const { signals, rejected } = validateCandidates(sales, [mayaCommitment()]);
    expect(rejected).toEqual([]);
    expect(signals).toHaveLength(1);
    const [s] = signals;
    expect(s.evidence[0].quote).toBe("I'll send over our security questionnaire");
    expect(s.id).toMatch(/^sig_[0-9a-f]{12}$/);
    expect(s.id).toBe(signalId(s));
    expect(validateCandidates(sales, [mayaCommitment()]).signals[0].id).toBe(s.id);
  });

  it("resolves attendee names and emails to attendee ids", () => {
    const c = { ...mayaCommitment(), owner: "Maya Chen", beneficiary: "tom.alvarez@harborpine.example" };
    const { signals } = validateCandidates(sales, [c]);
    expect(signals[0]).toMatchObject({ owner: "maya-chen", beneficiary: "tom-alvarez" });
  });

  it("accepts a whole short line as a quote", () => {
    const q = {
      type: "question",
      askedBy: "tom-alvarez",
      directedTo: "maya-chen",
      status: "answered",
      summary: "Tom asked whether Okta SSO is supported.",
      evidence: [{ segment: seg("SSO with Okta?"), quote: "Do you support SSO with Okta?" }],
      answerEvidence: [{ segment: seg("SAML SSO with Okta"), quote: "SAML SSO with Okta is included on every plan" }],
    };
    expect(validateCandidates(sales, [q]).signals).toHaveLength(1);
  });
});

describe("validateCandidates: each pipeline stage rejects with a reason", () => {
  const rejectOne = (input: typeof sales, candidate: unknown) => {
    const { signals, rejected } = validateCandidates(input, [candidate]);
    expect(signals).toEqual([]);
    expect(rejected).toHaveLength(1);
    return rejected[0];
  };

  it("1. schema: a summary over 20 words", () => {
    const r = rejectOne(sales, { ...mayaCommitment(), summary: Array.from({ length: 21 }, () => "word").join(" ") });
    expect(r).toMatchObject({ type: "commitment", stage: "schema" });
    expect(r.reason).toMatch(/20 words/);
  });

  it("1. schema: an action over 8 words, a bad date, no evidence, a conditional without condition", () => {
    expect(rejectOne(sales, { ...mayaCommitment(), action: "Send the full security questionnaire over to Tom today" }).stage).toBe("schema");
    expect(rejectOne(sales, { ...mayaCommitment(), due: "Thursday" }).stage).toBe("schema");
    expect(rejectOne(sales, { ...mayaCommitment(), evidence: [] }).stage).toBe("schema");
    expect(rejectOne(sales, { ...mayaCommitment(), strength: "conditional", condition: null }).stage).toBe("schema");
  });

  it("1. schema: an answered question with no answer evidence", () => {
    const q = {
      type: "question",
      askedBy: "tom-alvarez",
      directedTo: "maya-chen",
      status: "answered",
      summary: "Tom asked about Okta SSO.",
      evidence: [{ segment: seg("SSO with Okta?"), quote: "Do you support SSO with Okta?" }],
      answerEvidence: [],
    };
    expect(rejectOne(sales, q).stage).toBe("schema");
  });

  it("2. quote: paraphrased, wrong segment, missing segment, too short", () => {
    const withQuote = (segment: number, quote: string) => ({ ...mayaCommitment(), evidence: [{ segment, quote }] });
    const thursday = seg("security questionnaire by Thursday");
    expect(rejectOne(sales, withQuote(thursday, "I will send our security questionnaire")).stage).toBe("quote");
    expect(rejectOne(sales, withQuote(thursday - 1, "I'll send over our security questionnaire")).stage).toBe("quote");
    expect(rejectOne(sales, withQuote(999, "I'll send over our security questionnaire")).reason).toMatch(/does not exist/);
    expect(rejectOne(sales, withQuote(thursday, "questionnaire")).reason).toMatch(/under 3 words/);
  });

  it("2. quote: answer evidence is verified too", () => {
    const q = {
      type: "question",
      askedBy: "tom-alvarez",
      directedTo: "maya-chen",
      status: "answered",
      summary: "Tom asked about Okta SSO.",
      evidence: [{ segment: seg("SSO with Okta?"), quote: "Do you support SSO with Okta?" }],
      answerEvidence: [{ segment: seg("SAML SSO with Okta"), quote: "Okta works on all plans" }],
    };
    expect(rejectOne(sales, q).reason).toMatch(/^answerEvidence\[0\]/);
  });

  it("3. reference: an owner who isn't an attendee, a rubric key outside the rubric", () => {
    expect(rejectOne(sales, { ...mayaCommitment(), owner: "solutions-team" }).stage).toBe("reference");
    const coverage = {
      type: "coverage",
      rubricKey: "system_design",
      summary: "Riley described the billing migration.",
      evidence: [{ segment: iseg("I owned the billing migration"), quote: "I owned the billing migration" }],
    };
    expect(rejectOne(interview, coverage).stage).toBe("reference");
  });

  it("3. reference: coverage outside an interview", () => {
    const coverage = {
      type: "coverage",
      rubricKey: "ownership",
      summary: "Tom described the trial.",
      evidence: [{ segment: seg("Receipt matching was the part"), quote: "Receipt matching was the part people liked most" }],
    };
    expect(rejectOne(sales, coverage).reason).toMatch(/only for interview/);
  });

  it("4. interview: concerns raised by the interviewer", () => {
    const concern = {
      type: "concern",
      raisedBy: "sam-okafor",
      topic: "other",
      status: "open",
      summary: "Sam raised a point about the debugging answer.",
      evidence: [{ segment: iseg("Where would you start?"), quote: "Where would you start?" }],
      resolutionEvidence: [],
    };
    expect(rejectOne(interview, concern).stage).toBe("interview");
  });

  it("4. interview: banned evaluative terms in generated text", () => {
    const coverage = {
      type: "coverage",
      rubricKey: "ownership",
      summary: "Riley gave a strong account of owning the billing migration.",
      evidence: [{ segment: iseg("I owned the billing migration"), quote: "I owned the billing migration" }],
    };
    const r = rejectOne(interview, coverage);
    expect(r.stage).toBe("interview");
    expect(r.reason).toMatch(/strong/);
  });

  it("4. interview: the candidate's own words are not censored, and neutral summaries pass", () => {
    const concern = {
      type: "concern",
      raisedBy: "riley-tanaka",
      topic: "other",
      status: "resolved",
      summary: "Riley asked how much context-switching happens between projects.",
      evidence: [{ segment: iseg("context-switching"), quote: "how much context-switching there is between projects" }],
      resolutionEvidence: [{ segment: iseg("full quarter"), quote: "Most people stay on one project for a full quarter" }],
    };
    expect(validateCandidates(interview, [concern]).signals).toHaveLength(1);
  });

  it("4. banned terms only apply to interviews", () => {
    const c = { ...mayaCommitment(), summary: "Maya will send the questionnaire to keep the pilot a strong fit." };
    expect(validateCandidates(sales, [c]).signals).toHaveLength(1);
  });

  it("5. action: likelihood or condition words", () => {
    const r = rejectOne(sales, { ...mayaCommitment(), action: "Maybe send questionnaire if asked" });
    expect(r.stage).toBe("action");
    expect(r.reason).toMatch(/"maybe".*"if"/);
  });

  it("6. duplicate: same commitment twice, phrased differently", () => {
    const again = { ...mayaCommitment(), summary: "Maya committed to sending Tom the security questionnaire by Thursday." };
    const { signals, rejected } = validateCandidates(sales, [mayaCommitment(), again]);
    expect(signals).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].stage).toBe("duplicate");
    expect(rejected[0].reason).toContain(signals[0].id);
  });

  it("6. not duplicates: different owners, or two different actions in one line", () => {
    const seats = {
      ...mayaCommitment(),
      owner: "tom-alvarez",
      beneficiary: "maya-chen",
      action: "Send final seat count",
      summary: "Tom will send Maya the final seat count by Friday.",
      due: "2026-11-20",
      evidence: [{ segment: seg("final seat count by Friday"), quote: "I'll get you our final seat count by Friday." }],
    };
    expect(validateCandidates(sales, [mayaCommitment(), seats]).signals).toHaveLength(2);

    const sameLine = { ...mayaCommitment(), action: "Start security review early", summary: "Maya will start the security review early." };
    expect(validateCandidates(sales, [mayaCommitment(), sameLine]).signals).toHaveLength(2);
  });

  it("6. isNearDuplicate ignores different types", () => {
    const [commitment] = validateCandidates(sales, [mayaCommitment()]).signals;
    expect(isNearDuplicate(commitment, { ...commitment, type: "coverage", rubricKey: "x" })).toBe(false);
  });

  const netsuiteQuestion = () => ({
    type: "question",
    askedBy: "tom-alvarez",
    directedTo: "maya-chen",
    status: "deferred",
    summary: "Tom asked whether the product integrates with NetSuite.",
    evidence: [{ segment: seg("integrate with NetSuite?"), quote: "Does it integrate with NetSuite?" }],
    answerEvidence: [{ segment: seg("confirm with our solutions team"), quote: "let me confirm with our solutions team" }],
  });
  const netsuiteConcern = (raisedBy = "tom-alvarez") => ({
    type: "concern",
    raisedBy,
    topic: "integration",
    status: "open",
    summary: "Tom said NetSuite integration is a dealbreaker.",
    evidence: [{ segment: seg("integrate with NetSuite?"), quote: "That's a dealbreaker for us." }],
    resolutionEvidence: [],
  });

  it("6. duplicate: a concern restating the same person's question or decision from the same line", () => {
    const { signals, rejected } = validateCandidates(sales, [netsuiteQuestion(), netsuiteConcern()]);
    expect(signals.map((s) => s.type)).toEqual(["question"]);
    expect(rejected).toMatchObject([{ type: "concern", stage: "duplicate" }]);
    expect(rejected[0].reason).toContain(signals[0].id);

    const pilot = seg("agreed on a pilot");
    const decision = {
      type: "decision",
      decidedBy: ["maya-chen", "tom-alvarez"],
      status: "made",
      condition: null,
      summary: "Maya and Tom agreed on a twelve-seat pilot in January.",
      evidence: [{ segment: pilot, quote: "agreed on a pilot with your finance team" }],
    };
    const concern = {
      ...netsuiteConcern("maya-chen"),
      topic: "timeline",
      summary: "Maya raised the January start.",
      evidence: [{ segment: pilot, quote: "starting in January" }],
    };
    expect(validateCandidates(sales, [decision, concern]).rejected).toMatchObject([{ stage: "duplicate" }]);
  });

  it("6. not duplicates: a concern from another person, or from another line", () => {
    expect(validateCandidates(sales, [netsuiteQuestion(), netsuiteConcern("maya-chen")]).signals).toHaveLength(2);
    const price = {
      ...netsuiteConcern(),
      topic: "price",
      summary: "Tom said the seat price is over budget.",
      evidence: [{ segment: seg("Eighteen dollars a seat"), quote: "more than we budgeted for this year" }],
    };
    expect(validateCandidates(sales, [netsuiteQuestion(), price]).signals).toHaveLength(2);
  });
});

it("keeps going after a rejection and records the candidate as JSON", () => {
  const { signals, rejected } = validateCandidates(sales, [{ type: "nonsense" }, mayaCommitment()]);
  expect(signals).toHaveLength(1);
  expect(rejected[0]).toMatchObject({ stage: "schema", candidate: { type: "nonsense" } });
});
