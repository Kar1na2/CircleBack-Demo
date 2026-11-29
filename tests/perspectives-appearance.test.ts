import { describe, expect, it } from "vitest";
import { EXTERNAL_SECTIONS, INTERNAL_SECTIONS } from "@/lib/perspectives/sections";
import { isExternalView, type InternalView, type PerspectiveView } from "@/lib/perspectives/types";
import { fixtureView, VIEWERS } from "./helpers";

/**
 * One appearance per view, paired context wherever the commitment appears, external concern replies and
 * decision statuses (the fixes after Prompt 3). Built from the committed extractions, no network.
 */

const PROPOSED_ACTION_SECTIONS = new Set(
  Object.values(INTERNAL_SECTIONS)
    .flat()
    .filter((c) => "build" in c && c.build === "crm_update")
    .map((c) => c.id),
);

/** Every signal id a view's sections list as an item (rubric rows list their coverage). Context isn't counted. */
function listedIds(view: PerspectiveView): string[] {
  const ids: string[] = [];
  for (const section of view.sections) {
    if (PROPOSED_ACTION_SECTIONS.has(section.id)) continue; // exempt
    for (const item of section.items) {
      if (item.type === "rubric") ids.push(...item.coverage.map((c) => c.id));
      else if (item.type !== "crm_update") ids.push(item.id);
    }
  }
  return ids;
}

const internal = (meetingId: string, attendeeId: string): InternalView => {
  const v = fixtureView(meetingId, attendeeId);
  if (isExternalView(v)) throw new Error(`${attendeeId} should be internal`);
  return v;
};
const section = (v: PerspectiveView, title: string) => {
  const s = v.sections.find((x) => x.title === title);
  if (!s) throw new Error(`no section "${title}" for ${v.viewer.id}`);
  return s;
};

describe("a signal appears at most once per view", () => {
  it.each(VIEWERS)("%s / %s: no duplicate signal ids within the view's sections", (meetingId, attendeeId) => {
    const ids = listedIds(fixtureView(meetingId, attendeeId));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it("the salesperson's sections are Deal blockers first, then the rest in CLAUDE.md order", () => {
    expect(INTERNAL_SECTIONS.salesperson.map((c) => c.id)).toEqual([
      "deal-blockers",
      "your-follow-ups",
      "customer-commitments",
      "decisions",
      "proposed-crm-updates",
    ]);
    expect(internal("mtg_sales_ledgerline", "maya-chen").sections.map((s) => s.title)).toEqual([
      "Deal blockers",
      "Your follow-ups",
      "What Tom committed to",
      "Decisions",
      "Proposed CRM updates",
    ]);
  });

  it("the first section that claims a signal keeps it (Maya: NetSuite question and Tom's CFO step stay in Deal blockers)", () => {
    const maya = internal("mtg_sales_ledgerline", "maya-chen");
    const blockers = section(maya, "Deal blockers").items;
    const cfo = blockers.find((i) => i.type === "commitment" && i.evidence[0].quote.includes("run that by our CFO"));
    const netsuite = blockers.find(
      (i): i is Extract<typeof i, { type: "question" }> => i.type === "question" && i.evidence[0].quote.includes("NetSuite"),
    );
    expect(cfo).toBeDefined();
    expect(netsuite).toBeDefined();
    expect(section(maya, "What Tom committed to").items.map((i) => i.type === "commitment" && i.action)).toEqual([
      "Send final seat count",
    ]);
    expect(section(maya, "Your follow-ups").items.some((i) => i.type === "question" && i.id === netsuite?.id)).toBe(false);
    expect(listedIds(maya).filter((id) => id === netsuite?.id)).toHaveLength(1);
  });

  it("the proposed-actions section is exempt: the CRM blockers still list every deal blocker", () => {
    const maya = internal("mtg_sales_ledgerline", "maya-chen");
    const blockerIds = section(maya, "Deal blockers").items.map((i) => i.type !== "crm_update" && i.type !== "rubric" && i.id);
    const [crm] = section(maya, "Proposed CRM updates").items;
    if (crm?.type !== "crm_update") throw new Error("expected the CRM proposal");
    expect(crm.blockers.map((b) => b.signalId)).toEqual(blockerIds);
    expect(crm.tasks.map((t) => t.text)).toEqual(["Confirm NetSuite integration with solutions team", "Send security questionnaire"]);
  });

  it("external sections never repeat a signal either", () => {
    for (const role of Object.keys(EXTERNAL_SECTIONS)) expect(role).toMatch(/^(customer|candidate)$/);
    for (const [m, a] of VIEWERS) {
      const v = fixtureView(m, a);
      if (!isExternalView(v)) continue;
      const ids = v.sections.flatMap((s) => s.items.map((i) => i.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe("executive sections", () => {
  it("run What you asked for · Your decisions · Owed to you or the team · Your follow-ups · Open concerns", () => {
    expect(internal("mtg_review_copperleaf", "dana-ruiz").sections.map((s) => s.title)).toEqual([
      "What you asked for",
      "Your decisions",
      "Owed to you or the team",
      "Your follow-ups",
      "Open concerns",
    ]);
  });

  it("Dana's conditional Q1 decision lands under What you asked for, shown by its condition, and only there", () => {
    const dana = internal("mtg_review_copperleaf", "dana-ruiz");
    const asked = section(dana, "What you asked for");
    expect(asked.emphasis).toBe("condition");
    const q1 = asked.items.find((i) => i.type === "decision" && i.status === "conditional");
    if (q1?.type !== "decision") throw new Error("expected the conditional Q1 decision");
    expect(q1.evidence[0].quote).toContain("before we commit Q1 headcount");
    expect(q1.condition).toBeTruthy();
    expect(section(dana, "Your decisions").items.map((i) => i.type === "decision" && i.status)).toEqual(["made"]);
    expect(listedIds(dana).filter((id) => id === q1.id)).toHaveLength(1);
  });
});

describe("the paired question is attached wherever the commitment appears (internal views)", () => {
  it("Priya's Marcus item (Waiting on others) carries her designer question", () => {
    const priya = internal("mtg_review_copperleaf", "priya-nair");
    const item = section(priya, "Waiting on others").items.find((i) => i.type === "commitment" && i.owner === "marcus-webb");
    if (item?.type !== "commitment") throw new Error("expected Marcus's commitment");
    expect(item.pairedQuestion).toMatchObject({
      type: "question",
      askedBy: "priya-nair",
      directedTo: "marcus-webb",
      status: "deferred",
    });
    expect(item.pairedQuestion?.evidence[0].quote).toBe("Could we get a designer for the next two sprints?");
  });

  it("Dana's 'Owed to you or the team' items carry the rollback and designer questions", () => {
    const dana = internal("mtg_review_copperleaf", "dana-ruiz");
    const quotes = section(dana, "Owed to you or the team").items.map(
      (i) => i.type === "commitment" && i.pairedQuestion?.evidence[0].quote,
    );
    expect(quotes).toEqual([
      "What's the rollback plan if activation drops?",
      "Could we get a designer for the next two sprints?",
    ]);
  });

  it("the context doesn't count as an appearance: Marcus's rollback question is listed once and also rides on Priya's item", () => {
    const marcus = internal("mtg_review_copperleaf", "marcus-webb");
    const [asked] = section(marcus, "What you asked for").items;
    const owed = section(marcus, "Owed to you or the team").items.find((i) => i.type === "commitment" && i.owner === "priya-nair");
    if (asked?.type !== "question" || owed?.type !== "commitment") throw new Error("unexpected items");
    expect(owed.pairedQuestion?.id).toBe(asked.id);
    expect(listedIds(marcus).filter((id) => id === asked.id)).toHaveLength(1);
  });

  it("an unpaired commitment carries no question", () => {
    const sam = internal("mtg_interview_tidewater", "sam-okafor");
    const nextSteps = section(sam, "Your follow-ups").items.find(
      (i) => i.type === "commitment" && i.evidence[0].quote.includes("next steps by Wednesday"),
    );
    expect(nextSteps).toMatchObject({ pairedQuestion: null });
  });
});

describe("external concerns and decisions", () => {
  it("Tom's price concern shows Maya's reply", () => {
    const tom = fixtureView("mtg_sales_ledgerline", "tom-alvarez");
    if (!isExternalView(tom)) throw new Error("Tom should be external");
    const [price] = section(tom, "Points you raised").items;
    if (price?.type !== "concern") throw new Error("expected the price concern");
    expect(price.status).toBe("Still open");
    expect(price.resolutionEvidence.map((e) => e.quote)).toEqual([
      "If you commit to an annual plan, I can bring that down to fifteen.",
    ]);
    const speaker = tom.transcript.find((t) => t.idx === price.resolutionEvidence[0].segment)?.speakerId;
    expect(speaker).toBe("maya-chen");
  });

  it("Riley's concern shows Sam's reply", () => {
    const riley = fixtureView("mtg_interview_tidewater", "riley-tanaka");
    if (!isExternalView(riley)) throw new Error("Riley should be external");
    const [c] = section(riley, "Points you raised").items;
    expect(c).toMatchObject({ type: "concern", status: "Answered" });
    expect(c?.type === "concern" && c.resolutionEvidence[0].quote).toBe("Most people stay on one project for a full quarter.");
  });

  it("an external decision says Agreed, never made/conditional or a condition", () => {
    const tom = fixtureView("mtg_sales_ledgerline", "tom-alvarez");
    if (!isExternalView(tom)) throw new Error("Tom should be external");
    const [d] = section(tom, "What we agreed").items;
    expect(d).toMatchObject({ type: "decision", status: "Agreed" });
    expect(d).not.toHaveProperty("condition");
  });
});
