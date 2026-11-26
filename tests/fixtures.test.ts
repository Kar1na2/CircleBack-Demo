import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { circlebackMeetingSchema, type CirclebackMeeting } from "@/lib/circleback/schema";
import { expectedFileSchema } from "@/lib/eval/expected";
import { meetingContextSchema, type MeetingContext } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { assignAttendeeIds, resolveSpeaker } from "@/lib/meetings/speakers";
import { SCENARIO_LINES } from "./scenario-lines";

const readJson = (...p: string[]): unknown => JSON.parse(readFileSync(path.join("fixtures", ...p), "utf8"));

const ids = readdirSync("fixtures/payloads")
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""))
  .sort();

const payloads = new Map<string, CirclebackMeeting>(
  ids.map((id) => [id, circlebackMeetingSchema.parse(readJson("payloads", `${id}.json`))]),
);
const contexts = new Map<string, MeetingContext>(
  ids.map((id) => [id, meetingContextSchema.parse(readJson("context", `${id}.json`))]),
);

/** From CLAUDE.md "Scenarios": week of Nov 16, 2026, America/Los_Angeles. */
const SCENARIOS = {
  mtg_sales_ledgerline: {
    kind: "sales",
    name: "Ledgerline pilot — Harbor & Pine",
    localStart: "2026-11-17 10:00",
    sides: { "maya.chen@ledgerline.example": "internal", "tom.alvarez@harborpine.example": "external" },
  },
  mtg_review_copperleaf: {
    kind: "review",
    name: "Onboarding v2 review",
    localStart: "2026-11-18 15:00",
    sides: {
      "priya.nair@copperleaf.example": "internal",
      "dana.ruiz@copperleaf.example": "internal",
      "marcus.webb@copperleaf.example": "internal",
    },
  },
  mtg_interview_tidewater: {
    kind: "interview",
    name: "Product Engineer interview — Riley Tanaka",
    localStart: "2026-11-19 13:00",
    sides: { "sam.okafor@tidewater.example": "internal", "riley.tanaka@mail.example": "external" },
  },
} as const;

function laLocal(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

it("has exactly the three scenario fixtures, each with a context and an expected file", () => {
  expect(ids).toEqual(Object.keys(SCENARIOS).sort());
  for (const id of ids) {
    expect(() => readJson("context", `${id}.json`)).not.toThrow();
    expect(() => readJson("expected", `${id}.json`)).not.toThrow();
  }
});

describe.each(ids)("payload %s", (id) => {
  const payload = payloads.get(id)!;
  const context = contexts.get(id)!;
  const scenario = SCENARIOS[id as keyof typeof SCENARIOS];

  it("matches its scenario metadata", () => {
    expect(payload.id).toBe(id);
    expect(payload.name).toBe(scenario.name);
    expect(laLocal(payload.createdAt)).toBe(scenario.localStart);
    const built = buildMeetingRecords(payload, context);
    expect(built.ok && built.records.meeting.kind).toBe(scenario.kind);
  });

  it("has 30–45 segments over 6–9 minutes with increasing timestamps", () => {
    const t = payload.transcript;
    expect(t.length).toBeGreaterThanOrEqual(30);
    expect(t.length).toBeLessThanOrEqual(45);
    for (let i = 1; i < t.length; i++) expect(t[i].timestamp).toBeGreaterThan(t[i - 1].timestamp);
    expect(payload.duration).toBeGreaterThanOrEqual(6 * 60);
    expect(payload.duration).toBeLessThanOrEqual(9 * 60);
    expect(t[t.length - 1].timestamp).toBeLessThan(payload.duration);
  });

  it("resolves every transcript speaker to the attendee with that exact name", () => {
    const refs = assignAttendeeIds(payload.attendees);
    for (const seg of payload.transcript) {
      const attendeeId = resolveSpeaker(seg.speaker, refs);
      expect(attendeeId, `speaker "${seg.speaker}"`).not.toBeNull();
      expect(refs.find((a) => a.id === attendeeId)?.name).toBe(seg.speaker);
    }
    const built = buildMeetingRecords(payload, context);
    expect(built.ok && built.records.unknownSpeakers).toEqual([]);
  });

  it("gives every attendee a role and the side CLAUDE.md implies", () => {
    const built = buildMeetingRecords(payload, context);
    if (!built.ok) throw new Error(built.reason);
    const sides = Object.fromEntries(built.records.attendees.map((a) => [a.email, a.side]));
    expect(sides).toEqual(scenario.sides);
    for (const a of built.records.attendees) expect(a.role, a.email ?? a.id).not.toBeNull();
  });
});

describe("CLAUDE.md key lines", () => {
  const allSegments = ids.flatMap((id) => payloads.get(id)!.transcript.map((s, idx) => ({ id, idx, ...s })));

  describe.each(SCENARIO_LINES)("$meetingId", ({ meetingId, keyLines, distractor }) => {
    it("each key line is verbatim its own segment, exactly once, by the right speaker, in order", () => {
      let previous = -1;
      for (const line of keyLines) {
        const hits = allSegments.filter((s) => s.text === line.text);
        expect(hits, line.text).toHaveLength(1);
        expect(hits[0].id, line.text).toBe(meetingId);
        expect(hits[0].speaker, line.text).toBe(line.speaker);
        expect(hits[0].idx, `order of: ${line.text}`).toBeGreaterThan(previous);
        previous = hits[0].idx;
      }
    });

    it("includes the distractor as its own segment", () => {
      const hits = allSegments.filter((s) => s.text === distractor.text);
      expect(hits).toHaveLength(1);
      expect(hits[0].id).toBe(meetingId);
      expect(hits[0].speaker).toBe(distractor.speaker);
    });
  });
});

describe.each(ids)("expected %s", (id) => {
  const expected = expectedFileSchema.parse(readJson("expected", `${id}.json`));
  const payload = payloads.get(id)!;
  const context = contexts.get(id)!;
  const emails = new Set(payload.attendees.map((a) => a.email));
  const rubricKeys = new Set((context.rubric ?? []).map((r) => r.key));
  const segmentsWith = (needle: string) => payload.transcript.filter((s) => s.text.includes(needle));

  it("points every item at exactly one transcript segment", () => {
    for (const item of expected.items) expect(segmentsWith(item.quoteIncludes), item.quoteIncludes).toHaveLength(1);
  });

  it("references only real attendees and rubric keys", () => {
    for (const item of expected.items) {
      const people = [item.owner, item.beneficiary, item.askedBy, item.directedTo, item.raisedBy, ...(item.decidedBy ?? [])];
      for (const p of people) if (p) expect(emails, p).toContain(p);
      if (item.rubricKey) expect(rubricKeys).toContain(item.rubricKey);
    }
    for (const key of expected.mustNotCover ?? []) expect(rubricKeys).toContain(key);
  });

  it("lists the distractor under mustNotExtract", () => {
    const distractor = SCENARIO_LINES.find((s) => s.meetingId === id)!.distractor.text;
    expect(expected.mustNotExtract.some((n) => distractor.includes(n))).toBe(true);
    for (const needle of expected.mustNotExtract) expect(segmentsWith(needle)).toHaveLength(1);
  });

  it("does not expect coverage of product judgment in the interview", () => {
    if (id !== "mtg_interview_tidewater") return;
    expect(expected.mustNotCover).toContain("product_judgment");
    expect(expected.items.filter((i) => i.type === "coverage").map((i) => i.rubricKey).sort()).toEqual([
      "collaboration",
      "debugging",
      "ownership",
    ]);
  });
});
