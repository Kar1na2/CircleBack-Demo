import type { ExpectedFile, ExpectedItem } from "@/lib/eval/expected";
import { normalizeForMatch } from "@/lib/signals/quotes";
import { allEvidence, type Signal } from "@/lib/signals/schema";

/**
 * Scores one meeting's signals against its expected file. Pure: the caller supplies the transcript
 * and attendees. An expected item passes when some signal of the same type has a main-evidence QUOTE
 * containing `quoteIncludes` (after normalization; citing the right segment with a different part of
 * it is not enough) and every field the item states matches. Distractors are checked by segment: no
 * evidence of any kind may cite a distractor line at all.
 */

export interface EvalAttendee {
  id: string;
  email: string | null;
}

export interface EvalSegment {
  idx: number;
  text: string;
}

export interface ItemResult {
  item: ExpectedItem;
  signal: Signal | null;
  failures: string[];
}

export interface EvalReport {
  meetingId: string;
  items: ItemResult[];
  /** Distractor lines that some signal cites anyway. */
  distractorHits: { needle: string; signalIds: string[] }[];
  /** Rubric keys that must not be covered but are. */
  forbiddenCoverage: { rubricKey: string; signalIds: string[] }[];
  /** Signals no expected item matched (reported, not failed: the expected files list the key items only). */
  extras: Signal[];
  passed: boolean;
}

const norm = (s: string) => normalizeForMatch(s);

function segmentsContaining(segments: readonly EvalSegment[], needle: string): Set<number> {
  const n = norm(needle);
  return new Set(segments.filter((s) => norm(s.text).includes(n)).map((s) => s.idx));
}

function checkFields(item: ExpectedItem, signal: Signal, idFor: (email: string) => string | null): string[] {
  const failures: string[] = [];
  const person = (field: string, expected: string | null | undefined, actual: string | null | undefined) => {
    if (expected === undefined) return;
    const want = expected === null ? null : idFor(expected);
    if (want !== (actual ?? null)) failures.push(`${field}: expected ${want ?? "null"}, got ${actual ?? "null"}`);
  };
  const value = (field: string, expected: string | null | undefined, actual: string | null | undefined) => {
    if (expected === undefined) return;
    if (expected !== (actual ?? null)) failures.push(`${field}: expected ${expected ?? "null"}, got ${actual ?? "null"}`);
  };
  const includes = (field: string, needle: string | undefined, actual: string | null | undefined) => {
    if (needle === undefined) return;
    if (!actual || !norm(actual).includes(norm(needle))) {
      failures.push(`${field}: expected to include "${needle}", got ${actual ? `"${actual}"` : "null"}`);
    }
  };

  switch (signal.type) {
    case "commitment":
      person("owner", item.owner, signal.owner);
      person("beneficiary", item.beneficiary, signal.beneficiary);
      value("strength", item.strength, signal.strength);
      value("due", item.due, signal.due);
      includes("condition", item.conditionIncludes, signal.condition);
      includes("action", item.actionIncludes, signal.action);
      break;
    case "decision": {
      value("status", item.status, signal.status);
      includes("condition", item.conditionIncludes, signal.condition);
      if (item.decidedBy) {
        const want = item.decidedBy.map((e) => idFor(e) ?? e).sort();
        const got = [...signal.decidedBy].sort();
        if (want.join(",") !== got.join(",")) failures.push(`decidedBy: expected [${want}], got [${got}]`);
      }
      break;
    }
    case "question":
      person("askedBy", item.askedBy, signal.askedBy);
      person("directedTo", item.directedTo, signal.directedTo);
      value("status", item.status, signal.status);
      break;
    case "concern":
      person("raisedBy", item.raisedBy, signal.raisedBy);
      value("topic", item.topic, signal.topic);
      value("status", item.status, signal.status);
      break;
    case "coverage":
      value("rubricKey", item.rubricKey, signal.rubricKey);
      break;
  }
  return failures;
}

export function scoreExtraction(args: {
  meetingId: string;
  expected: ExpectedFile;
  signals: readonly Signal[];
  attendees: readonly EvalAttendee[];
  segments: readonly EvalSegment[];
}): EvalReport {
  const { meetingId, expected, signals, attendees, segments } = args;
  const idFor = (email: string) =>
    attendees.find((a) => a.email?.toLowerCase() === email.toLowerCase())?.id ?? null;
  const matched = new Set<string>();

  const items: ItemResult[] = expected.items.map((item) => {
    const needle = norm(item.quoteIncludes);
    const candidates = signals.filter((s) => s.type === item.type && s.evidence.some((e) => norm(e.quote).includes(needle)));
    if (candidates.length === 0) {
      return { item, signal: null, failures: [`no ${item.type} quotes "${item.quoteIncludes}"`] };
    }
    const ranked = candidates
      .map((signal) => ({ signal, failures: checkFields(item, signal, idFor) }))
      .sort((a, b) => a.failures.length - b.failures.length);
    const best = ranked[0];
    matched.add(best.signal.id);
    return { item, signal: best.signal, failures: best.failures };
  });

  const distractorHits = expected.mustNotExtract
    .map((needle) => {
      const lines = segmentsContaining(segments, needle);
      const signalIds = signals.filter((s) => allEvidence(s).some((e) => lines.has(e.segment))).map((s) => s.id);
      return { needle, signalIds };
    })
    .filter((h) => h.signalIds.length > 0);

  const forbiddenCoverage = (expected.mustNotCover ?? [])
    .map((rubricKey) => ({
      rubricKey,
      signalIds: signals.filter((s) => s.type === "coverage" && s.rubricKey === rubricKey).map((s) => s.id),
    }))
    .filter((f) => f.signalIds.length > 0);

  const extras = signals.filter((s) => !matched.has(s.id));
  const passed =
    items.every((r) => r.failures.length === 0) && distractorHits.length === 0 && forbiddenCoverage.length === 0;

  return { meetingId, items, distractorHits, forbiddenCoverage, extras, passed };
}
