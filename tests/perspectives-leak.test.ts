import { describe, expect, it } from "vitest";
import { z } from "zod";
import { concernTopicSchema, signalSchema, SIGNAL_TYPES, type Signal } from "@/lib/signals/schema";
import { fixtureCompare, fixtureView, MEETING_IDS, readFixture, VIEWERS } from "./helpers";

/**
 * Black-box leak tests for external perspectives, written from CLAUDE.md ("Shared vs internal", the
 * "Perspectives" field table and sections) only. Every check runs on the JSON the endpoints return
 * (GET /api/meetings/:id/views/:attendeeId and GET /api/meetings/:id/compare), not on TypeScript types.
 */

// ── The wire contract ───────────────────────────────────────────────────────────────────────────

const evidenceDto = z.object({ segment: z.number().int().nonnegative(), quote: z.string().min(1), timestamp: z.number() });
const itemDto = z.looseObject({ type: z.string(), id: z.string().optional(), evidence: z.array(evidenceDto).optional() });
const viewDto = z.looseObject({
  viewer: z.object({ id: z.string(), name: z.string(), role: z.string(), side: z.enum(["internal", "external"]) }),
  sections: z.array(z.looseObject({ id: z.string(), title: z.string(), items: z.array(itemDto) })),
  transcript: z.array(z.looseObject({ idx: z.number().int(), text: z.string(), timestamp: z.number() })),
});
type View = z.infer<typeof viewDto>;
type Item = z.infer<typeof itemDto>;

/** What actually crosses the wire: a JSON round trip. */
const wire = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const viewOf = (meetingId: string, attendeeId: string): View => viewDto.parse(wire(fixtureView(meetingId, attendeeId)));

const signalsOf = (meetingId: string): Signal[] =>
  z.object({ signals: z.array(signalSchema) }).parse(readFixture("extractions", `${meetingId}.json`)).signals;

const contextDto = z.object({ rubric: z.array(z.object({ key: z.string(), label: z.string() })).optional() });
const RUBRIC = contextDto.parse(readFixture("context", "mtg_interview_tidewater.json")).rubric ?? [];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every object at any depth, with a readable path. */
function objectsIn(v: unknown, path = "$", out: { path: string; obj: Record<string, unknown> }[] = []) {
  if (Array.isArray(v)) v.forEach((x, i) => objectsIn(x, `${path}[${i}]`, out));
  else if (isRecord(v)) {
    out.push({ path, obj: v });
    for (const [k, x] of Object.entries(v)) objectsIn(x, `${path}.${k}`, out);
  }
  return out;
}

const SIGNAL_ID = /^sig_[0-9a-f]{12}$/;
/** Every signal id mentioned anywhere in `v`. */
function signalIdsIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === "string" && SIGNAL_ID.test(v)) out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => signalIdsIn(x, out));
  else if (isRecord(v)) Object.values(v).forEach((x) => signalIdsIn(x, out));
  return out;
}

const plainEvidence = (ev: { segment: number; quote: string }[]) => ev.map(({ segment, quote }) => ({ segment, quote }));

const EXTERNAL = [
  ["mtg_sales_ledgerline", "tom-alvarez"],
  ["mtg_interview_tidewater", "riley-tanaka"],
] as const;

/** Words that must never reach an external viewer (prompt step 7), plus every rubric label. */
const FORBIDDEN_WORDS = ["strength", "condition", "tentative", "conditional", "rubric", "Brightspend", "competition"];
const forbiddenIn = (text: string): string[] =>
  [...FORBIDDEN_WORDS, ...RUBRIC.map((r) => r.label)].filter((w) => text.toLowerCase().includes(w.toLowerCase()));

/** CLAUDE.md field table, external viewer column (plus the contract's `type` and signal `id`). */
const EXTERNAL_FIELDS: Record<string, readonly string[]> = {
  decision: ["type", "id", "summary", "status", "evidence"],
  commitment: ["type", "id", "owner", "beneficiary", "action", "due", "evidence"],
  question: ["type", "id", "status", "evidence", "answerEvidence"],
  concern: ["type", "id", "status", "evidence", "resolutionEvidence"],
};
const EVIDENCE_LISTS = new Set(["evidence", "answerEvidence", "resolutionEvidence"]);
const EVIDENCE_FIELDS = ["segment", "quote", "timestamp"];
/** Internal-only field names (`summary` is allowed on decision items only). */
const INTERNAL_ONLY_KEYS = [
  "strength", "condition", "topic", "rubricKey", "rubric", "label", "coverage",
  "decidedBy", "askedBy", "directedTo", "raisedBy", "pairedQuestion",
];

/** CLAUDE.md "Sections per role" for the external roles; {vendor} is filled with a name. */
const EXTERNAL_SECTION_TITLES: Record<string, readonly (string | RegExp)[]> = {
  customer: ["What we agreed", /^What [^{}\s][^{}]* owes you$/, "What you said you'd do", "Your questions", "Points you raised"],
  candidate: ["Next steps", "Your questions", "What you said you'd send", "Points you raised"],
};
const titleMatches = (title: string, want: string | RegExp) => (typeof want === "string" ? title === want : want.test(title));

const externalStatus = {
  decision: (s: string) => (s === "made" ? "Agreed" : "Pending"),
  question: (s: string) => (s === "answered" ? "Answered" : "Still open"),
  concern: (s: string) => (s === "resolved" ? "Answered" : "Still open"),
};

const allItems = (view: View): Item[] => view.sections.flatMap((s) => s.items);
const sectionTitled = (view: View, want: string | RegExp) => {
  const hits = view.sections.filter((s) => titleMatches(s.title, want));
  expect(hits, `one section titled ${String(want)}`).toHaveLength(1);
  return hits[0];
};

const sideOf = (meetingId: string, attendeeId: string) => viewOf(meetingId, attendeeId).viewer.side;
const externalAttendeeOf = (meetingId: string): string | undefined =>
  VIEWERS.find(([m, a]) => m === meetingId && sideOf(m, a) === "external")?.[1];

// ── Tests ───────────────────────────────────────────────────────────────────────────────────────

describe("external viewers", () => {
  it("are exactly Tom and Riley, so the checks below cover every external view", () => {
    expect(VIEWERS.filter(([m, a]) => sideOf(m, a) === "external")).toEqual(EXTERNAL);
  });

  it("the interview context has a rubric to leak (the label check is not vacuous)", () => {
    expect(RUBRIC.length).toBeGreaterThan(0);
  });
});

describe.each(EXTERNAL)("external view %s / %s", (meetingId, attendeeId) => {
  const view = viewOf(meetingId, attendeeId);
  const signals = signalsOf(meetingId);
  const stored = (id: string | undefined): Signal => {
    const s = signals.find((x) => x.id === id);
    if (!s) throw new Error(`item id ${id} is not a stored signal`);
    return s;
  };

  it("is the external viewer", () => {
    expect(view.viewer.id).toBe(attendeeId);
    expect(view.viewer.side).toBe("external");
  });

  it("JSON.stringify(view.sections) contains none of the internal-only words or any rubric label", () => {
    expect(forbiddenIn(JSON.stringify(view.sections))).toEqual([]);
  });

  it("outside the shared transcript, the view carries none of those words either", () => {
    const rest = { ...view, transcript: undefined };
    expect(forbiddenIn(JSON.stringify(rest))).toEqual([]);
  });

  it("section titles are exactly the external role's sections from CLAUDE.md, in order", () => {
    const want = EXTERNAL_SECTION_TITLES[view.viewer.role];
    expect(want, `external role ${view.viewer.role}`).toBeDefined();
    const titles = view.sections.map((s) => s.title);
    expect(titles).toHaveLength(want.length);
    titles.forEach((t, i) => expect(titleMatches(t, want[i]), `section ${i}: "${t}" vs ${String(want[i])}`).toBe(true));
  });

  it("every item is a decision, commitment, question or concern with only the fields the field table allows", () => {
    const offenders: string[] = [];
    view.sections.forEach((s) =>
      s.items.forEach((item, i) => {
        const allowed = EXTERNAL_FIELDS[item.type];
        const where = `${s.title}[${i}] (${item.type})`;
        if (!allowed) return void offenders.push(`${where}: type not allowed for an external viewer`);
        for (const [k, v] of Object.entries(item)) {
          if (!allowed.includes(k)) offenders.push(`${where}: field "${k}"`);
          else if (EVIDENCE_LISTS.has(k)) {
            if (!Array.isArray(v)) offenders.push(`${where}: ${k} is not a list`);
            else
              v.forEach((ev, j) => {
                if (!isRecord(ev)) return void offenders.push(`${where}: ${k}[${j}] is not an object`);
                for (const ek of Object.keys(ev)) if (!EVIDENCE_FIELDS.includes(ek)) offenders.push(`${where}: ${k}[${j}].${ek}`);
              });
          } else if (v !== null && typeof v === "object") offenders.push(`${where}: field "${k}" is a nested value`);
        }
      }),
    );
    expect(offenders).toEqual([]);
  });

  it("no internal-only field name appears at any depth (summary only on decisions)", () => {
    const offenders: string[] = [];
    view.sections.forEach((s, si) =>
      s.items.forEach((item, ii) =>
        objectsIn(item, `sections[${si}].items[${ii}]`).forEach(({ path, obj }) => {
          for (const k of Object.keys(obj)) {
            if (INTERNAL_ONLY_KEYS.includes(k)) offenders.push(`${path}.${k}`);
            if (k === "summary" && !(obj === item && item.type === "decision")) offenders.push(`${path}.${k}`);
          }
        }),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("never contains coverage", () => {
    const coverage = objectsIn(view.sections).filter(({ obj }) => obj.type === "coverage" || "rubricKey" in obj);
    expect(coverage.map((c) => c.path)).toEqual([]);
    const coverageIds = signals.filter((s) => s.type === "coverage").map((s) => s.id);
    expect([...signalIdsIn(view)].filter((id) => coverageIds.includes(id))).toEqual([]);
  });

  it("commitments show owner, beneficiary, action, due and evidence as stored, and no summary, strength or condition", () => {
    const commitments = allItems(view).filter((i) => i.type === "commitment");
    expect(commitments.length).toBeGreaterThan(0);
    for (const item of commitments) {
      const s = stored(item.id);
      if (s.type !== "commitment") throw new Error(`${item.id} is stored as ${s.type}`);
      expect({ owner: item.owner, beneficiary: item.beneficiary, action: item.action, due: item.due }).toEqual({
        owner: s.owner,
        beneficiary: s.beneficiary,
        action: s.action,
        due: s.due,
      });
      expect(plainEvidence(item.evidence ?? [])).toEqual(s.evidence);
      expect(item).not.toHaveProperty("summary");
      expect(item).not.toHaveProperty("strength");
      expect(item).not.toHaveProperty("condition");
    }
  });

  it('decisions show the stored summary, "Agreed" | "Pending" for the status, evidence, and never the condition', () => {
    for (const item of allItems(view).filter((i) => i.type === "decision")) {
      const s = stored(item.id);
      if (s.type !== "decision") throw new Error(`${item.id} is stored as ${s.type}`);
      expect({ summary: item.summary, status: item.status }).toEqual({
        summary: s.summary,
        status: externalStatus.decision(s.status),
      });
      expect(plainEvidence(item.evidence ?? [])).toEqual(s.evidence);
      expect(item).not.toHaveProperty("condition");
    }
  });

  it('questions appear only when the viewer asked or was asked, with status "Answered" | "Still open"', () => {
    const questions = allItems(view).filter((i) => i.type === "question");
    expect(questions.length).toBeGreaterThan(0);
    for (const item of questions) {
      const s = stored(item.id);
      if (s.type !== "question") throw new Error(`${item.id} is stored as ${s.type}`);
      expect([s.askedBy, s.directedTo], `question ${s.id}`).toContain(attendeeId);
      expect(item.status).toBe(externalStatus.question(s.status));
      expect(plainEvidence(item.evidence ?? [])).toEqual(s.evidence);
      expect(plainEvidence(evidenceDto.array().parse(item.answerEvidence))).toEqual(s.answerEvidence);
    }
  });

  it('every question the viewer asked is in "Your questions"', () => {
    const asked = signals.filter((s) => s.type === "question" && s.askedBy === attendeeId).map((s) => s.id);
    expect(asked.length).toBeGreaterThan(0);
    const ids = sectionTitled(view, "Your questions").items.map((i) => i.id);
    expect(ids.slice().sort()).toEqual(asked.slice().sort());
  });

  it('concerns appear only when the viewer raised them and the topic is not competition, with status "Answered" | "Still open"', () => {
    const concerns = allItems(view).filter((i) => i.type === "concern");
    expect(concerns.length).toBeGreaterThan(0);
    for (const item of concerns) {
      const s = stored(item.id);
      if (s.type !== "concern") throw new Error(`${item.id} is stored as ${s.type}`);
      expect(s.raisedBy).toBe(attendeeId);
      expect(s.topic).not.toBe("competition");
      expect(item.status).toBe(externalStatus.concern(s.status));
      expect(plainEvidence(item.evidence ?? [])).toEqual(s.evidence);
      // The reply quote is shown the same way a question's answer is.
      expect(plainEvidence(evidenceDto.array().parse(item.resolutionEvidence))).toEqual(s.resolutionEvidence);
    }
  });

  it('every non-competition concern the viewer raised is in "Points you raised"; others\' and competition concerns appear nowhere', () => {
    const shown = signals.filter((s) => s.type === "concern" && s.raisedBy === attendeeId && s.topic !== "competition");
    const ids = sectionTitled(view, "Points you raised").items.map((i) => i.id);
    expect(ids.slice().sort()).toEqual(shown.map((s) => s.id).sort());
    const hidden = signals.filter((s) => s.type === "concern" && !shown.includes(s)).map((s) => s.id);
    expect([...signalIdsIn(view)].filter((id) => hidden.includes(id))).toEqual([]);
  });

  it("each section holds exactly the signals CLAUDE.md assigns to it", () => {
    const internalOwned = (s: Signal) => s.type === "commitment" && sideOf(meetingId, s.owner) === "internal";
    const own = (s: Signal) => s.type === "commitment" && s.owner === attendeeId;
    const rules: Record<string, readonly [string | RegExp, (s: Signal) => boolean][]> = {
      customer: [
        ["What we agreed", (s) => s.type === "decision"],
        [/^What .+ owes you$/, internalOwned],
        ["What you said you'd do", own],
      ],
      candidate: [
        ["Next steps", internalOwned],
        ["What you said you'd send", own],
      ],
    };
    for (const [title, rule] of rules[view.viewer.role] ?? []) {
      const ids = sectionTitled(view, title).items.map((i) => i.id);
      expect(ids.slice().sort(), String(title)).toEqual(signals.filter(rule).map((s) => s.id).sort());
    }
  });
});

describe("specific external views", () => {
  it("Riley's view has no coverage items", () => {
    const view = viewOf("mtg_interview_tidewater", "riley-tanaka");
    expect(objectsIn(view.sections).filter(({ obj }) => obj.type === "coverage")).toEqual([]);
    expect(view.sections.filter((s) => /rubric|coverage/i.test(s.title)).map((s) => s.title)).toEqual([]);
  });

  it("Tom's view has no Deal blockers section", () => {
    const view = viewOf("mtg_sales_ledgerline", "tom-alvarez");
    expect(view.sections.filter((s) => /deal\s*blockers?/i.test(s.title)).map((s) => s.title)).toEqual([]);
    expect(view.sections.filter((s) => /blocker/i.test(s.id)).map((s) => s.id)).toEqual([]);
  });

  it("Tom's view never references the competition concern", () => {
    const competition = signalsOf("mtg_sales_ledgerline").filter((s) => s.type === "concern" && s.topic === "competition");
    expect(competition).toHaveLength(1);
    expect(signalIdsIn(viewOf("mtg_sales_ledgerline", "tom-alvarez"))).not.toContain(competition[0].id);
  });
});

describe.each(MEETING_IDS)("compare payload %s (director-only)", (meetingId) => {
  const compare = wire(fixtureCompare(meetingId));
  const compareDto = z.object({
    audience: z.string(),
    left: z.unknown(),
    right: z.unknown(),
    withheldFromExternal: z.array(z.record(z.string(), z.unknown())),
    labelsHiddenFromExternal: z.object({ items: z.number(), fields: z.array(z.string()) }).strict(),
    deliveries: z.array(z.unknown()),
  });
  const parsed = compareDto.parse(compare);
  const external = externalAttendeeOf(meetingId);

  it("is labeled director-only and has exactly { audience, left, right, withheldFromExternal, labelsHiddenFromExternal, deliveries }", () => {
    expect(isRecord(compare) && Object.keys(compare).sort()).toEqual(
      ["audience", "deliveries", "labelsHiddenFromExternal", "left", "right", "withheldFromExternal"],
    );
    expect(parsed.audience).toBe("director-only");
    expect(parsed.deliveries).toEqual([]);
  });

  it("left and right are two different attendees' views, identical to their own views, including the external attendee if any", () => {
    const left = viewDto.parse(parsed.left);
    const right = viewDto.parse(parsed.right);
    expect(left.viewer.id).not.toBe(right.viewer.id);
    expect(left).toEqual(viewOf(meetingId, left.viewer.id));
    expect(right).toEqual(viewOf(meetingId, right.viewer.id));
    if (external) expect([left.viewer.id, right.viewer.id]).toContain(external);
  });

  it("withheld entries carry only a signal type, plus the topic for concerns", () => {
    const offenders: string[] = [];
    parsed.withheldFromExternal.forEach((w, i) => {
      for (const k of Object.keys(w)) if (k !== "type" && k !== "topic") offenders.push(`[${i}].${k}`);
      if (!SIGNAL_TYPES.some((t) => t === w.type)) offenders.push(`[${i}].type = ${JSON.stringify(w.type)}`);
      if ("topic" in w) {
        if (w.type !== "concern") offenders.push(`[${i}] topic on a ${String(w.type)}`);
        if (!concernTopicSchema.safeParse(w.topic).success) offenders.push(`[${i}].topic = ${JSON.stringify(w.topic)}`);
      }
    });
    expect(offenders).toEqual([]);
  });

  it("withheld list accounts exactly for the stored signals the external viewer does not get", () => {
    const signals = signalsOf(meetingId);
    const got = external ? signalIdsIn(viewOf(meetingId, external).sections) : new Set<string>();
    const expected = external
      ? signals
          .filter((s) => !got.has(s.id))
          .map((s) => (s.type === "concern" ? { type: s.type, topic: s.topic } : { type: s.type }))
      : [];
    const key = (w: Record<string, unknown>) => JSON.stringify([w.type, w.topic ?? null]);
    expect(parsed.withheldFromExternal.map(key).sort()).toEqual(expected.map(key).sort());
    // Every signal is either shown to the external viewer or counted as withheld: nothing else.
    if (external) expect(got.size + parsed.withheldFromExternal.length).toBe(signals.length);
  });
});
