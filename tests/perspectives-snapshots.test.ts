import { describe, expect, it } from "vitest";
import { renderViewText } from "@/lib/perspectives/text";
import { fixtureCompare, fixtureMeetingData, fixtureView, MEETING_IDS, VIEWERS } from "./helpers";

/**
 * Snapshots of every perspective, built from the committed extractions (no DB, no network).
 * The text files under __snapshots__/views/ are the same rendering as `pnpm views:print`, so a change in
 * what any viewer sees shows up as a readable diff.
 */
describe.each(VIEWERS)("%s as %s", (meetingId, attendeeId) => {
  const view = fixtureView(meetingId, attendeeId);

  it("view JSON (transcript checked separately)", () => {
    const { transcript, ...rest } = view;
    const segments = fixtureMeetingData(meetingId).segments;
    expect(transcript.map((t) => [t.idx, t.text, t.timestamp])).toEqual(segments.map((s) => [s.idx, s.text, s.timestamp]));
    expect(rest).toMatchSnapshot();
  });

  it("text rendering", async () => {
    await expect(`${renderViewText(view)}\n`).toMatchFileSnapshot(`__snapshots__/views/${meetingId}--${attendeeId}.txt`);
  });

  it("is deterministic", () => {
    expect(fixtureView(meetingId, attendeeId)).toEqual(view);
  });
});

describe.each(MEETING_IDS)("compare %s", (meetingId) => {
  it("pair and withheld list", () => {
    const c = fixtureCompare(meetingId);
    expect({
      audience: c.audience,
      left: c.left.viewer,
      right: c.right.viewer,
      withheldFromExternal: c.withheldFromExternal,
      labelsHiddenFromExternal: c.labelsHiddenFromExternal,
    }).toMatchSnapshot();
    expect(c.left).toEqual(fixtureView(meetingId, c.left.viewer.id));
    expect(c.right).toEqual(fixtureView(meetingId, c.right.viewer.id));
  });
});

/** Core idea 2: views are projections of one extraction, so what two viewers both see is identical. */
describe("views never contradict each other", () => {
  type Seen = { owner?: unknown; action?: unknown; due?: unknown; status?: unknown; summary?: unknown; evidence: unknown };
  it.each(MEETING_IDS)("%s: shared fields of each signal agree across viewers", (meetingId) => {
    const viewers = VIEWERS.filter(([m]) => m === meetingId).map(([, a]) => fixtureView(meetingId, a));
    const seen = new Map<string, { by: string; side: string; item: Seen }[]>();
    for (const v of viewers) {
      for (const s of v.sections) {
        for (const item of s.items as unknown as (Seen & { id?: string; pairedQuestion?: Seen & { id: string } })[]) {
          for (const it of [item, item.pairedQuestion].filter((x): x is Seen & { id: string } => !!x?.id)) {
            const list = seen.get(it.id) ?? [];
            list.push({ by: v.viewer.id, side: v.viewer.side, item: it });
            seen.set(it.id, list);
          }
        }
      }
    }
    for (const [, list] of seen) {
      const [first, ...rest] = list;
      for (const other of rest) {
        expect(other.item.evidence).toEqual(first.item.evidence);
        for (const key of ["owner", "action", "due"] as const) {
          if (key in first.item && key in other.item) expect(other.item[key]).toEqual(first.item[key]);
        }
        // pairedQuestion is per-section context (attached only where both halves share a section), not a field.
        const strip = (x: Seen & { pairedQuestion?: unknown }) => ({ ...x, pairedQuestion: undefined });
        if (first.side === other.side) expect(strip(other.item)).toEqual(strip(first.item));
      }
    }
  });
});
