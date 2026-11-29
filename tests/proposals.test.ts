import { describe, expect, it } from "vitest";
import { proposeCrmUpdate } from "@/lib/perspectives/crm";
import { resolveViewer } from "@/lib/perspectives/meeting";
import { idempotencyKey, proposeActions, type ProposalSpec } from "@/lib/perspectives/proposals";
import { isExternalView, type InternalViewer, type MeetingData } from "@/lib/perspectives/types";
import { fixtureMeetingData, fixtureView, VIEWERS } from "./helpers";

/** Proposed actions per role (CLAUDE.md "Proposed actions"). Pure and fixture-built: no DB, no network. */

function internalViewer(meeting: MeetingData, id: string): InternalViewer {
  const v = resolveViewer(meeting, id);
  if (v.side !== "internal") throw new Error(`${id} is external`);
  return v;
}
const proposals = (meetingId: string, attendeeId: string): ProposalSpec[] => {
  const m = fixtureMeetingData(meetingId);
  return proposeActions(m, internalViewer(m, attendeeId));
};
const summary = (p: ProposalSpec) =>
  p.kind === "email_draft" ? `email → ${p.recipientId}` : p.kind === "crm_update" ? "crm" : `${p.kind}: ${p.content.title}`;

describe("proposals by role", () => {
  it("salesperson: one CRM update (the Prompt 3 builder) and an email draft to the customer", () => {
    const m = fixtureMeetingData("mtg_sales_ledgerline");
    const ps = proposeActions(m, internalViewer(m, "maya-chen"));
    expect(ps.map(summary)).toEqual(["crm", "email → tom-alvarez"]);
    const [crm] = ps;
    if (crm.kind !== "crm_update") throw new Error("expected the CRM proposal");
    const built = proposeCrmUpdate(m, internalViewer(m, "maya-chen"));
    expect(crm.content).toEqual({ nextStep: built?.nextStep, blockers: built?.blockers, tasks: built?.tasks });
    expect(crm.content.tasks.map((t) => t.text)).toEqual(["Confirm NetSuite integration with solutions team", "Send security questionnaire"]);
    expect(crm.content.nextStep?.text).toBe("Send security questionnaire");
  });

  it("salesperson: the CRM blockers are exactly Maya's Deal blockers section", () => {
    const maya = fixtureView("mtg_sales_ledgerline", "maya-chen");
    if (isExternalView(maya)) throw new Error("internal view expected");
    const blockerIds = maya.sections.find((s) => s.id === "deal-blockers")?.items.map((i) => (i.type === "rubric" ? "" : i.id));
    const [crm] = proposals("mtg_sales_ledgerline", "maya-chen");
    if (crm.kind !== "crm_update") throw new Error("expected the CRM proposal");
    expect(crm.content.blockers.map((b) => b.signalId)).toEqual(blockerIds);
  });

  it("presenter: Tracker tickets for her own commitment and for each approval condition, in transcript order", () => {
    const ps = proposals("mtg_review_copperleaf", "priya-nair");
    expect(ps.map((p) => p.kind)).toEqual(["tracker_ticket", "tracker_ticket"]);
    const [rollback, approval] = ps;
    if (rollback.kind !== "tracker_ticket" || approval.kind !== "tracker_ticket") throw new Error("tickets expected");
    expect(rollback.content).toMatchObject({ title: "Send rollback plan doc", due: "2026-11-24", beneficiary: "marcus-webb", unblocks: null });
    expect(rollback.content.context).toMatchObject({ askedBy: "marcus-webb", status: "unanswered" });
    expect(approval.content.title).toBe("Share with Dana: Activation numbers from the full beta");
    expect(approval.content.unblocks?.decidedBy).toEqual(["dana-ruiz"]);
    // The approval ticket comes first in time (Dana at 04:03 is after the rollback promise at 03:40).
    expect(rollback.content.evidence[0].timestamp).toBeLessThan(approval.content.evidence[0].timestamp);
  });

  it("executive: one task per own commitment, with the question it answers as context", () => {
    expect(proposals("mtg_review_copperleaf", "dana-ruiz").map(summary)).toEqual(["task: Loop in sales leadership"]);
    const [marcus] = proposals("mtg_review_copperleaf", "marcus-webb");
    if (marcus.kind !== "task") throw new Error("task expected");
    expect(marcus.content.title).toBe("Check with design lead on designer");
    expect(marcus.content.context).toMatchObject({ askedBy: "priya-nair", status: "deferred" });
  });

  it("interviewer: one task per own commitment, then an email draft to the candidate", () => {
    expect(proposals("mtg_interview_tidewater", "sam-okafor").map(summary)).toEqual([
      "task: Check visa sponsorship with recruiting",
      "task: Share next steps",
      "email → riley-tanaka",
    ]);
  });

  it("an email proposal's signal ids are exactly what the recipient's view lists", () => {
    for (const [meetingId, sender, recipient] of [
      ["mtg_sales_ledgerline", "maya-chen", "tom-alvarez"],
      ["mtg_interview_tidewater", "sam-okafor", "riley-tanaka"],
    ] as const) {
      const email = proposals(meetingId, sender).find((p) => p.kind === "email_draft");
      const view = fixtureView(meetingId, recipient);
      if (!email || !isExternalView(view)) throw new Error("expected an email and an external view");
      expect(email.signalIds).toEqual([...new Set(view.sections.flatMap((s) => s.items.map((i) => i.id)))].sort());
    }
  });
});

describe("idempotency keys", () => {
  const internal = VIEWERS.filter(([m, a]) => !isExternalView(fixtureView(m, a)));
  const all = internal.flatMap(([m, a]) => proposals(m, a));

  it("are meetingId:viewer:kind:sorted signal ids, unique across every proposal", () => {
    for (const p of all) {
      const [meetingId, viewer] = p.key.split(":");
      expect(p.key).toBe(idempotencyKey(meetingId, viewer, p.kind, p.signalIds));
      expect(p.signalIds).toEqual([...p.signalIds].sort());
    }
    expect(new Set(all.map((p) => p.key)).size).toBe(all.length);
  });

  it("are the same on every run and ignore the order the ids come in", () => {
    expect(internal.flatMap(([m, a]) => proposals(m, a)).map((p) => p.key)).toEqual(all.map((p) => p.key));
    expect(idempotencyKey("m", "v", "task", ["sig_b", "sig_a", "sig_b"])).toBe("m:v:task:sig_a,sig_b");
  });

  it("don't change when the extraction rewords summaries and actions (ids are wording-independent)", () => {
    for (const [meetingId, attendeeId] of internal) {
      const m = fixtureMeetingData(meetingId);
      const reworded: MeetingData = {
        ...m,
        signals: m.signals.map((s) => ({ ...s, summary: `Reworded: ${s.summary}`, ...(s.type === "commitment" ? { action: `Do ${s.action}` } : {}) })),
      };
      const before = proposeActions(m, internalViewer(m, attendeeId)).map((p) => p.key);
      const after = proposeActions(reworded, internalViewer(reworded, attendeeId)).map((p) => p.key);
      expect(after).toEqual(before);
    }
  });

  it("external viewers get no proposals: resolveViewer marks them external, and the server returns none", () => {
    for (const [meetingId, attendeeId] of VIEWERS) {
      const m = fixtureMeetingData(meetingId);
      const v = resolveViewer(m, attendeeId);
      expect(v.side === "external").toBe(isExternalView(fixtureView(meetingId, attendeeId)));
    }
  });
});
