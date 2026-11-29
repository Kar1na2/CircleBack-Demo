import { describe, expect, it } from "vitest";
import { comparePair, linkCount } from "@/lib/perspectives/view";
import { isExternalView, LABEL_FIELDS, type MeetingData } from "@/lib/perspectives/types";
import type { Signal } from "@/lib/signals/schema";
import { fixtureCompare, fixtureMeetingData, fixtureView, MEETING_IDS } from "./helpers";

/** Compare pairing and the director strip's field-level count. Fixture-built, no network. */

describe("compare pairs", () => {
  it("sales and interview pair the internal role with the external attendee", () => {
    expect(comparePair(fixtureMeetingData("mtg_sales_ledgerline")).map((a) => a.id)).toEqual(["maya-chen", "tom-alvarez"]);
    expect(comparePair(fixtureMeetingData("mtg_interview_tidewater")).map((a) => a.id)).toEqual([
      "sam-okafor",
      "riley-tanaka",
    ]);
  });

  it("review pairs Priya with Marcus, the executive whose items mirror hers (not Dana, first in payload order)", () => {
    const data = fixtureMeetingData("mtg_review_copperleaf");
    expect(data.attendees.map((a) => a.id)).toEqual(["priya-nair", "dana-ruiz", "marcus-webb"]);
    expect(linkCount(data, "priya-nair", "marcus-webb")).toBeGreaterThan(linkCount(data, "priya-nair", "dana-ruiz"));
    expect(comparePair(data).map((a) => a.id)).toEqual(["priya-nair", "marcus-webb"]);
    const c = fixtureCompare("mtg_review_copperleaf");
    expect([c.left.viewer.id, c.right.viewer.id]).toEqual(["priya-nair", "marcus-webb"]);
  });

  it("falls back to payload order when no signal links the candidates", () => {
    const data = fixtureMeetingData("mtg_review_copperleaf");
    const unlinked: MeetingData = { ...data, signals: data.signals.filter((s: Signal) => s.type === "decision") };
    expect(comparePair(unlinked).map((a) => a.id)).toEqual(["priya-nair", "dana-ruiz"]);
  });
});

describe.each(MEETING_IDS)("labels hidden from the external attendee: %s", (meetingId) => {
  const c = fixtureCompare(meetingId);
  const data = fixtureMeetingData(meetingId);
  const external = [c.left, c.right].find(isExternalView);

  it("counts only items the external attendee sees, whose stored signal carries a label", () => {
    if (!external) {
      expect(c.labelsHiddenFromExternal).toEqual({ items: 0, fields: [] });
      return;
    }
    const seen = new Set(external.sections.flatMap((s) => s.items.map((i) => i.id)));
    const labelled = data.signals.filter(
      (s) => seen.has(s.id) && LABEL_FIELDS.some((f) => f in s && (s as Record<string, unknown>)[f] != null),
    );
    expect(c.labelsHiddenFromExternal.items).toBe(labelled.length);
    const fields = LABEL_FIELDS.filter((f) => labelled.some((s) => f in s && (s as Record<string, unknown>)[f] != null));
    expect(c.labelsHiddenFromExternal.fields).toEqual(fields);
    // And none of those labels reaches the external view itself.
    const json = JSON.stringify(fixtureView(meetingId, external.viewer.id).sections);
    for (const f of LABEL_FIELDS) expect(json).not.toContain(`"${f}"`);
  });
});

describe("labels hidden, fixture values", () => {
  it("Tom: strength on every commitment he sees, the CFO condition, the price topic", () => {
    expect(fixtureCompare("mtg_sales_ledgerline").labelsHiddenFromExternal).toEqual({
      items: 5,
      fields: ["strength", "condition", "topic"],
    });
  });
  it("Riley: strength on three commitments, the context-switching topic", () => {
    expect(fixtureCompare("mtg_interview_tidewater").labelsHiddenFromExternal).toEqual({
      items: 4,
      fields: ["strength", "topic"],
    });
  });
});
