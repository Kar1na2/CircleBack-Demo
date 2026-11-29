import { describe, expect, it } from "vitest";
import type { EvidenceRef, PerspectiveView, WebhookDeliveryDto } from "@/lib/perspectives/types";
import { compareKey, meetingsKey, viewKey } from "@/lib/ui/api";
import { groupWithheld, webhookSummary } from "@/lib/ui/director";
import { formatDate, formatDuration, formatMeetingDate, mmss } from "@/lib/ui/format";
import { quoteSpan } from "@/lib/ui/highlight";
import { splitSections } from "@/lib/ui/sections";
import { fixtureCompare, fixtureView, MEETING_IDS, VIEWERS } from "./helpers";

/** Pure UI helpers (Prompt 4). No DOM, no network. */

/** Every evidence ref a view can render as a chip: main, reply, paired-question, and rubric evidence. */
function allEvidence(view: PerspectiveView): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  for (const section of view.sections) {
    for (const item of section.items) {
      switch (item.type) {
        case "rubric":
          out.push(...item.coverage.flatMap((c) => c.evidence));
          break;
        default:
          out.push(...item.evidence);
          if ("answerEvidence" in item) out.push(...item.answerEvidence);
          if ("resolutionEvidence" in item) out.push(...item.resolutionEvidence);
          if ("pairedQuestion" in item && item.pairedQuestion) out.push(...item.pairedQuestion.evidence);
      }
    }
  }
  return out;
}

describe("evidence chips → transcript highlight", () => {
  it.each(VIEWERS)(
    "%s / %s: every chip highlights an exact span of its own segment",
    (meetingId, attendeeId) => {
      const view = fixtureView(meetingId, attendeeId);
      const lines = new Map(view.transcript.map((l) => [l.idx, l]));
      const refs = allEvidence(view);
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of refs) {
        const line = lines.get(ref.segment);
        expect(line, `segment ${ref.segment}`).toBeDefined();
        const span = quoteSpan(line!.text, ref.quote);
        expect(span, `"${ref.quote}" in segment ${ref.segment}`).not.toBeNull();
        // The highlight is the quote, not the whole segment (unless the quote is the whole segment).
        expect(line!.text.slice(span!.start, span!.end)).toBe(ref.quote);
        expect(ref.timestamp).toBe(line!.timestamp);
      }
    },
  );

  it("falls back to normalized matching (case, whitespace, curly quotes)", () => {
    const text = "I’ll send over our  security questionnaire by Thursday.";
    const span = quoteSpan(text, "i'll send over our security questionnaire");
    expect(span).not.toBeNull();
    expect(text.slice(span!.start, span!.end)).toBe("I’ll send over our  security questionnaire");
  });

  it("returns null for a quote that isn't in the segment", () => {
    expect(quoteSpan("Yes, that works for us.", "we're agreed on a pilot")).toBeNull();
    expect(quoteSpan("Yes, that works for us.", "")).toBeNull();
  });
});

describe("director strip", () => {
  const delivery = (over: Partial<WebhookDeliveryDto>): WebhookDeliveryDto => ({
    id: "d",
    receivedAt: "2026-11-28T00:00:00.000Z",
    signatureValid: true,
    duplicate: false,
    responseStatus: 200,
    note: null,
    ...over,
  });

  it("summarizes deliveries the way the recording reads them", () => {
    expect(webhookSummary([delivery({}), delivery({ duplicate: true })])).toBe(
      "2 deliveries · signature valid · 1 duplicate ignored",
    );
    expect(webhookSummary([delivery({})])).toBe("1 delivery · signature valid");
    expect(webhookSummary([delivery({ signatureValid: false, responseStatus: 401 }), delivery({})])).toBe(
      "2 deliveries · 1 invalid signature",
    );
    expect(webhookSummary([])).toBe("no deliveries logged");
  });

  it("lists withheld items as type + topic only, grouped", () => {
    expect(groupWithheld(fixtureCompare("mtg_sales_ledgerline").withheldFromExternal)).toEqual([
      { label: "concern · competition", count: 1 },
    ]);
    expect(groupWithheld(fixtureCompare("mtg_interview_tidewater").withheldFromExternal)).toEqual([
      { label: "coverage", count: 3 },
    ]);
    expect(groupWithheld(fixtureCompare("mtg_review_copperleaf").withheldFromExternal)).toEqual([]);
  });
});

describe("formatting", () => {
  it("renders meeting times in Pacific time, assembled from parts", () => {
    expect(formatMeetingDate("2026-11-17T18:00:00.000Z")).toBe("Tue, Nov 17, 2026 · 10:00 AM PT");
    expect(formatMeetingDate("2026-11-18T23:00:00.000Z")).toBe("Wed, Nov 18, 2026 · 3:00 PM PT");
  });

  it("renders due dates as calendar dates (no time zone shift, no 'overdue')", () => {
    expect(formatDate("2026-11-19")).toBe("Thu, Nov 19");
    expect(formatDate("2026-11-24")).toBe("Tue, Nov 24");
  });

  it("formats chips and durations", () => {
    expect(mmss(235.9)).toBe("03:55");
    expect(mmss(0)).toBe("00:00");
    expect(formatDuration(437)).toBe("7 min");
  });
});

describe("SWR keys", () => {
  it("are the API routes the pages pre-fill", () => {
    expect(meetingsKey).toBe("/api/meetings");
    expect(viewKey("mtg_sales_ledgerline", "tom-alvarez")).toBe("/api/meetings/mtg_sales_ledgerline/views/tom-alvarez");
    expect(compareKey(MEETING_IDS[0])).toBe(`/api/meetings/${MEETING_IDS[0]}/compare`);
  });
});

type Titled = { title: string; items: readonly unknown[] };

describe("empty sections", () => {
  it("are left out of the cards and named on one line instead (Marcus: Your decisions)", () => {
    const marcus = splitSections<Titled>(fixtureView("mtg_review_copperleaf", "marcus-webb").sections);
    expect(marcus.emptyTitles).toEqual(["Your decisions"]);
    expect(marcus.filled.every((s) => s.items.length > 0)).toBe(true);
  });

  it("no other fixture view has an empty section", () => {
    const others = VIEWERS.filter(([, a]) => a !== "marcus-webb").flatMap(([m, a]) => splitSections<Titled>(fixtureView(m, a).sections).emptyTitles);
    expect(others).toEqual([]);
  });
});
